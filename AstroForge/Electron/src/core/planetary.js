'use strict';
/* Planétaire (« lucky imaging ») : lecture d'une vidéo SER ou d'une série d'images, évaluation de la
   netteté de chaque image, sélection des meilleures, alignement global (centre du disque + corrélation
   de phase) puis local par points d'alignement (façon AutoStakkert!), empilement, ondelettes,
   alignement des canaux R/V/B, nom de fichier WinJUPOS. */
const Img = require('./image');
const F = require('./filters');
const FFT = require('./fft');
const Debayer = require('./debayer');
const Stack = require('./stack');
const IO = require('./io');
const { SerReader } = require('./ser');

const ALIGN_MODES = ['Global (disque entier)', 'Multi-points local (AS!)'];

/* source d'images : vidéo SER ou liste de fichiers ; frame(i) asynchrone, image déjà dématricée */
const VIDEO_CONVERT = ['.mp4', '.mov', '.m4v', '.mkv', '.webm'];
async function openSource(paths, { bayer = 'auto', convert = null, log = () => {} } = {}) {
  const ext = paths.length === 1 ? require('path').extname(paths[0]).toLowerCase() : '';
  let reader = null, file = paths[0];
  if (ext === '.avi') {
    const { AviReader } = require('./avi');
    reader = new AviReader(file);
    if (reader.compressed) { reader.close(); reader = null; }
  }
  if (!reader && (VIDEO_CONVERT.includes(ext) || ext === '.avi')) {
    if (!convert) throw new Error('vidéo compressée : conversion indisponible ici');
    log(`Décodage de ${require('path').basename(file)}…`);
    file = await convert(file);
  }
  if (!reader && (ext === '.ser' || file !== paths[0])) reader = new SerReader(file);
  if (reader) {
    const pattern = bayer === 'auto' ? reader.bayer : (bayer === 'Aucune' ? null : bayer);
    return { count: reader.count, name: paths[0], times: reader.timestamps, header: reader.h,
      frame: async (i) => { const f = reader.frame(i); return pattern && f.c === 1 ? Debayer.debayer(f, pattern) : f; }, close: () => reader.close() };
  }
  return { count: paths.length, name: paths[0], times: null,
    frame: async (i) => { const f = await IO.load(paths[i]); const p = bayer === 'auto' ? (f.c === 1 && f.meta.bayer) : (bayer === 'Aucune' ? null : bayer); return p ? Debayer.debayer(f, p) : f; }, close: () => {} };
}

/* centre de gravité du disque (pixels au-dessus du seuil) et boîte englobante */
function planetBox(lum, w, h) {
  const [lo, hi] = Img.minmax(lum), thr = lo + 0.25 * (hi - lo);
  let sx = 0, sy = 0, s = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = lum[y * w + x] - thr; if (v <= 0) continue;
    sx += v * x; sy += v * y; s += v;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!s) return { cx: w / 2, cy: h / 2, x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
  return { cx: sx / s, cy: sy / s, x0, y0, x1, y1 };
}
/* netteté : variance du laplacien sur l'image lissée (bruit atténué), dans la boîte du disque */
function sharpness(img, box) {
  const L = Img.luminance(img), sm = F.gaussian(L, img.w, img.h, 1.0);
  return F.laplacianVariance(sm, img.w, img.h, box.x0, box.y0, box.x1 + 1, box.y1 + 1);
}

async function analyze(src, { progress = () => {}, cancelled = () => false } = {}) {
  const rows = [];
  for (let i = 0; i < src.count; i++) {
    if (cancelled()) throw new Error('annulé');
    const f = await src.frame(i), L = Img.luminance(f), box = planetBox(L, f.w, f.h);
    rows.push({ index: i, q: sharpness(f, box), cx: box.cx, cy: box.cy, box });
    if (i % 5 === 0 || i === src.count - 1) progress(i + 1, src.count, 'Évaluation de la netteté');
  }
  const qmax = Math.max(...rows.map(r => r.q)) || 1;
  for (const r of rows) r.quality = r.q / qmax;
  return rows;
}

