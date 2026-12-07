'use strict';
/* Fichiers RAW d'appareils photo (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF…) décodés par LibRaw (WebAssembly,
   dans le processus du moteur : aucun programme externe).
   - capteurs à matrice de Bayer : données brutes du capteur (zone visible), non dématricées, non corrigées,
     ramenées à 0..1 par la dynamique du capteur ; motif Bayer dans meta.bayer → calibration puis dématriçage ;
   - autres capteurs (X-Trans, sRAW, Foveon, DNG linéaires) : image RVB linéaire 16 bits produite par LibRaw. */
const fs = require('fs');
const path = require('path');
const Img = require('./image');

const EXT_RAW = ['.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.dng', '.raf', '.orf', '.rw2', '.rwl', '.pef', '.srw',
  '.3fr', '.erf', '.kdc', '.dcr', '.mrw', '.mef', '.mos', '.iiq', '.x3f', '.raw'];
const isRaw = (p) => EXT_RAW.includes(path.extname(p).toLowerCase());

let mod = null, lib = null, initP = null;
function init() {
  if (initP) return initP;
  initP = (async () => {
    const dir = path.join(__dirname, '..', 'vendor', 'libraw');
    // version Android : module fourni par le worker (globalThis.__AF_LIBRAW) ; version Windows : fichiers du dossier vendor
    const Factory = globalThis.__AF_LIBRAW || require(path.join(dir, 'libraw.js'));
    mod = await Factory({ wasmBinary: fs.readFileSync(path.join(dir, 'libraw.wasm')), print: () => {}, printErr: () => {} });
    lib = new mod.LibRaw();
    return true;
  })();
  initP.catch(() => { initP = null; });     // nouvel essai possible (fichiers pas encore disponibles)
  return initP;
}
const ready = () => !!lib;

/* couleur du photosite (row, col) selon le masque « filters » de dcraw/LibRaw et la description des couleurs */
function fc(filters, row, col) { return (filters >>> ((((row << 1) & 14) | (col & 1)) << 1)) & 3; }
function patternOf(md) {
  const f = md.filters >>> 0, cdesc = md.cdesc || 'RGBG';
  if (!f || f < 1000) return null;            // pas de Bayer (sRAW, X-Trans = 9, Foveon = 0…)
  let s = '';
  for (const [r, c] of [[0, 0], [0, 1], [1, 0], [1, 1]]) { const ch = cdesc[fc(f, r, c)] || 'G'; s += ch === 'R' || ch === 'B' ? ch : 'G'; }
  return ['RGGB', 'BGGR', 'GRBG', 'GBRG'].includes(s) ? s : null;
}
function isoDate(ts) {
  // LibRaw donne l'heure de l'appareil (souvent l'heure locale) en secondes
  const d = ts instanceof Date ? ts : new Date((ts || 0) * 1000);
  return isFinite(d.getTime()) && d.getTime() > 0 ? d.toISOString().replace('Z', '') : null;
}
function headerOf(md, bayer) {
  const cd = md.color_data || {}, h = {};
  if (md.shutter) { h.EXPTIME = +md.shutter.toPrecision(6); h.EXPOSURE = h.EXPTIME; }
  if (md.iso_speed) { h.ISOSPEED = Math.round(md.iso_speed); h.GAIN = h.ISOSPEED; }
  const date = isoDate(md.timestamp); if (date) h['DATE-OBS'] = date;
  const inst = [md.camera_make, md.camera_model].filter(Boolean).join(' ').trim(); if (inst) h.INSTRUME = inst;
  if (md.focal_len) h.FOCALLEN = +md.focal_len.toFixed(1);
  if (md.aperture) h.FNUMBER = +md.aperture.toFixed(1);
  if (bayer) h.BAYERPAT = bayer;
  if (cd.maximum) h.WHITELVL = cd.maximum;
  const blk = (md.canon && md.canon.AverageBlackLevel) || cd.black || 0;
  if (blk) h.BLKLEVEL = blk;
  if (cd.raw_bps) h.RAWBPS = cd.raw_bps;
  h.CREATOR_RAW = 'LibRaw';
  return h;
}

function openBuf(buf, settings = {}, name = '') {
  if (!lib) throw new Error('décodeur RAW non initialisé');
  try { lib.open(buf instanceof Uint8Array ? buf : new Uint8Array(buf), settings); }
  catch (e) { throw new Error(`RAW non pris en charge par LibRaw ou fichier endommagé${name ? ' (' + name + ')' : ''}${e && e.message ? ' : ' + e.message : ''}`); }
}

