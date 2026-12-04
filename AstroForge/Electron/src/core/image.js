'use strict';
/* Image AstroForge : { w, h, c, ch: [Float32Array w*h, …] } — canaux séparés (planaires), valeurs 0..1.
   c = 1 (mono) ou 3 (R, V, B). Toutes les fonctions sont pures (renvoient une nouvelle image)
   sauf mention « en place ». */

function create(w, h, c = 1, fill = 0) {
  const ch = [];
  for (let k = 0; k < c; k++) { const a = new Float32Array(w * h); if (fill) a.fill(fill); ch.push(a); }
  return { w, h, c, ch };
}
function fromChannels(chs, w, h) { return { w, h, c: chs.length, ch: chs }; }
function clone(img) { return { w: img.w, h: img.h, c: img.c, ch: img.ch.map(a => new Float32Array(a)), meta: img.meta ? JSON.parse(JSON.stringify(img.meta)) : undefined }; }
function like(img, c = img.c) { return create(img.w, img.h, c); }

/* luminance (moyenne pondérée Rec.709 pour la couleur) */
function luminance(img) {
  if (img.c === 1) return img.ch[0];
  const [r, g, b] = img.ch, n = r.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.2126 * r[i] + 0.7152 * g[i] + 0.0722 * b[i];
  return out;
}
function toMono(img) { return { w: img.w, h: img.h, c: 1, ch: [luminance(img)], meta: img.meta }; }
function toColor(img) { return img.c === 3 ? img : { w: img.w, h: img.h, c: 3, ch: [img.ch[0], new Float32Array(img.ch[0]), new Float32Array(img.ch[0])], meta: img.meta }; }

function clampInPlace(img, lo = 0, hi = 1) {
  for (const a of img.ch) for (let i = 0; i < a.length; i++) { const v = a[i]; a[i] = v < lo ? lo : v > hi ? hi : (v !== v ? 0 : v); }
  return img;
}
function map(img, fn) {
  const out = like(img);
  for (let k = 0; k < img.c; k++) { const s = img.ch[k], d = out.ch[k]; for (let i = 0; i < s.length; i++) d[i] = fn(s[i], k); }
  out.meta = img.meta;
  return out;
}

/* ---------- statistiques ---------- */
function minmax(a) { let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }
function mean(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
/* médiane approchée rapide par histogramme (4096 cases entre min et max, puis affinage) */
function quantile(a, q, sample = 0) {
  let arr = a;
  if (sample && a.length > sample) { const step = a.length / sample; arr = new Float32Array(sample); for (let i = 0; i < sample; i++) arr[i] = a[Math.floor(i * step)]; }
  const [lo, hi] = minmax(arr);
  if (!(hi > lo)) return lo;
  const B = 65536, hist = new Uint32Array(B), sc = (B - 1) / (hi - lo);
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v === v) hist[((v - lo) * sc) | 0]++; }
  const target = q * (arr.length - 1);
  let acc = 0;
  for (let b = 0; b < B; b++) { acc += hist[b]; if (acc > target) return lo + (b + 0.5) / sc; }
  return hi;
}
function median(a, sample = 2000000) { return quantile(a, 0.5, sample); }
function mad(a, med = median(a), sample = 2000000) {
  let arr = a;
  if (sample && a.length > sample) { const step = a.length / sample; arr = new Float32Array(sample); for (let i = 0; i < sample; i++) arr[i] = a[Math.floor(i * step)]; }
  const d = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) d[i] = Math.abs(arr[i] - med);
  return quantile(d, 0.5);
}
function stats(img) {
  const out = [];
  for (const a of img.ch) {
    const [lo, hi] = minmax(a), med = median(a), m = mad(a, med);
    out.push({ min: lo, max: hi, mean: mean(a), median: med, mad: m, sigma: 1.4826 * m });
  }
  return out;
}
function histogram(a, bins = 256, lo = 0, hi = 1) {
  const h = new Uint32Array(bins), sc = bins / (hi - lo);
  for (let i = 0; i < a.length; i++) { let b = ((a[i] - lo) * sc) | 0; if (b < 0) b = 0; else if (b >= bins) b = bins - 1; h[b]++; }
  return h;
}