function cropAt(img, cx, cy, S) {
  const out = Img.create(S, S, img.c), x0 = Math.round(cx - S / 2), y0 = Math.round(cy - S / 2);
  for (let k = 0; k < img.c; k++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const xx = x0 + x, yy = y0 + y; out.ch[k][y * S + x] = (xx >= 0 && yy >= 0 && xx < img.w && yy < img.h) ? img.ch[k][yy * img.w + xx] : 0;
  }
  return { img: out, x0, y0 };
}
/* champ de déplacements interpolé (pondération gaussienne des points d'alignement) */
function shiftField(aps, S, sigma) {
  const fx = new Float32Array(S * S), fy = new Float32Array(S * S);
  if (!aps.length) return { fx, fy };
  const step = 4, gw = Math.ceil(S / step) + 1, gx = new Float32Array(gw * gw), gy = new Float32Array(gw * gw);
  for (let j = 0; j < gw; j++) for (let i = 0; i < gw; i++) {
    const x = i * step, y = j * step; let sx = 0, sy = 0, sw = 0;
    for (const a of aps) { const d2 = (a.x - x) ** 2 + (a.y - y) ** 2, wt = a.w * Math.exp(-d2 / (2 * sigma * sigma)) + 1e-9; sx += wt * a.dx; sy += wt * a.dy; sw += wt; }
    gx[j * gw + i] = sx / sw; gy[j * gw + i] = sy / sw;
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / step, v = y / step, i0 = Math.floor(u), j0 = Math.floor(v), tu = u - i0, tv = v - j0, i1 = Math.min(gw - 1, i0 + 1), j1 = Math.min(gw - 1, j0 + 1);
    const at = (g, i, j) => g[j * gw + i];
    fx[y * S + x] = (at(gx, i0, j0) * (1 - tu) + at(gx, i1, j0) * tu) * (1 - tv) + (at(gx, i0, j1) * (1 - tu) + at(gx, i1, j1) * tu) * tv;
    fy[y * S + x] = (at(gy, i0, j0) * (1 - tu) + at(gy, i1, j0) * tu) * (1 - tv) + (at(gy, i0, j1) * (1 - tu) + at(gy, i1, j1) * tu) * tv;
  }
  return { fx, fy };
}
function warpField(img, fx, fy) {
  const out = Img.like(img), S = img.w, samp = Img.sampler('bicubique');
  for (let k = 0; k < img.c; k++) for (let y = 0; y < img.h; y++) for (let x = 0; x < S; x++) {
    const q = y * S + x, v = samp(img.ch[k], img.w, img.h, x - fx[q], y - fy[q]);
    out.ch[k][q] = v === v ? v : img.ch[k][q];
  }
  return out;
}

