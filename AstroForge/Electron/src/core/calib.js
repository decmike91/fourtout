'use strict';
/* Calibration : masters (offset/bias, dark, dark de flat, flat), soustraction et division sur l'image
   brute (matrice de Bayer conservée), mise à l'échelle optimisée du dark, correction cosmétique
   (pixels chauds et froids repérés sur le master dark). */
const Img = require('./image');
const Stack = require('./stack');

async function buildMaster(paths, load, { method = 'Sigma-clipping', kappa = 3, subtract = null, normalizeFlat = false, progress = null, label = 'Master' } = {}) {
  if (!paths || !paths.length) return null;
  let store = null;
  for (let i = 0; i < paths.length; i++) {
    let im = await load(paths[i]);
    if (subtract) im = subtractImg(im, subtract);
    if (normalizeFlat) { // chaque flat ramené à une médiane de 1 (pondération égale)
      for (let k = 0; k < im.c; k++) { const m = Img.median(im.ch[k], 500000) || 1; const a = im.ch[k]; for (let q = 0; q < a.length; q++) a[q] /= m; }
    }
    if (!store) store = new Stack.FrameStore(im.w, im.h, im.c);
    store.add(im);
    if (progress) progress(i + 1, paths.length, label + ' : lecture');
  }
  try {
    const m = Stack.combine(store, { method: paths.length >= 3 ? method : 'Moyenne', kappa });
    m.meta = { count: paths.length, header: {} };
    return m;
  } finally { store.cleanup(); }
}

function subtractImg(a, b, k = 1) {
  if (a.w !== b.w || a.h !== b.h) throw new Error(`master de taille différente (${b.w}×${b.h} au lieu de ${a.w}×${a.h})`);
  const out = Img.like(a);
  for (let c = 0; c < a.c; c++) { const x = a.ch[c], y = b.ch[Math.min(c, b.c - 1)], o = out.ch[c]; for (let i = 0; i < x.length; i++) o[i] = x[i] - k * y[i]; }
  out.meta = a.meta;
  return out;
}

/* facteur k minimisant le bruit de (light − k·dark) sur un échantillon (recherche dorée) */
function optimizeDarkScale(light, dark) {
  const a = light.ch[0], d = dark.ch[0], n = a.length, step = Math.max(1, Math.floor(n / 200000));
  const noise = k => {
    // différence seconde (passe-haut) : insensible aux gradients du ciel et du vignetage
    const v = []; for (let i = step; i < n - 1; i += step) v.push(2 * (a[i] - k * d[i]) - (a[i - 1] - k * d[i - 1]) - (a[i + 1] - k * d[i + 1]));
    v.sort((p, q) => p - q); const med = v[v.length >> 1]; const dv = v.map(x => Math.abs(x - med)).sort((p, q) => p - q); return dv[dv.length >> 1];
  };
  let lo = 0, hi = 3, g = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = noise(x1), f2 = noise(x2);
  for (let it = 0; it < 30; it++) {
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = noise(x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = noise(x2); }
  }
  return (lo + hi) / 2;
}

/* carte des pixels défectueux : écart au médian local > k·σ sur le master dark */
function hotPixelMap(dark, k = 6) {
  const a = dark.ch[0], w = dark.w, h = dark.h, med = Img.median(a), sig = 1.4826 * Img.mad(a, med) || 1e-5;
  const bad = new Uint8Array(w * h);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - med) > k * sig) { bad[i] = 1; n++; }
  return n > a.length * 0.01 ? new Uint8Array(w * h) : bad;   // plus de 1 % : carte jugée peu fiable
}
/* remplace les pixels défectueux par la médiane des voisins de même couleur (pas de 2 si matrice de Bayer) */
function cosmetic(img, bad, cfa = false) {
  const s = cfa ? 2 : 1, w = img.w, h = img.h;
  for (let c = 0; c < img.c; c++) {
    const a = img.ch[c];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!bad[y * w + x]) continue;
      const v = [];
      for (const [dx, dy] of [[-s, 0], [s, 0], [0, -s], [0, s], [-s, -s], [s, s], [-s, s], [s, -s]]) {
        const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && !bad[yy * w + xx]) v.push(a[yy * w + xx]);
      }
      if (v.length) { v.sort((p, q) => p - q); a[y * w + x] = v[v.length >> 1]; }
    }
  }
  return img;
}

/* calibre une image brute : (light − bias − k·dark) / flat normalisé ; masters = { bias, dark, flat, darkflat }
   Le dark est supposé contenir l'offset (non soustrait) sauf si darkHasBias = false. */
function calibrate(light, masters, { darkScale = 'auto', cosmeticCorr = true, cfa = false, badMap = null } = {}) {
  let out = Img.clone(light);
  const { bias, dark, flat } = masters;
  if (dark) {
    if (darkScale === 'auto' && bias) {
      const thermal = subtractImg(dark, bias), base = subtractImg(out, bias);
      const k = optimizeDarkScale(base, thermal);
      out = subtractImg(base, thermal, k);
      out.meta = Object.assign({}, light.meta, { darkScale: k });
    } else out = subtractImg(out, dark, typeof darkScale === 'number' ? darkScale : 1);
  } else if (bias) out = subtractImg(out, bias);
  if (flat) {
    for (let c = 0; c < out.c; c++) {
      const f = flat.ch[Math.min(c, flat.c - 1)], a = out.ch[c];
      if (cfa) {
        // normalisation par couleur de la matrice (2×2) pour ne pas teinter
        const m = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
        for (let y = 0; y < flat.h; y += 2) for (let x = 0; x < flat.w; x += 2) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const q = (y + j) * flat.w + x + i; if (q < f.length) { m[j * 2 + i] += f[q]; cnt[j * 2 + i]++; } }
        for (let t = 0; t < 4; t++) m[t] = m[t] / Math.max(1, cnt[t]) || 1;
        for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) { const q = y * out.w + x, v = f[q] / m[(y & 1) * 2 + (x & 1)]; a[q] = v > 0.05 ? a[q] / v : a[q]; }
      } else {
        const m = Img.median(f, 500000) || 1;
        for (let q = 0; q < a.length; q++) { const v = f[q] / m; a[q] = v > 0.05 ? a[q] / v : a[q]; }
      }
    }
  }
  if (cosmeticCorr && badMap) cosmetic(out, badMap, cfa);
  for (const a of out.ch) for (let i = 0; i < a.length; i++) if (a[i] < 0) a[i] = 0;
  out.meta = Object.assign({}, light.meta, out.meta);
  return out;
}

module.exports = { buildMaster, subtractImg, optimizeDarkScale, hotPixelMap, cosmetic, calibrate };
