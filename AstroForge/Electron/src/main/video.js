'use strict';
/* Conversion des vidéos compressées (MP4, MOV, M4V ; AVI H.264/H.265) en SER 8 bits, sans programme externe :
   démultiplexage en JavaScript (mp4box.js, ou lecteur AVI d'AstroForge) dans le processus principal, décodage par
   le décodeur vidéo de Chromium (WebCodecs) dans une fenêtre cachée, écriture SER au fil de l'eau. */
const fs = require('fs');
const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');
const { SerWriter, isGrayRGBA } = require('../core/ser');

let MP4Box = null;
const mp4box = () => MP4Box || (MP4Box = require('../vendor/mp4box/mp4box.all.cjs'));

/* fenêtre de décodage (créée à la demande, réutilisée) */
let decWin = null, decReady = null;
function decoderWindow() {
  if (decWin && !decWin.isDestroyed()) return decReady;
  decWin = new BrowserWindow({ show: false, width: 320, height: 240,
    webPreferences: { preload: path.join(__dirname, '..', 'decoder', 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  decReady = new Promise((res) => decWin.webContents.once('did-finish-load', () => res(decWin)));
  decWin.loadFile(path.join(__dirname, '..', 'decoder', 'decoder.html'));
  decWin.on('closed', () => { decWin = null; });
  return decReady;
}
function closeDecoder() { if (decWin && !decWin.isDestroyed()) decWin.destroy(); decWin = null; }

/* description avcC / hvcC / vpcC / av1C d'une piste mp4box */
function description(file, track) {
  const trak = file.getTrackById(track.id);
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
    if (box) {
      const DS = mp4box().DataStream;
      const stream = new DS(undefined, 0, DS.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer, 8);
    }
  }
  return null;
}

/* lecture MP4 : renvoie { config, total, created, next(n) → échantillons } */
async function openMp4(file, { isCancelled }) {
  const MB = mp4box();
  const mp = MB.createFile();
  const fd = await fs.promises.open(file, 'r');
  const size = (await fd.stat()).size;
  let info = null, err = null;
  const queue = [];
  mp.onError = (e) => { err = new Error('MP4 : ' + e); };
  mp.onReady = (i) => { info = i; const t = i.videoTracks && i.videoTracks[0]; if (t) { mp.setExtractionOptions(t.id, null, { nbSamples: 60 }); mp.start(); } };
  mp.onSamples = (id, user, samples) => { for (const s of samples) queue.push({ key: s.is_sync, ts: Math.round(1e6 * s.cts / s.timescale), dur: Math.round(1e6 * s.duration / s.timescale), data: new Uint8Array(s.data) }); mp.releaseUsedSamples(id, samples[samples.length - 1].number + 1); };
  let pos = 0;
  const CH = 4 << 20;
  async function feed() {
    if (pos >= size) { mp.flush(); return false; }
    const n = Math.min(CH, size - pos), b = Buffer.alloc(n);
    await fd.read(b, 0, n, pos);
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + n); ab.fileStart = pos;
    pos = mp.appendBuffer(ab) || (pos + n);
    if (pos < 0 || !isFinite(pos)) pos = size;
    return true;
  }
  while (!info && !err && pos < size) { if (isCancelled()) break; await feed(); }
  if (err) throw err;
  if (!info) throw new Error('MP4 : en-tête (moov) introuvable');
  const track = info.videoTracks && info.videoTracks[0];
  if (!track) throw new Error('aucune piste vidéo dans ce fichier');
  const desc = description(mp, track);
  const config = { codec: track.codec, codedWidth: track.video ? track.video.width : track.track_width, codedHeight: track.video ? track.video.height : track.track_height, description: desc };
  const created = info.created instanceof Date && info.created.getFullYear() > 1971 ? info.created : (await fd.stat()).mtime;
  return {
    config, total: track.nb_samples, created, fps: track.nb_samples / (track.duration / track.timescale || 1),
    async next(n) {
      while (queue.length < n && pos < size) { if (isCancelled()) break; await feed(); }
      if (pos >= size && queue.length < n) mp.flush();
      return queue.splice(0, n);
    },
    close: () => fd.close().catch(() => {})
  };
}

/* lecture AVI H.264 / H.265 (flux Annex B) */
async function openAviCompressed(file) {
  const { AviReader } = require('../core/avi');
  const r = new AviReader(file);
  if (!r.compressed) { r.close(); throw new Error('AVI non compressé : lu directement'); }
  const first = r.chunk(0);
  const hevc = /hev|h265|hvc/i.test(r.codec);
  let codec = hevc ? 'hev1.1.6.L93.B0' : null;
  if (!hevc) {   // profil et niveau dans le SPS (NAL 7)
    for (let i = 0; i + 4 < first.length; i++) if (first[i] === 0 && first[i + 1] === 0 && first[i + 2] === 1 && (first[i + 3] & 31) === 7) { codec = 'avc1.' + [first[i + 4], first[i + 5], first[i + 6]].map(v => v.toString(16).padStart(2, '0')).join(''); break; }
    codec = codec || 'avc1.42E01E';
  }
  let i = 0; const us = 1e6 / (r.fps || 25);
  const isKey = (b) => { for (let k = 0; k + 4 < Math.min(b.length, 4096); k++) if (b[k] === 0 && b[k + 1] === 0 && b[k + 2] === 1) { const t = hevc ? (b[k + 3] >> 1) & 63 : b[k + 3] & 31; if (hevc ? (t >= 16 && t <= 21) : t === 5) return true; } return false; };
  const end = fs.statSync(file).mtime;
  return {
    config: { codec, codedWidth: r.w, codedHeight: r.h }, total: r.count, created: new Date(end.getTime() - r.count * us / 1000), fps: r.fps,
    async next(n) { const out = []; while (out.length < n && i < r.count) { const d = r.chunk(i); out.push({ key: i === 0 || isKey(d), ts: Math.round(i * us), dur: Math.round(us), data: new Uint8Array(d) }); i++; } return out; },
    close: () => r.close()
  };
}

/* conversion complète → SER ; onProgress(d, t) ; isCancelled() */
async function convertToSer(file, out, { onProgress = () => {}, isCancelled = () => false, log = () => {} } = {}) {
  const ext = path.extname(file).toLowerCase();
  const src = ext === '.avi' ? await openAviCompressed(file) : await openMp4(file, { isCancelled });
  const win = await decoderWindow();
  const wc = win.webContents;
  let writer = null, frames = 0, failure = null, waiting = null, outstanding = 0;
  const jobId = Date.now() + Math.random();
  const onFrame = (e, m) => {
    if (m.job !== jobId) return;
    try {
      if (!writer) { writer = new SerWriter(out, m.w, m.h, { mono: isGrayRGBA(m.data), instrument: 'AstroForge (' + path.basename(file).slice(0, 24) + ')' }); log(`Vidéo ${src.config.codec} ${m.w}×${m.h}${writer.mono ? ' (niveaux de gris)' : ''}, ${src.total} images`); }
      writer.addRGBA(m.data, new Date(src.created.getTime() + m.ts / 1000));
      frames++; if (frames % 5 === 0 || frames === src.total) onProgress(frames, src.total);
    } catch (err) { failure = err; }
  };
  const onState = (e, m) => { if (m.job !== jobId) return; if (m.error) failure = new Error(m.error); outstanding = m.queue; if (waiting) { const w = waiting; waiting = null; w(); } };
  ipcMain.on('dec:frame', onFrame); ipcMain.on('dec:state', onState);
  const waitState = () => new Promise((res) => { waiting = res; setTimeout(() => { if (waiting === res) { waiting = null; res(); } }, 2000); });
  try {
    const support = await wc.executeJavaScript(`window.dec.supported(${JSON.stringify({ codec: src.config.codec, codedWidth: src.config.codedWidth, codedHeight: src.config.codedHeight })})`);
    if (!support) throw new Error(`le décodeur vidéo d'Electron ne prend pas en charge le codec « ${src.config.codec} »`);
    wc.send('dec:start', { job: jobId, config: src.config });
    for (;;) {
      if (isCancelled()) throw new Error('annulé');
      if (failure) throw failure;
      const batch = await src.next(30);
      if (!batch.length) break;
      wc.send('dec:samples', { job: jobId, samples: batch });
      outstanding += batch.length;
      while (outstanding > 90 && !failure && !isCancelled()) await waitState();
    }
    wc.send('dec:end', { job: jobId });
    const t0 = Date.now();
    while (!failure && !isCancelled()) {
      const done = await new Promise((res) => { const h = (e, m) => { if (m.job === jobId && m.done) { ipcMain.removeListener('dec:state', h); res(true); } }; ipcMain.on('dec:state', h); setTimeout(() => { ipcMain.removeListener('dec:state', h); res(false); }, 3000); });
      if (done) break;
      if (Date.now() - t0 > 120000) throw new Error('décodage vidéo : délai dépassé');
    }
    if (failure) throw failure;
    if (isCancelled()) throw new Error('annulé');
    if (!writer || !frames) throw new Error('aucune image décodée');
    writer.close();
    onProgress(frames, frames);
    return { path: out, frames };
  } catch (err) {
    try { writer && writer.close(); fs.rmSync(out, { force: true }); } catch (e) { /* ignoré */ }
    try { wc.send('dec:abort', { job: jobId }); } catch (e) { /* ignoré */ }
    throw err;
  } finally {
    ipcMain.removeListener('dec:frame', onFrame); ipcMain.removeListener('dec:state', onState);
    src.close();
  }
}

/* le décodeur H.264 est-il disponible ? (auto-test) */
async function probe() {
  const win = await decoderWindow();
  return win.webContents.executeJavaScript(`window.dec.probe()`);
}

module.exports = { convertToSer, probe, closeDecoder, decoderWindow };
