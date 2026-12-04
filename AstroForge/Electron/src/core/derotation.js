'use strict';
/* Dérotation planétaire (à la manière de WinJUPOS) : chaque image est projetée sur la sphère (aplatissement,
   latitude du centre du disque De, angle de position du pôle P), tournée de la rotation propre de la planète entre
   son instant et l'instant de référence, puis reprojetée. Sert à :
   - empiler des images prises à des instants différents (dérotation d'images) ;
   - aligner des couches R, V, B (ou L) prises successivement avant composition ;
   - dérotater les trames d'une longue vidéo pendant l'empilement planétaire. */
const Img = require('./image');
const F = require('./filters');

const H = (h, m, s) => h + m / 60 + s / 3600;
const PLANETS = {
  'Jupiter (Système II)': { period: H(9, 55, 40.6322), f: 0.06487 },
  'Jupiter (Système I)': { period: H(9, 50, 30.0034), f: 0.06487 },
  'Jupiter (Système III)': { period: H(9, 55, 29.711), f: 0.06487 },
  'Saturne': { period: H(10, 33, 38), f: 0.09796 },
  'Mars': { period: H(24, 37, 22.663), f: 0.00589 },
  'Vénus (nuages, 4 j)': { period: 96, f: 0 }
};
const D2R = Math.PI / 180;

/* disque : centre, demi-grand axe a (rayon équatorial), demi-petit axe b, orientation (moments du disque seuillé) */
function fitDisc(img) {
  const w = img.w, h = img.h, L = F.gaussian(Img.luminance(img), w, h, 1.5);
  const border = [];
  for (let x = 0; x < w; x += 2) { border.push(L[x], L[(h - 1) * w + x]); }
  for (let y = 0; y < h; y += 2) { border.push(L[y * w], L[y * w + w - 1]); }
  border.sort((p, q) => p - q);
  const bg = border[border.length >> 1], top = Img.quantile(L, 0.998);
  const thr = bg + 0.25 * (top - bg);
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (L[y * w + x] > thr) { n++; sx += x; sy += y; }
  if (n < 20) throw new Error('disque planétaire introuvable');
  const cx = sx / n, cy = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (L[y * w + x] > thr) { const dx = x - cx, dy = y - cy; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  xx /= n; yy /= n; xy /= n;
  const tr = xx + yy, det = xx * yy - xy * xy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy);               // grand axe (équateur), radians, repère image (y vers le bas)
  // angle de position du pôle nord : petit axe, choisi le plus près du haut de l'image ; positif dans le sens antihoraire
  let P = -(theta / D2R);                                          // équateur incliné de theta → pôle tourné de -theta (sens écran)
  while (P > 90) P -= 180; while (P <= -90) P += 180;
  let a = 2 * Math.sqrt(l1), b = 2 * Math.sqrt(l2);
  // affinage du rayon : bord = pente maximale du profil moyen en rayon elliptique normalisé
  const ct = Math.cos(theta), st = Math.sin(theta), N = 160, prof = new Float64Array(N), cnt = new Float64Array(N), r0 = 0.6, r1 = 1.4;
  const x0 = Math.max(0, Math.floor(cx - a * r1)), x1 = Math.min(w - 1, Math.ceil(cx + a * r1)), y0 = Math.max(0, Math.floor(cy - a * r1)), y1 = Math.min(h - 1, Math.ceil(cy + a * r1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x - cx, dy = y - cy, u = (dx * ct + dy * st) / a, v = (-dx * st + dy * ct) / b, r = Math.sqrt(u * u + v * v);
    const k = Math.floor((r - r0) / (r1 - r0) * N); if (k < 0 || k >= N) continue;
    prof[k] += L[y * w + x]; cnt[k]++;
  }
  let best = -1, kb = -1;
  for (let k = 2; k < N - 2; k++) { if (!cnt[k - 2] || !cnt[k + 2]) continue; const g = prof[k - 2] / cnt[k - 2] - prof[k + 2] / cnt[k + 2]; if (g > best) { best = g; kb = k; } }
  if (kb > 0) { const sc = r0 + (kb + 0.5) / N * (r1 - r0); a *= sc; b *= sc; }
  return { cx, cy, a, b, P, area: n };
}

/* coordonnées image → (X, Y) dans le repère « pôle en haut », disque de rayon 1 */
function makeGeom(g, f, mirror) {
  const c = Math.cos(g.P * D2R), s = Math.sin(g.P * D2R), R = g.R, k = 1 - f;
  return {
    toSphere(x, y) {
      const u = (x - g.cx) / R, v = (y - g.cy) / R;
      let X = u * c - v * s; const Y = -(u * s + v * c) / k;
      if (mirror) X = -X;
      return [X, Y];
    },
    toImage(X, Y) {
      if (mirror) X = -X;
      const u2 = X, v2 = -Y * k;
      return [g.cx + R * (u2 * c + v2 * s), g.cy + R * (-u2 * s + v2 * c)];
    }
  };
}

/* dérotation d'une image : geomOut / geomIn = { cx, cy, R, P } ; dt (s) = instant de référence − instant de l'image */
function derotate(img, dt, { geomIn, geomOut = geomIn, period, f = 0, De = 0, mirror = false, limb = 0.5, w = img.w, h = img.h, method = 'bicubique' } = {}) {
  const S = Img.sampler(method), out = Img.create(w, h, img.c), weight = new Float32Array(w * h);
  const delta = 2 * Math.PI * dt / (period * 3600), cd = Math.cos(delta), sd = Math.sin(delta);
  const cE = Math.cos(De * D2R), sE = Math.sin(De * D2R);
  const GO = makeGeom(geomOut, f, mirror), GI = makeGeom(geomIn, f, mirror);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x;
    const [X, Y] = GO.toSphere(x, y);
    const r2 = X * X + Y * Y;
    let sx, sy, fac = 1, wt = 1;
    if (r2 >= 1) {
      // hors du disque : même position relative au centre (fond, anneaux, satellites ne sont pas dérotés)
      const [u, v] = [x - geomOut.cx, y - geomOut.cy], k = geomIn.R / geomOut.R;
      sx = geomIn.cx + u * k; sy = geomIn.cy + v * k;
    } else {
      const Z = Math.sqrt(1 - r2);
      // repère de la planète (axe y_b = axe de rotation)
      const xb = X, yb = Y * cE + Z * sE, zb = -Y * sE + Z * cE;
      // rotation propre : la longitude (vers +X) recule de delta pour retrouver la position à l'instant de l'image
      const xr = xb * cd - zb * sd, zr = xb * sd + zb * cd;
      const X2 = xr, Y2 = yb * cE - zr * sE, Z2 = yb * sE + zr * cE;
      if (Z2 <= 0.02) { wt = 0; sx = NaN; }
      else {
        [sx, sy] = GI.toImage(X2, Y2);
        wt = Math.min(1, Math.max(0, (Z2 - 0.05) / 0.3));
        if (limb > 0) fac = Math.min(4, Math.max(0.25, Math.pow(Z / Z2, limb)));
      }
    }
    if (sx !== sx) { for (let k = 0; k < img.c; k++) out.ch[k][q] = NaN; weight[q] = 0; continue; }
    for (let k = 0; k < img.c; k++) { const v = S(img.ch[k], img.w, img.h, sx, sy); out.ch[k][q] = v === v ? v * fac : NaN; }
    weight[q] = out.ch[0][q] === out.ch[0][q] ? wt : 0;
  }
  return { image: out, weight };
}

