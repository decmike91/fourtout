'use strict';
/* Couleur : saturation, vibrance, balance des blancs, neutralisation du fond, SCNR, TSL (HSL) par gamme,
   tonalité divisée, mappage de dégradé ; extraction de gradient (fond) ; masques. */
const Img = require('./image');
const F = require('./filters');
const Stars = require('./stars');

function rgb2hsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hue2rgb(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }
function hsl2rgb(h, s, l) {
  if (s <= 0) return [l, l, l];
  h = ((h % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

function perPixel(img, fn) {
  if (img.c !== 3) return Img.clone(img);
  const out = Img.like(img), [r, g, b] = img.ch, [R, G, B] = out.ch;
  for (let i = 0; i < r.length; i++) { const v = fn(r[i], g[i], b[i]); R[i] = v[0]; G[i] = v[1]; B[i] = v[2]; }
  out.meta = img.meta;
  return out;
}
function saturation(img, { amount = 1 } = {}) {
  return perPixel(img, (r, g, b) => { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; return [l + (r - l) * amount, l + (g - l) * amount, l + (b - l) * amount]; });
}
function vibrance(img, { amount = 1 } = {}) {
  return perPixel(img, (r, g, b) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx > 0 ? (mx - mn) / mx : 0;
    const k = 1 + (amount - 1) * (1 - sat), l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [l + (r - l) * k, l + (g - l) * k, l + (b - l) * k];
  });
}
function whiteBalance(img, { wr = 1, wg = 1, wb = 1 } = {}) {
  if (img.c !== 3) return Img.clone(img);
  const out = Img.like(img), gains = [wr, wg, wb];
  for (let k = 0; k < 3; k++) { const s = img.ch[k], d = out.ch[k]; for (let i = 0; i < s.length; i++) d[i] = s[i] * gains[k]; }
  out.meta = img.meta;
  return out;
}
/* fond neutre : le centile bas de chaque canal ramené au même niveau */
function backgroundNeutral(img, { percentile = 5, strength = 1 } = {}) {
  if (img.c !== 3) return Img.clone(img);
  const lv = img.ch.map(a => Img.quantile(a, percentile / 100, 500000)), target = (lv[0] + lv[1] + lv[2]) / 3;
  const out = Img.like(img);
  for (let k = 0; k < 3; k++) { const off = (target - lv[k]) * strength, s = img.ch[k], d = out.ch[k]; for (let i = 0; i < s.length; i++) d[i] = s[i] + off; }
  out.meta = img.meta;
  return out;
}
/* étalonnage des couleurs sur les étoiles : gains tels que la médiane des étoiles soit blanche (G2V ≈ blanc) */
function starColorCalibration(img) {
  if (img.c !== 3) return Img.clone(img);
  const { stars } = Stars.detect(img, { maxStars: 200 });
  const ratios = [[], [], []];
  for (const s of stars) {
    if (s.sat) continue;
    const x = Math.round(s.x), y = Math.round(s.y), q = y * img.w + x;
    const v = img.ch.map(a => a[q]); if (v.some(t => t <= 0)) continue;
    const m = (v[0] + v[1] + v[2]) / 3; for (let k = 0; k < 3; k++) ratios[k].push(m / v[k]);
  }
  const med = a => { a.sort((p, q) => p - q); return a.length ? a[a.length >> 1] : 1; };
  const g = ratios.map(med);
  return { image: whiteBalance(img, { wr: g[0] / g[1], wg: 1, wb: g[2] / g[1] }), gains: [g[0] / g[1], 1, g[2] / g[1]], stars: ratios[0].length };
}
function scnrGreen(img, { strength = 1 } = {}) {
  return perPixel(img, (r, g, b) => { const m = (r + b) / 2; const ng = g > m ? g - (g - m) * strength : g; return [r, ng, b]; });
}
/* TSL : teinte / saturation / luminosité globales + réglages par gamme (rouge, jaune, vert, cyan, bleu, magenta) */
function hsl(img, p = {}) {
  const ranges = [['r', 0], ['y', 60], ['g', 120], ['c', 180], ['b', 240], ['m', 300]];
  const hue = p.hue || 0, sat = p.sat == null ? 1 : p.sat, lum = p.lum || 0;
  return perPixel(img, (r, g, b) => {
    let [h, s, l] = rgb2hsl(r, g, b);
    let dh = hue, ds = sat;
    for (const [k, c] of ranges) {
      const d = Math.min(Math.abs(h - c), 360 - Math.abs(h - c)), wt = Math.max(0, 1 - d / 60);
      if (wt > 0) { dh += wt * (p[k + '_hue'] || 0); ds *= 1 + wt * ((p[k + '_sat'] == null ? 1 : p[k + '_sat']) - 1); }
    }
    h += dh; s = Math.min(1, s * ds); l = Math.min(1, Math.max(0, l + lum * (lum > 0 ? 1 - l : l)));
    return hsl2rgb(h, s, l);
  });
}
function splitTone(img, p = {}) {
  const f = p.force || 0; if (!f || img.c !== 3) return Img.clone(img);
  const sh = [p.sh_r ?? 0.5, p.sh_g ?? 0.5, p.sh_b ?? 0.5], hl = [p.hl_r ?? 0.5, p.hl_g ?? 0.5, p.hl_b ?? 0.5], bal = p.balance || 0;
  return perPixel(img, (r, g, b) => {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, t = Math.min(1, Math.max(0, l + bal * 0.5));
    const tint = [0, 1, 2].map(k => sh[k] * (1 - t) + hl[k] * t - 0.5);
    return [r + f * tint[0] * 0.5, g + f * tint[1] * 0.5, b + f * tint[2] * 0.5];
  });
}
function gradientMap(img, p = {}) {
  const it = p.intensity || 0; if (!it) return Img.clone(img);
  const stops = [[p.r0 ?? 0, p.g0 ?? 0, p.b0 ?? 0], [p.r1 ?? 0.5, p.g1 ?? 0.5, p.b1 ?? 0.5], [p.r2 ?? 1, p.g2 ?? 1, p.b2 ?? 1]];
  const col = Img.toColor(img), out = Img.create(img.w, img.h, 3), L = Img.luminance(col);
  for (let i = 0; i < L.length; i++) {
    const l = Math.min(1, Math.max(0, L[i])), seg = l < 0.5 ? 0 : 1, t = (l - seg * 0.5) * 2;
    for (let k = 0; k < 3; k++) { const m = stops[seg][k] * (1 - t) + stops[seg + 1][k] * t; out.ch[k][i] = col.ch[k][i] * (1 - it) + m * it; }
  }
  out.meta = img.meta;
  return out;
}
function shadowsHighlights(img, { shadows = 0, highlights = 0, radius = 24 } = {}) {
  if (!shadows && !highlights) return Img.clone(img);
  const L = Img.luminance(img), m = F.gaussian(L, img.w, img.h, radius / 2);
  const out = Img.like(img);
  for (let i = 0; i < L.length; i++) {
    const s = shadows * Math.pow(1 - m[i], 2) * 0.5, h = highlights * Math.pow(m[i], 2) * 0.5;
    for (let k = 0; k < img.c; k++) { const v = img.ch[k][i]; out.ch[k][i] = v + s * (1 - v) - h * v; }
  }
  out.meta = img.meta;
  return out;
}
function localContrast(img, { radius = 32, gain = 0 } = {}) {
  if (!gain) return Img.clone(img);
  const L = Img.luminance(img), b = F.gaussian(L, img.w, img.h, radius / 2), out = Img.like(img);
  for (let i = 0; i < L.length; i++) { const nl = L[i] + gain * (L[i] - b[i]), k = L[i] > 1e-6 ? nl / L[i] : 1; for (let c = 0; c < img.c; c++) out.ch[c][i] = img.ch[c][i] * k; }
  out.meta = img.meta;
  return out;
}

/* ---------- extraction de gradient : échantillons du fond sur une grille, ajustement polynomial ---------- */
function backgroundModel(a, w, h, { grid = 16, degree = 2, kernel = 0 } = {}) {
  if (kernel) { // fond par grandes cases (médiane), lissé : pour les gradients complexes
    const { bg } = Stars.background(a, w, h, kernel); return F.gaussian(bg, w, h, kernel / 2);
  }
  const pts = [], cw = w / grid, ch = h / grid;
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
    const v = [];
    for (let y = Math.floor(gy * ch); y < Math.floor((gy + 1) * ch); y += 2) for (let x = Math.floor(gx * cw); x < Math.floor((gx + 1) * cw); x += 2) v.push(a[y * w + x]);
    v.sort((p, q) => p - q); if (!v.length) continue;
    pts.push([(gx + 0.5) * cw / w * 2 - 1, (gy + 0.5) * ch / h * 2 - 1, v[Math.floor(v.length * 0.3)]]);
  }
  // rejet itératif des cases contenant de la nébulosité (résidus positifs forts)
  let coef = null, use = pts;
  for (let it = 0; it < 3; it++) {
    coef = polyFit(use, degree);
    const res = use.map(p => p[2] - polyEval(coef, degree, p[0], p[1]));
    const s = res.map(Math.abs).sort((x, y) => x - y)[res.length >> 1] * 1.4826 || 1e-6;
    use = use.filter((p, i) => res[i] < 2.5 * s);
    if (use.length < terms(degree) + 2) break;
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = polyEval(coef, degree, x / w * 2 - 1, y / h * 2 - 1);
  return out;
}
function terms(d) { return (d + 1) * (d + 2) / 2; }
function monomials(d, x, y) { const m = []; for (let i = 0; i <= d; i++) for (let j = 0; j <= d - i; j++) m.push(Math.pow(x, i) * Math.pow(y, j)); return m; }
function polyEval(c, d, x, y) { const m = monomials(d, x, y); let s = 0; for (let i = 0; i < m.length; i++) s += c[i] * m[i]; return s; }
function polyFit(pts, d) {
  const n = terms(d), A = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const [x, y, z] of pts) { const m = monomials(d, x, y); for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += m[i] * m[j]; A[i][n] += m[i] * z; } }
  for (let i = 0; i < n; i++) A[i][i] += 1e-9;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((row, i) => row[n] / row[i]);
}
function removeGradient(img, { kernel = 0, degree = 2, method = 'Soustraire' } = {}) {
  const out = Img.like(img);
  for (let k = 0; k < img.c; k++) {
    const a = img.ch[k], bg = backgroundModel(a, img.w, img.h, { degree, kernel }), med = Img.median(bg), d = out.ch[k];
    if (method === 'Diviser') for (let i = 0; i < a.length; i++) d[i] = a[i] / Math.max(1e-6, bg[i]) * med;
    else for (let i = 0; i < a.length; i++) d[i] = a[i] - bg[i] + med;
  }
  out.meta = img.meta;
  return out;
}