/* chaîne complète ; opts : { keepPercent, keepCount, align, apSize, method, bayer, size } */
async function run(paths, opts = {}, { progress = () => {}, log = () => {}, cancelled = () => false } = {}) {
  const t0 = Date.now();
  const src = await openSource(paths, { bayer: opts.bayer || 'auto', convert: opts.convert, log });
  try {
    if (src.count < 1) throw new Error('aucune image');
    const rows = await analyze(src, { progress, cancelled });
    const sorted = rows.slice().sort((a, b) => b.q - a.q);
    const keep = Math.max(1, Math.min(src.count, opts.keepCount || Math.round(src.count * (opts.keepPercent || 25) / 100)));
    const best = sorted.slice(0, keep);
    log(`${src.count} images évaluées ; ${keep} meilleures retenues (${(100 * keep / src.count).toFixed(0)} %)`);
    // taille de la zone de travail : disque + marge, puissance de 2 pour la FFT
    const b0 = best[0].box, diam = Math.max(b0.x1 - b0.x0, b0.y1 - b0.y0);
    const f0 = await src.frame(best[0].index);
    let S = opts.size || FFT.nextPow2(Math.min(Math.max(64, Math.round(diam * 1.4)), Math.min(f0.w, f0.h)));
    if (S > Math.min(f0.w, f0.h)) S = FFT.nextPow2(Math.min(f0.w, f0.h)) / 2;
    // référence : moyenne des meilleures images recentrées puis recalées par corrélation de phase
    const nRef = Math.max(1, Math.min(10, Math.round(keep / 5)));
    let ref = null;
    {
      const base = cropAt(f0, best[0].cx, best[0].cy, S).img, sum = Img.create(S, S, f0.c);
      for (let i = 0; i < nRef; i++) {
        const r = best[i], f = i === 0 ? f0 : await src.frame(r.index);
        let c = cropAt(f, r.cx, r.cy, S).img;
        const ph = FFT.phaseCorrelate(Img.luminance(base), Img.luminance(c), S, S, { maxShift: S / 4 });
        c = Img.translate(c, ph.dx, ph.dy);
        for (let k = 0; k < f0.c; k++) for (let q = 0; q < S * S; q++) sum.ch[k][q] += c.ch[k][q] / nRef;
      }
      ref = sum;
    }
    const refL = Img.luminance(ref);
    // points d'alignement : grille sur les zones contrastées du disque
    const multi = (opts.align || '').startsWith('Multi');
    const ap = opts.apSize || Math.max(16, FFT.nextPow2(Math.round(S / 8)));
    const aps = [];
    if (multi) {
      const gradE = F.laplacianVariance;
      const [lo, hi] = Img.minmax(refL), thr = lo + 0.2 * (hi - lo);
      for (let y = ap / 2; y + ap / 2 <= S; y += ap / 2) for (let x = ap / 2; x + ap / 2 <= S; x += ap / 2) {
        if (refL[Math.round(y) * S + Math.round(x)] < thr) continue;
        const e = gradE(refL, S, S, x - ap / 2, y - ap / 2, x + ap / 2, y + ap / 2);
        aps.push({ x, y, e });
      }
      const emax = Math.max(...aps.map(a => a.e), 1e-12);
      for (let i = aps.length - 1; i >= 0; i--) if (aps[i].e < 0.05 * emax) aps.splice(i, 1);
      log(`${aps.length} points d'alignement (${ap}×${ap} px)`);
    }
    // dérotation des trames vers l'instant moyen des images retenues (longues vidéos de Jupiter, Saturne, Mars)
    const keptTimes = src.times ? best.map(r => src.times[r.index]).filter(t => t instanceof Date && isFinite(t)) : [];
    const tmean = keptTimes.length ? new Date(keptTimes.reduce((a, t) => a + t.getTime(), 0) / keptTimes.length) : null;
    let derot = null;
    if (opts.derotate && opts.derotate.planet && opts.derotate.planet !== 'Aucune') {
      if (!tmean || keptTimes.length !== best.length) log('Dérotation impossible : la vidéo ne contient pas d\'horodatage');
      else {
        const Der = require('./derotation'), pl = Der.PLANETS[opts.derotate.planet] || {};
        const d = Der.fitDisc(ref), f = pl.f || 0;
        const P = opts.derotate.P === 'auto' || opts.derotate.P == null ? (f > 0.02 ? d.P : 0) : Number(opts.derotate.P);
        derot = { Der, geom: { cx: d.cx, cy: d.cy, R: d.a, P }, period: opts.derotate.period || pl.period, f, De: Number(opts.derotate.De) || 0, mirror: !!opts.derotate.mirror };
        const span = (Math.max(...keptTimes) - Math.min(...keptTimes)) / 1000;
        log(`Dérotation : ${opts.derotate.planet}, rayon ${d.a.toFixed(1)} px, P ${P.toFixed(1)}°, durée ${span.toFixed(0)} s (rotation ${(span * 360 / (derot.period * 3600)).toFixed(2)}°)`);
      }
    }
    const derotFrame = (c, t) => {
      const r = derot.Der.derotate(c, (tmean - t) / 1000, { geomIn: derot.geom, period: derot.period, f: derot.f, De: derot.De, mirror: derot.mirror, limb: 0.5 });
      for (let k = 0; k < c.c; k++) { const o = r.image.ch[k], i0 = c.ch[k]; for (let q = 0; q < o.length; q++) if (o[q] !== o[q]) o[q] = i0[q]; }
      return r.image;
    };
    const sigClip = (opts.method || 'Moyenne') !== 'Moyenne';
    const store = sigClip ? new Stack.FrameStore(S, S, f0.c) : null;
    const sum = Img.create(S, S, f0.c);
    for (let i = 0; i < best.length; i++) {
      if (cancelled()) throw new Error('annulé');
      const r = best[i], f = await src.frame(r.index);
      const c0 = cropAt(f, r.cx, r.cy, S).img;
      const ph = FFT.phaseCorrelate(refL, Img.luminance(c0), S, S, { maxShift: S / 4 });
      let c = Img.translate(c0, ph.dx, ph.dy);
      if (derot) c = derotFrame(c, src.times[r.index]);
      if (multi && aps.length) {
        // déplacements locaux mesurés sur l'image recalée globalement, puis une seule interpolation
        // depuis l'image d'origine (déplacement global + local) pour ne pas adoucir les détails
        const cl = Img.luminance(c), local = [];
        for (const a of aps) {
          const pa = new Float32Array(ap * ap), pb = new Float32Array(ap * ap), x0 = Math.round(a.x - ap / 2), y0 = Math.round(a.y - ap / 2);
          for (let y = 0; y < ap; y++) for (let x = 0; x < ap; x++) { pa[y * ap + x] = refL[(y0 + y) * S + x0 + x]; pb[y * ap + x] = cl[(y0 + y) * S + x0 + x]; }
          const q = FFT.phaseCorrelate(pa, pb, ap, ap, { maxShift: ap / 4, refine: 1 });
          if (q.peak > 0.15 && Math.hypot(q.dx, q.dy) < ap / 4) local.push({ x: a.x, y: a.y, dx: q.dx, dy: q.dy, w: q.peak });
        }
        if (local.length) {
          const { fx, fy } = shiftField(local, S, ap * 0.75);
          if (derot) c = warpField(c, fx, fy);
          else { for (let q = 0; q < fx.length; q++) { fx[q] += ph.dx; fy[q] += ph.dy; } c = warpField(c0, fx, fy); }
        }
      }
      if (store) store.add(c); else for (let k = 0; k < f0.c; k++) for (let q = 0; q < S * S; q++) sum.ch[k][q] += c.ch[k][q] / best.length;
      progress(i + 1, best.length, 'Alignement et empilement');
    }
    let result = sum;
    if (store) { try { result = Stack.combine(store, { method: opts.method, kappa: opts.kappa || 2.5 }); } finally { store.cleanup(); } }
    Img.clampInPlace(result);
    const tmid = tmean || (src.times ? src.times[best[Math.floor(best.length / 2)].index] : null);
    result.meta = { header: { NCOMBINE: keep, ...(tmid ? { 'DATE-OBS': tmid.toISOString().slice(0, 19) } : {}) }, time: tmid ? tmid.toISOString() : null };
    log(`Empilement planétaire terminé en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return { image: result, rows: rows.map(r => ({ index: r.index, quality: r.quality })), kept: best.map(r => r.index), time: tmid, ref };
  } finally { src.close(); }
}

/* alignement des canaux R et B sur V (dispersion atmosphérique) */
function alignRGB(img) {
  if (img.c !== 3) return { image: Img.clone(img), shifts: [] };
  const w = img.w, h = img.h, S = Math.min(FFT.nextPow2(Math.min(w, h)), 1024);
  const cut = (a) => { const o = new Float32Array(S * S), x0 = (w - S) >> 1, y0 = (h - S) >> 1; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const xx = Math.min(w - 1, Math.max(0, x0 + x)), yy = Math.min(h - 1, Math.max(0, y0 + y)); o[y * S + x] = a[yy * w + xx]; } return o; };
  const G = cut(img.ch[1]), out = Img.clone(img), shifts = [];
  for (const k of [0, 2]) {
    const q = FFT.phaseCorrelate(G, cut(img.ch[k]), S, S, { maxShift: 20 });
    out.ch[k] = Img.translate({ w, h, c: 1, ch: [img.ch[k]] }, q.dx, q.dy).ch[0];
    shifts.push([q.dx, q.dy]);
  }
  return { image: out, shifts };
}

/* nom WinJUPOS : AAAA-MM-JJ-HHMM_D-Observateur-Filtre (D = dixième de minute) */
function winjuposName(date, observer = 'Obs', filter = 'RGB', ext = '.png') {
  const d = new Date(date), p = n => String(n).padStart(2, '0');
  const tenth = Math.floor(d.getUTCSeconds() / 6);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}_${tenth}-${observer.replace(/[^A-Za-z0-9]/g, '')}-${filter}${ext}`;
}
function parseWinjupos(name) {
  const m = /(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})_(\d)/.exec(name);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6] * 6)) : null;
}

module.exports = { run, analyze, openSource, planetBox, sharpness, alignRGB, winjuposName, parseWinjupos, shiftField, warpField, ALIGN_MODES };
