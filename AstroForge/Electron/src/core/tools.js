'use strict';
/* Outils : composition couleur (bande étroite, LRGB), mosaïque, comète, empilement en direct,
   outils solaires, animation GIF. */
const fs = require('fs');
const path = require('path');
const Img = require('./image');
const F = require('./filters');
const Stars = require('./stars');
const Match = require('./match');
const Stack = require('./stack');
const Calib = require('./calib');
const Debayer = require('./debayer');
const IO = require('./io');

/* ---------- composition couleur ---------- */
const PALETTES = {
  'HOO': { R: [['Ha', 1]], G: [['OIII', 1]], B: [['OIII', 1]] },
  'HOO équilibrée': { R: [['Ha', 1]], G: [['Ha', 0.3], ['OIII', 0.7]], B: [['OIII', 1]] },
  'SHO (Hubble)': { R: [['SII', 1]], G: [['Ha', 1]], B: [['OIII', 1]] },
  'HSO': { R: [['Ha', 1]], G: [['SII', 1]], B: [['OIII', 1]] },
  'OSH': { R: [['OIII', 1]], G: [['SII', 1]], B: [['Ha', 1]] },
  'RGB': { R: [['R', 1]], G: [['G', 1]], B: [['B', 1]] }
};
function normalizeTo(a, ref) {
  const ma = Img.median(a), sa = Img.mad(a, ma) || 1e-6, mr = Img.median(ref), sr = Img.mad(ref, mr) || 1e-6, out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] - ma) * (sr / sa) + mr;
  return out;
}
/* canaux : { Ha: img mono, OIII: …, L: … } de même taille (déjà alignés ou alignés ici sur le premier) */
function alignChannels(chs) {
  const keys = Object.keys(chs), ref = chs[keys[0]], refStars = Stars.detect(ref).stars, out = { [keys[0]]: ref };
  for (const k of keys.slice(1)) {
    const im = chs[k], r = Match.matchStars(Stars.detect(im).stars, refStars);
    out[k] = r ? Img.warp(im, r.M, { w: ref.w, h: ref.h }) : im;
  }
  return out;
}
function compose(chs, palette = 'HOO', { normalize = true } = {}) {
  const P = PALETTES[palette]; if (!P) throw new Error('palette inconnue : ' + palette);
  const any = Object.values(chs)[0], n = any.w * any.h, mono = {};
  for (const [k, v] of Object.entries(chs)) mono[k] = Img.luminance(v);
  const refKey = mono.Ha ? 'Ha' : Object.keys(mono)[0];
  if (normalize) for (const k of Object.keys(mono)) if (k !== refKey) mono[k] = normalizeTo(mono[k], mono[refKey]);
  const out = Img.create(any.w, any.h, 3);
  ['R', 'G', 'B'].forEach((c, ci) => {
    for (const [src, wgt] of P[c]) { const a = mono[src]; if (!a) throw new Error(`canal ${src} manquant pour la palette ${palette}`); for (let i = 0; i < n; i++) out.ch[ci][i] += wgt * a[i]; }
  });
  return Img.clampInPlace(out);
}
/* LRGB : luminance remplacée, couleurs (rapports) conservées */
function lrgb(L, rgb, saturation = 1) {
  const l = Img.luminance(L), c = Img.toColor(rgb), Y = Img.luminance(c), out = Img.create(c.w, c.h, 3);
  for (let i = 0; i < l.length; i++) {
    const y = Math.max(1e-6, Y[i]);
    for (let k = 0; k < 3; k++) { const ratio = c.ch[k][i] / y, s = 1 + (ratio - 1) * saturation; out.ch[k][i] = l[i] * s; }
  }
  return Img.clampInPlace(out);
}

