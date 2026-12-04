'use strict';
/* Astrométrie : projection gnomonique (TAN), résolution d'une image (« plate solving ») par triangles
   contre un catalogue d'étoiles (CSV ra, dec, mag — par exemple Gaia), en-tête WCS, annotation des objets
   Messier / NGC / IC (catalogue OpenNGC), photométrie d'ouverture et courbe de lumière. */
const fs = require('fs');
const path = require('path');
const Img = require('./image');
const Stars = require('./stars');
const Match = require('./match');

const D2R = Math.PI / 180;

function toTangent(ra, dec, ra0, dec0) {
  const a = ra * D2R, d = dec * D2R, a0 = ra0 * D2R, d0 = dec0 * D2R;
  const cosc = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(a - a0);
  if (cosc <= 0) return null;
  const xi = Math.cos(d) * Math.sin(a - a0) / cosc, eta = (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(a - a0)) / cosc;
  return [xi / D2R, eta / D2R];
}
function fromTangent(xi, eta, ra0, dec0) {
  const x = xi * D2R, y = eta * D2R, d0 = dec0 * D2R, rho = Math.hypot(x, y);
  if (rho < 1e-12) return [ra0, dec0];
  const c = Math.atan(rho), sc = Math.sin(c), cc = Math.cos(c);
  const dec = Math.asin(cc * Math.sin(d0) + y * sc * Math.cos(d0) / rho);
  const ra = ra0 * D2R + Math.atan2(x * sc, rho * Math.cos(d0) * cc - y * Math.sin(d0) * sc);
  return [((ra / D2R) % 360 + 360) % 360, dec / D2R];
}
function separation(ra1, dec1, ra2, dec2) {
  const a = Math.sin((dec2 - dec1) * D2R / 2) ** 2 + Math.cos(dec1 * D2R) * Math.cos(dec2 * D2R) * Math.sin((ra2 - ra1) * D2R / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a))) / D2R;
}

/* WCS interne (pixels 0-based, y vers le bas) : { crval: [ra, dec], crpix: [x, y], cd: [[a, b], [c, d]] } (degrés/px) */
function pixToSky(wcs, x, y) {
  const dx = x - wcs.crpix[0], dy = y - wcs.crpix[1];
  return fromTangent(wcs.cd[0][0] * dx + wcs.cd[0][1] * dy, wcs.cd[1][0] * dx + wcs.cd[1][1] * dy, wcs.crval[0], wcs.crval[1]);
}
function skyToPix(wcs, ra, dec) {
  const t = toTangent(ra, dec, wcs.crval[0], wcs.crval[1]); if (!t) return null;
  const [[a, b], [c, d]] = wcs.cd, det = a * d - b * c;
  return [wcs.crpix[0] + (d * t[0] - b * t[1]) / det, wcs.crpix[1] + (-c * t[0] + a * t[1]) / det];
}
function pixelScale(wcs) { const [[a, b], [c, d]] = wcs.cd; return Math.sqrt(Math.abs(a * d - b * c)) * 3600; }
function rotationDeg(wcs) { const [[a, b], [c, d]] = wcs.cd; void b; void d; return Math.atan2(c, a) / D2R; }

