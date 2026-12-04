'use strict';
/* FITS (lecture : BITPIX 8, 16, 32, 64, -32, -64, BZERO/BSCALE, 2D ou 3D (plans couleur), extensions image ;
   écriture : float32 normalisé 0..1 avec en-tête complet). */
const Img = require('./image');

const BLOCK = 2880;

function parseHeader(buf, off) {
  const cards = [], kv = {};
  let p = off, end = false;
  while (!end && p + 80 <= buf.length) {
    for (let i = 0; i < 36; i++, p += 80) {
      const card = buf.toString('latin1', p, p + 80);
      const key = card.slice(0, 8).trim();
      if (key === 'END') { end = true; p += 80 * (36 - i); break; }
      if (card[8] === '=' && card[9] === ' ') {
        const raw = card.slice(10);
        let val, comment = '';
        const s = raw.trimStart();
        if (s.startsWith("'")) {
          let j = 1, str = '';
          for (; j < s.length; j++) { if (s[j] === "'") { if (s[j + 1] === "'") { str += "'"; j++; } else break; } else str += s[j]; }
          val = str.replace(/\s+$/, '');
          const rest = s.slice(j + 1); const k = rest.indexOf('/'); if (k >= 0) comment = rest.slice(k + 1).trim();
        } else {
          const k = s.indexOf('/'); const v = (k >= 0 ? s.slice(0, k) : s).trim(); if (k >= 0) comment = s.slice(k + 1).trim();
          if (v === 'T') val = true; else if (v === 'F') val = false;
          else if (/^[+-]?\d+$/.test(v)) val = parseInt(v, 10);
          else if (v !== '' && !isNaN(Number(v.replace(/D/i, 'E')))) val = Number(v.replace(/D/i, 'E'));
          else val = v;
        }
        if (!(key in kv)) kv[key] = val;
        cards.push({ key, value: val, comment });
      } else if (key) cards.push({ key, value: null, comment: card.slice(8).trim() });
    }
  }
  return { kv, cards, dataStart: p };
}

function dataSize(kv) {
  const n = kv.NAXIS || 0; if (!n) return 0;
  let s = Math.abs(kv.BITPIX) / 8;
  for (let i = 1; i <= n; i++) s *= kv['NAXIS' + i] || 0;
  return (kv.PCOUNT || 0) + s;
}

/* lit la première HDU image (primaire ou extension IMAGE) */
function read(buf) {
  if (buf.toString('latin1', 0, 6) !== 'SIMPLE') throw new Error('fichier FITS invalide');
  let off = 0;
  for (let hdu = 0; hdu < 32 && off < buf.length; hdu++) {
    const { kv, cards, dataStart } = parseHeader(buf, off);
    const size = dataSize(kv);
    const isImage = (kv.NAXIS || 0) >= 2 && (hdu === 0 || kv.XTENSION === 'IMAGE');
    if (isImage) return decode(buf, kv, cards, dataStart);
    off = dataStart + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new Error('aucune image dans ce fichier FITS');
}

function decode(buf, kv, cards, start) {
  const bp = kv.BITPIX, w = kv.NAXIS1, h = kv.NAXIS2, planes = kv.NAXIS >= 3 ? (kv.NAXIS3 || 1) : 1;
  const bz = kv.BZERO || 0, bs = kv.BSCALE == null ? 1 : kv.BSCALE, n = w * h;
  const bytes = Math.abs(bp) / 8;
  const c = planes >= 3 ? 3 : 1;
  const img = Img.create(w, h, c);
  const dv = new DataView(buf.buffer, buf.byteOffset + start);
  // normalisation : entiers non signés 16 bits (BZERO 32768) → 0..65535, 8 bits → 0..255, flottants tels quels
  let scale = 1;
  if (bp === 8) scale = 1 / 255;
  else if (bp === 16) scale = 1 / 65535;
  else if (bp === 32) scale = (bz === 2147483648) ? 1 / 4294967295 : 1 / 2147483647;
  const unsigned16 = bp === 16 && bz === 32768 && bs === 1;
  // orientation : FITS range la première ligne en bas (BOTTOM-UP) ; les logiciels d'acquisition écrivent
  // souvent ROWORDER = 'TOP-DOWN'. Sans ROWORDER, une image matricée (Bayer) est laissée telle quelle.
  const ro = String(kv.ROWORDER || '').toUpperCase();
  let bayer = bayerOf(kv);
  const flip = ro === 'BOTTOM-UP' || (!ro && !bayer);
  if (flip && bayer && ro === 'BOTTOM-UP' && h % 2 === 0) bayer = { RGGB: 'GBRG', GBRG: 'RGGB', BGGR: 'GRBG', GRBG: 'BGGR' }[bayer];
  for (let k = 0; k < c; k++) {
    const a = img.ch[k], base = k * n * bytes;
    for (let y = 0; y < h; y++) {
      // FITS : première ligne = bas de l'image → retournement vertical (comme PixInsight / Siril par défaut)
      const row = (flip ? h - 1 - y : y) * w;
      for (let x = 0; x < w; x++) {
        const o = base + (y * w + x) * bytes;
        let v;
        switch (bp) {
          case 8: v = dv.getUint8(o); break;
          case 16: v = dv.getInt16(o, false); break;
          case 32: v = dv.getInt32(o, false); break;
          case 64: v = Number(dv.getBigInt64(o, false)); break;
          case -32: v = dv.getFloat32(o, false); break;
          case -64: v = dv.getFloat64(o, false); break;
          default: throw new Error('BITPIX non pris en charge : ' + bp);
        }
        if (unsigned16) v = v + 32768; else v = bz + bs * v;
        a[row + x] = bp < 0 ? v : (bp === 16 && !unsigned16 && bz === 0 ? v / 32767 : v * scale);
      }
    }
  }
  if (bp < 0) normalizeFloat(img);
  img.meta = { header: kv, cards, bayer, source: 'fits', bitpix: bp, flipped: flip };
  return img;
}
/* flottants : si la dynamique dépasse 1 (données en ADU), ramène à 0..1 */
function normalizeFloat(img) {
  let hi = -Infinity, lo = Infinity;
  for (const a of img.ch) for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v) { if (v > hi) hi = v; if (v < lo) lo = v; } }
  let s = 1, o = 0;
  if (hi > 1.5) { s = hi > 65535.5 ? 1 / hi : 1 / 65535; }
  if (lo < -0.5) { o = -lo; s = 1 / (hi - lo); }
  for (const a of img.ch) for (let i = 0; i < a.length; i++) { const v = a[i]; a[i] = v === v ? (v + o) * s : 0; }
}
function bayerOf(kv) {
  const p = String(kv.BAYERPAT || kv.COLORTYP || kv.CFA || '').trim().toUpperCase();
  return /^(RGGB|BGGR|GRBG|GBRG)$/.test(p) ? p : null;
}

