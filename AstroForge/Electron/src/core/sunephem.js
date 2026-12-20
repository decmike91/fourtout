'use strict';
/* Éphémérides pour l'observation physique du Soleil (J. Meeus, Astronomical Algorithms, chap. 25 et 29) et géométrie
   héliographique : position du disque dans l'image, grille de Stonyhurst, conversions image ↔ (latitude, longitude),
   distances et surfaces en km, en degrés et en millionièmes d'hémisphère (MSH), rotation différentielle. */
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const R_SUN_KM = 695700, R_EARTH_KM = 6371, AU_KM = 149597870.7;
const norm360 = (a) => ((a % 360) + 360) % 360;

function julianDay(date) { return date.getTime() / 86400000 + 2440587.5; }
function fromJulianDay(jd) { return new Date((jd - 2440587.5) * 86400000); }

/* éphéméride complète pour un instant UT : P, B0, L0 (degrés), demi-diamètre (″), distance (UA), rotation de Carrington */
function ephemeris(date) {
  const jd = julianDay(date), jde = jd + 69.2 / 86400;           // ΔT ≈ 69 s (suffisant à 0,01°)
  const T = (jde - 2451545.0) / 36525;
  // Soleil (chap. 25)
  const L0s = norm360(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
  const M = norm360(357.52911 + 35999.05029 * T - 0.0001537 * T * T), Mr = M * D2R;
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(Mr) + (0.019993 - 0.000101 * T) * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
  const trueLon = L0s + C, v = M + C;
  const R = 1.000001018 * (1 - e * e) / (1 + e * Math.cos(v * D2R));
  const Om = (125.04 - 1934.136 * T) * D2R;
  const lambda = trueLon - 0.00569 - 0.00478 * Math.sin(Om);      // longitude apparente (aberration + nutation)
  const eps0 = 23 + (26 + (21.448 - 46.815 * T - 0.00059 * T * T + 0.001813 * T * T * T) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(Om);
  // chap. 29
  const theta = norm360((jde - 2398220) * 360 / 25.38);
  const I = 7.25 * D2R, K = (73.6667 + 1.3958333 * (jde - 2396758) / 36525) * D2R;
  const lam = lambda * D2R, lamApp = (lambda + 0.00478 * Math.sin(Om) * 0) * D2R;   // λ' : longitude avec nutation (déjà incluse)
  const x = Math.atan(-Math.cos(lamApp) * Math.tan(eps * D2R));
  const y = Math.atan(-Math.cos(lam - K) * Math.tan(I));
  const P = (x + y) * R2D;
  const B0 = Math.asin(Math.sin(lam - K) * Math.sin(I)) * R2D;
  let eta = Math.atan2(-Math.sin(lam - K) * Math.cos(I), -Math.cos(lam - K)) * R2D;
  const L0 = norm360(eta - theta);
  const sd = 959.63 / R;                                            // demi-diamètre en secondes d'arc
  return { jd, P, B0, L0, sd, R, carrington: carringtonRotation(jd, L0) };
}
/* numéro de la rotation de Carrington en cours (Meeus : 1690 + (JD − 2444235,34) / 27,2753), recalé sur L0 :
   une rotation commence quand L0 repasse par 360° */
function carringtonRotation(jd, L0) {
  const n = (jd - 2444235.34) / 27.2753;
  let c = 1690 + Math.floor(n);
  const f = n - Math.floor(n), fL = (360 - L0) / 360;               // avancement d'après la période moyenne et d'après L0
  if (f - fL > 0.5) c += 1; else if (fL - f > 0.5) c -= 1;
  return c;
}

/* ---------- géométrie du disque dans l'image ----------
   disc = { cx, cy, r } (px) ; angle = angle de position du nord solaire dans l'image (degrés, sens antihoraire depuis le
   haut de l'image) ; mirror = image inversée gauche-droite ; B0 = latitude du centre du disque. */
function makeView(disc, { angle = 0, mirror = false, B0 = 0 } = {}) {
  const c = Math.cos(angle * D2R), s = Math.sin(angle * D2R), cb = Math.cos(B0 * D2R), sb = Math.sin(B0 * D2R), R = disc.r;
  // (X, Y) : plan du ciel, X vers l'ouest solaire, Y vers le nord solaire, unité = rayon
  const toImage = (X, Y) => { if (mirror) X = -X; const u = X, v = -Y; return [disc.cx + R * (u * c + v * s), disc.cy + R * (-u * s + v * c)]; };
  const toSky = (x, y) => { const u = (x - disc.cx) / R, v = (y - disc.cy) / R; let X = u * c - v * s; const Y = -(u * s + v * c); if (mirror) X = -X; return [X, Y]; };
  return {
    toImage, toSky,
    /* latitude, longitude (depuis le méridien central, ouest positif) → image ; null si sur la face cachée */
    helioToImage(lat, lon) {
      const p = lat * D2R, l = lon * D2R;
      const xb = Math.cos(p) * Math.sin(l), yb = Math.sin(p), zb = Math.cos(p) * Math.cos(l);
      const X = xb, Y = yb * cb - zb * sb, Z = yb * sb + zb * cb;
      if (Z < 0) return null;
      const [x, y] = toImage(X, Y); return { x, y, mu: Z };
    },
    /* image → latitude, longitude (null hors du disque) */
    imageToHelio(x, y) {
      const [X, Y] = toSky(x, y), r2 = X * X + Y * Y;
      if (r2 > 1) return null;
      const Z = Math.sqrt(1 - r2), xb = X, yb = Y * cb + Z * sb, zb = -Y * sb + Z * cb;
      return { lat: Math.asin(Math.max(-1, Math.min(1, yb))) * R2D, lon: Math.atan2(xb, zb) * R2D, mu: Z, rho: Math.sqrt(r2) };
    }
  };
}

/* grille de Stonyhurst : polylignes en coordonnées image ; style 'complet' | 'equateur' (équateur, méridien central, pôles) */
function stonyhurstGrid(view, { step = 15, style = 'complet', samples = 3 } = {}) {
  const lines = [];
  const trace = (fn, from, to, kind, label) => {
    let cur = [];
    for (let t = from; t <= to + 1e-9; t += 1 / samples) {
      const p = fn(t);
      if (p) cur.push([p.x, p.y]); else if (cur.length) { if (cur.length > 1) lines.push({ kind, label, pts: cur }); cur = []; }
    }
    if (cur.length > 1) lines.push({ kind, label, pts: cur });
  };
  const lats = style === 'equateur' ? [0] : [];
  if (style !== 'equateur') for (let a = -90 + step; a < 90; a += step) lats.push(Math.round(a * 1000) / 1000);
  for (const lat of lats) trace((t) => view.helioToImage(lat, t), -90, 90, lat === 0 ? 'equateur' : 'parallele', lat);
  const lons = style === 'equateur' ? [0] : [];
  if (style !== 'equateur') for (let l = -90; l <= 90; l += step) lons.push(l);
  for (const lon of lons) trace((t) => view.helioToImage(t, lon), -90, 90, lon === 0 ? 'meridien' : 'meridien_sec', lon);
  // pôles
  const poles = [['N', 90], ['S', -90]].map(([n, lat]) => { const p = view.helioToImage(lat, 0); return p ? { label: n, x: p.x, y: p.y } : null; }).filter(Boolean);
  return { lines, poles };
}

/* ---------- mesures ---------- */
function kmPerPixel(disc) { return R_SUN_KM / disc.r; }
/* distance entre deux points : dans le plan du ciel (km) et sur la sphère (degrés héliographiques, km le long de la surface) */
function distance(view, disc, a, b) {
  const kpp = kmPerPixel(disc), plane = Math.hypot(b[0] - a[0], b[1] - a[1]) * kpp;
  const ha = view.imageToHelio(a[0], a[1]), hb = view.imageToHelio(b[0], b[1]);
  const out = { planeKm: plane, earths: plane / (2 * R_EARTH_KM), a: ha, b: hb };
  if (ha && hb) {
    const p1 = ha.lat * D2R, p2 = hb.lat * D2R, dl = (hb.lon - ha.lon) * D2R;
    const ang = Math.acos(Math.max(-1, Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))));
    out.deg = ang * R2D; out.surfaceKm = ang * R_SUN_KM; out.earthsSurface = out.surfaceKm / (2 * R_EARTH_KM);
  }
  return out;
}
/* filament : longueur le long de son axe A→B (sur la sphère, corrigée de l'escorzo, intégrée pas à pas) et largeur
   (deux fois l'écart entre le point W et l'axe, également mesurée sur la sphère). Retourne aussi l'ellipse à dessiner. */
