'use strict';
/* Vidéos AVI (SharpCap, FireCapture, Genika, ASICap, IC Capture…) : RIFF « AVI » et extensions OpenDML (> 1 Go).
   Formats lus directement : non compressé (8 bits gris ou palette, 16 bits gris, 24 / 32 bits BVR), Y800/GREY/Y8,
   Y16, Bayer 8 bits (BY8, BA81, RGGB…), YUY2/YUYV/UYVY/I420/YV12/NV12, et MJPEG (décodeur JPEG en JavaScript).
   Les AVI H.264/H.265 passent par le décodeur vidéo d'Electron (comme les MP4). */
const fs = require('fs');
const Img = require('./image');

const FOURCC_BAYER = { 'BY8 ': null, 'BA81': 'BGGR', 'GBRG': 'GBRG', 'GRBG': 'GRBG', 'RGGB': 'RGGB', 'BGGR': 'BGGR', 'GB8 ': 'GBRG', 'GR8 ': 'GRBG', 'RG8 ': 'RGGB', 'BG8 ': 'BGGR' };
const COMPRESSED = ['H264', 'h264', 'X264', 'x264', 'AVC1', 'avc1', 'HEVC', 'hevc', 'H265', 'h265', 'HVC1', 'hvc1'];

function fourcc(b, o) { return b.toString('latin1', o, o + 4); }

