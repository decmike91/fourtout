'use strict';
/* Imagerie solaire : limbe (même partiel), orientation et recadrage, disque noir, protubérances et filaments,
   composition disque + protubérances, compression de dynamique (HDR) et fusion d'expositions, palettes,
   taches et nombre de Wolf, régions actives NOAA (rapport SRS) et orientation automatique, centrage pour timelapse,
   mosaïque par corrélation. */
const Img = require('./image');
const F = require('./filters');
const FFT = require('./fft');
const Sun = require('./sunephem');

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const D2R = Math.PI / 180;

/* ---------- limbe ---------- */
function otsu(a, bins = 256) {
  const [lo, hi] = Img.minmax(a); if (!(hi > lo)) return lo;
  const h = new Float64Array(bins), k = (bins - 1) / (hi - lo);
  for (let i = 0; i < a.length; i++) h[Math.round((a[i] - lo) * k)]++;
  let sum = 0, n = a.length; for (let i = 0; i < bins; i++) sum += i * h[i];
  let sB = 0, wB = 0, best = 0, t = 0;
  for (let i = 0; i < bins; i++) { wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; t = i; } }
  return lo + (t + 0.5) / k;
}
/* cercle passant par trois points */
function circle3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const s1 = a[0] ** 2 + a[1] ** 2, s2 = b[0] ** 2 + b[1] ** 2, s3 = c[0] ** 2 + c[1] ** 2;
  const cx = (s1 * (b[1] - c[1]) + s2 * (c[1] - a[1]) + s3 * (a[1] - b[1])) / d, cy = (s1 * (c[0] - b[0]) + s2 * (a[0] - c[0]) + s3 * (b[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy) };
}
/* ajustement géométrique (Gauss-Newton) d'un cercle */
function refineCircle(pts, c) {
  let { cx, cy, r } = c;
  for (let it = 0; it < 12; it++) {
    let A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], g = [0, 0, 0];
    for (const [x, y] of pts) {
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1e-9, res = d - r, J = [-dx / d, -dy / d, -1];
      for (let i = 0; i < 3; i++) { g[i] += J[i] * res; for (let j = 0; j < 3; j++) A[i][j] += J[i] * J[j]; }
    }
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(A); if (Math.abs(D) < 1e-12) break;
    const sol = [0, 1, 2].map(k => { const M = A.map((row, i) => row.map((v, j) => j === k ? -g[i] : v)); return det(M) / D; });
    cx += sol[0]; cy += sol[1]; r += sol[2];
    if (Math.abs(sol[0]) + Math.abs(sol[1]) + Math.abs(sol[2]) < 1e-4) break;
  }
  return { cx, cy, r };
}
/* détection du limbe : disque entier ou simple arc de bord ; renvoie { cx, cy, r, inliers, arc (fraction de cercle visible) } */
function limbFit(img, { maxSize = 1200, seed = 7 } = {}) {
  const k = Math.min(1, maxSize / Math.max(img.w, img.h));
  const src = k < 1 ? Img.resize(img, img.w * k, img.h * k, 'bilinéaire') : img;
  const w = src.w, h = src.h, L = F.gaussian(Img.luminance(src), w, h, 1.5);
  const thr = otsu(L);
  // composante lumineuse principale (le disque), sans les bords de l'image
  const mask = new Uint8Array(w * h); for (let i = 0; i < L.length; i++) mask[i] = L[i] > thr ? 1 : 0;
  const lab = new Int32Array(w * h), sizes = [0]; let best = 0;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    const id = sizes.length; let n = 0; const st = [i]; lab[i] = id;
    while (st.length) { const q = st.pop(); n++; const x = q % w, y = (q / w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx; if (mask[j] && !lab[j]) { lab[j] = id; st.push(j); } } }
    sizes.push(n); if (n > sizes[best] || !best) best = id;
  }
  if (!best || sizes[best] < 50) throw new Error('limbe introuvable (pas de disque lumineux)');
  const pts = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const q = y * w + x; if (lab[q] !== best) continue;
    if (lab[q - 1] !== best || lab[q + 1] !== best || lab[q - w] !== best || lab[q + w] !== best) {
      // position sous-pixel du passage au seuil le long du gradient
      const gx = (L[q + 1] - L[q - 1]) / 2, gy = (L[q + w] - L[q - w]) / 2, gm = Math.hypot(gx, gy);
      if (gm < 1e-6) continue;
      const t = clamp((L[q] - thr) / gm, 0, 1.5);
      pts.push([x - gx / gm * t, y - gy / gm * t, gx / gm, gy / gm]);   // point du bord et direction du côté lumineux
    }
  }
  if (pts.length < 10) throw new Error('limbe introuvable');
  // RANSAC avec polarité : sign = +1 → disque lumineux à l'intérieur du cercle (Soleil) ;
  // sign = −1 → disque sombre à l'intérieur (Lune devant le Soleil pendant une éclipse)
  let rnd = seed >>> 0; const rand = () => { rnd ^= rnd << 13; rnd >>>= 0; rnd ^= rnd >>> 17; rnd ^= rnd << 5; rnd >>>= 0; return rnd / 4294967296; };
  const tol = 1.5;
  const fits = (p, c, sign, t = tol) => { const dx = c.cx - p[0], dy = c.cy - p[1], d = Math.hypot(dx, dy) || 1e-9; return Math.abs(d - c.r) < t && sign * (dx * p[2] + dy * p[3]) / d > 0.3; };
  const ransac = (cand, sign) => {
    let best = null, bestN = -1;
    if (cand.length < 3) return null;
    for (let it = 0; it < 500; it++) {
      const c = circle3(cand[(rand() * cand.length) | 0], cand[(rand() * cand.length) | 0], cand[(rand() * cand.length) | 0]);
      if (!c || c.r < 5 || c.r > 4 * Math.max(w, h)) continue;
      let n = 0; for (const p of cand) if (fits(p, c, sign)) n++;
      if (n > bestN) { bestN = n; best = c; }
    }
    return best;
  };
  const bil = (x, y) => { const x0 = Math.floor(x), y0 = Math.floor(y); if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) return NaN; const tx = x - x0, ty = y - y0, q = y0 * w + x0; return (L[q] * (1 - tx) + L[q + 1] * tx) * (1 - ty) + (L[q + w] * (1 - tx) + L[q + w + 1] * tx) * ty; };
  const polish = (c0, sign) => {
    let inl = pts.filter(p => fits(p, c0, sign, tol * 2));
    if (inl.length < 6) return null;
    let c = refineCircle(inl, c0);
    inl = pts.filter(p => fits(p, c, sign));
    if (inl.length < 6) return null;
    c = refineCircle(inl, c);
    // affinage : chaque point est replacé sur la pente maximale du profil, le long du rayon (indépendant du seuil)
    for (let pass = 0; pass < 2; pass++) {
      const ref2 = [];
      for (const p of inl) {
        const ux = (p[0] - c.cx), uy = (p[1] - c.cy), n = Math.hypot(ux, uy) || 1, dx = ux / n, dy = uy / n;
        let bestG = 0, bestT = 0; const g = [];
        for (let t = -4; t <= 4; t += 0.25) { const a = bil(c.cx + dx * (c.r + t - 0.5), c.cy + dy * (c.r + t - 0.5)), b = bil(c.cx + dx * (c.r + t + 0.5), c.cy + dy * (c.r + t + 0.5)); g.push([t, sign * (a - b)]); }
        for (let i = 1; i < g.length - 1; i++) if (g[i][1] > bestG && g[i][1] >= g[i - 1][1] && g[i][1] >= g[i + 1][1]) { bestG = g[i][1]; const den = g[i - 1][1] - 2 * g[i][1] + g[i + 1][1]; bestT = g[i][0] + (Math.abs(den) > 1e-12 ? 0.5 * (g[i - 1][1] - g[i + 1][1]) / den * 0.25 : 0); }
        if (bestG > 0) ref2.push([c.cx + dx * (c.r + bestT), c.cy + dy * (c.r + bestT)]);
      }
      if (ref2.length < 10) break;
      c = refineCircle(ref2, c);
    }
    const sect = new Uint8Array(72); for (const p of inl) sect[Math.floor(((Math.atan2(p[1] - c.cy, p[0] - c.cx) + Math.PI) / (2 * Math.PI)) * 72) % 72] = 1;
    return { c, inl, arc: sect.reduce((x, v) => x + v, 0) / 72 };
  };
  const sunC = ransac(pts, +1);
  if (!sunC) throw new Error('limbe introuvable');
  const sun = polish(sunC, +1);
  if (!sun) throw new Error('limbe introuvable');
  const { c, inl, arc } = sun;
  // Lune : bord restant dont le côté lumineux est à l'extérieur du cercle (éclipse partielle ou annulaire)
  let moon = null;
  const rest = pts.filter(p => !fits(p, c, +1, tol * 3));
  if (rest.length > Math.max(20, inl.length * 0.08)) {
    const mc = ransac(rest, -1), m = mc && polish(mc, -1);
    if (m && m.inl.length > Math.max(15, inl.length * 0.08) && m.c.r > 0.6 * c.r && m.c.r < 1.6 * c.r && Math.hypot(m.c.cx - c.cx, m.c.cy - c.cy) < c.r + m.c.r) moon = m;
  }
  const sc = (v) => v / k + (k < 1 ? (1 / k - 1) / 2 : 0);
  const res = { cx: sc(c.cx), cy: sc(c.cy), r: c.r / k, inliers: inl.length, arc, threshold: thr };
  if (moon) {
    res.moon = { cx: sc(moon.c.cx), cy: sc(moon.c.cy), r: moon.c.r / k, arc: moon.arc };
    Object.assign(res, eclipseCircles(res, res.moon));
  }
  return res;
}
/* grandeur et obscuration d'une éclipse d'après les deux cercles */
function eclipseCircles(sun, moon) {
  const R = sun.r, r = moon.r, d = Math.hypot(moon.cx - sun.cx, moon.cy - sun.cy);
  const magnitude = Math.max(0, (R + r - d) / (2 * R));
  let area;
  if (d >= R + r) area = 0;
  else if (d <= Math.abs(R - r)) area = Math.PI * Math.min(R, r) ** 2;
  else {
    const a1 = Math.acos(Math.min(1, Math.max(-1, (d * d + R * R - r * r) / (2 * d * R)))), a2 = Math.acos(Math.min(1, Math.max(-1, (d * d + r * r - R * R) / (2 * d * r))));
    area = R * R * a1 + r * r * a2 - 0.5 * Math.sqrt(Math.max(0, (-d + R + r) * (d + R - r) * (d - R + r) * (d + R + r)));
  }
  return { eclipse: { magnitude, obscuration: area / (Math.PI * R * R), separation: d / R, kind: r >= R && d <= r - R ? 'totale' : r < R && d <= R - r ? 'annulaire' : 'partielle' } };
}

