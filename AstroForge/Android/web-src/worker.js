'use strict';
/* Moteur de calcul d'AstroForge dans un Web Worker (version Android) : même code que la version Windows
   (src/core, src/engine) ; les services fournis ailleurs par Electron sont faits ici avec les API du navigateur :
   JPEG/PNG/WebP (createImageBitmap, OffscreenCanvas), vidéos (WebCodecs), carte graphique (WebGPU). */
// LibRaw (WebAssembly) fourni au moteur avant son chargement
globalThis.__AF_LIBRAW = require('../../Electron/src/vendor/libraw/libraw.js');
const fs = require('fs');
const path = require('path');
const { createEngine } = require('../../Electron/src/engine/engine.js');
const Accel = require('../../Electron/src/core/accel.js');
const { SerWriter, isGrayRGBA } = require('../../Electron/src/core/ser.js');
const { openMp4, openAviCompressed } = require('../../Electron/src/core/videodemux.js');
const AFGpu = require('../../Electron/src/gpu/gpu-core.js');

const post = (m, t) => self.postMessage(m, t || []);
let cancelVideo = false;

/* ---------- services « externes » demandés par le moteur ---------- */
async function decodeImage(p) {
  const bmp = await createImageBitmap(fs.getBlob(p));
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
  for (let i = 0; i < d.length; i += 4) { const r = d[i]; d[i] = d[i + 2]; d[i + 2] = r; }   // le moteur attend du BVRA (comme Electron)
  return { rgba: new Uint8Array(d.buffer), w: bmp.width, h: bmp.height };
}
async function encodeImage({ rgba, w, h, fmt }) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
  const blob = await c.convertToBlob(fmt === 'png' ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.95 });
  return new Uint8Array(await blob.arrayBuffer());
}
/* vidéo compressée → SER (WebCodecs dans le worker) */
async function convertVideo({ path: file, out }) {
  cancelVideo = false;
  const ext = path.extname(file).toLowerCase();
  const src = ext === '.avi' ? await openAviCompressed(file) : await openMp4(file, { isCancelled: () => cancelVideo });
  if (typeof VideoDecoder === 'undefined') throw new Error('décodeur vidéo (WebCodecs) indisponible sur cet appareil');
  const sup = await VideoDecoder.isConfigSupported({ codec: src.config.codec, codedWidth: src.config.codedWidth, codedHeight: src.config.codedHeight });
  if (!sup.supported) throw new Error(`codec « ${src.config.codec} » non pris en charge par cet appareil`);
  let writer = null, frames = 0, failure = null, canvas = null, ctx = null;
  const dec = new VideoDecoder({
    output: (frame) => {
      try {
        const w = frame.displayWidth, h = frame.displayHeight;
        if (!canvas) { canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
        ctx.drawImage(frame, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        if (!writer) { writer = new SerWriter(out, w, h, { mono: isGrayRGBA(data), instrument: 'AstroForge Android' }); post({ type: 'log', text: `Vidéo ${src.config.codec} ${w}×${h}${writer.mono ? ' (niveaux de gris)' : ''}, ${src.total} images` }); }
        writer.addRGBA(data, new Date(src.created.getTime() + frame.timestamp / 1000));
        frames++;
        if (frames % 5 === 0) post({ type: 'progress', job: 'video', d: frames, t: src.total, label: 'Décodage vidéo' });
      } catch (e) { failure = e; } finally { frame.close(); }
    },
    error: (e) => { failure = new Error('décodage : ' + e.message); }
  });
  const cfg = { codec: src.config.codec, codedWidth: src.config.codedWidth, codedHeight: src.config.codedHeight };
  if (src.config.description) cfg.description = src.config.description;
  dec.configure(cfg);
  try {
    for (;;) {
      if (cancelVideo) throw new Error('annulé');
      if (failure) throw failure;
      const batch = await src.next(30);
      if (!batch.length) break;
      for (const s of batch) dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: s.ts, duration: s.dur, data: s.data }));
      while (dec.decodeQueueSize > 20 && !failure) await new Promise(r => setTimeout(r, 5));
    }
    await dec.flush();
    if (failure) throw failure;
    if (!writer || !frames) throw new Error('aucune image décodée');
    writer.close();
    return { path: out, frames };
  } catch (e) { try { writer && writer.close(); fs.rmSync(out, { force: true }); } catch (x) { /* ignoré */ } throw e; }
  finally { try { dec.close(); } catch (x) { /* ignoré */ } src.close(); }
}

