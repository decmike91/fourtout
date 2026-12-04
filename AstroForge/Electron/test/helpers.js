'use strict';
/* Données synthétiques à vérité connue pour les tests */
const Img = require('../src/core/image');

function rng(seed = 1) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

/* champ d'étoiles : n étoiles gaussiennes (fwhm), transformées par M (positions de référence → image), bruit σ */
function starField({ w = 256, h = 256, n = 60, fwhm = 3, seed = 3, noise = 0.01, bg = 0.1, M = [1, 0, 0, 0, 1, 0], color = false, stars = null } = {}) {
  const r = rng(seed);
  const list = stars || Array.from({ length: n }, () => ({ x: 10 + r() * (w - 20), y: 10 + r() * (h - 20), a: 0.1 + 0.7 * r() ** 2 }));
  const img = Img.create(w, h, color ? 3 : 1), s2 = (fwhm / 2.3548) ** 2;
  const nr = rng(seed * 7 + 11);
  for (let k = 0; k < img.c; k++) img.ch[k].fill(bg);
  for (const s of list) {
    const x = M[0] * s.x + M[1] * s.y + M[2], y = M[3] * s.x + M[4] * s.y + M[5];
    const R = Math.ceil(fwhm * 3);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = s.a * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * s2));
      for (let k = 0; k < img.c; k++) img.ch[k][yy * w + xx] += v * (color ? [1, 0.8, 0.6][k] : 1);
    }
  }
  if (noise) for (const a of img.ch) for (let q = 0; q < a.length; q++) a[q] += noise * gauss(nr);
  return { img, stars: list };
}
function rms(a, b, x0 = 0, y0 = 0, x1, y1, w) {
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const d = a[y * w + x] - b[y * w + x]; if (d === d) { s += d * d; n++; } }
  return Math.sqrt(s / n);
}
let count = 0, failed = 0;
function ok(c, m) { if (c) { count++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ ' + m); } }
function near(a, b, tol, m) { ok(Math.abs(a - b) <= tol, `${m} (${typeof a === 'number' ? a.toFixed(4) : a} ≈ ${b})`); }
function done(name) { console.log(failed ? `✗ ${name} : ${failed} échec(s), ${count} réussis` : `${name} : ${count} contrôles OK`); if (failed) process.exitCode = 1; }

module.exports = { rng, gauss, starField, rms, ok, near, done };
