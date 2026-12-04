'use strict';
/* Détection et mesure des étoiles : fond par maillage (médianes), seuil k·σ, maxima locaux,
   centroïde pondéré, flux, FWHM et excentricité par moments du second ordre. */
const Img = require('./image');
const F = require('./filters');

/* carte de fond : médianes par cases (étoiles rejetées par écrêtage), lissées et interpolées */
function background(a, w, h, cell = 64) {
  const nx = Math.max(1, Math.round(w / cell)), ny = Math.max(1, Math.round(h / cell)), grid = new Float32Array(nx * ny), sig = new Float32Array(nx * ny);
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const x0 = Math.floor(gx * w / nx), x1 = Math.floor((gx + 1) * w / nx), y0 = Math.floor(gy * h / ny), y1 = Math.floor((gy + 1) * h / ny);
    const vals = [];
    const step = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 4000)));
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) vals.push(a[y * w + x]);
    vals.sort((p, q) => p - q);
    let lo = 0, hi = vals.length;
    let med = vals[(lo + hi) >> 1], s = 0;
    for (let it = 0; it < 3; it++) {
      med = vals[(lo + hi) >> 1];
      const d = []; for (let i = lo; i < hi; i++) d.push(Math.abs(vals[i] - med)); d.sort((p, q) => p - q);
      s = 1.4826 * (d[d.length >> 1] || 0);
      while (hi > lo + 1 && vals[hi - 1] > med + 3 * s) hi--;
      while (lo < hi - 1 && vals[lo] < med - 3 * s) lo++;
    }
    grid[gy * nx + gx] = med; sig[gy * nx + gx] = s;
  }
  const smooth = nx >= 3 && ny >= 3 ? F.median(grid, nx, ny, 1) : grid;
  const bg = F.upsample(smooth, nx, ny, w, h, w / nx);
  const sorted = Array.from(sig).sort((p, q) => p - q);
  return { bg, sigma: sorted[sorted.length >> 1] || 1e-4 };
}

function detect(img, { k = 5, maxStars = 600, minArea = 3, radius = 6, satLevel = 0.98, border = 8 } = {}) {
  const w = img.w, h = img.h, a = Img.luminance(img);
  const { bg, sigma } = background(a, w, h);
  const sub = new Float32Array(w * h);
  for (let i = 0; i < sub.length; i++) sub[i] = a[i] - bg[i];
  const sm = F.gaussian(sub, w, h, 1.0);
  const thr = k * sigma * 0.6;   // seuil sur l'image lissée (bruit réduit d'un facteur ≈ 0,3·√… ), confirmé ensuite
  const cand = [];
  for (let y = border; y < h - border; y++) for (let x = border; x < w - border; x++) {
    const i = y * w + x, v = sm[i];
    if (v < thr) continue;
    let isMax = true;
    for (let j = -2; j <= 2 && isMax; j++) for (let q = -2; q <= 2; q++) { if (!(j || q)) continue; const u = sm[i + j * w + q]; if (u > v || (u === v && (j < 0 || (j === 0 && q < 0)))) { isMax = false; break; } }
    if (isMax) cand.push([v, x, y]);
  }
  cand.sort((p, q) => q[0] - p[0]);
  const stars = [];
  for (const [, x, y] of cand) {
    if (stars.length >= maxStars) break;
    const m = measure(sub, w, h, x, y, radius, sigma, a, satLevel);
    if (!m || m.area < minArea || m.peak < k * sigma) continue;
    stars.push(m);
  }
  return { stars, sigma, background: Img.median(bg) };
}

function measure(sub, w, h, x0, y0, r, sigma, raw, satLevel) {
  let sx = 0, sy = 0, sf = 0, peak = 0, area = 0, sat = false;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    if (i * i + j * j > r * r) continue;
    const x = x0 + i, y = y0 + j; if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const v = sub[y * w + x]; if (raw && raw[y * w + x] >= satLevel) sat = true;
    if (v > peak) peak = v;
    if (v > 2 * sigma) { area++; sx += v * x; sy += v * y; sf += v; }
  }
  if (sf <= 0) return null;
  let cx = sx / sf, cy = sy / sf;
  // centroïde affiné : moyenne pondérée par une gaussienne recentrée (3 passes), insensible à la
  // dissymétrie de la fenêtre et aux voisines
  const sw = Math.max(1, Math.sqrt(area / Math.PI) * 0.8);
  for (let it = 0; it < 4; it++) {
    let ax = 0, ay = 0, as = 0;
    const rx = Math.round(cx), ry = Math.round(cy);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const x = rx + i, y = ry + j; if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const v = sub[y * w + x]; if (v <= 0) continue;
      const dx = x - cx, dy = y - cy, wt = v * Math.exp(-(dx * dx + dy * dy) / (2 * sw * sw));
      ax += wt * x; ay += wt * y; as += wt;
    }
    if (as <= 0) break;
    const nx = ax / as, ny = ay / as;
    if (Math.hypot(nx - cx, ny - cy) > r) break;
    cx = nx; cy = ny;
  }
  // moments du second ordre au-dessus de la mi-hauteur… pondération gaussienne adaptative simplifiée
  let mxx = 0, myy = 0, mxy = 0, s = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const x = Math.round(cx) + i, y = Math.round(cy) + j; if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const dx = x - cx, dy = y - cy; if (dx * dx + dy * dy > r * r) continue;
    const v = sub[y * w + x]; if (v <= 0) continue;
    const wt = v * Math.exp(-(dx * dx + dy * dy) / (2 * (r / 2) ** 2));
    mxx += wt * dx * dx; myy += wt * dy * dy; mxy += wt * dx * dy; s += wt;
  }
  if (s <= 0) return null;
  mxx /= s; myy /= s; mxy /= s;
  // correction de la pondération gaussienne (σw = r/2) : σ² = m·σw² / (σw² − m)
  const sw2 = (r / 2) ** 2, cor = m => (m > 0 && m < sw2 * 0.95) ? m * sw2 / (sw2 - m) : m;
  const a2 = cor(mxx), b2 = cor(myy), c2 = mxy * (a2 + b2) / Math.max(1e-9, mxx + myy);
  const tr = a2 + b2, det = Math.max(0, a2 * b2 - c2 * c2), disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
  const fwhm = 2.3548 * Math.sqrt((l1 + l2) / 2);
  const ecc = Math.sqrt(Math.max(0, 1 - l2 / l1));
  return { x: cx, y: cy, flux: sf, peak, area, fwhm, ecc, sat, snr: peak / sigma };
}

module.exports = { detect, background, measure };