/* ---------- écriture ---------- */
function card(key, value, comment = '') {
  let v;
  if (typeof value === 'string') v = ("'" + value.replace(/'/g, "''").padEnd(8) + "'").padEnd(20);
  else if (typeof value === 'boolean') v = (value ? 'T' : 'F').padStart(20);
  else if (Number.isInteger(value)) v = String(value).padStart(20);
  else if (typeof value === 'number') { let s = value.toPrecision(12); if (!/[.eE]/.test(s)) s += '.'; v = s.toUpperCase().padStart(20); }
  else return null;
  let c = (key.toUpperCase().slice(0, 8).padEnd(8) + '= ' + v + (comment ? ' / ' + comment : ''));
  c = c.replace(/[^\x20-\x7e]/g, '?');
  return c.slice(0, 80).padEnd(80);
}
const RESERVED = new Set(['SIMPLE', 'BITPIX', 'NAXIS', 'NAXIS1', 'NAXIS2', 'NAXIS3', 'EXTEND', 'BZERO', 'BSCALE', 'END', 'BAYERPAT', 'XTENSION', 'PCOUNT', 'GCOUNT', 'DATAMIN', 'DATAMAX']);
function write(img, header = {}) {
  const lines = [card('SIMPLE', true, 'conforme FITS'), card('BITPIX', -32, 'flottants 32 bits'), card('NAXIS', img.c === 3 ? 3 : 2),
    card('NAXIS1', img.w), card('NAXIS2', img.h)];
  if (img.c === 3) lines.push(card('NAXIS3', 3));
  lines.push(card('EXTEND', true), card('BZERO', 0.0), card('BSCALE', 1.0));
  for (const [k, v] of Object.entries(header)) { if (RESERVED.has(k.toUpperCase()) || v == null || v === '') continue; const c = card(k, v); if (c) lines.push(c); }
  lines.push(card('CREATOR', 'AstroForge'), card('DATE', new Date().toISOString().slice(0, 19)));
  lines.push('END'.padEnd(80));
  let head = lines.filter(Boolean).join('');
  head = head.padEnd(Math.ceil(head.length / BLOCK) * BLOCK, ' ');
  const n = img.w * img.h, dsize = n * 4 * img.c, data = Buffer.alloc(Math.ceil(dsize / BLOCK) * BLOCK);
  for (let k = 0; k < img.c; k++) {
    const a = img.ch[k];
    for (let y = 0; y < img.h; y++) {
      const src = (img.h - 1 - y) * img.w;
      for (let x = 0; x < img.w; x++) data.writeFloatBE(a[src + x], (k * n + y * img.w + x) * 4);
    }
  }
  return Buffer.concat([Buffer.from(head, 'latin1'), data]);
}

/* en-tête seul (tri de session sans lire les pixels) */
function readHeader(buf) { return parseHeader(buf, 0).kv; }

module.exports = { read, write, readHeader, parseHeader, card, bayerOf };
