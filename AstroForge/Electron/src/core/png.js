'use strict';
/* PNG : lecture 8/16 bits (gris, gris+alpha, RVB, RVBA, palette ; sans entrelacement Adam7) et écriture 8/16 bits. */
const zlib = require('zlib');
const Img = require('./image');

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function read(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('fichier PNG invalide');
  let p = 8, w, h, depth, ctype, interlace, palette = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ctype = d[9]; interlace = d[12]; }
    else if (type === 'PLTE') palette = d;
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (interlace) throw new Error('PNG entrelacé non pris en charge');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  const bpp = Math.max(1, (chans * depth) >> 3), stride = Math.ceil(w * chans * depth / 8);
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride, prev = y ? px.subarray(o - stride, o) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[o + x] = v & 255;
    }
  }
  const isColor = ctype === 2 || ctype === 6 || ctype === 3;
  const img = Img.create(w, h, isColor ? 3 : 1), max = (1 << depth) - 1;
  const sample = (y, idx) => {
    if (depth === 16) return px.readUInt16BE(y * stride + idx * 2);
    if (depth === 8) return px[y * stride + idx];
    const bitOff = idx * depth, byte = px[y * stride + (bitOff >> 3)];
    return (byte >> (8 - depth - (bitOff & 7))) & max;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (ctype === 3) { const k = sample(y, x); img.ch[0][i] = palette[k * 3] / 255; img.ch[1][i] = palette[k * 3 + 1] / 255; img.ch[2][i] = palette[k * 3 + 2] / 255; }
    else if (isColor) for (let s = 0; s < 3; s++) img.ch[s][i] = sample(y, x * chans + s) / max;
    else img.ch[0][i] = sample(y, x * chans) / max;
  }
  img.meta = { source: 'png', header: {} };
  return Img.isGray(img) && img.c === 3 ? Img.toMono(img) : img;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function write(img, bits = 16) {
  const { w, h, c } = img, bytes = bits / 8, stride = w * c * bytes;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) for (let s = 0; s < c; s++) {
      const v = Math.min(1, Math.max(0, img.ch[s][y * w + x] || 0)), o = y * (stride + 1) + 1 + (x * c + s) * bytes;
      if (bits === 16) raw.writeUInt16BE(Math.round(v * 65535), o); else raw[o] = Math.round(v * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = bits; ihdr[9] = c === 3 ? 2 : 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
/* PNG 8 bits RVBA (aperçus, GIF intermédiaires) */
function writeRGBA8(rgba, w, h) {
  const stride = w * 4, raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { read, write, writeRGBA8, crc32 };