/* en-tête FITS (rangée du bas = ligne 1, d'où le retournement pour une image affichée de haut en bas) */
function toHeader(wcs, h) {
  const [[a, b], [c, d]] = wcs.cd;
  return { CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', CUNIT1: 'deg', CUNIT2: 'deg', EQUINOX: 2000.0, RADESYS: 'ICRS',
    CRVAL1: wcs.crval[0], CRVAL2: wcs.crval[1], CRPIX1: wcs.crpix[0] + 1, CRPIX2: h - wcs.crpix[1],
    CD1_1: a, CD1_2: -b, CD2_1: c, CD2_2: -d };
}
function fromHeader(hd, h, flipped = true) {
  if (!hd || !/TAN/.test(String(hd.CTYPE1 || '')) || hd.CRVAL1 == null) return null;
  let cd;
  if (hd.CD1_1 != null) cd = [[hd.CD1_1, hd.CD1_2 || 0], [hd.CD2_1 || 0, hd.CD2_2]];
  else if (hd.CDELT1 != null) {
    const r = (hd.CROTA2 || 0) * D2R;
    cd = [[hd.CDELT1 * Math.cos(r), -hd.CDELT2 * Math.sin(r)], [hd.CDELT1 * Math.sin(r), hd.CDELT2 * Math.cos(r)]];
  } else return null;
  if (flipped) return { crval: [hd.CRVAL1, hd.CRVAL2], crpix: [hd.CRPIX1 - 1, h - hd.CRPIX2], cd: [[cd[0][0], -cd[0][1]], [cd[1][0], -cd[1][1]]] };
  return { crval: [hd.CRVAL1, hd.CRVAL2], crpix: [hd.CRPIX1 - 1, hd.CRPIX2 - 1], cd };
}

