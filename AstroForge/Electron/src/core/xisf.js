'use strict';
/* XISF 1.0 monolithique : lecture (UInt8/16/32, Float32/64, planaire ou entrelacé, compression zlib
   avec ou sans brassage d'octets, mots-clés FITS) ; écriture Float32 planaire avec mots-clés FITS. */
const zlib = require('zlib');
const Img = require('./image');

const SIG = 'XISF0100';

function attr(tag, name) { const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag); return m ? m[1] : null; }
function unescapeXml(s) { return s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
function escapeXml(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function unshuffle(buf, size) {
  if (size <= 1) return buf;
  const n = Math.floor(buf.length / size), out = Buffer.alloc(buf.length);
  for (let b = 0; b < size; b++) for (let i = 0; i < n; i++) out[i * size + b] = buf[b * n + i];
  buf.copy(out, n * size, n * size);
  return out;
}
function shuffle(buf, size) {
  const n = Math.floor(buf.length / size), out = Buffer.alloc(buf.length);
  for (let b = 0; b < size; b++) for (let i = 0; i < n; i++) out[b * n + i] = buf[i * size + b];
  return out;
}

function read(buf) {
  if (buf.toString('latin1', 0, 8) !== SIG) throw new Error('fichier XISF invalide');
  const hlen = buf.readUInt32LE(8);
  const xml = buf.toString('utf8', 16, 16 + hlen);
  const m = /<Image\b[^>]*>/.exec(xml);
  if (!m) throw new Error('aucune image dans ce fichier XISF');
  const tag = m[0];
  const geom = (attr(tag, 'geometry') || '').split(':').map(Number);
  const [w, h] = geom, planes = geom[2] || 1;
  const fmt = attr(tag, 'sampleFormat') || 'UInt16';
  const loc = (attr(tag, 'location') || '').split(':');
  if (loc[0] !== 'attachment') throw new Error('XISF : seules les données en pièce jointe sont prises en charge');
  const pos = Number(loc[1]), size = Number(loc[2]);
  let data = buf.subarray(pos, pos + size);
  const comp = attr(tag, 'compression');
  if (comp) {
    const [codec, usize, item] = comp.split(':');
    const base = codec.replace('+sh', '');
    if (base === 'zlib') data = zlib.inflateSync(data);
    else if (base === 'zstd' && zlib.zstdDecompressSync) data = zlib.zstdDecompressSync(data);
    else throw new Error(`XISF : compression « ${codec} » non prise en charge (enregistrez sans compression ou en zlib)`);
    if (codec.endsWith('+sh')) data = unshuffle(data, Number(item) || 1);
    if (Number(usize) && data.length !== Number(usize)) throw new Error('XISF : taille décompressée incorrecte');
  }
  const layout = attr(tag, 'pixelStorage') || 'Planar';
  const bytes = { UInt8: 1, UInt16: 2, UInt32: 4, Float32: 4, Float64: 8 }[fmt];
  if (!bytes) throw new Error('XISF : format ' + fmt + ' non pris en charge');
  const n = w * h, c = planes >= 3 ? 3 : 1, img = Img.create(w, h, c);
  const dv = new DataView(data.buffer, data.byteOffset, data.length);
  const bounds = (attr(tag, 'bounds') || '0:1').split(':').map(Number);
  const rd = { UInt8: o => dv.getUint8(o) / 255, UInt16: o => dv.getUint16(o, true) / 65535, UInt32: o => dv.getUint32(o, true) / 4294967295,
    Float32: o => dv.getFloat32(o, true), Float64: o => dv.getFloat64(o, true) }[fmt];
  for (let k = 0; k < c; k++) {
    const a = img.ch[k];
    for (let i = 0; i < n; i++) a[i] = rd(layout === 'Normal' ? (i * planes + k) * bytes : (k * n + i) * bytes);
  }
  if (fmt.startsWith('Float') && (bounds[0] !== 0 || bounds[1] !== 1)) {
    const lo = bounds[0], sc = 1 / (bounds[1] - bounds[0]);
    for (const a of img.ch) for (let i = 0; i < n; i++) a[i] = (a[i] - lo) * sc;
  }
  const header = {}, cards = [];
  const re = /<FITSKeyword\b[^>]*\/?>/g; let mm;
  while ((mm = re.exec(xml))) {
    const name = attr(mm[0], 'name'); let v = unescapeXml(attr(mm[0], 'value') || '').trim();
    if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'").trim();
    else if (v === 'T') v = true; else if (v === 'F') v = false;
    else if (v !== '' && !isNaN(Number(v))) v = Number(v);
    if (name && !(name in header)) header[name] = v;
    cards.push({ key: name, value: v, comment: unescapeXml(attr(mm[0], 'comment') || '') });
  }
  const cfa = /<ColorFilterArray\b[^>]*pattern="([A-Z]+)"/.exec(xml);
  const Fits = require('./fits');
  img.meta = { header, cards, bayer: (cfa && /^(RGGB|BGGR|GRBG|GBRG)$/.test(cfa[1])) ? cfa[1] : Fits.bayerOf(header), source: 'xisf' };
  return img;
}

function fitsValue(v) {
  if (typeof v === 'boolean') return v ? 'T' : 'F';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v).toUpperCase();
  return "'" + String(v).replace(/'/g, "''") + "'";
}
const SKIP = new Set(['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'NAXIS3', 'EXTEND', 'BZERO', 'BSCALE', 'BAYERPAT']);
function write(img, header = {}) {
  const n = img.w * img.h, data = Buffer.alloc(n * 4 * img.c);
  for (let k = 0; k < img.c; k++) { const a = img.ch[k]; for (let i = 0; i < n; i++) data.writeFloatLE(Math.min(1, Math.max(0, a[i] || 0)), (k * n + i) * 4); }
  const kw = Object.entries(header).filter(([k, v]) => v != null && v !== '' && !SKIP.has(k.toUpperCase()))
    .map(([k, v]) => `<FITSKeyword name="${escapeXml(k.toUpperCase().slice(0, 8))}" value="${escapeXml(fitsValue(v))}" comment=""/>`).join('');
  const now = new Date().toISOString().slice(0, 19) + 'Z';
  const make = (off) => `<?xml version="1.0" encoding="UTF-8"?><xisf version="1.0" xmlns="http://www.pixinsight.com/xisf"><Image geometry="${img.w}:${img.h}:${img.c}" sampleFormat="Float32" bounds="0:1" colorSpace="${img.c === 3 ? 'RGB' : 'Gray'}" location="attachment:${off}:${data.length}">${kw}</Image><Metadata><Property id="XISF:CreationTime" type="String" value="${now}"/><Property id="XISF:CreatorApplication" type="String" value="AstroForge"/></Metadata></xisf>`;
  let off = 4096, xml = make(off);
  while (16 + Buffer.byteLength(xml) > off) { off += 4096; xml = make(off); }
  const head = Buffer.alloc(off);
  head.write(SIG, 0, 'latin1'); head.writeUInt32LE(Buffer.byteLength(xml), 8); head.write(xml, 16, 'utf8');
  return Buffer.concat([head, data]);
}

module.exports = { read, write, shuffle, unshuffle };