class AviReader {
  constructor(path) {
    this.path = path;
    this.fd = fs.openSync(path, 'r');
    this.size = fs.fstatSync(this.fd).size;
    this.frames = []; this.palette = null; this.fps = 0;
    this._scan();
    if (!this.bih) throw new Error('AVI : flux vidéo introuvable');
    const { w, h, bits, comp } = this.bih;
    this.w = w; this.h = h;
    const c = comp;
    if (COMPRESSED.includes(c)) { this.codec = c; this.compressed = true; return; }
    if (c === 'MJPG' || c === 'mjpg' || c === 'AVRn' || c === 'MJPA') this.kind = 'mjpeg';
    else if (c === '\0\0\0\0' || c === 'DIB ' || c === 'RGB ' || c === 'raw ') this.kind = bits === 8 ? 'pal8' : bits === 16 ? 'gray16' : bits === 24 ? 'bgr24' : bits === 32 ? 'bgr32' : null;
    else if (c === 'Y800' || c === 'Y8  ' || c === 'GREY' || c === 'Y8 ') this.kind = 'gray8';
    else if (c === 'Y16 ' || c === 'Y16') this.kind = 'gray16le';
    else if (c in FOURCC_BAYER) { this.kind = 'gray8'; this.fourccBayer = FOURCC_BAYER[c]; }
    else if (c === 'YUY2' || c === 'YUYV') this.kind = 'yuy2';
    else if (c === 'UYVY') this.kind = 'uyvy';
    else if (c === 'I420' || c === 'IYUV') this.kind = 'i420';
    else if (c === 'YV12') this.kind = 'yv12';
    else if (c === 'NV12') this.kind = 'nv12';
    if (!this.kind) throw new Error(`AVI : format « ${c.replace(/\0/g, '·')} » (${bits} bits) non pris en charge`);
    this.topDown = this.bih.rawH < 0 || !['pal8', 'gray16', 'bgr24', 'bgr32'].includes(this.kind);
    // palette 8 bits : grise ?
    this.grayPalette = !this.palette || this.palette.every((p, i) => p[0] === p[1] && p[1] === p[2] && (Math.abs(p[0] - i) <= 1 || this.palette.length < 256));
    this.timestamps = this._times();
  }
  _read(off, len) { const b = Buffer.alloc(len); fs.readSync(this.fd, b, 0, len, off); return b; }
  /* parcours des blocs RIFF : en-têtes puis positions de toutes les images du flux 0 */
  _scan() {
    let pos = 0, firstMovi = true;
    while (pos + 12 <= this.size) {
      const h = this._read(pos, 12);
      const id = fourcc(h, 0), sz = h.readUInt32LE(4), form = fourcc(h, 8);
      if (id !== 'RIFF') break;
      if (form !== 'AVI ' && form !== 'AVIX') break;
      this._list(pos + 12, pos + 8 + sz, firstMovi);
      firstMovi = false;
      pos += 8 + sz + (sz & 1);
    }
  }
  _list(start, end, top) {
    let p = start;
    while (p + 8 <= end && p + 8 <= this.size) {
      const h = this._read(p, 12), id = fourcc(h, 0), sz = h.readUInt32LE(4);
      if (id === 'LIST') {
        const t = fourcc(h, 8);
        if (t === 'movi') this._movi(p + 12, Math.min(p + 8 + sz, this.size));
        else if (t === 'hdrl' || t === 'strl') this._list(p + 12, p + 8 + sz, top);
      } else if (id === 'avih') {
        const b = this._read(p + 8, Math.min(sz, 56)); const us = b.readUInt32LE(0); if (us) this.fps = 1e6 / us;
      } else if (id === 'strh') {
        const b = this._read(p + 8, Math.min(sz, 56)); this._curType = fourcc(b, 0);
        if (this._curType === 'vids' && !this.strh) { this.strh = true; const scale = b.readUInt32LE(20), rate = b.readUInt32LE(24); if (scale && rate) this.fps = rate / scale; this._vidStream = this._streamIdx || 0; }
        this._streamIdx = (this._streamIdx || 0) + 1;
      } else if (id === 'strf' && this._curType === 'vids' && !this.bih) {
        const b = this._read(p + 8, sz);
        const rawH = b.readInt32LE(8);
        this.bih = { w: b.readInt32LE(4), h: Math.abs(rawH), rawH, bits: b.readUInt16LE(14), comp: fourcc(b, 16), sizeImage: b.readUInt32LE(20), clrUsed: b.readUInt32LE(32) };
        const hs = b.readUInt32LE(0);
        if (this.bih.bits <= 8 && sz > hs) {
          const n = this.bih.clrUsed || 256; this.palette = [];
          for (let i = 0; i < n && hs + i * 4 + 3 < sz; i++) this.palette.push([b[hs + i * 4 + 2], b[hs + i * 4 + 1], b[hs + i * 4]]);
        }
      }
      p += 8 + sz + (sz & 1);
    }
  }
  _movi(start, end) {
    const vs = String(this._vidStream || 0).padStart(2, '0');
    let p = start;
    while (p + 8 <= end) {
      const h = this._read(p, 12), id = fourcc(h, 0), sz = h.readUInt32LE(4);
      if (id === 'LIST' && fourcc(h, 8) === 'rec ') { this._movi(p + 12, p + 8 + sz); }
      else if (id.slice(0, 2) === vs && (id.endsWith('db') || id.endsWith('dc')) && sz > 0) this.frames.push([p + 8, sz]);
      if (sz > this.size) break;
      p += 8 + sz + (sz & 1);
    }
  }
  _times() {
    // l'AVI ne contient pas d'horodatage : fin d'enregistrement ≈ date de modification du fichier
    if (!this.fps || !this.frames.length) return null;
    const end = fs.statSync(this.path).mtime.getTime(), n = this.frames.length;
    return this.frames.map((_, i) => new Date(end - (n - 1 - i) * 1000 / this.fps));
  }
  get count() { return this.frames.length; }
  get bayer() { return this.fourccBayer || null; }
  chunk(i) { const [o, s] = this.frames[i]; return this._read(o, s); }
  frame(i) {
    if (this.compressed) throw new Error('AVI compressé : à convertir d\'abord');
    const b = this.chunk(i), { w, h } = this, n = w * h;
    let img;
    const row = (y) => this.topDown ? y : h - 1 - y;
    switch (this.kind) {
      case 'gray8': case 'pal8': {
        const stride = (w + 3) & ~3, s = this.kind === 'gray8' && b.length < stride * h ? w : stride;
        if (this.kind === 'pal8' && !this.grayPalette) {
          img = Img.create(w, h, 3);
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = this.palette[b[row(y) * s + x]] || [0, 0, 0]; const q = y * w + x; img.ch[0][q] = p[0] / 255; img.ch[1][q] = p[1] / 255; img.ch[2][q] = p[2] / 255; }
        } else {
          img = Img.create(w, h, 1); const a = img.ch[0];
          const lut = new Float32Array(256); for (let k = 0; k < 256; k++) lut[k] = (this.kind === 'pal8' && this.palette && this.palette[k] ? this.palette[k][0] : k) / 255;
          for (let y = 0; y < h; y++) { const o = row(y) * s; for (let x = 0; x < w; x++) a[y * w + x] = lut[b[o + x]]; }
        }
        break;
      }
      case 'gray16': case 'gray16le': {
        img = Img.create(w, h, 1); const a = img.ch[0], s = ((w * 2 + 3) & ~3) <= b.length / h ? ((w * 2 + 3) & ~3) : w * 2;
        let mx = 0; for (let k = 0; k + 1 < b.length; k += 2 * 101) mx = Math.max(mx, b.readUInt16LE(k));
        const sc = 1 / (mx > 4095 ? 65535 : mx > 1023 ? 4095 : 1023);
        for (let y = 0; y < h; y++) { const o = row(y) * s; for (let x = 0; x < w; x++) a[y * w + x] = b.readUInt16LE(o + x * 2) * sc; }
        break;
      }
      case 'bgr24': case 'bgr32': {
        const bp = this.kind === 'bgr24' ? 3 : 4, s = (w * bp + 3) & ~3;
        img = Img.create(w, h, 3);
        for (let y = 0; y < h; y++) { const o = row(y) * s; for (let x = 0; x < w; x++) { const q = y * w + x, k = o + x * bp; img.ch[2][q] = b[k] / 255; img.ch[1][q] = b[k + 1] / 255; img.ch[0][q] = b[k + 2] / 255; } }
        break;
      }
      case 'yuy2': case 'uyvy': {
        img = Img.create(w, h, 3); const u8 = this.kind === 'uyvy';
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x += 2) {
          const o = (y * w + x) * 2;
          const Y0 = b[o + (u8 ? 1 : 0)], U = b[o + (u8 ? 0 : 1)], Y1 = b[o + (u8 ? 3 : 2)], V = b[o + (u8 ? 2 : 3)];
          yuv(img, y * w + x, Y0, U, V); if (x + 1 < w) yuv(img, y * w + x + 1, Y1, U, V);
        }
        break;
      }
      case 'i420': case 'yv12': case 'nv12': {
        img = Img.create(w, h, 3); const cw = w >> 1, ch = h >> 1, uo = n, vo = n + cw * ch;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const c = (y >> 1) * cw + (x >> 1);
          let U, V;
          if (this.kind === 'nv12') { U = b[n + c * 2]; V = b[n + c * 2 + 1]; }
          else if (this.kind === 'i420') { U = b[uo + c]; V = b[vo + c]; }
          else { V = b[uo + c]; U = b[vo + c]; }
          yuv(img, y * w + x, b[y * w + x], U, V);
        }
        break;
      }
      case 'mjpeg': {
        const d = decodeJpeg(b);
        img = Img.fromRGBA8(d.data, d.width, d.height, { mono: 'auto' });
        break;
      }
    }
    img.meta = { bayer: this.bayer, source: 'avi', frame: i, time: this.timestamps ? this.timestamps[i] : null };
    return img;
  }
  close() { try { fs.closeSync(this.fd); } catch (e) { /* déjà fermé */ } }
}
function yuv(img, q, Y, U, V) {
  const c = Y - 16, d = U - 128, e = V - 128;
  img.ch[0][q] = clamp01((1.164 * c + 1.596 * e) / 255);
  img.ch[1][q] = clamp01((1.164 * c - 0.392 * d - 0.813 * e) / 255);
  img.ch[2][q] = clamp01((1.164 * c + 2.017 * d) / 255);
}
const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;