/* ---------- géométrie ---------- */
/* redresse l'image : nord solaire en haut (rotation de l'angle du nord, puis miroir) ; renvoie l'image et le disque déplacé */
function orient(img, disc, { angle = 0, mirror = false } = {}) {
  let out = angle ? Img.rotate(img, angle) : Img.clone(img), d = disc && Object.assign({}, disc);
  if (d && angle) {
    const t = angle * D2R, c = Math.cos(t), s = Math.sin(t), cx = (img.w - 1) / 2, cy = (img.h - 1) / 2, dx = d.cx - cx, dy = d.cy - cy;
    d.cx = cx + c * dx - s * dy; d.cy = cy + s * dx + c * dy;
  }
  if (mirror) { out = Img.flipH(out); if (d) d.cx = img.w - 1 - d.cx; }
  return { image: out, disc: d };
}
/* recadrage carré centré sur le disque, marge en fraction du rayon (bords complétés par du noir) */
function cropDisc(img, disc, { margin = 0.15, size = 0 } = {}) {
  const S = size || Math.round(2 * disc.r * (1 + margin)), x0 = Math.round(disc.cx - S / 2), y0 = Math.round(disc.cy - S / 2);
  const out = Img.create(S, S, img.c);
  for (let k = 0; k < img.c; k++) for (let y = 0; y < S; y++) { const yy = y0 + y; if (yy < 0 || yy >= img.h) continue; for (let x = 0; x < S; x++) { const xx = x0 + x; if (xx >= 0 && xx < img.w) out.ch[k][y * S + x] = img.ch[k][yy * img.w + xx]; } }
  out.meta = img.meta;
  return { image: out, disc: { cx: disc.cx - x0, cy: disc.cy - y0, r: disc.r } };
}