/* ---------- mosaïque par appariement d'étoiles et fondu des bords ---------- */
function mosaic(images, { feather = 64 } = {}) {
  const ref = images[0], refStars = Stars.detect(ref, { maxStars: 300 }).stars;
  const T = [[1, 0, 0, 0, 1, 0]];
  for (const im of images.slice(1)) {
    const r = Match.matchStars(Stars.detect(im, { maxStars: 300 }).stars, refStars, { maxStars: 120, tol: 0.015 });
    if (!r) throw new Error('mosaïque : recouvrement insuffisant entre les panneaux (étoiles communes introuvables)');
    T.push(r.M);
  }
  let x0 = 0, y0 = 0, x1 = ref.w, y1 = ref.h;
  images.forEach((im, i) => { for (const [x, y] of [[0, 0], [im.w, 0], [0, im.h], [im.w, im.h]]) { const [u, v] = Match.apply(T[i], x, y); x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); } });
  const W = Math.ceil(x1 - x0), H = Math.ceil(y1 - y0), c = Math.max(...images.map(i => i.c));
  if (W * H > 400e6) throw new Error('mosaïque trop grande');
  const sum = Img.create(W, H, c), wt = new Float32Array(W * H);
  images.forEach((im, i) => {
    const M = T[i].slice(); M[2] -= x0; M[5] -= y0;
    const src = c === 3 ? Img.toColor(im) : im;
    // poids : distance au bord du panneau (fondu)
    const edge = Img.create(im.w, im.h, 1);
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) edge.ch[0][y * im.w + x] = Math.min(1, (Math.min(x, y, im.w - 1 - x, im.h - 1 - y) + 1) / feather);
    const wimg = Img.warp(src, M, { w: W, h: H, method: 'bicubique', fill: NaN }), we = Img.warp(edge, M, { w: W, h: H, method: 'bilinéaire', fill: 0 });
    // ajustement du niveau du fond sur la zone commune
    let off = Array(c).fill(0);
    if (i > 0) for (let k = 0; k < c; k++) {
      const a = [], b = [];
      for (let q = 0; q < W * H; q += 7) if (wt[q] > 0 && we.ch[0][q] > 0 && wimg.ch[k][q] === wimg.ch[k][q]) { a.push(sum.ch[k][q] / wt[q]); b.push(wimg.ch[k][q]); }
      if (a.length > 50) { a.sort((p, q) => p - q); b.sort((p, q) => p - q); off[k] = a[a.length >> 1] - b[b.length >> 1]; }
    }
    for (let q = 0; q < W * H; q++) {
      const w2 = we.ch[0][q]; if (!(w2 > 0)) continue;
      let okp = true; for (let k = 0; k < c; k++) if (wimg.ch[k][q] !== wimg.ch[k][q]) okp = false;
      if (!okp) continue;
      for (let k = 0; k < c; k++) sum.ch[k][q] += (wimg.ch[k][q] + off[k]) * w2;
      wt[q] += w2;
    }
  });
  for (let k = 0; k < c; k++) for (let q = 0; q < W * H; q++) sum.ch[k][q] = wt[q] > 0 ? sum.ch[k][q] / wt[q] : 0;
  return { image: Img.clampInPlace(sum), transforms: T, offset: [x0, y0] };
}

