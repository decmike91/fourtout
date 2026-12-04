'use strict';
/* Empilement : moyenne, médiane, sigma-clipping, winsorisé, rejet min/max, pondéré.
   Les images (déjà alignées) sont écrites dans des fichiers temporaires float32 puis combinées par
   bandes de lignes : la mémoire utilisée ne dépend pas du nombre d'images. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Img = require('./image');

const METHODS = ['Moyenne', 'Médiane', 'Sigma-clipping', 'Winsorisé', 'Min/Max', 'Pourcentile'];

class FrameStore {
  constructor(w, h, c, dir) {
    this.w = w; this.h = h; this.c = c;
    this.dir = dir || fs.mkdtempSync(path.join(process.env.ASTROFORGE_TMP && fs.existsSync(process.env.ASTROFORGE_TMP) ? process.env.ASTROFORGE_TMP : os.tmpdir(), 'astroforge-pile-'));
    this.files = []; this.weights = []; this.norm = [];
  }
  get count() { return this.files.length; }
  add(img, weight = 1) {
    if (img.w !== this.w || img.h !== this.h) throw new Error(`taille différente (${img.w}×${img.h} au lieu de ${this.w}×${this.h})`);
    const f = path.join(this.dir, `img_${String(this.files.length).padStart(5, '0')}.f32`);
    const fd = fs.openSync(f, 'w');
    const cc = Img.toColor(img);
    for (let k = 0; k < this.c; k++) { const a = this.c === 1 ? img.ch[0] : cc.ch[k]; fs.writeSync(fd, Buffer.from(a.buffer, a.byteOffset, a.byteLength)); }
    fs.closeSync(fd);
    this.files.push(f); this.weights.push(weight); this.norm.push(null);
  }
  /* lignes [y0, y1) du canal k de l'image i */
  readRows(i, k, y0, y1, out) {
    const fd = fs.openSync(this.files[i], 'r');
    const n = (y1 - y0) * this.w, buf = Buffer.from(out.buffer, out.byteOffset, n * 4);
    fs.readSync(fd, buf, 0, n * 4, (k * this.w * this.h + y0 * this.w) * 4);
    fs.closeSync(fd);
    return out;
  }
  readImage(i) {
    const img = Img.create(this.w, this.h, this.c);
    for (let k = 0; k < this.c; k++) this.readRows(i, k, 0, this.h, img.ch[k]);
    return img;
  }
  cleanup() { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (e) { /* ignoré */ } }
}

/* normalisation globale : pour chaque image et canal, échelle et décalage (médiane, MAD) vers la référence */
function computeNormalization(store, mode = 'Additive + échelle', refIndex = 0) {
  if (mode === 'Aucune') { store.norm = store.files.map(() => null); return; }
  const st = [];
  for (let i = 0; i < store.count; i++) {
    const s = [];
    for (let k = 0; k < store.c; k++) {
      const a = new Float32Array(store.w * store.h);
      store.readRows(i, k, 0, store.h, a);
      const med = Img.median(a, 300000), m = Img.mad(a, med, 300000) || 1e-6;
      s.push({ med, mad: m });
    }
    st.push(s);
  }
  const ref = st[refIndex];
  store.norm = st.map(s => s.map((v, k) => {
    if (mode === 'Additive') return { a: 1, b: ref[k].med - v.med };
    if (mode === 'Multiplicative') return { a: ref[k].med / (v.med || 1e-6), b: 0 };
    const a = ref[k].mad / v.mad; return { a, b: ref[k].med - a * v.med };   // additive + échelle
  }));
}