/* téléchargements : faits par la page (requêtes natives d'Android, sans restriction CORS) */
const netPending = new Map(); let netId = 1;
function netText(url) { const id = netId++; return new Promise((resolve, reject) => { netPending.set(id, { resolve, reject }); post({ type: 'net', nid: id, url }); }); }

/* ---------- carte graphique dans le worker : port local vers le cœur WebGPU ---------- */
function localGpuPort() {
  const listeners = [];
  return {
    on(ev, fn) { if (ev === 'message') listeners.push(fn); },
    start() {},
    emit(data) { for (const f of listeners) f({ data }); },
    postMessage(m) {
      AFGpu.run(m.op, m.args).then((result) => this.emit({ id: m.id, ok: true, result }), (e) => this.emit({ id: m.id, ok: false, error: e.message }));
    }
  };
}
async function initGpu(enabled) {
  if (!enabled) { Accel.gpu.enabled = false; return { ok: false, reason: 'désactivée dans la configuration' }; }
  const st = await AFGpu.init({ allowSoftware: false }).catch(e => ({ ok: false, reason: e.message }));
  if (!Accel.gpu.port) Accel.gpu.attach(localGpuPort());
  Accel.gpu.status = st; Accel.gpu.enabled = true;
  if (Accel.gpu.onStatus) Accel.gpu.onStatus(st);
  return st;
}

/* ---------- moteur ---------- */
const engine = createEngine((m) => {
  if (m && m.type === 'request') {
    const job = m.kind === 'decode' ? decodeImage(m.payload.path) : m.kind === 'encode' ? encodeImage(m.payload) : m.kind === 'video' ? convertVideo(m.payload)
      : m.kind === 'fetchText' ? netText(m.payload.url) : Promise.reject(new Error('requête inconnue'));
    job.then((result) => engine.handle({ type: 'response', rid: m.rid, result }), (e) => engine.handle({ type: 'response', rid: m.rid, error: e.message }));
    return;
  }
  post(m);
});

let importN = 0;
const ready = (async () => {
  // ressources : catalogue OpenNGC et LibRaw (WebAssembly) aux chemins attendus par le moteur
  const put = async (url, p) => { const r = await fetch(url); if (!r.ok) throw new Error(url + ' : ' + r.status); fs.writeFileSync(p, new Uint8Array(await r.arrayBuffer())); };
  await Promise.all([put('assets/openngc_lite.csv', '/app/data/openngc_lite.csv'), put('assets/libraw.wasm', '/app/src/vendor/libraw/libraw.wasm')]);
  fs.mkdirSync('/tmp');
})();

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'netResult') { const p = netPending.get(m.nid); if (p) { netPending.delete(m.nid); m.error ? p.reject(new Error(m.error)) : p.resolve(m.text); } return; }
    if (m.type === 'import') {             // fichiers choisis par l'utilisateur
      await ready;
      const dir = '/import/' + (++importN);
      const paths = m.files.map(f => fs.addBlob(path.join(dir, f.name || ('fichier_' + importN)), f));
      post({ id: m.id, ok: true, result: paths });
    } else if (m.type === 'export') {       // contenu d'un fichier produit (enregistrement sur l'appareil)
      const b = fs.getBytes(m.path), copy = new Uint8Array(b.length); copy.set(b);
      post({ id: m.id, ok: true, result: copy }, [copy.buffer]);
    } else if (m.type === 'writeFile') { fs.writeFileSync(m.path, m.data); post({ id: m.id, ok: true, result: m.path }); }
    else if (m.type === 'readText') { post({ id: m.id, ok: true, result: fs.readFileSync(m.path, 'utf8') }); }
    else if (m.type === 'gpu') { post({ id: m.id, ok: true, result: await initGpu(m.enabled) }); }
    else if (m.type === 'usage') { post({ id: m.id, ok: true, result: fs.usage() }); }
    else {
      await ready;
      if (m.cmd === 'cancel') cancelVideo = true;
      engine.handle(m);
    }
  } catch (err) { post({ id: m.id, ok: false, error: err.message || String(err) }); }
};
post({ type: 'boot' });
