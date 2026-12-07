'use strict';
/* Démultiplexage des vidéos compressées (MP4/MOV par mp4box.js, AVI H.264/H.265 par le lecteur AVI d'AstroForge) :
   fournit la configuration du décodeur WebCodecs et les échantillons compressés. Commun aux versions Windows et Android. */
const fs = require('fs');
let MP4Box = null;
const mp4box = () => MP4Box || (MP4Box = require('../vendor/mp4box/mp4box.all.cjs'));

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
  const { AviReader } = require('./avi');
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


module.exports = { openMp4, openAviCompressed, description };