/* combinaison d'une colonne de valeurs (tableau v de longueur n, poids wt) */
function combineColumn(v, wt, n, method, p, tmp) {
  if (method === 'Moyenne') { let s = 0, sw = 0; for (let i = 0; i < n; i++) { if (v[i] !== v[i]) continue; s += v[i] * wt[i]; sw += wt[i]; } return sw ? s / sw : 0; }
  for (let i = 0; i < n; i++) tmp[i] = v[i];
  const t = tmp.subarray(0, n).sort();
  let m = n; while (m > 0 && t[m - 1] !== t[m - 1]) m--;   // NaN à la fin
  if (!m) return 0;
  const med = m & 1 ? t[m >> 1] : 0.5 * (t[m / 2 - 1] + t[m / 2]);
  if (method === 'Médiane') return med;
  if (method === 'Min/Max') {
    const lo = Math.min(p.rejLow || 1, Math.floor((m - 1) / 2)), hi = Math.min(p.rejHigh || 1, m - 1 - lo);
    let s = 0; for (let i = lo; i < m - hi; i++) s += t[i]; return s / Math.max(1, m - hi - lo);
  }
  if (method === 'Pourcentile') {
    const lo = med * (1 - (p.pLow || 0.2)), hi = med * (1 + (p.pHigh || 0.1));
    let s = 0, c = 0; for (let i = 0; i < m; i++) if (t[i] >= lo && t[i] <= hi) { s += t[i]; c++; } return c ? s / c : med;
  }
  const kl = p.kappaLow || p.kappa || 3, kh = p.kappaHigh || p.kappa || 3, iters = p.iterations || 5;
  // sigma-clipping / winsorisé, pondéré : départ robuste (médiane, MAD)
  let center = med, sigma;
  { let d = 0; const dv = new Float32Array(m); for (let i = 0; i < m; i++) dv[i] = Math.abs(t[i] - med); dv.sort(); d = dv[m >> 1]; sigma = 1.4826 * d; }
  if (!(sigma > 0)) { let s = 0, sw = 0; for (let i = 0; i < n; i++) if (v[i] === v[i]) { s += v[i] * wt[i]; sw += wt[i]; } return sw ? s / sw : med; }
  for (let it = 0; it < iters; it++) {
    let s = 0, sw = 0, s2 = 0, cnt = 0;
    const lo = center - kl * sigma, hi = center + kh * sigma;
    for (let i = 0; i < n; i++) {
      let x = v[i]; if (x !== x) continue;
      if (method === 'Winsorisé') x = x < lo ? lo : x > hi ? hi : x;
      else if (x < lo || x > hi) continue;
      s += x * wt[i]; sw += wt[i]; s2 += x * x; cnt++;
    }
    if (!sw) break;
    const nc = s / sw, ns = cnt > 1 ? Math.sqrt(Math.max(0, s2 / cnt - (s / sw) ** 2)) : sigma;
    const done = Math.abs(nc - center) < 1e-7 && Math.abs(ns - sigma) < 1e-7;
    center = nc; sigma = method === 'Winsorisé' ? Math.max(ns * 1.134, 1e-9) : Math.max(ns, 1e-9);
    if (done) break;
  }
  return center;
}

/* empile le magasin d'images ; renvoie { image, rejected } */
function combine(store, { method = 'Sigma-clipping', kappa = 3, kappaLow, kappaHigh, iterations = 5, rejLow = 1, rejHigh = 1, weights = null, progress = null, rowsPerBlock = 0 } = {}) {
  const { w, h, c } = store, n = store.count;
  if (!n) throw new Error('aucune image à empiler');
  const wt = Float32Array.from(weights || store.weights);
  const out = Img.create(w, h, c);
  const rows = rowsPerBlock || Math.max(1, Math.min(h, Math.floor(64e6 / (n * w * 4))));
  const blocks = []; for (let i = 0; i < n; i++) blocks.push(new Float32Array(rows * w));
  const col = new Float32Array(n), tmp = new Float32Array(n);
  const p = { kappa, kappaLow, kappaHigh, iterations, rejLow, rejHigh };
  let done = 0; const total = c * h;
  for (let k = 0; k < c; k++) {
    for (let y0 = 0; y0 < h; y0 += rows) {
      const y1 = Math.min(h, y0 + rows), m = (y1 - y0) * w;
      for (let i = 0; i < n; i++) {
        store.readRows(i, k, y0, y1, blocks[i]);
        const nm = store.norm[i] && store.norm[i][k];
        if (nm) { const b = blocks[i]; for (let q = 0; q < m; q++) b[q] = b[q] * nm.a + nm.b; }
      }
      const o = out.ch[k];
      for (let q = 0; q < m; q++) {
        for (let i = 0; i < n; i++) col[i] = blocks[i][q];
        o[y0 * w + q] = combineColumn(col, wt, n, method, p, tmp);
      }
      done += y1 - y0;
      if (progress) progress(done, total, 'Empilement');
    }
  }
  return out;
}

/* empilement direct d'images en mémoire (petits volumes : masters, tests, planétaire) */
function stackImages(images, opts = {}) {
  const f = images[0], store = new FrameStore(f.w, f.h, f.c);
  try {
    images.forEach((im, i) => store.add(im, opts.weights ? opts.weights[i] : 1));
    if (opts.normalize) computeNormalization(store, opts.normalize);
    return combine(store, opts);
  } finally { store.cleanup(); }
}

module.exports = { FrameStore, combine, combineColumn, computeNormalization, stackImages, METHODS };