/* ---------- MJPEG : tables de Huffman standard insérées si absentes (MJPEG « AVI1 ») ---------- */
let DHT = null;
function standardDHT() {
  if (DHT) return DHT;
  const t = [
    [0x00, [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    [0x01, [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    [0x10, [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], hex('01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa')],
    [0x11, [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], hex('00010203110405213106124151076171132232810814429112a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa')]
  ];
  const parts = [];
  for (const [cls, counts, vals] of t) parts.push(Buffer.from([cls, ...counts, ...vals]));
  const body = Buffer.concat(parts), seg = Buffer.alloc(4); seg[0] = 0xff; seg[1] = 0xc4; seg.writeUInt16BE(body.length + 2, 2);
  return (DHT = Buffer.concat([seg, body]));
}
function hex(s) { const a = []; for (let i = 0; i < s.length; i += 2) a.push(parseInt(s.slice(i, i + 2), 16)); return a; }
let jpegDecode = null;
function decodeJpeg(b) {
  if (!jpegDecode) jpegDecode = require('../vendor/jpeg-js/decoder.js');
  let buf = b;
  let hasDHT = false;
  for (let i = 2; i + 3 < b.length;) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1]; if (m === 0xc4) { hasDHT = true; break; } if (m === 0xda) break;
    i += 2 + b.readUInt16BE(i + 2);
  }
  if (!hasDHT) buf = Buffer.concat([b.subarray(0, 2), standardDHT(), b.subarray(2)]);
  return jpegDecode(buf, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true, maxMemoryUsageInMB: 2048 });
}

/* écriture d'un AVI non compressé (8 bits gris ou 24 bits) : tests et exports */
function writeAvi(file, frames, { fps = 30, fourccCode = null } = {}) {
  const f0 = frames[0], w = f0.w, h = f0.h, color = f0.c === 3;
  const bits = color ? 24 : 8, stride = (w * (bits / 8) + 3) & ~3, fsz = stride * h;
  const chunks = frames.map((f) => {
    const b = Buffer.alloc(8 + fsz); b.write('00db', 0, 'latin1'); b.writeUInt32LE(fsz, 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const yy = fourccCode ? y : h - 1 - y, o = 8 + yy * stride + x * (bits / 8), q = y * w + x;
      if (color) { b[o] = Math.round(clamp01(f.ch[2][q]) * 255); b[o + 1] = Math.round(clamp01(f.ch[1][q]) * 255); b[o + 2] = Math.round(clamp01(f.ch[0][q]) * 255); }
      else b[o] = Math.round(clamp01(f.ch[0][q]) * 255);
    }
    return b;
  });
  const list = (type, ...parts) => { const body = Buffer.concat(parts); const hd = Buffer.alloc(12); hd.write('LIST', 0, 'latin1'); hd.writeUInt32LE(body.length + 4, 4); hd.write(type, 8, 'latin1'); return Buffer.concat([hd, body]); };
  const ck = (id, body) => { const hd = Buffer.alloc(8); hd.write(id, 0, 'latin1'); hd.writeUInt32LE(body.length, 4); return Buffer.concat([hd, body, body.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
  const avih = Buffer.alloc(56); avih.writeUInt32LE(Math.round(1e6 / fps), 0); avih.writeUInt32LE(frames.length, 16); avih.writeUInt32LE(1, 24); avih.writeUInt32LE(w, 32); avih.writeUInt32LE(h, 36);
  const strh = Buffer.alloc(56); strh.write('vids', 0, 'latin1'); strh.write(fourccCode || 'DIB ', 4, 'latin1'); strh.writeUInt32LE(1, 20); strh.writeUInt32LE(fps, 24); strh.writeUInt32LE(frames.length, 32);
  const pal = color ? Buffer.alloc(0) : Buffer.alloc(1024); if (!color) for (let i = 0; i < 256; i++) { pal[i * 4] = pal[i * 4 + 1] = pal[i * 4 + 2] = i; }
  const bih = Buffer.alloc(40); bih.writeUInt32LE(40, 0); bih.writeInt32LE(w, 4); bih.writeInt32LE(h, 8); bih.writeUInt16LE(1, 12); bih.writeUInt16LE(bits, 14);
  if (fourccCode) bih.write(fourccCode, 16, 'latin1'); bih.writeUInt32LE(fsz, 20); if (!color) bih.writeUInt32LE(256, 32);
  const hdrl = list('hdrl', ck('avih', avih), list('strl', ck('strh', strh), ck('strf', Buffer.concat([bih, fourccCode ? Buffer.alloc(0) : pal]))));
  const movi = list('movi', ...chunks);
  const body = Buffer.concat([Buffer.from('AVI ', 'latin1'), hdrl, movi]);
  const riff = Buffer.alloc(8); riff.write('RIFF', 0, 'latin1'); riff.writeUInt32LE(body.length, 4);
  fs.writeFileSync(file, Buffer.concat([riff, body]));
  return file;
}

module.exports = { AviReader, writeAvi, decodeJpeg };
