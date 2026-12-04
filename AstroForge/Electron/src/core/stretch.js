'use strict';
/* Étirements : fonction de transfert des tons moyens (MTF), étirement automatique (médiane / MAD,
   comme l'« Auto STF » de PixInsight), GHS (étirement hyperbolique généralisé), arcsinh, niveaux. */
const Img = require('./image');

function mtf(m, x) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  if (m === 0.5) return x;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}
/* paramètres d'étirement automatique (par canal ou liés) : { c0 (point noir), m (tons moyens) } */
function autoParams(a, { shadowsClip = -2.8, targetBg = 0.25 } = {}) {
  const med = Img.median(a, 500000), mad = Img.mad(a, med, 500000) * 1.4826;
  const c0 = Math.max(0, Math.min(1, med + shadowsClip * mad));
  const x = (med - c0) / Math.max(1e-6, 1 - c0);
  // tons moyens m tel que mtf(m, x) = targetBg
  const m = x <= 0 ? 0.5 : mtf(targetBg, x);
  return { c0, m: Math.max(1e-4, Math.min(0.9999, m)) };
}
function applyParams(v, { c0, m }) { return mtf(m, (v - c0) / Math.max(1e-6, 1 - c0)); }
function autoStretch(img, { shadowsClip = -2.8, targetBg = 0.25, linked = false } = {}) {
  const out = Img.like(img);
  if (linked || img.c === 1) {
    const p = autoParams(Img.luminance(img), { shadowsClip, targetBg });
    for (let k = 0; k < img.c; k++) { const s = img.ch[k], d = out.ch[k]; for (let i = 0; i < s.length; i++) d[i] = applyParams(s[i], p); }
  } else {
    for (let k = 0; k < img.c; k++) { const p = autoParams(img.ch[k], { shadowsClip, targetBg }), s = img.ch[k], d = out.ch[k]; for (let i = 0; i < s.length; i++) d[i] = applyParams(s[i], p); }
  }
  out.meta = img.meta;
  return out;
}
/* table de correspondance (aperçus rapides) : 4096 entrées */
function lutFromParams(p) { const L = new Float32Array(4096); for (let i = 0; i < 4096; i++) L[i] = applyParams(i / 4095, p); return L; }

/* GHS (Generalised Hyperbolic Stretch, D. Payne & M. Cranfield) : D intensité, b forme, SP point de symétrie,
   LP / HP protections des ombres et hautes lumières */
function ghsCurve(D, b, SP, LP = 0, HP = 1) {
  if (D <= 0) return x => x;
  LP = Math.min(LP, SP); HP = Math.max(HP, SP);
  const T = (x) => { // transformation de base centrée sur 0, x ≥ 0
    if (b === -1) return Math.log1p(D * x);
    if (b < 0) return (1 - Math.pow(1 - b * D * x, (b + 1) / b)) / (D * (b + 1));
    if (b === 0) return 1 - Math.exp(-D * x);
    return 1 - Math.pow(1 + b * D * x, -1 / b);
  };
  const dT = (x) => {
    if (b === -1) return D / (1 + D * x);
    if (b < 0) return Math.pow(1 - b * D * x, (b + 1) / b - 1);
    if (b === 0) return D * Math.exp(-D * x);
    return D * Math.pow(1 + b * D * x, -1 / b - 1);
  };
  // fonction impaire autour de SP, prolongée linéairement en dessous de LP et au-dessus de HP
  const f = (x) => (x >= SP ? T(x - SP) : -T(SP - x));
  const fLP = f(LP), dLP = dT(SP - LP), fHP = f(HP), dHP = dT(HP - SP);
  const g = (x) => {
    if (x < LP) return fLP + (x - LP) * dLP;
    if (x > HP) return fHP + (x - HP) * dHP;
    return f(x);
  };
  const g0 = g(0), g1 = g(1);
  return x => (g(Math.min(1, Math.max(0, x))) - g0) / (g1 - g0);
}
function ghs(img, { D = 0, b = 0, SP = 0, LP = 0, HP = 1, method = 'Canaux' } = {}) {
  const f = ghsCurve(D, b, SP, LP, HP);
  if (method.startsWith('Lum') && img.c === 3) return lumPreserving(img, f);
  return Img.map(img, v => f(v));
}
/* étirement appliqué à la luminance, chrominance conservée (rapports R:V:B) */
function lumPreserving(img, f) {
  const out = Img.like(img), L = Img.luminance(img);
  for (let i = 0; i < L.length; i++) {
    const l = L[i], nl = f(l), k = l > 1e-6 ? nl / l : 0;
    let r = img.ch[0][i] * k, g = img.ch[1][i] * k, b = img.ch[2][i] * k;
    const m = Math.max(r, g, b); if (m > 1) { r /= m; g /= m; b /= m; }
    out.ch[0][i] = r; out.ch[1][i] = g; out.ch[2][i] = b;
  }
  out.meta = img.meta;
  return out;
}
function arcsinh(img, { stretch = 0, black = 0 } = {}) {
  if (stretch <= 0) return Img.clone(img);
  const s = stretch, norm = Math.asinh(s);
  const f = l => Math.asinh(s * Math.max(0, (l - black) / (1 - black))) / norm;
  if (img.c === 3) return lumPreserving(img, f);
  return Img.map(img, f);
}
function levels(img, { black = 0, gamma = 1, white = 1 } = {}) {
  const r = Math.max(1e-6, white - black), ig = 1 / gamma;
  return Img.map(img, v => { const x = Math.min(1, Math.max(0, (v - black) / r)); return Math.pow(x, ig); });
}
/* courbe par points de contrôle (spline monotone de Fritsch-Carlson) */
function curve(points) {
  const P = points.slice().sort((a, b) => a[0] - b[0]);
  if (P.length < 2) return x => x;
  const n = P.length, d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / Math.max(1e-9, P[i + 1][0] - P[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  return x => {
    if (x <= P[0][0]) return P[0][1]; if (x >= P[n - 1][0]) return P[n - 1][1];
    let i = 0; while (x > P[i + 1][0]) i++;
    const h = P[i + 1][0] - P[i][0], t = (x - P[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * P[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * P[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

module.exports = { mtf, autoParams, applyParams, autoStretch, lutFromParams, ghsCurve, ghs, arcsinh, levels, curve, lumPreserving };
