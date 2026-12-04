'use strict';
/* TIFF : lecture (entiers 8/16/32 bits, flottants 32/64 bits, mono/RVB(A), entrelacé ou planaire,
   bandes ou tuiles, sans compression, LZW, Deflate, PackBits, prédicteur horizontal) ;
   écriture 16 bits entiers ou 32 bits flottants, sans compression. */
const zlib = require('zlib');
const Img = require('./image');

function lzwDecode(input, expected) {
  const out = Buffer.alloc(expected || input.length * 4);
  let op = 0, bitPos = 0, codeLen = 9;
  let dict = [], prev = null;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict.push([i]); dict.push(null, null); codeLen = 9; prev = null; };
  reset();
  const total = input.length * 8;
  const read = () => {
    let v = 0;
    for (let i = 0; i < codeLen; i++) { const bp = bitPos + i; if (bp >= total) return 257; v = (v << 1) | ((input[bp >> 3] >> (7 - (bp & 7))) & 1); }
    bitPos += codeLen; return v;
  };
  for (;;) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { reset(); continue; }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = prev.concat([prev[0]]);
    else break;
    for (const b of entry) { if (op < out.length) out[op++] = b; }
    if (prev) dict.push(prev.concat([entry[0]]));
    prev = entry;
    const n = dict.length + 1;
    if (n >= 512 && codeLen === 9) codeLen = 10; else if (n >= 1024 && codeLen === 10) codeLen = 11; else if (n >= 2048 && codeLen === 11) codeLen = 12;
  }
  return out.subarray(0, op);
}
function packbitsDecode(input, expected) {
  const out = Buffer.alloc(expected); let i = 0, o = 0;
  while (i < input.length && o < expected) {
    const n = (input[i++] << 24) >> 24;
    if (n >= 0) { for (let k = 0; k <= n && o < expected; k++) out[o++] = input[i++]; }
    else if (n !== -128) { const v = input[i++]; for (let k = 0; k < 1 - n && o < expected; k++) out[o++] = v; }
  }
  return out;
}

function read(buf) {
  const le = buf.toString('latin1', 0, 2) === 'II';
  if (!le && buf.toString('latin1', 0, 2) !== 'MM') throw new Error('fichier TIFF invalide');
  const u16 = o => le ? buf.readUInt16LE(o) : buf.readUInt16BE(o), u32 = o => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o);
  if (u16(2) !== 42) throw new Error('TIFF : BigTIFF non pris en charge');
  const ifd = u32(4), n = u16(ifd), tags = {};
  const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const sz = (typeSize[type] || 1) * count, vo = sz <= 4 ? e + 8 : u32(e + 8), vals = [];
    for (let k = 0; k < Math.min(count, 1 << 20); k++) {
      const o = vo + k * (typeSize[type] || 1);
      vals.push(type === 3 ? u16(o) : type === 4 ? u32(o) : type === 1 || type === 7 ? buf[o] : type === 5 ? u32(o) / (u32(o + 4) || 1) : type === 11 ? (le ? buf.readFloatLE(o) : buf.readFloatBE(o)) : type === 2 ? buf[o] : u32(o));
    }
    tags[tag] = type === 2 ? Buffer.from(vals).toString('latin1').replace(/\0+$/, '') : vals;
  }
  const w = tags[256][0], h = tags[257][0], bps = (tags[258] || [1])[0], spp = (tags[277] || [1])[0];
  const comp = (tags[259] || [1])[0], planar = (tags[284] || [1])[0], fmt = (tags[339] || [1])[0], pred = (tags[317] || [1])[0];
  const photometric = (tags[262] || [1])[0];
  const bytes = bps / 8;
  if (![8, 16, 32, 64].includes(bps)) throw new Error('TIFF : ' + bps + ' bits par échantillon non pris en charge');
  const tiled = !!tags[322];
  const offsets = tiled ? tags[324] : tags[273], counts = tiled ? tags[325] : tags[279];
  const tw = tiled ? tags[322][0] : w, th = tiled ? tags[323][0] : ((tags[278] || [h])[0]);
  const decodeChunk = (k, cw, ch, sp) => {
    let data = buf.subarray(offsets[k], offsets[k] + counts[k]);
    const expected = cw * ch * sp * bytes;
    if (comp === 5) data = lzwDecode(data, expected);
    else if (comp === 8 || comp === 32946) data = zlib.inflateSync(data);
    else if (comp === 32773) data = packbitsDecode(data, expected);
    else if (comp !== 1) throw new Error('TIFF : compression ' + comp + ' non prise en charge');
    if (pred === 2) { // prédicteur horizontal (entiers)
      data = Buffer.from(data);
      for (let y = 0; y < ch; y++) for (let x = 1; x < cw; x++) for (let s = 0; s < sp; s++) {
        const o = ((y * cw + x) * sp + s) * bytes, p = ((y * cw + x - 1) * sp + s) * bytes;
        if (bytes === 1) data[o] = (data[o] + data[p]) & 255;
        else if (bytes === 2) { const v = ((le ? data.readUInt16LE(o) : data.readUInt16BE(o)) + (le ? data.readUInt16LE(p) : data.readUInt16BE(p))) & 65535; if (le) data.writeUInt16LE(v, o); else data.writeUInt16BE(v, o); }
      }
    }
    return data;
  };
  const c = spp >= 3 && photometric === 2 ? 3 : 1;
  const img = Img.create(w, h, c);
  const rdv = (d, o) => {
    if (fmt === 3) return bps === 32 ? (le ? d.readFloatLE(o) : d.readFloatBE(o)) : (le ? d.readDoubleLE(o) : d.readDoubleBE(o));
    if (bps === 8) return d[o] / 255;
    if (bps === 16) return (le ? d.readUInt16LE(o) : d.readUInt16BE(o)) / 65535;
    return (le ? d.readUInt32LE(o) : d.readUInt32BE(o)) / 4294967295;
  };
  const across = Math.ceil(w / tw), down = Math.ceil(h / th), perPlane = across * down;
  const planesIter = planar === 2 ? spp : 1;
  for (let pl = 0; pl < planesIter; pl++) for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
    const k = pl * perPlane + ty * across + tx;
    if (k >= offsets.length) continue;
    const sp = planar === 2 ? 1 : spp;
    const chH = tiled ? th : Math.min(th, h - ty * th);
    const d = decodeChunk(k, tw, chH, sp);
    for (let y = 0; y < chH; y++) {
      const Y = ty * th + y; if (Y >= h) break;
      for (let x = 0; x < tw; x++) {
        const X = tx * tw + x; if (X >= w) break;
        if (planar === 2) { if (pl < c) img.ch[pl][Y * w + X] = rdv(d, (y * tw + x) * bytes); }
        else for (let s = 0; s < c; s++) img.ch[s][Y * w + X] = rdv(d, ((y * tw + x) * sp + s) * bytes);
      }
    }
  }
  if (photometric === 0) for (const a of img.ch) for (let i = 0; i < a.length; i++) a[i] = 1 - a[i];
  if (fmt === 3) { let hi = 0; for (const a of img.ch) for (let i = 0; i < a.length; i++) if (a[i] > hi) hi = a[i]; if (hi > 1.5) for (const a of img.ch) for (let i = 0; i < a.length; i++) a[i] /= hi; }
  img.meta = { source: 'tiff', header: {} };
  return img;
}