/* items : [{ img, time: Date }] ; options : planet | period, f, De, P ('auto' | degrés), t0 (Date), mirror, limb, mode */
function derotateSet(items, opts = {}) {
  if (!items.length) throw new Error('aucune image');
  for (const it of items) if (!(it.time instanceof Date) || !isFinite(it.time.getTime())) throw new Error(`instant inconnu pour ${it.name || 'une image'} (DATE-OBS, nom WinJUPOS ou saisie)`);
  const pl = PLANETS[opts.planet] || {};
  const period = opts.period || pl.period, f = opts.f != null ? opts.f : (pl.f || 0);
  if (!period) throw new Error('période de rotation inconnue');
  const t0 = opts.t0 instanceof Date ? opts.t0 : new Date(items.reduce((a, it) => a + it.time.getTime(), 0) / items.length);
  // centre propre à chaque image ; rayon et angle du pôle communs (médiane / moyenne des mesures) : la planète ne
  // change ni de taille ni d'orientation pendant une soirée, et les détails qui tournent perturbent chaque mesure
  const fits = items.map((it) => Der_fit(it.img));
  const med = (v) => { const a = v.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
  const Rc = med(fits.map(d => d.a));
  const Pc = opts.P === 'auto' || opts.P == null ? (f > 0.02 ? fits.reduce((a, d) => a + d.P, 0) / fits.length : 0) : Number(opts.P);
  const geoms = fits.map((d) => ({ cx: d.cx, cy: d.cy, R: Rc, P: Pc }));
  // image de sortie : celle prise le plus près de l'instant de référence
  let ref = 0; items.forEach((it, i) => { if (Math.abs(it.time - t0) < Math.abs(items[ref].time - t0)) ref = i; });
  const W = items[ref].img.w, Hh = items[ref].img.h, C = Math.max(...items.map(it => it.img.c));
  const geomOut = geoms[ref];
  const results = items.map((it, i) => {
    const dt = (t0 - it.time) / 1000;
    const src = it.img.c === C ? it.img : Img.toColor(it.img);
    return Object.assign(derotate(src, dt, { geomIn: geoms[i], geomOut, period, f, De: opts.De || 0, mirror: !!opts.mirror, limb: opts.limb != null ? opts.limb : 0.5, w: W, h: Hh }), { dt });
  });
  const info = { t0, period, f, P: geomOut.P, radius: geomOut.R, shifts: results.map(r => r.dt * 360 / (period * 3600)) };
  if (opts.mode === 'Séparées') {
    return Object.assign(info, { images: results.map((r, i) => { const im = r.image; for (let k = 0; k < im.c; k++) { const a = im.ch[k], s = items[i].img; for (let q = 0; q < a.length; q++) if (a[q] !== a[q]) a[q] = 0; void s; } return Img.clampInPlace(im); }) });
  }
  const out = Img.create(W, Hh, C);
  for (let q = 0; q < W * Hh; q++) {
    let ws = 0; for (const r of results) ws += r.weight[q];
    for (let k = 0; k < C; k++) {
      let s = 0, n = 0, sm = 0;
      for (const r of results) { const v = r.image.ch[k][q]; if (v === v) { s += v * r.weight[q]; sm += v; n++; } }
      out.ch[k][q] = ws > 1e-6 ? s / ws : (n ? sm / n : 0);
    }
  }
  return Object.assign(info, { image: Img.clampInPlace(out) });
}

const Der_fit = (img) => fitDisc(img);
module.exports = { PLANETS, fitDisc, derotate, derotateSet, makeGeom };
