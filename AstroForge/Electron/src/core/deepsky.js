'use strict';
/* Chaîne ciel profond : masters → calibration → dématriçage → analyse → alignement → empilement (ou drizzle).
   Les fichiers sont lus un par un ; les images alignées sont stockées sur disque (FrameStore). */
const Img = require('./image');
const IO = require('./io');
const Calib = require('./calib');
const Debayer = require('./debayer');
const Stars = require('./stars');
const Match = require('./match');
const FFT = require('./fft');
const Stack = require('./stack');
const Quality = require('./quality');
const Session = require('./session');
const { Drizzle } = require('./drizzle');

const ALIGN_MODES = ['Étoiles (triangles)', 'Translation (corrélation de phase)', 'Aucun'];
const OUTPUTS = ['RVB', 'Ha (duo-bande)', 'OIII (duo-bande)'];

function phaseShift(ref, img) {
  const a = Img.luminance(ref), b = Img.luminance(img);
  // corrélation sur un carré central de côté puissance de 2 (rapide)
  const S = Math.min(1024, 1 << Math.floor(Math.log2(Math.min(ref.w, ref.h))));
  const x0 = (ref.w - S) >> 1, y0 = (ref.h - S) >> 1, ca = new Float32Array(S * S), cb = new Float32Array(S * S);
  for (let y = 0; y < S; y++) { ca.set(a.subarray((y0 + y) * ref.w + x0, (y0 + y) * ref.w + x0 + S), y * S); cb.set(b.subarray((y0 + y) * ref.w + x0, (y0 + y) * ref.w + x0 + S), y * S); }
  const r = FFT.phaseCorrelate(ca, cb, S, S);
  return [1, 0, r.dx, 0, 1, r.dy];
}

/* options : { lights, darks, flats, bias, darkflats, bayer: 'auto'|null|'RGGB'…, debayerMethod, output,
   align, interp, method, kappa, normalize, weightMode, rejectBad, drizzle: {scale, pixfrac}|null, referenceIndex } */
