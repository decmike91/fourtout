'use strict';
/* Vidéos SER (Lucam Recorder, FireCapture, SharpCap…) : en-tête de 178 octets, images mono / Bayer /
   RVB / BVR 8 ou 16 bits, horodatages en fin de fichier. Lecture image par image (descripteur). */
const fs = require('fs');
const Img = require('./image');

const COLOR = { 0: 'MONO', 8: 'RGGB', 9: 'GRBG', 10: 'GBRG', 11: 'BGGR', 16: 'CYYM', 17: 'YCMY', 18: 'YMCY', 19: 'MYYC', 100: 'RGB', 101: 'BGR' };

function parseHeader(b) {
  if (b.toString('latin1', 0, 14) !== 'LUCAM-RECORDER') throw new Error('fichier SER invalide');
  const colorId = b.readInt32LE(18), littleEndian = b.readInt32LE(22), w = b.readInt32LE(26), h = b.readInt32LE(30);
  const depth = b.readInt32LE(34), frames = b.readInt32LE(38);
  const planes = colorId >= 100 ? 3 : 1, bpp = depth > 8 ? 2 : 1;
  const str = (o, l) => b.toString('latin1', o, o + l).replace(/\0.*$/, '').trim();
  return { colorId, color: COLOR[colorId] || 'MONO', littleEndian, w, h, depth, frames, planes, bpp, frameSize: w * h * planes * bpp,
    observer: str(42, 40), instrument: str(82, 40), telescope: str(122, 40), dateTime: b.readBigInt64LE(162), dateTimeUTC: b.readBigInt64LE(170) };
}
/* horodatage SER (intervalles de 100 ns depuis l'an 1) → Date */
function serTimeToDate(t) { const ms = Number(BigInt.asUintN(62, t) / 10000n) - 62135596800000; return new Date(ms); }

class SerReader {
  constructor(path) {
    this.path = path;
    this.fd = fs.openSync(path, 'r');
    const b = Buffer.alloc(178); fs.readSync(this.fd, b, 0, 178, 0);
    this.h = parseHeader(b);
    const st = fs.fstatSync(this.fd);
    const expected = 178 + this.h.frameSize * this.h.frames;
    if (st.size < expected) this.h.frames = Math.floor((st.size - 178) / this.h.frameSize);
    this.timestamps = null;
    if (st.size >= expected + 8 * this.h.frames && this.h.frames > 0) {
      const tb = Buffer.alloc(8 * this.h.frames); fs.readSync(this.fd, tb, 0, tb.length, expected);
      this.timestamps = []; for (let i = 0; i < this.h.frames; i++) this.timestamps.push(serTimeToDate(tb.readBigInt64LE(i * 8)));
    }
    this.buf = Buffer.alloc(this.h.frameSize);
  }
  get count() { return this.h.frames; }
  get bayer() { return /^(RGGB|GRBG|GBRG|BGGR)$/.test(this.h.color) ? this.h.color : null; }
  /* image i, valeurs 0..1 ; Bayer laissé brut (mono) ; RVB → 3 canaux */
  frame(i) {
    const { w, h, planes, bpp, frameSize, depth } = this.h;
    fs.readSync(this.fd, this.buf, 0, frameSize, 178 + i * frameSize);
    const n = w * h, img = Img.create(w, h, planes), b = this.buf;
    // l'octet de poids : le drapeau « LittleEndian » est historiquement inversé par de nombreux logiciels ;
    // on suit la pratique de FireCapture/SER Player : 0 = gros-boutiste… sauf si les valeurs dépassent la profondeur.
    const max = (2 ** (depth || 8)) - 1;
    const le = this.h.littleEndian !== 0 ? true : this._guessLE();
    for (let i2 = 0; i2 < n; i2++) for (let k = 0; k < planes; k++) {
      const o = (i2 * planes + k) * bpp;
      const v = bpp === 1 ? b[o] : (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const kk = this.h.color === 'BGR' ? 2 - k : k;
      img.ch[kk][i2] = Math.min(1, v / max);
    }
    img.meta = { bayer: this.bayer, source: 'ser', frame: i, time: this.timestamps ? this.timestamps[i] : null };
    return img;
  }
  _guessLE() {
    if (this._le != null) return this._le;
    if (this.h.bpp === 1) return (this._le = true);
    const max = 2 ** this.h.depth, b = this.buf;
    let badLE = 0, badBE = 0;
    for (let o = 0; o + 1 < Math.min(b.length, 200000); o += 2) { if (b.readUInt16LE(o) >= max) badLE++; if (b.readUInt16BE(o) >= max) badBE++; }
    return (this._le = badLE <= badBE);
  }
  close() { try { fs.closeSync(this.fd); } catch (e) { /* déjà fermé */ } }
}

/* écriture d'une vidéo SER (mono ou RVB, 8/16 bits) à partir d'images 0..1 */
function writeSer(path, frames, { depth = 16, timestamps = null } = {}) {
  const f0 = frames[0], planes = f0.c, bpp = depth > 8 ? 2 : 1, max = 2 ** depth - 1;
  const head = Buffer.alloc(178);
  head.write('LUCAM-RECORDER', 0, 'latin1'); head.writeInt32LE(0, 14); head.writeInt32LE(planes === 3 ? 100 : 0, 18);
  head.writeInt32LE(1, 22); head.writeInt32LE(f0.w, 26); head.writeInt32LE(f0.h, 30); head.writeInt32LE(depth, 34); head.writeInt32LE(frames.length, 38);
  head.write('AstroForge', 82, 'latin1');
  const fd = fs.openSync(path, 'w');
  fs.writeSync(fd, head);
  const fb = Buffer.alloc(f0.w * f0.h * planes * bpp);
  for (const f of frames) {
    const n = f.w * f.h;
    for (let i = 0; i < n; i++) for (let k = 0; k < planes; k++) {
      const v = Math.round(Math.min(1, Math.max(0, f.ch[k][i])) * max), o = (i * planes + k) * bpp;
      if (bpp === 1) fb[o] = v; else fb.writeUInt16LE(v, o);
    }
    fs.writeSync(fd, fb);
  }
  if (timestamps) {
    const tb = Buffer.alloc(8 * timestamps.length);
    timestamps.forEach((d, i) => tb.writeBigInt64LE(BigInt(d.getTime() + 62135596800000) * 10000n, i * 8));
    fs.writeSync(fd, tb);
  }
  fs.closeSync(fd);
}

module.exports = { SerReader, parseHeader, writeSer, serTimeToDate, COLOR };