/* lecture complète */
async function read(p) {
  await init();
  const buf = new Uint8Array(fs.readFileSync(p));
  openBuf(buf, {}, path.basename(p));
  let md = lib.metadata(true);
  const bayer = patternOf(md);
  if (bayer) {
    let raw; try { raw = lib.rawImageData(); } catch (e) { raw = null; }
    if (!raw || !raw.data) throw new Error('RAW illisible : ' + path.basename(p));
    md = lib.metadata(true);                       // niveaux connus après décompression
    const { raw_width: RW, top_margin: T, left_margin: L } = raw, W = raw.width, H = raw.height, src = raw.data;
    const bps = (md.color_data && md.color_data.raw_bps) || 0;
    let max = bps >= 8 && bps <= 16 ? (2 ** bps - 1) : ((md.color_data && md.color_data.maximum) || 65535);
    // quelques boîtiers annoncent moins de bits qu'ils n'en écrivent
    let m = 0; for (let i = 0; i < src.length; i += 97) if (src[i] > m) m = src[i];
    if (m > max) max = m > 16383 ? 65535 : m > 4095 ? 16383 : 4095;
    const img = Img.create(W, H, 1), a = img.ch[0], k = 1 / max;
    for (let y = 0; y < H; y++) { const o = (y + T) * RW + L, q = y * W; for (let x = 0; x < W; x++) a[q + x] = src[o + x] * k; }
    img.meta = { header: headerOf(md, bayer), bayer, flipped: false, source: 'raw', camera: md.camera_model };
    return img;
  }
  // capteurs non Bayer : image RVB linéaire (balance des blancs de l'appareil, pas de gamma ni d'éclaircissement auto)
  openBuf(buf, { outputBps: 16, gamm: [1, 1], noAutoBright: true, useCameraWb: true, outputColor: 1, userQual: 3 });
  let im; try { im = lib.imageData(); } catch (e) { im = null; }
  if (!im || !im.data) throw new Error('RAW illisible : ' + path.basename(p));
  const W = im.width, H = im.height, C = im.colors || 3, d = im.data, sc = 1 / (im.bits === 8 ? 255 : 65535);
  const img = Img.create(W, H, C === 1 ? 1 : 3);
  for (let i = 0, n = W * H; i < n; i++) for (let c = 0; c < img.c; c++) img.ch[c][i] = d[i * C + c] * sc;
  img.meta = { header: headerOf(md, null), bayer: null, flipped: false, source: 'raw', camera: md.camera_model };
  return img;
}

/* en-tête seul (tri de session) : nécessite init() déjà faite */
function readHeader(p) {
  if (!lib) return {};
  try {
    const fd = fs.openSync(p, 'r'), st = fs.fstatSync(fd), buf = Buffer.alloc(st.size); fs.readSync(fd, buf, 0, st.size, 0); fs.closeSync(fd);
    openBuf(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), {});
    const md = lib.metadata(true);
    return headerOf(md, patternOf(md));
  } catch (e) { return {}; }
}

/* petit DNG non compressé (matrice de Bayer 16 bits) : sert aux tests et à l'auto-test, sans fichier d'exemple livré */
function writeTestDng(file, w, h, values, pattern = 'RGGB', { exposure = 30, iso = 800 } = {}) {
  const cfa = { RGGB: [0, 1, 1, 2], BGGR: [2, 1, 1, 0], GRBG: [1, 0, 2, 1], GBRG: [1, 2, 0, 1] }[pattern];
  const tags = [], extra = [];
  const T = (tag, type, count, val) => tags.push({ tag, type, count, val });
  const ascii = (s) => Buffer.from(s + '\0', 'latin1');
  const make = ascii('AstroForge'), model = ascii('Test'), ucm = ascii('AstroForge Test');
  const data = Buffer.alloc(w * h * 2); for (let i = 0; i < w * h; i++) data.writeUInt16LE(Math.max(0, Math.min(65535, Math.round(values[i]))), i * 2);
  const exif = [];
  T(254, 4, 1, 0); T(256, 4, 1, w); T(257, 4, 1, h); T(258, 3, 1, 16); T(259, 3, 1, 1); T(262, 3, 1, 32803);
  T(271, 2, make.length, make); T(272, 2, model.length, model); T(273, 4, 1, 'DATA'); T(274, 3, 1, 1); T(277, 3, 1, 1);
  T(278, 4, 1, h); T(279, 4, 1, data.length); T(284, 3, 1, 1);
  T(33421, 3, 2, [2, 2]); T(33422, 1, 4, Buffer.from(cfa));
  T(33434, 5, 1, [Math.round(exposure * 1000), 1000]); T(34855, 3, 1, iso);
  T(50706, 1, 4, Buffer.from([1, 4, 0, 0])); T(50708, 2, ucm.length, ucm);
  T(50717, 4, 1, 65535);
  T(50721, 10, 9, [1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1]);
  void exif; void extra;
  const sz = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 };
  const n = tags.length, ifdSize = 2 + n * 12 + 4;
  let off = 8 + ifdSize; const blobs = [];
  const ent = Buffer.alloc(ifdSize); ent.writeUInt16LE(n, 0);
  tags.forEach((t, i) => {
    const o = 2 + i * 12; ent.writeUInt16LE(t.tag, o); ent.writeUInt16LE(t.type, o + 2); ent.writeUInt32LE(t.count, o + 4);
    let b;
    if (Buffer.isBuffer(t.val)) b = t.val;
    else if (t.val === 'DATA') b = null;
    else {
      const vals = Array.isArray(t.val) ? t.val : [t.val]; b = Buffer.alloc(sz[t.type] * t.count);
      if (t.type === 3) vals.forEach((v, k) => b.writeUInt16LE(v, k * 2));
      else if (t.type === 4) vals.forEach((v, k) => b.writeUInt32LE(v, k * 4));
      else if (t.type === 5) vals.forEach((v, k) => b.writeUInt32LE(v, k * 4));
      else if (t.type === 10) vals.forEach((v, k) => b.writeInt32LE(v, k * 4));
    }
    if (b === null) { t.dataEntry = o + 8; return; }
    if (b.length <= 4) b.copy(ent, o + 8);
    else { ent.writeUInt32LE(off, o + 8); blobs.push(b); off += b.length + (b.length & 1); if (b.length & 1) blobs.push(Buffer.alloc(1)); }
  });
  const dataOff = off; tags.forEach((t) => { if (t.dataEntry) ent.writeUInt32LE(dataOff, t.dataEntry); });
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  fs.writeFileSync(file, Buffer.concat([head, ent, ...blobs, data]));
  return file;
}

module.exports = { writeTestDng, init, ready, read, readHeader, isRaw, patternOf, fc, EXT_RAW };