/* ---------- comète : empilement sur les étoiles et sur le noyau, recombinaison ---------- */
function interpolatePositions(times, first, last) {
  const t0 = times[0], t1 = times[times.length - 1];
  return times.map((t, i) => { const u = t1 > t0 ? (t - t0) / (t1 - t0) : (times.length > 1 ? i / (times.length - 1) : 0); return [first[0] + u * (last[0] - first[0]), first[1] + u * (last[1] - first[1])]; });
}
function refineNucleus(img, x, y, r = 8) {
  // centroïde pondéré par une gaussienne (σ = 2,5 px) recentrée, déplacement limité autour de la prédiction
  const L = Img.luminance(img), vals = [];
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx >= 0 && yy >= 0 && xx < img.w && yy < img.h) vals.push(L[yy * img.w + xx]); }
  vals.sort((p, q) => p - q); const bg = vals[Math.floor(vals.length * 0.3)] || 0;
  let cx = x, cy = y;
  for (let it = 0; it < 6; it++) {
    let sx = 0, sy = 0, s = 0;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const xx = Math.round(cx) + i, yy = Math.round(cy) + j; if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
      const d2 = (xx - cx) ** 2 + (yy - cy) ** 2, v = Math.max(0, L[yy * img.w + xx] - bg) * Math.exp(-d2 / (2 * 2.5 * 2.5));
      sx += v * xx; sy += v * yy; s += v;
    }
    if (!s) break;
    const nx = sx / s, ny = sy / s;
    if (Math.hypot(nx - x, ny - y) > r / 2) break;
    cx = nx; cy = ny;
  }
  return [cx, cy];
}
/* images : liste d'images ; times : secondes (ou indices) ; first/last : position du noyau sur la 1re et la dernière */
function cometStack(images, times, first, last, { method = 'Sigma-clipping' } = {}) {
  const ref = images[0], refStars = Stars.detect(ref).stars;
  const T = images.map((im, i) => i === 0 ? [1, 0, 0, 0, 1, 0] : ((Match.matchStars(Stars.detect(im).stars, refStars) || {}).M || [1, 0, 0, 0, 1, 0]));
  const pos = interpolatePositions(times, first, last).map((p, i) => refineNucleus(images[i], p[0], p[1]));
  const starAligned = images.map((im, i) => Img.warp(im, T[i], { fill: NaN }));
  const stars = Stack.stackImages(starAligned, { method });          // comète floue, étoiles nettes
  const p0 = pos[0];
  const cometAligned = images.map((im, i) => Img.translate(im, p0[0] - pos[i][0], p0[1] - pos[i][1]));
  const comet = Stack.stackImages(cometAligned, { method });         // étoiles rejetées (traînées), comète nette
  // recombinaison : étoiles du premier empilement (masque d'étoiles) sur la comète du second
  const mask = require('./color').starMask(stars, { grow: 2 });
  const out = Img.like(comet);
  for (let k = 0; k < comet.c; k++) for (let q = 0; q < mask.length; q++) { const a = comet.ch[k][q], b = stars.ch[k][q]; out.ch[k][q] = (a === a ? a : 0) * (1 - mask[q]) + Math.max(a === a ? a : 0, b === b ? b : 0) * mask[q]; }
  return { image: Img.clampInPlace(out), stars: Img.clampInPlace(stars), comet: Img.clampInPlace(comet), positions: pos };
}