/* écriture : bits = 16 (entiers) ou 32 (flottants) */
function write(img, bits = 16) {
  const w = img.w, h = img.h, spp = img.c, bytes = bits / 8, n = w * h;
  const data = Buffer.alloc(n * spp * bytes);
  for (let i = 0; i < n; i++) for (let s = 0; s < spp; s++) {
    const v = Math.min(1, Math.max(0, img.ch[s][i] || 0)), o = (i * spp + s) * bytes;
    if (bits === 32) data.writeFloatLE(v, o); else if (bits === 16) data.writeUInt16LE(Math.round(v * 65535), o); else data[o] = Math.round(v * 255);
  }
  const entries = [];
  const bpsOff = spp > 1 ? 8 : 0;
  entries.push([256, 4, 1, w], [257, 4, 1, h], [258, 3, spp, spp > 1 ? 'BPS' : bits], [259, 3, 1, 1], [262, 3, 1, spp >= 3 ? 2 : 1],
    [273, 4, 1, 'DATA'], [277, 3, 1, spp], [278, 4, 1, h], [279, 4, 1, data.length], [284, 3, 1, 1], [339, 3, spp, spp > 1 ? 'FMT' : (bits === 32 ? 3 : 1)]);
  const ifdOff = 8, ifdSize = 2 + entries.length * 12 + 4;
  const extraOff = ifdOff + ifdSize;
  const extra = Buffer.alloc(spp > 1 ? 2 * spp * 2 : 0);
  for (let s = 0; s < spp && spp > 1; s++) { extra.writeUInt16LE(bits, s * 2); extra.writeUInt16LE(bits === 32 ? 3 : 1, 2 * spp + s * 2); }
  const dataOff = extraOff + extra.length + (bpsOff ? 0 : 0);
  const head = Buffer.alloc(dataOff);
  head.write('II', 0, 'latin1'); head.writeUInt16LE(42, 2); head.writeUInt32LE(ifdOff, 4);
  head.writeUInt16LE(entries.length, ifdOff);
  entries.forEach(([tag, type, count, val], i) => {
    const e = ifdOff + 2 + i * 12;
    head.writeUInt16LE(tag, e); head.writeUInt16LE(type, e + 2); head.writeUInt32LE(count, e + 4);
    if (val === 'DATA') head.writeUInt32LE(dataOff, e + 8);
    else if (val === 'BPS') head.writeUInt32LE(extraOff, e + 8);
    else if (val === 'FMT') head.writeUInt32LE(extraOff + 2 * spp, e + 8);
    else if (type === 3) head.writeUInt16LE(val, e + 8); else head.writeUInt32LE(val, e + 8);
  });
  head.writeUInt32LE(0, ifdOff + 2 + entries.length * 12);
  extra.copy(head, extraOff);
  return Buffer.concat([head, data]);
}

module.exports = { read, write, lzwDecode, packbitsDecode };