/* profil radial médian (par pas d'un pixel) */
function radialProfile(L, w, h, disc, rmax) {
  const n = Math.ceil(rmax) + 2, sums = new Float64Array(n), cnt = new Float64Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.hypot(x - disc.cx, y - disc.cy); if (d >= n - 1) continue; const b = Math.round(d); sums[b] += L[y * w + x]; cnt[b]++; }
  const prof = new Float64Array(n); let last = 0;
  for (let i = 0; i < n; i++) { prof[i] = cnt[i] ? sums[i] / cnt[i] : last; last = prof[i]; }
  return prof;
}
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* disque noir (coronographe) : intérieur du disque à un niveau donné, bord adouci */
function blackDisc(img, disc, { scale = 1.0, feather = 2, level = 0 } = {}) {
  const out = Img.clone(img), R = disc.r * scale;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const d = Math.hypot(x - disc.cx, y - disc.cy), t = smoothstep(R - feather, R + feather, d);
    if (t >= 1) continue;
    const q = y * img.w + x; for (const a of out.ch) a[q] = level + (a[q] - level) * t;
  }
  return out;
}
/* protubérances : renforcement hors du limbe, avec atténuation du halo de diffusion (profil radial du ciel retiré) */
function prominences(img, disc, { gain = 3, falloff = 1, dehalo = 0.5, start = 1.0 } = {}) {
  const L = Img.luminance(img), w = img.w, h = img.h, rmax = Math.hypot(Math.max(disc.cx, w - disc.cx), Math.max(disc.cy, h - disc.cy));
  const prof = radialProfile(L, w, h, disc, rmax);
  // halo = partie lisse du profil (minimum glissant) : les protubérances sont au-dessus
  const halo = new Float64Array(prof.length), win = Math.max(3, Math.round(disc.r * 0.05));
  for (let i = 0; i < prof.length; i++) { let m = Infinity; for (let j = Math.max(0, i - win); j <= Math.min(prof.length - 1, i + win); j++) m = Math.min(m, prof[j]); halo[i] = m; }
  const out = Img.clone(img), r0 = disc.r * start;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - disc.cx, y - disc.cy); if (d <= r0) continue;
    const t = smoothstep(r0, r0 + 3, d), b = Math.min(halo.length - 1, Math.round(d)), q = y * w + x;
    const g = 1 + (gain * Math.pow(d / disc.r, falloff) - 1) * t;
    for (const a of out.ch) a[q] = Math.max(0, (a[q] - dehalo * halo[b] * t)) * g;
  }
  return out;
}
/* filaments (et taches, fibrilles sombres) : renforcement des détails sombres sur le disque */
function filaments(img, disc, { amount = 1, radius = 6 } = {}) {
  const out = Img.clone(img), w = img.w, h = img.h;
  for (let k = 0; k < img.c; k++) {
    const a = img.ch[k], b = F.gaussian(a, w, h, radius), o = out.ch[k];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const q = y * w + x, d = Math.hypot(x - disc.cx, y - disc.cy), inside = 1 - smoothstep(disc.r * 0.97, disc.r, d);
      const dd = a[q] - b[q]; if (dd < 0) o[q] = a[q] + amount * dd * inside;
    }
  }
  return out;
}
/* composition disque (pose courte) + protubérances (pose longue), recalées sur leurs limbes */
function compositeDiscProminences(discImg, promImg, { feather = 3, promGain = 1 } = {}) {
  const d1 = limbFit(discImg), d2 = limbFit(promImg);
  const k = d1.r / d2.r, M = [k, 0, d1.cx - k * d2.cx, 0, k, d1.cy - k * d2.cy];
  let P = Img.warp(promImg.c === discImg.c ? promImg : (discImg.c === 3 ? Img.toColor(promImg) : Img.toMono(promImg)), M, { w: discImg.w, h: discImg.h, method: 'bicubique', fill: 0 });
  const out = Img.clone(discImg);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const q = y * out.w + x, t = smoothstep(d1.r - feather, d1.r + feather, Math.hypot(x - d1.cx, y - d1.cy));
    if (!t) continue;
    for (let c = 0; c < out.c; c++) out.ch[c][q] = out.ch[c][q] * (1 - t) + P.ch[c][q] * promGain * t;
  }
  return { image: out, disc: d1 };
}
/* compression de dynamique radiale (sans halo) : rapproche le ciel et les protubérances du niveau du disque */
function hdrRadial(img, disc, { strength = 0.6, start = 0.98 } = {}) {
  const L = Img.luminance(img), w = img.w, h = img.h, rmax = Math.hypot(Math.max(disc.cx, w - disc.cx), Math.max(disc.cy, h - disc.cy));
  const prof = radialProfile(L, w, h, disc, rmax), ref = prof[Math.max(0, Math.round(disc.r * 0.9))] || 1;
  const out = Img.clone(img);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - disc.cx, y - disc.cy); if (d < disc.r * start) continue;
    const b = Math.min(prof.length - 1, Math.round(d)), p = Math.max(prof[b], ref * 1e-4);
    const g = Math.min(200, Math.pow(ref / p, strength)) * smoothstep(disc.r * start, disc.r * start + 4, d) + (1 - smoothstep(disc.r * start, disc.r * start + 4, d));
    const q = y * w + x; for (const a of out.ch) a[q] *= g;
  }
  // rééchelonnement : le disque garde son niveau
  return out;
}
/* mappage de tons local (domaine logarithmique) : compresse les grandes échelles, garde les détails */
function toneMap(img, { compression = 0.5, radius = 40, detail = 1.2 } = {}) {
  const L = Img.luminance(img), w = img.w, h = img.h, eps = 1e-4;
  const lg = new Float32Array(L.length); for (let i = 0; i < L.length; i++) lg[i] = Math.log(Math.max(0, L[i]) + eps);
  const base = F.gaussian(lg, w, h, radius);
  const [bmin, bmax] = Img.minmax(base);
  const out = Img.like(img);
  for (let i = 0; i < L.length; i++) {
    const nl = Math.exp((base[i] - bmax) * (1 - compression) + (lg[i] - base[i]) * detail) - eps;
    const ratio = L[i] > eps ? Math.max(0, nl) / L[i] : 0;   // couleurs conservées
    for (let k = 0; k < img.c; k++) out.ch[k][i] = img.c === 1 ? Math.max(0, nl) : img.ch[k][i] * ratio;
  }
  void bmin; out.meta = img.meta;
  return Img.clampInPlace(out);
}

