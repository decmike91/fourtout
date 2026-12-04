'use strict';
/* Filtres de base sur canaux Float32Array (w×h) : convolutions séparables, flou gaussien,
   filtre médian, morphologie, ondelettes à trous (B3-spline), déconvolution Richardson-Lucy. */

function convolveSep(a, w, h, k) {
  const r = (k.length - 1) >> 1, tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { let xx = x + i; xx = xx < 0 ? -xx : xx >= w ? 2 * w - 2 - xx : xx; if (xx < 0) xx = 0; s += a[o + xx] * k[i + r]; }
      tmp[o + x] = s;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { let yy = y + i; yy = yy < 0 ? -yy : yy >= h ? 2 * h - 2 - yy : yy; if (yy < 0) yy = 0; s += tmp[yy * w + x] * k[i + r]; }
      out[y * w + x] = s;
    }
  }
  return out;
}
function gaussKernel(sigma) {
  const r = Math.max(1, Math.ceil(3 * sigma)), k = new Float32Array(2 * r + 1);
  let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-i * i / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}
/* flou gaussien ; grand sigma : réduction, flou, agrandissement (rapide et suffisant pour les fonds) */
function gaussian(a, w, h, sigma) {
  if (sigma <= 0) return new Float32Array(a);
  if (sigma > 12 && w > 64 && h > 64) {
    const f = Math.floor(sigma / 4), sw = Math.ceil(w / f), sh = Math.ceil(h / f), small = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      let t = 0, n = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const yy = y * f + j, xx = x * f + i; if (yy < h && xx < w) { t += a[yy * w + xx]; n++; } }
      small[y * sw + x] = t / n;
    }
    const b = convolveSep(small, sw, sh, gaussKernel(sigma / f));
    return upsample(b, sw, sh, w, h, f);
  }
  return convolveSep(a, w, h, gaussKernel(sigma));
}
function upsample(b, sw, sh, w, h, f) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / f - 0.5)), y0 = Math.floor(fy), y1 = Math.min(y0 + 1, sh - 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / f - 0.5)), x0 = Math.floor(fx), x1 = Math.min(x0 + 1, sw - 1), tx = fx - x0;
      out[y * w + x] = (b[y0 * sw + x0] * (1 - tx) + b[y0 * sw + x1] * tx) * (1 - ty) + (b[y1 * sw + x0] * (1 - tx) + b[y1 * sw + x1] * tx) * ty;
    }
  }
  return out;
}
function boxBlur(a, w, h, r) { const k = new Float32Array(2 * r + 1).fill(1 / (2 * r + 1)); return convolveSep(a, w, h, k); }

/* médian 3×3 / 5×5 (tri d'une petite fenêtre) */
function median(a, w, h, r = 1) {
  const out = new Float32Array(w * h), n = (2 * r + 1) ** 2, buf = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let k = 0;
    for (let j = -r; j <= r; j++) { const yy = Math.min(h - 1, Math.max(0, y + j)); for (let i = -r; i <= r; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); buf[k++] = a[yy * w + xx]; } }
    buf.sort(); out[y * w + x] = buf[n >> 1];
  }
  return out;
}
/* morphologie : min / max sur un disque de rayon r (séparable en carré pour la rapidité si square) */
function morph(a, w, h, r, op = 'min') {
  const isMin = op === 'min', tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = isMin ? Infinity : -Infinity;
    for (let i = -r; i <= r; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)), t = a[y * w + xx]; v = isMin ? (t < v ? t : v) : (t > v ? t : v); }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = isMin ? Infinity : -Infinity;
    for (let j = -r; j <= r; j++) { const yy = Math.min(h - 1, Math.max(0, y + j)), t = tmp[yy * w + x]; v = isMin ? (t < v ? t : v) : (t > v ? t : v); }
    out[y * w + x] = v;
  }
  return out;
}