/* ---------- géométrie ---------- */
function crop(img, x0, y0, w, h) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  w = Math.min(img.w - x0, Math.round(w)); h = Math.min(img.h - y0, Math.round(h));
  const out = create(w, h, img.c);
  for (let k = 0; k < img.c; k++) for (let y = 0; y < h; y++) out.ch[k].set(img.ch[k].subarray((y0 + y) * img.w + x0, (y0 + y) * img.w + x0 + w), y * w);
  out.meta = img.meta;
  return out;
}
function flipH(img) { const out = like(img); for (let k = 0; k < img.c; k++) for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) out.ch[k][y * img.w + x] = img.ch[k][y * img.w + img.w - 1 - x]; out.meta = img.meta; return out; }
function flipV(img) { const out = like(img); for (let k = 0; k < img.c; k++) for (let y = 0; y < img.h; y++) out.ch[k].set(img.ch[k].subarray((img.h - 1 - y) * img.w, (img.h - y) * img.w), y * img.w); out.meta = img.meta; return out; }
function rot90(img, cw = true) {
  const out = create(img.h, img.w, img.c);
  for (let k = 0; k < img.c; k++) {
    const s = img.ch[k], d = out.ch[k];
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      const nx = cw ? img.h - 1 - y : y, ny = cw ? x : img.w - 1 - x;
      d[ny * img.h + nx] = s[y * img.w + x];
    }
  }
  out.meta = img.meta;
  return out;
}

/* échantillonnage : bilinéaire, bicubique (Catmull-Rom), Lanczos-3 */
function sampleBilinear(a, w, h, x, y) {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0, fy = y - y0;
  const v00 = a[y0 * w + x0], v10 = a[y0 * w + x1], v01 = a[y1 * w + x0], v11 = a[y1 * w + x1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}
function cubicW(t) { // Catmull-Rom (a = -0.5)
  t = Math.abs(t);
  if (t < 1) return 1.5 * t * t * t - 2.5 * t * t + 1;
  if (t < 2) return -0.5 * t * t * t + 2.5 * t * t - 4 * t + 2;
  return 0;
}
function lanczosW(t) { t = Math.abs(t); if (t < 1e-8) return 1; if (t >= 3) return 0; const p = Math.PI * t; return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p); }
function sampleKernel(a, w, h, x, y, kern, R) {
  if (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5) return NaN;
  const xi = Math.floor(x), yi = Math.floor(y);
  let s = 0, ws = 0;
  for (let j = -R + 1; j <= R; j++) {
    const yy = yi + j, wy = kern(y - yy);
    if (!wy) continue;
    const cy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
    for (let i = -R + 1; i <= R; i++) {
      const xx = xi + i, wx = kern(x - xx);
      if (!wx) continue;
      const cx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
      const ww = wx * wy; s += a[cy * w + cx] * ww; ws += ww;
    }
  }
  return ws ? s / ws : NaN;
}
function sampler(method) {
  if (method === 'bicubique' || method === 'bicubic') return (a, w, h, x, y) => sampleKernel(a, w, h, x, y, cubicW, 2);
  if (method === 'lanczos' || method === 'lanczos3') return (a, w, h, x, y) => sampleKernel(a, w, h, x, y, lanczosW, 3);
  return sampleBilinear;
}
/* transformation affine : M = [a, b, tx, c, d, ty] envoie un point de l'image source vers la référence
   (xr = a·x + b·y + tx). warp produit l'image dans le repère de la référence (taille w×h). */