function filament(view, disc, pts) {
  const [a, b, w] = pts, kpp = kmPerPixel(disc);
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  if (L < 1) throw new Error('filament trop court');
  const gc = (p, q) => { const h1 = view.imageToHelio(p[0], p[1]), h2 = view.imageToHelio(q[0], q[1]); if (!h1 || !h2) return null; const p1 = h1.lat * D2R, p2 = h2.lat * D2R, dl = (h2.lon - h1.lon) * D2R; return Math.acos(Math.max(-1, Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl)))); };
  const n = Math.max(8, Math.ceil(L / 2));
  let ang = 0, onDisc = true;
  for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n, g = gc([a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]); if (g == null) { onDisc = false; break; } ang += g; }
  const out = { planeKm: L * kpp, angle: Math.atan2(dy, dx) * R2D, center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], halfLengthPx: L / 2, halfWidthPx: 0, onDisc };
  out.earths = out.planeKm / (2 * R_EARTH_KM);
  if (onDisc) { out.deg = ang * R2D; out.lengthKm = ang * R_SUN_KM; out.earthsSurface = out.lengthKm / (2 * R_EARTH_KM); out.a = view.imageToHelio(a[0], a[1]); out.b = view.imageToHelio(b[0], b[1]); }
  if (w) {
    const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * dx + (w[1] - a[1]) * dy) / (L * L))), foot = [a[0] + dx * t, a[1] + dy * t];
    const d = Math.hypot(w[0] - foot[0], w[1] - foot[1]);
    out.halfWidthPx = d; out.widthPlaneKm = 2 * d * kpp;
    const g = gc(foot, w); if (g != null) out.widthKm = 2 * g * R_SUN_KM;
  }
  const ref = out.lengthKm != null ? out.lengthKm : out.planeKm;
  if (out.widthKm || out.widthPlaneKm) out.aspect = ref / (out.widthKm || out.widthPlaneKm);
  return out;
}
/* surface d'une ellipse (demi-axes en px) centrée en (x, y) : surface apparente, et corrigée de l'escorzo (MSH) */
function areaEllipse(view, disc, x, y, a, b) {
  const kpp = kmPerPixel(disc), apparent = Math.PI * a * b;           // px²
  const h = view.imageToHelio(x, y), mu = h ? Math.max(0.05, h.mu) : 1;
  const frac = apparent / (2 * Math.PI * disc.r * disc.r) / mu;       // fraction de l'hémisphère visible
  return { px2: apparent, km2: apparent * kpp * kpp / mu, msh: frac * 1e6, mu, center: h };
}
/* hauteur au-dessus du limbe (protubérance) en km */
function heightAboveLimb(disc, x, y) { return (Math.hypot(x - disc.cx, y - disc.cy) - disc.r) * kmPerPixel(disc); }
/* rayon de la Terre à l'échelle (px) */
function earthRadiusPx(disc) { return disc.r * R_EARTH_KM / R_SUN_KM; }
/* rotation différentielle synodique des taches (degrés par jour, vers l'ouest) */
function diffRotation(latDeg) { const s = Math.sin(latDeg * D2R); return 13.39 - 2.77 * s * s; }

module.exports = { ephemeris, julianDay, fromJulianDay, carringtonRotation, makeView, stonyhurstGrid, distance, filament, areaEllipse, heightAboveLimb, earthRadiusPx, kmPerPixel, diffRotation, R_SUN_KM, R_EARTH_KM };