/* ---------- empilement en direct (dossier surveillé) ---------- */
class LiveStacker {
  constructor({ masters = {}, bayer = 'auto', kappa = 3, minFramesReject = 5, maxFwhmRatio = 1.6, minStars = 5 } = {}) {
    Object.assign(this, { masters, bayer, kappa, minFramesReject, maxFwhmRatio, minStars });
    this.reset();
  }
  reset() { this.ref = null; this.refStars = null; this.mean = null; this.m2 = null; this.count = null; this.n = 0; this.accepted = []; this.rejected = []; this.fwhms = []; }
  async add(p) {
    const name = path.basename(p);
    let im;
    try { im = await IO.load(p); } catch (e) { this.rejected.push([name, 'illisible : ' + e.message]); return false; }
    const pattern = this.bayer === 'auto' ? (im.c === 1 && im.meta.bayer) : (this.bayer === 'Aucune' ? null : this.bayer);
    im = Calib.calibrate(im, this.masters, { cfa: !!pattern, darkScale: 1 });
    if (pattern) im = Debayer.debayer(im, pattern);
    const d = Stars.detect(im, { maxStars: 200 });
    if (d.stars.length < this.minStars) { this.rejected.push([name, `${d.stars.length} étoiles`]); return false; }
    const fw = d.stars.slice(0, 30).map(s => s.fwhm).sort((a, b) => a - b)[Math.min(14, d.stars.length - 1) >> 1];
    if (this.fwhms.length >= 3) { const med = [...this.fwhms].sort((a, b) => a - b)[this.fwhms.length >> 1]; if (fw > this.maxFwhmRatio * med) { this.rejected.push([name, `FWHM ${fw.toFixed(2)} px`]); return false; } }
    let aligned = im;
    if (!this.ref) { this.ref = im; this.refStars = d.stars; }
    else {
      if (im.w !== this.ref.w || im.h !== this.ref.h) { this.rejected.push([name, 'taille différente']); return false; }
      const r = Match.matchStars(d.stars, this.refStars);
      if (!r) { this.rejected.push([name, 'alignement impossible']); return false; }
      aligned = Img.warp(im, r.M, { fill: NaN });
    }
    this.fwhms.push(fw); this._accumulate(aligned); this.accepted.push(name);
    return true;
  }
  _accumulate(x) {
    if (!this.mean) { this.mean = Img.clone(x); this.m2 = Img.like(x); this.count = x.ch.map(a => new Float32Array(a.length).fill(1)); this.n = 1; for (const a of this.mean.ch) for (let i = 0; i < a.length; i++) if (a[i] !== a[i]) a[i] = 0; return; }
    this.n++;
    const rej = this.n > this.minFramesReject;
    for (let k = 0; k < x.c; k++) {
      const m = this.mean.ch[k], m2 = this.m2.ch[k], c = this.count[k], v = x.ch[k];
      for (let i = 0; i < v.length; i++) {
        const xi = v[i]; if (xi !== xi) continue;
        if (rej) { const sd = Math.sqrt(m2[i] / Math.max(1, c[i] - 1)); if (Math.abs(xi - m[i]) > this.kappa * Math.max(sd, 1e-4)) continue; }
        c[i]++; const d = xi - m[i]; m[i] += d / c[i]; m2[i] += d * (xi - m[i]);
      }
    }
  }
  image() { return this.mean ? Img.clampInPlace(Img.clone(this.mean)) : null; }
  status() { return `${this.accepted.length} image(s) empilée(s), ${this.rejected.length} rejetée(s)` + (this.fwhms.length ? ` — FWHM médiane ${[...this.fwhms].sort((a, b) => a - b)[this.fwhms.length >> 1].toFixed(2)} px` : ''); }
}
class FolderWatcher {
  constructor(folder, includeExisting = false) { this.folder = folder; this.sizes = new Map(); this.seen = new Set(includeExisting ? [] : this._list()); }
  _list() { try { return IO.listImages(this.folder); } catch (e) { return []; } }
  poll() {
    const ready = [];
    for (const p of this._list()) {
      if (this.seen.has(p)) continue;
      let sz = 0; try { sz = fs.statSync(p).size; } catch (e) { continue; }
      if (sz > 0 && this.sizes.get(p) === sz) { ready.push(p); this.seen.add(p); this.sizes.delete(p); } else this.sizes.set(p, sz);
    }
    return ready;
  }
}

