'use strict';
/* Lecture / écriture des images selon l'extension. JPEG, BMP, WebP, GIF : décodés et encodés par Electron
   (nativeImage, processus principal) au moyen des fonctions externes fournies par le moteur. */
const fs = require('fs');
const path = require('path');
const Img = require('./image');
const Fits = require('./fits');
const Xisf = require('./xisf');
const Tiff = require('./tiff');
const Png = require('./png');
const Raw = require('./raw');

const EXT_IMAGES = ['.fits', '.fit', '.fts', '.xisf', '.tif', '.tiff', '.png', '.jpg', '.jpeg', '.bmp', '.webp', ...Raw.EXT_RAW];
const EXT_FITS = ['.fits', '.fit', '.fts'];
const EXT_NATIVE = ['.jpg', '.jpeg', '.bmp', '.webp', '.gif'];
const EXT_VIDEO = ['.ser', '.avi', '.mp4', '.mov', '.m4v', '.mkv', '.webm'];

let external = { decode: null, encode: null };
function setExternal(fns) { external = Object.assign(external, fns); }

function ext(p) { return path.extname(p).toLowerCase(); }
function isImage(p) { return EXT_IMAGES.includes(ext(p)); }

async function load(p) {
  const e = ext(p);
  let img;
  if (EXT_FITS.includes(e)) img = Fits.read(fs.readFileSync(p));
  else if (e === '.xisf') img = Xisf.read(fs.readFileSync(p));
  else if (e === '.tif' || e === '.tiff') img = Tiff.read(fs.readFileSync(p));
  else if (e === '.png') img = Png.read(fs.readFileSync(p));
  else if (Raw.isRaw(p)) img = await Raw.read(p);
  else if (EXT_NATIVE.includes(e)) {
    if (!external.decode) throw new Error('format ' + e + ' : décodeur indisponible');
    const { rgba, w, h } = await external.decode(p);
    img = Img.fromRGBA8(rgba, w, h, { bgra: true });
    img.meta = { source: e.slice(1), header: {} };
  } else throw new Error('format non pris en charge : ' + (e || path.basename(p)));
  img.meta = Object.assign({ header: {} }, img.meta, { path: p, name: path.basename(p) });
  return img;
}

/* format : 'fits' | 'xisf' | 'tiff16' | 'tiff32' | 'png8' | 'png16' | 'jpeg' (déduit de l'extension par défaut) */
function formatFor(p, fmt) {
  if (fmt) return fmt;
  const e = ext(p);
  if (EXT_FITS.includes(e)) return 'fits';
  if (e === '.xisf') return 'xisf';
  if (e === '.tif' || e === '.tiff') return 'tiff16';
  if (e === '.png') return 'png16';
  if (e === '.jpg' || e === '.jpeg') return 'jpeg';
  throw new Error('extension non prise en charge pour l\'enregistrement : ' + e);
}
async function save(p, img, { format, header } = {}) {
  const f = formatFor(p, format);
  const hdr = Object.assign({}, header || (img.meta && img.meta.header) || {});
  let buf;
  if (f === 'fits') buf = Fits.write(img, hdr);
  else if (f === 'xisf') buf = Xisf.write(img, hdr);
  else if (f === 'tiff16') buf = Tiff.write(img, 16);
  else if (f === 'tiff32') buf = Tiff.write(img, 32);
  else if (f === 'png8') buf = Png.write(img, 8);
  else if (f === 'png16') buf = Png.write(img, 16);
  else if (f === 'jpeg') {
    if (!external.encode) throw new Error('JPEG : encodeur indisponible');
    buf = await external.encode(Img.toRGBA8(Img.toColor(img)), img.w, img.h, 'jpeg');
  } else throw new Error('format inconnu : ' + f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, p);
  return p;
}

/* en-tête FITS/XISF sans lire les pixels (tri de session, analyse) */
function readHeader(p) {
  const e = ext(p);
  try {
    if (EXT_FITS.includes(e)) {
      const fd = fs.openSync(p, 'r'), b = Buffer.alloc(2880 * 12), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
      return Fits.parseHeader(b.subarray(0, n), 0).kv;
    }
    if (e === '.xisf') {
      const fd = fs.openSync(p, 'r'), b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0);
      const len = b.readUInt32LE(8), x = Buffer.alloc(len); fs.readSync(fd, x, 0, len, 16); fs.closeSync(fd);
      const xml = x.toString('utf8'), out = {}, re = /<FITSKeyword\b[^>]*name="([^"]*)"[^>]*value="([^"]*)"/g; let m;
      while ((m = re.exec(xml))) { let v = m[2].trim(); if (/^'.*'$/.test(v)) v = v.slice(1, -1).trim(); else if (v !== '' && !isNaN(Number(v))) v = Number(v); if (!(m[1] in out)) out[m[1]] = v; }
      return out;
    }
    if (Raw.isRaw(p)) return Raw.readHeader(p);
  } catch (err) { /* fichier illisible : en-tête vide */ }
  return {};
}

function listImages(dir, recursive = false) {
  const out = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    let st; try { st = fs.statSync(p); } catch (e) { continue; }
    if (st.isDirectory()) { if (recursive) out.push(...listImages(p, true)); }
    else if (isImage(p)) out.push(p);
  }
  return out.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
}

module.exports = { Raw, load, save, readHeader, listImages, isImage, setExternal, formatFor, EXT_IMAGES, EXT_VIDEO, EXT_NATIVE };