/* ---------- fusion d'expositions (Mertens) ---------- */
function down(a, w, h) { const g = F.convolveSep(a, w, h, new Float32Array([1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16])), nw = (w + 1) >> 1, nh = (h + 1) >> 1, o = new Float32Array(nw * nh); for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) o[y * nw + x] = g[Math.min(h - 1, 2 * y) * w + Math.min(w - 1, 2 * x)]; return [o, nw, nh]; }
function up(a, w, h, W, H) { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const fx = Math.min(w - 1, x / 2), fy = Math.min(h - 1, y / 2), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = fx - x0, ty = fy - y0; o[y * W + x] = (a[y0 * w + x0] * (1 - tx) + a[y0 * w + x1] * tx) * (1 - ty) + (a[y1 * w + x0] * (1 - tx) + a[y1 * w + x1] * tx) * ty; } return o; }
function gaussPyr(a, w, h, n) { const p = [[a, w, h]]; for (let i = 1; i < n; i++) p.push(down(...p[i - 1])); return p; }
function lapPyr(a, w, h, n) { const g = gaussPyr(a, w, h, n), l = []; for (let i = 0; i < n - 1; i++) { const [A, W, H] = g[i], u = up(...g[i + 1], W, H), o = new Float32Array(A.length); for (let j = 0; j < A.length; j++) o[j] = A[j] - u[j]; l.push([o, W, H]); } l.push(g[n - 1]); return l; }
function exposureFusion(images, { contrast = 1, wellExposed = 1, sigma = 0.2 } = {}) {
  const w = images[0].w, h = images[0].h, C = Math.max(...images.map(i => i.c)), n = images.length;
  for (const im of images) if (im.w !== w || im.h !== h) throw new Error('fusion : les images doivent avoir la même taille (recadrez ou alignez-les)');
  const imgs = images.map(i => i.c === C ? i : Img.toColor(i));
  const levels = Math.max(1, Math.floor(Math.log2(Math.min(w, h))) - 2);
  const W = imgs.map(im => {
    const L = Img.luminance(im), lap = F.convolveSep(L, w, h, new Float32Array([1, -2, 1])), lapV = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) { const wc = Math.abs(lap[i]) + 1e-3, we = Math.exp(-((L[i] - 0.5) ** 2) / (2 * sigma * sigma)) + 1e-6; lapV[i] = Math.pow(wc, contrast) * Math.pow(we, wellExposed); }
    return F.gaussian(lapV, w, h, 1);
  });
  for (let i = 0; i < w * h; i++) { let s = 0; for (const a of W) s += a[i]; for (const a of W) a[i] /= s || 1; }
  const out = Img.create(w, h, C);
  for (let c = 0; c < C; c++) {
    let acc = null;
    for (let k = 0; k < n; k++) {
      const lp = lapPyr(imgs[k].ch[c], w, h, levels), gp = gaussPyr(W[k], w, h, levels);
      if (!acc) acc = lp.map(([, W2, H2]) => [new Float32Array(W2 * H2), W2, H2]);
      for (let l = 0; l < levels; l++) { const A = acc[l][0], P = lp[l][0], G = gp[l][0]; for (let j = 0; j < A.length; j++) A[j] += P[j] * G[j]; }
    }
    let [cur, cw, chh] = acc[levels - 1];
    for (let l = levels - 2; l >= 0; l--) { const [A, W2, H2] = acc[l], u = up(cur, cw, chh, W2, H2); for (let j = 0; j < A.length; j++) u[j] += A[j]; cur = u; cw = W2; chh = H2; }
    out.ch[c] = cur;
  }
  out.meta = images[0].meta;
  return Img.clampInPlace(out);
}

