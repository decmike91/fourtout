'use strict';
/* Décodage vidéo par WebCodecs (fenêtre cachée) : échantillons compressés → images RVBA renvoyées au processus principal */
let job = null, decoder = null, canvas = null, ctx = null, errored = null;
function report(extra = {}) { if (job != null) window.bridge.state(Object.assign({ job, queue: decoder ? decoder.decodeQueueSize + pendingOut : 0 }, extra)); }
let pendingOut = 0;
function output(frame) {
  pendingOut++;
  try {
    const w = frame.displayWidth, h = frame.displayHeight;
    if (!canvas || canvas.width !== w || canvas.height !== h) { canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
    ctx.drawImage(frame, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    window.bridge.frame({ job, w, h, ts: frame.timestamp, data: new Uint8Array(data.buffer) });
  } finally { frame.close(); pendingOut--; }
  report();
}
window.bridge.on('dec:start', (m) => {
  job = m.job; errored = null;
  if (decoder && decoder.state !== 'closed') try { decoder.close(); } catch (e) { /* ignoré */ }
  decoder = new VideoDecoder({ output, error: (e) => { errored = e.message; report({ error: 'décodage : ' + e.message }); } });
  const cfg = { codec: m.config.codec, codedWidth: m.config.codedWidth, codedHeight: m.config.codedHeight, optimizeForLatency: false };
  if (m.config.description) cfg.description = m.config.description;
  try { decoder.configure(cfg); } catch (e) { report({ error: 'configuration du décodeur : ' + e.message }); }
});
window.bridge.on('dec:samples', (m) => {
  if (m.job !== job || !decoder || decoder.state !== 'configured') return;
  for (const s of m.samples) {
    try { decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: s.ts, duration: s.dur, data: s.data })); }
    catch (e) { report({ error: 'échantillon : ' + e.message }); return; }
  }
  report();
});
window.bridge.on('dec:end', async (m) => {
  if (m.job !== job || !decoder) return;
  try { await decoder.flush(); } catch (e) { if (!errored) report({ error: 'fin du décodage : ' + e.message }); }
  report({ done: true });
});
window.bridge.on('dec:abort', () => { try { decoder && decoder.close(); } catch (e) { /* ignoré */ } decoder = null; job = null; });
window.dec = {
  supported: async (cfg) => { try { if (typeof VideoDecoder === 'undefined') return false; const r = await VideoDecoder.isConfigSupported(cfg); return !!r.supported; } catch (e) { return false; } },
  probe: async () => {
    const out = {};
    for (const [k, c] of [['H.264', 'avc1.64002A'], ['H.265', 'hev1.1.6.L93.B0'], ['VP9', 'vp09.00.10.08'], ['AV1', 'av01.0.04M.08']]) out[k] = await window.dec.supported({ codec: c, codedWidth: 1920, codedHeight: 1080 });
    return out;
  }
};