/* catalogue CSV : colonnes ra, dec (degrés ou « hh:mm:ss » / « ±dd:mm:ss »), mag facultative */
function parseAngle(s, hours) {
  s = String(s).trim(); if (s === '') return NaN;
  if (/[: hms]/.test(s) && /\d+[: h]\d+/.test(s)) {
    const p = s.replace(/[hdms°'"]/g, ' ').replace(/:/g, ' ').trim().split(/\s+/).map(Number), sign = /^-/.test(s) ? -1 : 1;
    const v = Math.abs(p[0]) + (p[1] || 0) / 60 + (p[2] || 0) / 3600; return sign * v * (hours ? 15 : 1);
  }
  return Number(s);
}
function loadCatalog(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  const head = lines[0].split(/[,;\t]/).map(s => s.trim().toLowerCase());
  const col = names => head.findIndex(hh => names.includes(hh));
  const ir = col(['ra', 'ra_icrs', 'raj2000', '_raj2000', 'alpha']), id = col(['dec', 'de', 'de_icrs', 'dej2000', '_dej2000', 'delta']);
  const im = col(['mag', 'phot_g_mean_mag', 'gmag', 'vmag', 'v', 'g']);
  if (ir < 0 || id < 0) throw new Error('catalogue : colonnes « ra » et « dec » introuvables');
  const out = [];
  for (const l of lines.slice(1)) {
    const c = l.split(/[,;\t]/), ra = parseAngle(c[ir], /:/.test(c[ir] || '')), dec = parseAngle(c[id], false);
    if (isFinite(ra) && isFinite(dec)) out.push({ ra, dec, mag: im >= 0 ? Number(c[im]) : 0 });
  }
  return out;
}

/* résolution : centre approximatif (ra0, dec0), rayon de recherche (°) et échelle approximative ("/px) */
function solve(img, catalog, { ra0, dec0, radius = 1.5, scale, nImg = 60, nCat = 150 } = {}) {
  if (!scale) throw new Error("échelle (\"/px) inconnue : renseignez la focale et la taille des pixels (Configuration) ou une échelle");
  const det = Stars.detect(img, { maxStars: nImg * 2 }).stars.filter(s => !s.sat).slice(0, nImg);
  if (det.length < 6) throw new Error('moins de 6 étoiles détectées : image non résoluble');
  const s = scale / 3600;
  const fieldR = Math.hypot(img.w, img.h) / 2 * s;   // demi-diagonale du champ (°)
  // centres candidats : le centre indiqué puis une spirale dans le rayon de recherche (pas ≈ demi-champ)
  const centers = [[ra0, dec0]];
  const stepD = Math.max(fieldR * 0.8, 0.05);
  for (let ring = 1; ring * stepD <= radius && centers.length < 200; ring++) {
    const n = Math.max(6, Math.round(2 * Math.PI * ring));
    for (let k = 0; k < n; k++) { const t = 2 * Math.PI * k / n; centers.push(fromTangent(ring * stepD * Math.cos(t), ring * stepD * Math.sin(t), ra0, dec0)); }
  }
  let best = null, near = null, center = null;
  for (const [cr, cd0] of centers) {
    const sub = catalog.filter(st => separation(st.ra, st.dec, cr, cd0) <= fieldR * 1.15).sort((a, b) => (a.mag || 99) - (b.mag || 99)).slice(0, nCat);
    if (sub.length < 6) continue;
    // repère du plan tangent en « pixels » attendus
    const cat = sub.map(c => { const t = toTangent(c.ra, c.dec, cr, cd0); return t && { x: -t[0] / s, y: -t[1] / s }; }).filter(Boolean);
    for (const sc of [1, 0.92, 1.08, 0.85, 1.18]) {
      const scaled = cat.map(c => ({ x: c.x / sc, y: c.y / sc }));
      const r = Match.matchStars(det, scaled, { tol: 0.01, inlierPx: 3, maxStars: Math.max(nImg, 80) });
      if (r && r.inliers >= 6 && (!best || r.inliers > best.r.inliers)) { best = { r, sc }; near = sub; center = [cr, cd0]; }
      if (best && best.r.inliers >= 12) break;
    }
    if (best && best.r.inliers >= 12) break;
  }
  if (best) { ra0 = center[0]; dec0 = center[1]; }
  if (!best) throw new Error('aucune correspondance avec le catalogue (vérifiez le centre, le rayon et l\'échelle)');
  // M : image → pseudo-pixels ; ξ = −s·sc·X, η = −s·sc·Y
  const M = best.r.M, k = -s * best.sc;
  const cd = [[k * M[0], k * M[1]], [k * M[3], k * M[4]]];
  const dt = M[0] * M[4] - M[1] * M[3];
  const crpix = [(-M[2] * M[4] + M[1] * M[5]) / dt, (M[2] * M[3] - M[0] * M[5]) / dt];
  let wcs = { crval: [ra0, dec0], crpix, cd };
  // recentrage : CRVAL au centre de l'image (projection plus exacte), puis affinage sur les appariements
  const c = pixToSky(wcs, img.w / 2, img.h / 2);
  wcs = refine(wcs, det, near, img.w, img.h, c);
  return Object.assign(wcs, { matched: wcs.matched, scaleArcsec: pixelScale(wcs), rotation: rotationDeg(wcs) });
}
/* ajustement linéaire (CD, CRPIX) sur les étoiles appariées, CRVAL au centre */
function refine(wcs, det, cat, w, h, center) {
  let cur = { crval: center, crpix: [w / 2, h / 2], cd: wcs.cd };
  // reprojection de la solution initiale avec le nouveau centre
  const p0 = skyToPix(wcs, center[0], center[1]); if (p0) cur.crpix = p0;
  for (let it = 0; it < 3; it++) {
    const pairs = [];
    for (const c of cat) {
      const p = skyToPix(cur, c.ra, c.dec); if (!p) continue;
      let bd = Infinity, bs = null; for (const s of det) { const d = Math.hypot(s.x - p[0], s.y - p[1]); if (d < bd) { bd = d; bs = s; } }
      if (bd < 4) { const t = toTangent(c.ra, c.dec, cur.crval[0], cur.crval[1]); pairs.push([[bs.x, bs.y], t]); }
    }
    if (pairs.length < 4) break;
    const A = Match.solveAffine(pairs.map(p => p[0]), pairs.map(p => p[1]));  // pixel → (ξ, η)
    if (!A) break;
    const cd = [[A[0], A[1]], [A[3], A[4]]], dt = A[0] * A[4] - A[1] * A[3];
    cur = { crval: cur.crval, cd, crpix: [(-A[2] * A[4] + A[1] * A[5]) / dt, (A[2] * A[3] - A[0] * A[5]) / dt], matched: pairs.length };
  }
  return cur;
}

/* objets du ciel profond (OpenNGC) dans le champ */
let NGC = null;
function loadNgc(file) {
  if (NGC) return NGC;
  const txt = fs.readFileSync(file || path.join(__dirname, '..', '..', 'data', 'openngc_lite.csv'), 'utf8').split(/\r?\n/).slice(1);
  NGC = txt.filter(Boolean).map(l => { const c = l.split(','); return { label: c[0], name: c[1], type: c[2], ra: +c[3], dec: +c[4], maj: +c[5] || 0, min: +c[6] || 0, pa: +c[7] || 0, mag: c[8] === '' ? null : +c[8], common: c.slice(9).join(',') }; });
  return NGC;
}
function objectsInField(wcs, w, h, { maxMag = 16, file = null } = {}) {
  const cat = loadNgc(file), c = pixToSky(wcs, w / 2, h / 2), diag = Math.hypot(w, h) / 2 * pixelScale(wcs) / 3600;
  const out = [];
  for (const o of cat) {
    if (separation(o.ra, o.dec, c[0], c[1]) > diag * 1.05) continue;
    if (o.mag != null && o.mag > maxMag && !/^M\s?\d/.test(o.label)) continue;
    const p = skyToPix(wcs, o.ra, o.dec); if (!p || p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) continue;
    out.push(Object.assign({}, o, { x: p[0], y: p[1], r: Math.max(6, (o.maj || 1) * 60 / 2 / pixelScale(wcs)) }));
  }
  return out.sort((a, b) => (a.mag || 99) - (b.mag || 99));
}

/* ---------- photométrie ---------- */
function aperture(img, x, y, r = 5, rin = 8, rout = 12) {
  const L = Img.luminance(img), bg = [];
  let s = 0, n = 0;
  for (let j = -rout; j <= rout; j++) for (let i = -rout; i <= rout; i++) {
    const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
    const d = Math.hypot(xx - x, yy - y), v = L[yy * img.w + xx];
    if (d <= r) { s += v; n++; } else if (d >= rin && d <= rout) bg.push(v);
  }
  bg.sort((a, b) => a - b);
  const b = bg.length ? bg[bg.length >> 1] : 0, sd = bg.length ? 1.4826 * bg.map(v => Math.abs(v - b)).sort((p, q) => p - q)[bg.length >> 1] : 0;
  const flux = s - n * b, err = Math.sqrt(Math.max(flux, 0) / 65535 + n * sd * sd) || 1e-9;
  return { flux, err, bg: b, n };
}
/* courbe de lumière : images déjà alignées ; cible et étoiles de comparaison en pixels ; times en jours juliens */
function lightCurve(images, times, target, comps, { r = 5 } = {}) {
  return images.map((im, i) => {
    const t = aperture(im, target[0], target[1], r, r + 3, r + 7);
    const cs = comps.map(c => aperture(im, c[0], c[1], r, r + 3, r + 7)).filter(c => c.flux > 0);
    const cf = cs.reduce((a, c) => a + c.flux, 0);
    const mag = t.flux > 0 && cf > 0 ? -2.5 * Math.log10(t.flux / cf) : NaN;
    const err = t.flux > 0 ? 1.0857 * Math.sqrt((t.err / t.flux) ** 2 + (cs.length ? cs.reduce((a, c) => a + (c.err / c.flux) ** 2, 0) / cs.length ** 2 : 0)) : NaN;
    return { jd: times[i], mag, err, flux: t.flux };
  });
}
function julianDate(d) { return d.getTime() / 86400000 + 2440587.5; }

module.exports = { toTangent, fromTangent, separation, pixToSky, skyToPix, pixelScale, rotationDeg, toHeader, fromHeader, parseAngle, loadCatalog, solve, objectsInField, loadNgc, aperture, lightCurve, julianDate };