/* ondelettes à trous (B3-spline 1/16·[1 4 6 4 1]) : renvoie [w1 … wn, résidu] */
function atrous(a, w, h, levels = 6) {
  const layers = [];
  let cur = new Float32Array(a);
  for (let l = 0; l < levels; l++) {
    const step = 1 << l, k = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
    const tmp = new Float32Array(w * h), next = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -2; i <= 2; i++) { let xx = x + i * step; if (xx < 0) xx = -xx; if (xx >= w) xx = 2 * w - 2 - xx; if (xx < 0 || xx >= w) xx = Math.min(w - 1, Math.max(0, xx)); s += cur[y * w + xx] * k[i + 2]; }
      tmp[y * w + x] = s;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -2; i <= 2; i++) { let yy = y + i * step; if (yy < 0) yy = -yy; if (yy >= h) yy = 2 * h - 2 - yy; if (yy < 0 || yy >= h) yy = Math.min(h - 1, Math.max(0, yy)); s += tmp[yy * w + x] * k[i + 2]; }
      next[y * w + x] = s;
    }
    const layer = new Float32Array(w * h);
    for (let i = 0; i < layer.length; i++) layer[i] = cur[i] - next[i];
    layers.push(layer);
    cur = next;
  }
  layers.push(cur);
  return layers;
}
/* recomposition avec gains par couche et seuil de débruitage (k·σ du bruit estimé par couche) */
function atrousRecompose(layers, gains, denoise = []) {
  const n = layers[0].length, out = new Float32Array(layers[layers.length - 1]);
  for (let l = 0; l < layers.length - 1; l++) {
    const g = gains[l] == null ? 1 : gains[l], dn = denoise[l] || 0, L = layers[l];
    let thr = 0;
    if (dn > 0) {
      const step = Math.max(1, Math.floor(n / 200000)), s = [];
      for (let i = 0; i < n; i += step) s.push(Math.abs(L[i]));
      s.sort((x, y) => x - y);
      thr = dn * 1.4826 * s[s.length >> 1] * 3;
    }
    for (let i = 0; i < n; i++) {
      let v = L[i];
      if (thr) { const av = Math.abs(v); v = av <= thr ? 0 : Math.sign(v) * (av - thr); }
      out[i] += g * v;
    }
  }
  return out;
}

/* déconvolution Richardson-Lucy, PSF gaussienne (sigma en pixels), régularisation légère */
function richardsonLucy(a, w, h, sigma, iterations = 10) {
  const eps = 1e-6;
  let est = new Float32Array(a);
  for (let it = 0; it < iterations; it++) {
    const conv = gaussian(est, w, h, sigma), ratio = new Float32Array(w * h);
    for (let i = 0; i < ratio.length; i++) ratio[i] = a[i] / Math.max(conv[i], eps);
    const corr = gaussian(ratio, w, h, sigma);
    for (let i = 0; i < est.length; i++) { const v = est[i] * corr[i]; est[i] = v < 0 ? 0 : v > 4 ? 4 : v; }
  }
  return est;
}
/* filtre bilatéral approché (domaine spatial gaussien σs, intensité σr) sur fenêtre réduite */
function bilateral(a, w, h, sigmaS = 2, sigmaR = 0.05) {
  const r = Math.ceil(2 * sigmaS), out = new Float32Array(w * h), ws = [];
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) ws.push(Math.exp(-(i * i + j * j) / (2 * sigmaS * sigmaS)));
  const inv = 1 / (2 * sigmaR * sigmaR);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = a[y * w + x]; let s = 0, n = 0, k = 0;
    for (let j = -r; j <= r; j++) { const yy = Math.min(h - 1, Math.max(0, y + j)); for (let i = -r; i <= r; i++, k++) { const xx = Math.min(w - 1, Math.max(0, x + i)), v = a[yy * w + xx], d = v - c, wt = ws[k] * Math.exp(-d * d * inv); s += v * wt; n += wt; } }
    out[y * w + x] = s / n;
  }
  return out;
}
/* netteté : masque flou */
function unsharp(a, w, h, sigma, amount) {
  const b = gaussian(a, w, h, sigma), out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = a[i] + amount * (a[i] - b[i]);
  return out;
}
/* laplacien (énergie de netteté) */
function laplacianVariance(a, w, h, x0 = 0, y0 = 0, x1 = w, y1 = h) {
  let s = 0, s2 = 0, n = 0;
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
    const i = y * w + x, v = 4 * a[i] - a[i - 1] - a[i + 1] - a[i - w] - a[i + w];
    s += v; s2 += v * v; n++;
  }
  if (!n) return 0;
  const m = s / n; return s2 / n - m * m;
}

module.exports = { convolveSep, gaussKernel, gaussian, upsample, boxBlur, median, morph, atrous, atrousRecompose, richardsonLucy, bilateral, unsharp, laplacianVariance };