/* ---------- masques (0..1) ---------- */
const MASK_TYPES = ['Aucun', 'Luminance', 'Luminance inversée', 'Étoiles', 'Sans étoiles', 'Plage de luminance'];
function starMask(img, { grow = 2, threshold = 4 } = {}) {
  const L = Img.luminance(img), { bg, sigma } = Stars.background(L, img.w, img.h);
  const m = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) m[i] = L[i] - bg[i] > threshold * sigma ? 1 : 0;
  const g = F.morph(m, img.w, img.h, grow, 'max');
  return F.gaussian(g, img.w, img.h, Math.max(0.8, grow / 2));
}
function makeMask(img, type, { blur = 2, lo = 0.2, hi = 0.8, invert = false } = {}) {
  let m;
  const L = Img.luminance(img);
  if (type === 'Luminance') m = new Float32Array(L);
  else if (type === 'Luminance inversée') m = L.map(v => 1 - v);
  else if (type === 'Étoiles') m = starMask(img);
  else if (type === 'Sans étoiles') m = starMask(img).map(v => 1 - v);
  else if (type === 'Plage de luminance') m = L.map(v => v < lo ? Math.max(0, 1 - (lo - v) * 10) : v > hi ? Math.max(0, 1 - (v - hi) * 10) : 1);
  else return null;
  if (blur > 0 && type !== 'Étoiles' && type !== 'Sans étoiles') m = F.gaussian(m, img.w, img.h, blur);
  if (invert) m = m.map(v => 1 - v);
  return m;
}
/* résultat = original·(1 − masque) + traité·masque */
function applyMasked(orig, processed, mask) {
  if (!mask) return processed;
  const out = Img.like(processed), o = Img.toColor(orig);
  for (let k = 0; k < processed.c; k++) { const a = processed.c === 1 ? orig.ch[0] : o.ch[k], b = processed.ch[k], d = out.ch[k]; for (let i = 0; i < b.length; i++) d[i] = a[i] + (b[i] - a[i]) * mask[i]; }
  out.meta = processed.meta;
  return out;
}