/* ---------- palettes ---------- */
const PALETTES = {
  'Hα (rouge)': { gamma: [0.55, 1.25, 2.6] },
  'Hα (orangé)': { gamma: [0.6, 1.0, 2.2] },
  'Ca-K (violet)': { gamma: [0.95, 1.85, 0.6] },
  'Ca-H (bleu-violet)': { gamma: [1.25, 1.7, 0.55] },
  'Lumière blanche (jaune)': { gamma: [0.8, 0.95, 1.5] },
  'Lumière blanche (neutre)': { gamma: [1, 1, 1.08] },
  'Continuum vert': { gamma: [1.8, 0.75, 1.6] },
  'Or': { gamma: [0.7, 1.05, 2.2] },
  'Scientifique (inferno)': { stops: [[0, 0, 0.015], [0.26, 0.04, 0.41], [0.58, 0.15, 0.40], [0.87, 0.32, 0.23], [0.99, 0.64, 0.04], [0.99, 1, 0.64]] },
  'Scientifique (SDO 304)': { stops: [[0, 0, 0], [0.4, 0.05, 0], [0.8, 0.35, 0.05], [1, 0.75, 0.35], [1, 1, 0.85]] },
  'Personnalisée': null
};
/* colorisation d'une image monochrome : gammas par canal, dégradé, ou couleur choisie (r, g, b à mi-teinte) */
function colorize(img, name, { r = 1, g = 0.5, b = 0.2, strength = 1 } = {}) {
  const L = Img.luminance(img), out = Img.create(img.w, img.h, 3), p = PALETTES[name];
  let fn;
  if (p && p.stops) {
    const S = p.stops, n = S.length - 1;
    fn = (v, c) => { const t = clamp(v, 0, 1) * n, i = Math.min(n - 1, Math.floor(t)), f = t - i; return S[i][c] * (1 - f) + S[i + 1][c] * f; };
  } else {
    // couleur personnalisée : gamma par canal pour que le gris moyen prenne la couleur (r, g, b)
    const gam = p ? p.gamma : [r, g, b].map(cv => Math.log(clamp(cv, 0.02, 0.98)) / Math.log(0.5));
    fn = (v, c) => Math.pow(clamp(v, 0, 1), gam[c]);
  }
  for (let i = 0; i < L.length; i++) for (let c = 0; c < 3; c++) { const col = fn(L[i], c); out.ch[c][i] = L[i] + (col - L[i]) * strength; }
  out.meta = img.meta;
  return out;
}

/* ---------- taches solaires et nombre de Wolf ---------- */
function sunspots(img, disc, { k = 4, minArea = 3, maxSize = 1500 } = {}) {
  const sc = Math.min(1, maxSize / Math.max(img.w, img.h)), src = sc < 1 ? Img.resize(img, img.w * sc, img.h * sc, 'bilinéaire') : img;
  const w = src.w, h = src.h, cx = disc.cx * sc, cy = disc.cy * sc, R = disc.r * sc;
  const L = Img.luminance(src), bg = F.gaussian(L, w, h, Math.max(4, R * 0.04));
  const res = new Float32Array(L.length), inside = new Uint8Array(L.length);
  const vals = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = y * w + x; if (Math.hypot(x - cx, y - cy) < R * 0.96) { inside[q] = 1; res[q] = L[q] / Math.max(bg[q], 1e-6) - 1; vals.push(res[q]); } }
  if (!vals.length) return { spots: [], groups: [], wolf: 0 };
  const va = Float32Array.from(vals), med = Img.median(va), sig = 1.4826 * Img.mad(va, med) || 1e-3;
  const thr = med - k * sig, lab = new Int32Array(L.length), spots = [];
  for (let i = 0; i < L.length; i++) {
    if (!inside[i] || lab[i] || res[i] > thr) continue;
    const st = [i]; lab[i] = 1; let n = 0, sx = 0, sy = 0, depth = 0;
    while (st.length) { const q = st.pop(), x = q % w, y = (q / w) | 0; n++; sx += x; sy += y; depth = Math.min(depth, res[q]); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx; if (inside[j] && !lab[j] && res[j] <= thr) { lab[j] = 1; st.push(j); } } }
    if (n >= minArea) spots.push({ x: sx / n / sc, y: sy / n / sc, area: n / (sc * sc), depth });
  }
  // groupes : taches proches (moins de 8 % du rayon, en chaîne)
  const gid = new Int32Array(spots.length).fill(-1); let ng = 0;
  for (let i = 0; i < spots.length; i++) {
    if (gid[i] >= 0) continue; gid[i] = ng; const st = [i];
    while (st.length) { const a = st.pop(); for (let j = 0; j < spots.length; j++) if (gid[j] < 0 && Math.hypot(spots[a].x - spots[j].x, spots[a].y - spots[j].y) < disc.r * 0.08) { gid[j] = ng; st.push(j); } }
    ng++;
  }
  const groups = Array.from({ length: ng }, (_, g) => { const m = spots.filter((_, i) => gid[i] === g); return { x: m.reduce((a, s) => a + s.x, 0) / m.length, y: m.reduce((a, s) => a + s.y, 0) / m.length, spots: m.length, area: m.reduce((a, s) => a + s.area, 0) }; });
  spots.forEach((s, i) => { s.group = gid[i]; });
  return { spots, groups, wolf: 10 * groups.length + spots.length };
}
/* nombre de Wolf d'après des régions (NOAA : NN = nombre de taches) */
function wolfFromRegions(regions, kFactor = 1) { const g = regions.filter(r => (r.nn || 0) > 0); return Math.round(kFactor * (10 * g.length + g.reduce((a, r) => a + r.nn, 0))); }