/* ---------- solaire ---------- */
function discFit(img) {
  const L = Img.luminance(img), [lo, hi] = Img.minmax(L), thr = lo + 0.3 * (hi - lo);
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (L[y * img.w + x] > thr) { sx += x; sy += y; n++; }
  return { cx: n ? sx / n : img.w / 2, cy: n ? sy / n : img.h / 2, r: Math.sqrt(n / Math.PI) };
}
/* aplatissement de l'assombrissement centre-bord : profil radial moyen divisé */
function flattenLimb(img, { strength = 1 } = {}) {
  const { cx, cy, r } = discFit(img), L = Img.luminance(img), bins = Math.max(10, Math.round(r)), prof = new Float64Array(bins + 1), cnt = new Float64Array(bins + 1);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) { const d = Math.hypot(x - cx, y - cy); if (d < r) { const b = Math.round(d / r * bins); prof[b] += L[y * img.w + x]; cnt[b]++; } }
  for (let b = 0; b <= bins; b++) prof[b] = cnt[b] ? prof[b] / cnt[b] : (b ? prof[b - 1] : 1);
  const c0 = prof[0] || 1, out = Img.like(img);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const q = y * img.w + x, d = Math.hypot(x - cx, y - cy);
    const f = d < r ? Math.pow(c0 / Math.max(1e-4, prof[Math.round(d / r * bins)]), strength) : 1;
    for (let k = 0; k < img.c; k++) out.ch[k][q] = img.ch[k][q] * f;
  }
  return Img.clampInPlace(out);
}
/* protubérances : extérieur du disque fortement étiré, disque normal ou inversé */
function prominences(img, { gain = 4, invertDisc = false } = {}) {
  const { cx, cy, r } = discFit(img), out = Img.like(img);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const q = y * img.w + x, d = Math.hypot(x - cx, y - cy), t = Math.min(1, Math.max(0, (d - r * 0.995) / (r * 0.01)));
    for (let k = 0; k < img.c; k++) { const v = img.ch[k][q], disc = invertDisc ? 1 - v : v; out.ch[k][q] = disc * (1 - t) + Math.min(1, v * gain) * t; }
  }
  return out;
}

/* ---------- GIF animé (palette 256 couleurs, LZW) ---------- */
function gifEncode(frames, w, h, delayCs = 10) {
  // palette commune : cube 6×7×6 = 252 couleurs
  const pal = []; for (let r = 0; r < 6; r++) for (let g = 0; g < 7; g++) for (let b = 0; b < 6; b++) pal.push([r * 51, Math.round(g * 42.5), b * 51]);
  while (pal.length < 256) pal.push([0, 0, 0]);
  const bytes = [];
  const push = (...a) => bytes.push(...a), u16 = v => push(v & 255, (v >> 8) & 255);
  push(...Buffer.from('GIF89a')); u16(w); u16(h); push(0xf7, 0, 0);
  for (const c of pal) push(...c);
  push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  for (const rgba of frames) {
    push(0x21, 0xf9, 4, 0, delayCs & 255, delayCs >> 8, 0, 0);
    push(0x2c); u16(0); u16(0); u16(w); u16(h); push(0);
    const idx = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) { const r = Math.round(rgba[i * 4] / 51), g = Math.round(rgba[i * 4 + 1] / 42.5), b = Math.round(rgba[i * 4 + 2] / 51); idx[i] = r * 42 + g * 6 + b; }
    const data = lzw(idx, 8); push(8);
    for (let i = 0; i < data.length; i += 255) { const blk = data.slice(i, i + 255); push(blk.length, ...blk); }
    push(0);
  }
  push(0x3b);
  return Buffer.from(bytes);
}
function lzw(idx, minSize) {
  const clear = 1 << minSize, eoi = clear + 1, out = [];
  let size = minSize + 1, dict = new Map(), next = eoi + 1, cur = 0, bits = 0;
  const emit = c => { cur |= c << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>= 8; bits -= 8; } };
  emit(clear);
  let w = String(idx[0]);
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], wk = w + ',' + k;
    if (dict.has(wk)) { w = wk; continue; }
    emit(w.includes(',') ? dict.get(w) : Number(w));
    if (next < 4096) { dict.set(wk, next++); if (next > (1 << size) && size < 12) size++; }
    else { emit(clear); dict = new Map(); next = eoi + 1; size = minSize + 1; }
    w = String(k);
  }
  emit(w.includes(',') ? dict.get(w) : Number(w));
  emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

module.exports = { PALETTES, compose, lrgb, alignChannels, normalizeTo, mosaic, cometStack, interpolatePositions, refineNucleus, LiveStacker, FolderWatcher, discFit, flattenLimb, prominences, gifEncode };