/* réduction d'étoiles : érosion morphologique sous masque d'étoiles */
function starReduction(img, { amount = 0, iterations = 1 } = {}) {
  if (!amount) return Img.clone(img);
  const mask = starMask(img, { grow: 2 }), out = Img.like(img);
  for (let k = 0; k < img.c; k++) {
    let er = img.ch[k];
    for (let it = 0; it < iterations; it++) er = F.morph(er, img.w, img.h, 1, 'min');
    const s = img.ch[k], d = out.ch[k];
    for (let i = 0; i < s.length; i++) d[i] = s[i] + (er[i] - s[i]) * mask[i] * amount;
  }
  out.meta = img.meta;
  return out;
}
/* débruitage de la chrominance : luminance intacte, différences couleur lissées par ondelettes */
function chromaDenoise(img, { strength = 0, scales = 4 } = {}) {
  if (!strength || img.c !== 3) return Img.clone(img);
  const L = Img.luminance(img), out = Img.like(img), sig = Math.pow(2, scales - 1) * strength;
  for (let k = 0; k < 3; k++) {
    const d = new Float32Array(L.length); for (let i = 0; i < d.length; i++) d[i] = img.ch[k][i] - L[i];
    const s = F.gaussian(d, img.w, img.h, sig);
    for (let i = 0; i < d.length; i++) out.ch[k][i] = L[i] + s[i];
  }
  out.meta = img.meta;
  return out;
}

module.exports = { rgb2hsl, hsl2rgb, saturation, vibrance, whiteBalance, backgroundNeutral, starColorCalibration, scnrGreen, hsl, splitTone, gradientMap,
  shadowsHighlights, localContrast, backgroundModel, removeGradient, polyFit, polyEval, MASK_TYPES, starMask, makeMask, applyMasked, starReduction, chromaDenoise };