/* ---------- régions actives NOAA (Solar Region Summary) ---------- */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function parseLoc(s) { const m = /^([NS])(\d{1,2})([EW])(\d{1,3})$/i.exec(s); if (!m) return null; return { lat: (m[1].toUpperCase() === 'S' ? -1 : 1) * Number(m[2]), lon: (m[3].toUpperCase() === 'E' ? -1 : 1) * Number(m[4]) }; }
function parseSRS(text) {
  const lines = String(text).split(/\r?\n/);
  let issued = null, section = null;
  const out = { issued: null, valid: null, regions: [], plages: [], returning: [] };
  for (const raw of lines) {
    const line = raw.trim();
    let m = /^:Issued:\s*(\d{4})\s+(\w{3})\s+(\d{1,2})\s+(\d{2})(\d{2})/i.exec(line);
    if (m) { issued = new Date(Date.UTC(+m[1], MONTHS[m[2].toLowerCase()], +m[3], +m[4], +m[5])); continue; }
    m = /Issued at (\d{2})(\d{2})Z on (\d{1,2}) (\w{3}) (\d{4})/i.exec(line);
    if (m && !issued) { issued = new Date(Date.UTC(+m[5], MONTHS[m[4].toLowerCase()], +m[3], +m[1], +m[2])); continue; }
    if (/^I\.\s/.test(line)) { section = 'I'; continue; }
    if (/^IA\.\s/.test(line)) { section = 'IA'; continue; }
    if (/^II\.\s/.test(line)) { section = 'II'; continue; }
    if (!section || /^Nmbr/i.test(line) || /^none/i.test(line) || !line) continue;
    const t = line.split(/\s+/);
    if (section === 'I' && /^\d+$/.test(t[0])) {
      const loc = parseLoc(t[1]); if (!loc) continue;
      out.regions.push({ num: +t[0], loc: t[1].toUpperCase(), lat: loc.lat, lon: loc.lon, carr: +t[2], area: +t[3], z: t[4] || '', ll: +t[5] || 0, nn: +t[6] || 0, mag: t.slice(7).join(' ') });
    } else if (section === 'IA' && /^\d+$/.test(t[0])) {
      const loc = parseLoc(t[1]); if (loc) out.plages.push({ num: +t[0], loc: t[1].toUpperCase(), lat: loc.lat, lon: loc.lon, carr: +t[2] });
    } else if (section === 'II' && /^\d+$/.test(t[0])) out.returning.push({ num: +t[0], lat: t[1], carr: +t[2] });
  }
  out.issued = issued;
  // positions valables à 00 h UT du jour de publication (« Locations Valid at DD/2400Z » de la veille)
  if (issued) out.valid = new Date(Date.UTC(issued.getUTCFullYear(), issued.getUTCMonth(), issued.getUTCDate()));
  return out;
}
/* numéro complet (les rapports donnent 4 chiffres ; les régions dépassent 10000 depuis le 14 juin 2002) */
function fullNumber(num, date) { return date && date >= new Date(Date.UTC(2002, 5, 14)) && num < 10000 ? num + 10000 : num; }
/* positions des régions à l'instant de l'image (rotation différentielle depuis l'instant de validité) */
function regionsAt(srs, date, view) {
  const dtDays = srs.valid ? (date - srs.valid) / 86400000 : 0;
  return srs.regions.map((r) => {
    const lon = r.lon + Sun.diffRotation(r.lat) * dtDays, p = view ? view.helioToImage(r.lat, lon) : null;
    return Object.assign({}, r, { number: fullNumber(r.num, srs.valid), lonNow: lon, visible: Math.abs(lon) < 90, x: p ? p.x : null, y: p ? p.y : null, mu: p ? p.mu : 0 });
  });
}
/* URL du rapport SRS : archive NCEI (depuis 1996) ou rapport du jour (SWPC) */
function srsUrls(date) {
  const y = date.getUTCFullYear(), m = String(date.getUTCMonth() + 1).padStart(2, '0'), d = String(date.getUTCDate()).padStart(2, '0');
  return [`https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/daily_reports/solar_region_summaries/${y}/${m}/${y}${m}${d}SRS.txt`,
    'https://services.swpc.noaa.gov/text/srs.txt'];
}
/* orientation automatique : angle du nord solaire et miroir qui superposent au mieux les taches détectées et les régions */
function autoOrient(img, disc, ephem, srs, date, { spots = null } = {}) {
  const found = spots || sunspots(img, disc).groups;
  if (!found.length) throw new Error('aucune tache détectée sur le disque : orientation automatique impossible');
  const reg = srs.regions.filter(r => r.nn > 0);
  if (!reg.length) throw new Error('aucune région avec taches dans le rapport NOAA');
  const cap = disc.r * 0.12;
  const score = (angle, mirror) => {
    const view = Sun.makeView(disc, { angle, mirror, B0: ephem.B0 });
    const pos = regionsAt(srs, date, view).filter(r => r.nn > 0 && r.x != null && r.mu > 0.15);
    if (!pos.length) return { s: Infinity, n: 0 };
    let s = 0, n = 0;
    for (const r of pos) { let best = cap; for (const g of found) best = Math.min(best, Math.hypot(g.x - r.x, g.y - r.y)); s += best * Math.sqrt(r.area + 10); if (best < cap) n++; }
    return { s: s / pos.reduce((a, r) => a + Math.sqrt(r.area + 10), 0), n, of: pos.length };
  };
  let best = { s: Infinity };
  for (const mirror of [false, true]) for (let a = 0; a < 360; a += 1) { const r = score(a, mirror); if (r.s < best.s) best = Object.assign(r, { angle: a, mirror }); }
  for (let a = best.angle - 1; a <= best.angle + 1; a += 0.1) { const r = score(a, best.mirror); if (r.s < best.s) best = Object.assign(r, { angle: (a + 360) % 360, mirror: best.mirror }); }
  return { angle: Math.round(best.angle * 10) / 10, mirror: best.mirror, matched: best.n, regions: best.of, residualPx: best.s, spotsFound: found.length };
}

