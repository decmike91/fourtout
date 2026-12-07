'use strict';
/* Conversion des vidéos compressées (MP4, MOV, M4V ; AVI H.264/H.265) en SER 8 bits, sans programme externe :
   démultiplexage en JavaScript (mp4box.js, ou lecteur AVI d'AstroForge) dans le processus principal, décodage par
   le décodeur vidéo de Chromium (WebCodecs) dans une fenêtre cachée, écriture SER au fil de l'eau. */
const fs = require('fs');
const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');
const { SerWriter, isGrayRGBA } = require('../core/ser');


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

const { openMp4, openAviCompressed } = require('../core/videodemux');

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