function invertAffine(M) {
  const [a, b, tx, c, d, ty] = M, det = a * d - b * c;
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, -(ia * tx + ib * ty), ic, id, -(ic * tx + id * ty)];
}
function composeAffine(M2, M1) { // M2 ∘ M1
  const [a1, b1, t1, c1, d1, u1] = M1, [a2, b2, t2, c2, d2, u2] = M2;
  return [a2 * a1 + b2 * c1, a2 * b1 + b2 * d1, a2 * t1 + b2 * u1 + t2, c2 * a1 + d2 * c1, c2 * b1 + d2 * d1, c2 * t1 + d2 * u1 + u2];
}
function warp(img, M, { w = img.w, h = img.h, method = 'bicubique', fill = 0 } = {}) {
  const inv = invertAffine(M), S = sampler(method), out = create(w, h, img.c);
  for (let k = 0; k < img.c; k++) {
    const s = img.ch[k], d = out.ch[k];
    for (let y = 0; y < h; y++) {
      let x0 = inv[1] * y + inv[2], y0 = inv[4] * y + inv[5];
      for (let x = 0; x < w; x++) {
        const v = S(s, img.w, img.h, inv[0] * x + x0, inv[3] * x + y0);
        d[y * w + x] = v === v ? v : fill;
      }
    }
  }
  out.meta = img.meta;
  return out;
}
function translate(img, dx, dy, method = 'bicubique') { return warp(img, [1, 0, dx, 0, 1, dy], { method }); }
function rotate(img, deg, method = 'bicubique') {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), cx = (img.w - 1) / 2, cy = (img.h - 1) / 2;
  return warp(img, [c, -s, cx - c * cx + s * cy, s, c, cy - s * cx - c * cy], { method });
}
function resize(img, nw, nh, method = 'lanczos') {
  nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
  const sx = img.w / nw, sy = img.h / nh;
  if (sx > 1.5 || sy > 1.5) {
    // réduction : moyenne par boîtes (anticrénelage)
    const out = create(nw, nh, img.c);
    for (let k = 0; k < img.c; k++) {
      const s = img.ch[k], d = out.ch[k];
      for (let y = 0; y < nh; y++) {
        const ya = Math.floor(y * sy), yb = Math.max(ya + 1, Math.floor((y + 1) * sy));
        for (let x = 0; x < nw; x++) {
          const xa = Math.floor(x * sx), xb = Math.max(xa + 1, Math.floor((x + 1) * sx));
          let t = 0, n = 0;
          for (let yy = ya; yy < yb && yy < img.h; yy++) for (let xx = xa; xx < xb && xx < img.w; xx++) { t += s[yy * img.w + xx]; n++; }
          d[y * nw + x] = n ? t / n : 0;
        }
      }
    }
    out.meta = img.meta;
    return out;
  }
  return warp(img, [nw / img.w, 0, 0.5 * nw / img.w - 0.5, 0, nh / img.h, 0.5 * nh / img.h - 0.5], { w: nw, h: nh, method });
}
function bin(img, f = 2) {
  const nw = Math.floor(img.w / f), nh = Math.floor(img.h / f), out = create(nw, nh, img.c);
  for (let k = 0; k < img.c; k++) {
    const s = img.ch[k], d = out.ch[k];
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let t = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) t += s[(y * f + j) * img.w + x * f + i];
      d[y * nw + x] = t / (f * f);
    }
  }
  out.meta = img.meta;
  return out;
}

/* ---------- conversions 8 bits (aperçus, PNG/JPEG) ---------- */
function toRGBA8(img, fn = null) {
  const n = img.w * img.h, out = new Uint8ClampedArray(n * 4);
  const r = img.ch[0], g = img.ch[img.c === 3 ? 1 : 0], b = img.ch[img.c === 3 ? 2 : 0];
  for (let i = 0; i < n; i++) {
    let R = r[i], G = g[i], B = b[i];
    if (fn) { R = fn(R, 0); G = fn(G, 1); B = fn(B, 2); }
    out[i * 4] = R * 255 + 0.5; out[i * 4 + 1] = G * 255 + 0.5; out[i * 4 + 2] = B * 255 + 0.5; out[i * 4 + 3] = 255;
  }
  return out;
}
function fromRGBA8(buf, w, h, { bgra = false, mono = 'auto' } = {}) {
  const n = w * h, img = create(w, h, 3), [r, g, b] = img.ch;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    r[i] = buf[p + (bgra ? 2 : 0)] / 255; g[i] = buf[p + 1] / 255; b[i] = buf[p + (bgra ? 0 : 2)] / 255;
  }
  if (mono === true || (mono === 'auto' && isGray(img))) return toMono(img);
  return img;
}
function isGray(img) {
  if (img.c === 1) return true;
  const [r, g, b] = img.ch, step = Math.max(1, Math.floor(r.length / 50000));
  for (let i = 0; i < r.length; i += step) if (Math.abs(r[i] - g[i]) > 1e-4 || Math.abs(r[i] - b[i]) > 1e-4) return false;
  return true;
}

module.exports = {
  create, fromChannels, clone, like, luminance, toMono, toColor, clampInPlace, map,
  minmax, mean, quantile, median, mad, stats, histogram,
  crop, flipH, flipV, rot90, sampleBilinear, sampleKernel, sampler, cubicW, lanczosW,
  invertAffine, composeAffine, warp, translate, rotate, resize, bin, toRGBA8, fromRGBA8, isGray
};
