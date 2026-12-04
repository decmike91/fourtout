'use strict';
/* Analyse des brutes : nombre d'étoiles, FWHM, excentricité, fond, bruit, SNR ; repérage des images
   aberrantes (nuages, traînées, mise au point) et poids d'empilement. */
const Img = require('./image');
const Stars = require('./stars');

const WEIGHT_MODES = ['Aucune', 'SNR', 'FWHM', 'Mixte'];

function analyze(img) {
  const { stars, sigma, background } = Stars.detect(img, { maxStars: 300 });
  const good = stars.filter(s => !s.sat && s.fwhm > 0.8 && s.fwhm < 30);
  const med = arr => { if (!arr.length) return NaN; const a = [...arr].sort((p, q) => p - q); return a[a.length >> 1]; };
  const fwhm = med(good.map(s => s.fwhm)), ecc = med(good.map(s => s.ecc));
  const signal = med(good.slice(0, 50).map(s => s.peak));
  return { stars: stars.length, fwhm, ecc, background, noise: sigma, snr: signal && sigma ? signal / sigma : 0, starList: stars };
}

/* marque les images aberrantes (écart robuste > k·σ dans le mauvais sens) */
function flagOutliers(rows, k = 3) {
  const robust = vals => { const v = vals.filter(x => isFinite(x)).sort((p, q) => p - q); if (!v.length) return [NaN, NaN]; const m = v[v.length >> 1]; const d = v.map(x => Math.abs(x - m)).sort((p, q) => p - q); return [m, 1.4826 * d[d.length >> 1] || 1e-9]; };
  const [mf, sf] = robust(rows.map(r => r.fwhm)), [ms, ss] = robust(rows.map(r => r.stars)), [mb, sb] = robust(rows.map(r => r.background)), [me, se] = robust(rows.map(r => r.ecc));
  for (const r of rows) {
    const why = [];
    if (isFinite(r.fwhm) && r.fwhm > mf + k * sf && r.fwhm > mf * 1.15) why.push('FWHM élevée');
    if (r.stars < ms - k * ss && r.stars < ms * 0.6) why.push("peu d'étoiles");
    if (r.background > mb + k * sb && r.background > mb * 1.2) why.push('fond élevé');
    if (isFinite(r.ecc) && r.ecc > me + k * se && r.ecc > 0.6) why.push('étoiles allongées');
    if (!r.stars) why.push('aucune étoile');
    r.reject = why.length > 0; r.reason = why.join(', ');
  }
  return rows;
}

function weights(rows, mode = 'Mixte') {
  if (mode === 'Aucune') return rows.map(() => 1);
  const w = rows.map(r => {
    const snr = r.snr > 0 ? r.snr : 1, f = r.fwhm > 0 ? r.fwhm : 1;
    if (mode === 'SNR') return snr * snr;
    if (mode === 'FWHM') return 1 / (f * f);
    return snr / (f * f);
  });
  const m = Math.max(...w); return w.map(x => x / m);
}

module.exports = { analyze, flagOutliers, weights, WEIGHT_MODES };