async function run(opts, { load = IO.load, progress = () => {}, log = () => {}, cancelled = () => false } = {}) {
  const t0 = Date.now();
  const lights = opts.lights || [];
  if (!lights.length) throw new Error('aucune image de lumière');
  const step = (label, d, t) => progress(d, t, label);
  // ---- masters
  const masters = {};
  if (opts.bias && opts.bias.length) { masters.bias = await Calib.buildMaster(opts.bias, load, { progress: step, label: 'Master offset' }); log(`Master offset : ${opts.bias.length} images`); }
  if (opts.darks && opts.darks.length) { masters.dark = await Calib.buildMaster(opts.darks, load, { progress: step, label: 'Master dark' }); log(`Master dark : ${opts.darks.length} images`); }
  if (opts.flats && opts.flats.length) {
    let sub = null;
    if (opts.darkflats && opts.darkflats.length) { sub = await Calib.buildMaster(opts.darkflats, load, { progress: step, label: 'Master dark de flat' }); log(`Master dark de flat : ${opts.darkflats.length} images`); }
    else if (masters.bias) sub = masters.bias;
    masters.flat = await Calib.buildMaster(opts.flats, load, { subtract: sub, normalizeFlat: true, progress: step, label: 'Master flat' });
    log(`Master flat : ${opts.flats.length} images`);
  }
  const badMap = masters.dark ? Calib.hotPixelMap(masters.dark) : null;
  if (cancelled()) throw new Error('annulé');

  // ---- calibration, dématriçage, analyse (passe 1 : on garde les mesures, les images calibrées vont sur disque)
  let store = null;
  const rows = [], kept = [];
  for (let i = 0; i < lights.length; i++) {
    if (cancelled()) throw new Error('annulé');
    let im = await load(lights[i]);
    const pattern = opts.bayer === 'auto' || opts.bayer == null ? (im.c === 1 ? (im.meta && im.meta.bayer) : null) : (opts.bayer === 'Aucune' ? null : opts.bayer);
    im = Calib.calibrate(im, masters, { cfa: !!pattern, badMap, darkScale: opts.darkScale == null ? 'auto' : opts.darkScale });
    if (pattern) {
      if (opts.output && opts.output.startsWith('Ha')) im = Img.resize(Debayer.extractHaOiii(im, pattern).ha, im.w, im.h, 'bicubique');
      else if (opts.output && opts.output.startsWith('OIII')) im = Img.resize(Debayer.extractHaOiii(im, pattern).oiii, im.w, im.h, 'bicubique');
      else im = Debayer.debayer(im, pattern, opts.debayerMethod);
    }
    const q = Quality.analyze(im);
    q.path = lights[i]; q.index = i;
    rows.push(q);
    if (!store) store = new Stack.FrameStore(im.w, im.h, im.c);
    store.add(im);
    step('Calibration et analyse', i + 1, lights.length);
  }
  Quality.flagOutliers(rows);
  const useIdx = rows.map((r, i) => i).filter(i => !(opts.rejectBad && rows[i].reject));
  if (!useIdx.length) throw new Error('toutes les images ont été rejetées');
  for (const r of rows) if (r.reject) log(`${opts.rejectBad ? 'Rejetée' : 'Signalée'} : ${r.path.split(/[\\/]/).pop()} (${r.reason})`);
  // référence : image retenue de meilleure qualité (beaucoup d'étoiles, FWHM faible) sauf choix explicite
  let refI = opts.referenceIndex != null && useIdx.includes(opts.referenceIndex) ? opts.referenceIndex
    : (() => {
      // meilleure image non signalée : FWHM faible, peu allongée, bon SNR
      const pool = useIdx.filter(i => !rows[i].reject); const P = pool.length ? pool : useIdx;
      const score = i => (rows[i].snr || 1) / ((rows[i].fwhm || 9) ** 2) * (1 - 0.5 * (rows[i].ecc || 0));
      return P.slice().sort((a, b) => score(b) - score(a))[0];
    })();
  log(`Référence : ${rows[refI].path.split(/[\\/]/).pop()} (${rows[refI].stars} étoiles, FWHM ${rows[refI].fwhm.toFixed(2)} px)`);
  const wts = Quality.weights(useIdx.map(i => rows[i]), opts.weightMode || 'Aucune');

  // ---- alignement (passe 2)
  const ref = store.readImage(refI), refStars = rows[refI].starList;
  const aligned = new Stack.FrameStore(store.w, store.h, store.c);
  const driz = opts.drizzle ? new Drizzle(store.w, store.h, store.c, opts.drizzle.scale || 2, opts.drizzle.pixfrac || 0.7) : null;
  const transforms = [];
  let n = 0;
  try {
    for (let k = 0; k < useIdx.length; k++) {
      if (cancelled()) throw new Error('annulé');
      const i = useIdx[k], im = i === refI ? ref : store.readImage(i);
      let M = [1, 0, 0, 0, 1, 0];
      if (i !== refI && opts.align !== 'Aucun') {
        if (!opts.align || opts.align.startsWith('Étoiles')) {
          const r = Match.matchStars(rows[i].starList, refStars, { model: opts.affine ? 'affine' : 'similitude' });
          if (r) M = r.M; else { log(`Alignement par étoiles impossible : ${rows[i].path.split(/[\\/]/).pop()} → corrélation de phase`); M = phaseShift(ref, im); }
        } else M = phaseShift(ref, im);
      }
      transforms.push(M);
      if (driz) driz.add(im, M, wts[k]);
      else aligned.add(i === refI ? im : await (opts.warpFn || ((a, b, o) => Img.warp(a, b, o)))(im, M, { method: opts.interp || 'bicubique', fill: NaN }), wts[k]);
      n++;
      step('Alignement', k + 1, useIdx.length);
    }
    store.cleanup();
    let result;
    if (driz) result = driz.result();
    else {
      Stack.computeNormalization(aligned, opts.normalize || 'Additive + échelle', useIdx.indexOf(refI));
      result = Stack.combine(aligned, { method: opts.method || 'Sigma-clipping', kappa: opts.kappa || 3, iterations: opts.iterations || 5, progress: (d, t) => step('Empilement', d, t) });
    }
    // bords sans donnée (NaN) → 0 ; plage ramenée à 0..1
    let hi = 0; for (const a of result.ch) for (let q = 0; q < a.length; q++) { if (a[q] !== a[q]) a[q] = 0; if (a[q] > hi) hi = a[q]; }
    if (hi > 1) for (const a of result.ch) for (let q = 0; q < a.length; q++) a[q] /= hi;
    Img.clampInPlace(result);
    result.meta = { header: Session.stackHeader(useIdx.map(i => lights[i]), { STACKMET: opts.method || 'Sigma-clipping' }) };
    log(`Empilement terminé : ${n} images en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return { image: result, rows: rows.map(r => ({ path: r.path, stars: r.stars, fwhm: r.fwhm, ecc: r.ecc, background: r.background, noise: r.noise, snr: r.snr, reject: r.reject, reason: r.reason })), reference: refI, transforms };
  } finally { aligned.cleanup(); store.cleanup(); }
}

/* analyse seule (tableau des brutes) */
async function analyzeFiles(paths, { load = IO.load, progress = () => {}, bayer = 'auto' } = {}) {
  const rows = [];
  for (let i = 0; i < paths.length; i++) {
    let im = await load(paths[i]);
    const pattern = bayer === 'auto' ? (im.c === 1 ? im.meta && im.meta.bayer : null) : (bayer === 'Aucune' ? null : bayer);
    if (pattern) im = Debayer.superpixel(im, pattern);
    const q = Quality.analyze(im); delete q.starList;
    if (pattern) q.fwhm *= 2;
    rows.push(Object.assign({ path: paths[i] }, q));
    progress(i + 1, paths.length, 'Analyse des brutes');
  }
  return Quality.flagOutliers(rows);
}

module.exports = { run, analyzeFiles, phaseShift, ALIGN_MODES, OUTPUTS, Stars };