/* ---------- timelapse et mosaïque ---------- */
/* centre du Soleil (limbe) ou décalage par corrélation de phase quand le limbe n'est pas visible */
function registerSolar(ref, img) {
  try { const a = limbFit(ref), b = limbFit(img); if (a.arc > 0.2 && b.arc > 0.2) return { dx: a.cx - b.cx, dy: a.cy - b.cy, method: 'limbe' }; } catch (e) { /* pas de limbe */ }
  const S = Math.min(1024, FFT.nextPow2(Math.min(ref.w, ref.h, img.w, img.h)) / (Math.min(ref.w, ref.h) >= 1024 ? 1 : 2));
  const cr = (im) => Img.luminance(Img.crop(im, (im.w - S) / 2, (im.h - S) / 2, S, S));
  const p = FFT.phaseCorrelate(cr(ref), cr(img), S, S, { maxShift: S / 3 });
  return { dx: p.dx, dy: p.dy, method: 'corrélation' };
}
/* mosaïque de panneaux (sans étoiles) : décalages par corrélation de phase entre panneaux voisins, gain ajusté, fondu */
function mosaicCorr(images, { feather = 48, minPeak = 0.04 } = {}) {
  const n = images.length;
  const L = images.map(im => Img.luminance(im));
  const pair = (i, j) => {
    // corrélation sur une toile commune réduite (recouvrement inconnu)
    const k = Math.min(1, 512 / Math.max(images[i].w, images[i].h, images[j].w, images[j].h));
    const W = FFT.nextPow2(Math.ceil(Math.max(images[i].w, images[j].w) * k * 2)), H = FFT.nextPow2(Math.ceil(Math.max(images[i].h, images[j].h) * k * 2));
    // détails seuls (passe-haut) et bords adoucis : la corrélation porte sur la chromosphère, pas sur le cadre
    const pad = (a, im) => {
      const s = Img.resize({ w: im.w, h: im.h, c: 1, ch: [a], meta: {} }, im.w * k, im.h * k, 'bilinéaire'), sw = s.w, sh = s.h;
      const lo = F.gaussian(s.ch[0], sw, sh, 4), o = new Float32Array(W * H), tx = Math.max(2, sw * 0.08), ty = Math.max(2, sh * 0.08);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const wx = Math.min(1, x / tx, (sw - 1 - x) / tx), wy = Math.min(1, y / ty, (sh - 1 - y) / ty); o[y * W + x] = (s.ch[0][y * sw + x] - lo[y * sw + x]) * Math.sin(Math.PI / 2 * wx) ** 2 * Math.sin(Math.PI / 2 * wy) ** 2; }
      return o;
    };
    const p = FFT.phaseCorrelate(pad(L[i], images[i]), pad(L[j], images[j]), W, H, { maxShift: Math.max(W, H) / 2, refine: 0, window: false });
    return { dx: p.dx / k, dy: p.dy / k, peak: p.peak || 0 };
  };
  /* affinage à pleine résolution sur la zone de recouvrement */
  const fine = (c) => {
    if (c.f) return c.f;
    const { i, j } = c, A = images[i], B = images[j], dx = Math.round(c.p.dx), dy = Math.round(c.p.dy);
    const x0 = Math.max(0, dx), y0 = Math.max(0, dy), x1 = Math.min(A.w, dx + B.w), y1 = Math.min(A.h, dy + B.h);
    const S = FFT.nextPow2(Math.max(16, Math.min(x1 - x0, y1 - y0))) / (Math.min(x1 - x0, y1 - y0) >= FFT.nextPow2(Math.min(x1 - x0, y1 - y0)) ? 1 : 2);
    if (x1 - x0 < 16 || y1 - y0 < 16 || S < 16) return (c.f = c.p);
    const Sm = Math.min(S, 1024), cx = Math.round((x0 + x1 - Sm) / 2), cy = Math.round((y0 + y1 - Sm) / 2);
    const ca = new Float32Array(Sm * Sm), cb = new Float32Array(Sm * Sm);
    for (let y = 0; y < Sm; y++) for (let x = 0; x < Sm; x++) { const ax = cx + x, ay = cy + y, bx = ax - dx, by = ay - dy; if (ax >= 0 && ay >= 0 && ax < A.w && ay < A.h) ca[y * Sm + x] = L[i][ay * A.w + ax]; if (bx >= 0 && by >= 0 && bx < B.w && by < B.h) cb[y * Sm + x] = L[j][by * B.w + bx]; }
    const r = FFT.phaseCorrelate(ca, cb, Sm, Sm, { maxShift: 8 });
    return (c.f = Math.abs(r.dx) < 8 && Math.abs(r.dy) < 8 ? { dx: dx + r.dx, dy: dy + r.dy, peak: c.p.peak } : c.p);
  };
  // arbre couvrant à partir du panneau 0 (meilleurs pics d'abord)
  const pos = new Array(n).fill(null); pos[0] = [0, 0];
  const cand = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const p = pair(i, j); cand.push({ i, j, p }); }
  cand.sort((a, b) => (b.p.peak || 0) - (a.p.peak || 0));
  for (let guard = 0; guard < n; guard++) for (const c of cand) {
    if (c.p.peak < minPeak) continue;
    // translate(j, dx, dy) recale j sur i : l'origine de j est en (dx, dy) dans le repère de i
    if (pos[c.i] && !pos[c.j]) { pos[c.j] = [pos[c.i][0] + fine(c).dx, pos[c.i][1] + fine(c).dy]; }
    else if (pos[c.j] && !pos[c.i]) { pos[c.i] = [pos[c.j][0] - fine(c).dx, pos[c.j][1] - fine(c).dy]; }
  }
  const missing = pos.map((p, i) => p ? -1 : i).filter(i => i >= 0);
  if (missing.length) throw new Error(`panneau(x) ${missing.map(i => i + 1).join(', ')} sans recouvrement suffisant`);
  const minX = Math.min(...pos.map(p => p[0])), minY = Math.min(...pos.map(p => p[1]));
  const W = Math.ceil(Math.max(...pos.map((p, i) => p[0] - minX + images[i].w))), H = Math.ceil(Math.max(...pos.map((p, i) => p[1] - minY + images[i].h)));
  const C = Math.max(...images.map(im => im.c)), acc = Img.create(W, H, C), wsum = new Float32Array(W * H);
  // gains : niveaux égalisés sur les recouvrements avec le panneau 0
  const gains = images.map(() => 1);
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < n; i++) {
    let si = 0, sr = 0;
    for (let j = 0; j < n; j++) { if (j === i) continue; const ox = pos[i][0] - pos[j][0], oy = pos[i][1] - pos[j][1];
      for (let y = 0; y < images[i].h; y += 4) for (let x = 0; x < images[i].w; x += 4) { const xx = Math.round(x + ox), yy = Math.round(y + oy); if (xx < 0 || yy < 0 || xx >= images[j].w || yy >= images[j].h) continue; si += L[i][y * images[i].w + x]; sr += L[j][yy * images[j].w + xx] * gains[j]; } }
    if (si > 0 && sr > 0) gains[i] = sr / si;
  }
  images.forEach((im, i) => {
    const src = im.c === C ? im : Img.toColor(im), M = [1, 0, pos[i][0] - minX, 0, 1, pos[i][1] - minY], wpd = Img.warp(src, M, { w: W, h: H, method: 'bicubique', fill: NaN });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = y * W + x, v0 = wpd.ch[0][q]; if (v0 !== v0) continue;
      const lx = x - (pos[i][0] - minX), ly = y - (pos[i][1] - minY);
      const wgt = Math.max(1e-3, Math.min(1, lx / feather, ly / feather, (im.w - 1 - lx) / feather, (im.h - 1 - ly) / feather));
      for (let c = 0; c < C; c++) acc.ch[c][q] += wpd.ch[c][q] * gains[i] * wgt;
      wsum[q] += wgt;
    }
  });
  for (let c = 0; c < C; c++) for (let q = 0; q < W * H; q++) acc.ch[c][q] = wsum[q] ? acc.ch[c][q] / wsum[q] : 0;
  acc.meta = images[0].meta;
  return { image: acc, positions: pos.map(p => [p[0] - minX, p[1] - minY]), gains };
}

module.exports = { eclipseCircles, limbFit, orient, cropDisc, blackDisc, prominences, filaments, compositeDiscProminences, hdrRadial, toneMap, exposureFusion,
  PALETTES, colorize, sunspots, wolfFromRegions, parseSRS, regionsAt, fullNumber, srsUrls, autoOrient, registerSolar, mosaicCorr, radialProfile, otsu };
