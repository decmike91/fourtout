'use strict';
/* Auto-test intégré (AstroForge.exe --selftest) : formats, empilement complet sur données synthétiques, filtres,
   planétaire, JPEG via Electron. Renvoie { ok, failed, lines }. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Img = require('../core/image');
const IO = require('../core/io');
const Deep = require('../core/deepsky');
const Fin = require('../core/finishing');
const Planet = require('../core/planetary');
const Ser = require('../core/ser');

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function field(w, h, stars, dx, dy, seed) {
  const img = Img.create(w, h, 1), a = img.ch[0], r = rng(seed), s2 = (3 / 2.3548) ** 2;
  a.fill(0.1);
  for (const s of stars) {
    const x = s.x + dx, y = s.y + dy;
    for (let j = -9; j <= 9; j++) for (let i = -9; i <= 9; i++) {
      const xx = Math.round(x) + i, yy = Math.round(y) + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      a[yy * w + xx] += s.a * Math.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * s2));
    }
  }
  for (let i = 0; i < a.length; i++) { let u = 0; while (!u) u = r(); a[i] += 0.01 * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  return Img.clampInPlace(img);
}

async function run({ log = () => {} } = {}) {
  const lines = []; let failed = 0;
  const ok = (c, m) => { lines.push((c ? '✓ ' : '✗ ') + m); if (!c) failed++; };
  const dir = fs.mkdtempSync(path.join(process.env.ASTROFORGE_TMP || os.tmpdir(), 'selftest-'));
  try {
    const r = rng(5), stars = Array.from({ length: 70 }, () => ({ x: 15 + r() * 290, y: 15 + r() * 210, a: 0.1 + 0.7 * r() ** 2 }));
    const lights = [];
    for (let i = 0; i < 6; i++) {
      const p = path.join(dir, `light_${i}.fits`);
      await IO.save(p, field(320, 240, stars, (i % 3) * 1.7, (i >> 1) * 1.3, 10 + i), { header: { IMAGETYP: 'Light Frame', EXPTIME: 60, OBJECT: 'Test' } });
      lights.push(p);
    }
    const t0 = Date.now();
    const res = await Deep.run({ lights, align: Deep.ALIGN_MODES[0], method: 'Sigma-clipping', normalize: 'Additive + échelle' });
    ok(res.image.w === 320 && res.image.h === 240 && res.image.meta.header.NCOMBINE === 6, `ciel profond : 6 images empilées en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const noise1 = Img.mad(Img.crop(field(320, 240, [], 0, 0, 99), 0, 0, 320, 240).ch[0]);
    const noiseS = Img.mad(res.image.ch[0]);
    ok(noiseS < noise1, `bruit réduit par l'empilement (${noiseS.toFixed(4)} < ${noise1.toFixed(4)})`);
    for (const ext of ['fits', 'xisf', 'tif', 'png']) {
      const p = path.join(dir, 'out.' + ext); await IO.save(p, res.image);
      const back = await IO.load(p);
      ok(back.w === 320 && back.h === 240, `enregistrement et relecture ${ext.toUpperCase()}`);
    }
    try {
      const pj = path.join(dir, 'out.jpg'); await IO.save(pj, Fin.apply('autostretch', res.image, Fin.defaults('autostretch')));
      const bj = await IO.load(pj);
      ok(bj.w === 320 && bj.h === 240, 'JPEG (encodage et décodage)');
    } catch (e) { ok(false, 'JPEG : ' + e.message); }
    let nf = 0;
    const sun = Img.create(96, 72, 1); for (let y = 0; y < 72; y++) for (let x = 0; x < 96; x++) { const d = Math.hypot(x - 48, y - 36); sun.ch[0][y * 96 + x] = d < 28 ? 0.3 + 0.5 * Math.sqrt(1 - (d / 28) ** 2) : 0.02; }
    for (const f of Fin.FILTERS) {
      try { const src = f.group === 'Solaire' ? sun : Img.toColor(Img.resize(res.image, 96, 72)); const o = Fin.apply(f.id, src, Fin.defaults(f.id)); if (o && o.w === 96) nf++; else ok(false, 'filtre ' + f.id); }
      catch (e) { ok(false, `filtre ${f.id} : ${e.message}`); }
    }
    ok(nf === Fin.FILTERS.length, `${nf} filtres de finition exécutés`);
    const ngc = require('../core/astrometry').loadNgc();
    ok(ngc.length > 1000, `catalogue OpenNGC : ${ngc.length} objets`);
    // Soleil : éphémérides (exemple de Meeus), limbe, rapport NOAA
    {
      const Sun = require('../core/sunephem'), Sol = require('../core/solar');
      const e = Sun.ephemeris(new Date(Date.UTC(1992, 9, 13)));
      const big = Img.create(300, 260, 1); for (let y = 0; y < 260; y++) for (let x = 0; x < 300; x++) { const d = Math.hypot(x - 151.3, y - 128.7); big.ch[0][y * 300 + x] = d < 100.4 ? 0.3 + 0.5 * Math.sqrt(1 - (d / 100.4) ** 2) : 0.02; }
      const L = Sol.limbFit(big), srs = Sol.parseSRS('I.  Regions with Sunspots.  Locations Valid at 31/2400Z\nNmbr Location  Lo  Area  Z   LL   NN Mag Type\n3936 N13W09   146  0360 Fkc  16   20 Beta-Gamma-Delta\nIA. H-alpha Plages without Spots.');
      ok(Math.abs(e.P - 26.27) < 0.03 && Math.abs(e.B0 - 5.99) < 0.03 && Math.abs(L.r - 100.4) < 0.6 && Math.abs(L.cx - 151.3) < 0.4 && srs.regions.length === 1 && srs.regions[0].nn === 20,
        `Soleil : éphémérides P ${e.P.toFixed(2)}° B0 ${e.B0.toFixed(2)}°, limbe r ${L.r.toFixed(1)} px, rapport NOAA lu`);
    }
    // RAW : DNG à matrice de Bayer décodé par LibRaw
    {
      const Raw = require('../core/raw'); const w = 64, h = 48, v = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) v[y * w + x] = ((y & 1) * 2 + (x & 1)) * 10000 + 1000;
      const pd = path.join(dir, 'test.dng'); Raw.writeTestDng(pd, w, h, v, 'GBRG', { exposure: 120 });
      const im = await IO.load(pd);
      ok(im.w === w && im.meta.bayer === 'GBRG' && Math.abs(im.ch[0][1] * 65535 - 11000) < 1 && im.meta.header.EXPTIME === 120, 'RAW (DNG via LibRaw) : données brutes, motif Bayer et pose');
    }
    // AVI non compressé
    {
      const { writeAvi, AviReader } = require('../core/avi');
      const fr = [0, 1, 2].map(i => { const im = Img.create(64, 48, 3); for (let q = 0; q < 64 * 48; q++) { im.ch[0][q] = ((q + i) % 64) / 63; im.ch[1][q] = 0.5; im.ch[2][q] = 0.25; } return im; });
      const pa = path.join(dir, 'test.avi'); writeAvi(pa, fr);
      const r = new AviReader(pa), f1 = r.frame(1); r.close();
      ok(r.count === 3 && Math.abs(f1.ch[0][5] - fr[1].ch[0][5]) < 0.01 && Math.abs(f1.ch[2][100] - 0.25) < 0.01, 'vidéo AVI non compressée');
    }
    // dérotation : planète synthétique tournée de 10 minutes
    {
      const Der = require('../core/derotation'), per = Der.PLANETS['Jupiter (Système II)'].period, f = 0.06487;
      const make = (t) => { const im = Img.create(200, 180, 1), G = Der.makeGeom({ cx: 100, cy: 90, R: 70, P: 10 }, f, false), om = 2 * Math.PI * t / (per * 3600);
        for (let y = 0; y < 180; y++) for (let x = 0; x < 200; x++) { const [X, Y] = G.toSphere(x, y), r2 = X * X + Y * Y; if (r2 >= 1) { im.ch[0][y * 200 + x] = 0.02; continue; } const Z = Math.sqrt(1 - r2), lat = Math.asin(Y), lon = Math.atan2(X, Z) - om; im.ch[0][y * 200 + x] = (0.5 + 0.2 * Math.sin(lat * 9) + 0.15 * Math.cos(lon * 6)) * Math.sqrt(Z); }
        return im; };
      const A = make(0), B = make(600), r = Der.derotate(B, -600, { geomIn: { cx: 100, cy: 90, R: 70, P: 10 }, period: per, f, limb: 0.5 });
      let e0 = 0, e1 = 0, n = 0; for (let y = 50; y < 130; y++) for (let x = 60; x < 140; x++) { const q = y * 200 + x; e0 += Math.abs(A.ch[0][q] - B.ch[0][q]); e1 += Math.abs(A.ch[0][q] - r.image.ch[0][q]); n++; }
      ok(e1 / n < 0.002 && e0 / n > 0.01, `dérotation planétaire (écart ${(e0 / n).toFixed(4)} → ${(e1 / n).toFixed(5)})`);
    }
    // planétaire : petite vidéo SER
    const frames = [];
    for (let i = 0; i < 12; i++) {
      const im = Img.create(96, 96, 1), a = im.ch[0], cx = 48 + (i % 4) - 2, cy = 48 + ((i * 3) % 5) - 2;
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) { const d = Math.hypot(x - cx, y - cy); a[y * 96 + x] = d < 25 ? 0.6 + 0.2 * Math.sin((x - cx) / 3) : 0.02; }
      frames.push(im);
    }
    const ps = path.join(dir, 'planete.ser'); Ser.writeSer(ps, frames, {});
    const pr = await Planet.run([ps], { keepPercent: 50 });
    ok(pr.image && pr.image.w > 0, `planétaire : ${pr.kept.length} images sur 12 retenues et empilées`);
  } catch (e) { ok(false, 'exception : ' + (e.stack || e.message)); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignoré */ } }
  lines.forEach(l => log(l));
  return { ok: failed === 0, failed, lines };
}
/* concordance carte graphique / processeur */
async function runGpu({ log = () => {}, gpu }) {
  const F = require('../core/filters'), lines = []; let failed = 0;
  const ok = (c, m) => { lines.push((c ? '✓ ' : '✗ ') + m); if (!c) failed++; };
  const w = 301, h = 203, a = new Float32Array(w * h), r = rng(9);
  for (let i = 0; i < a.length; i++) a[i] = 0.2 + 0.6 * r();
  const diff = (x, y) => { let m = 0; for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (d === d && d > m) m = d; else if ((x[i] !== x[i]) !== (y[i] !== y[i])) m = Infinity; } return m; };
  const T = async (name, g, c, tol = 2e-5) => { const t = Date.now(); try { const d = diff(await g(), c()); ok(d <= tol, `GPU ${name} (écart ${d.toExponential(1)}, ${Date.now() - t} ms)`); } catch (e) { ok(false, `GPU ${name} : ${e.message}`); } };
  await T('flou gaussien', () => gpu.call('gaussian', { a, w, h, sigma: 2.5 }), () => F.gaussian(a, w, h, 2.5));
  await T('ondelettes', async () => { const l = await gpu.call('atrous', { a, w, h, levels: 6 }); return F.atrousRecompose(l, [2, 1.5, 1, 1, 1, 1], [0.5]); }, () => F.atrousRecompose(F.atrous(a, w, h, 6), [2, 1.5, 1, 1, 1, 1], [0.5]));
  await T('déconvolution', () => gpu.call('rl', { a, w, h, sigma: 1.2, iterations: 8 }), () => F.richardsonLucy(a, w, h, 1.2, 8), 1e-4);
  await T('médian', () => gpu.call('median', { a, w, h, r: 2, iterations: 2 }), () => F.median(F.median(a, w, h, 2), w, h, 2), 0);
  await T('bilatéral', () => gpu.call('bilateral', { a, w, h, sigmaS: 2, sigmaR: 0.1 }), () => F.bilateral(a, w, h, 2, 0.1), 1e-5);
  const M = [0.998, -0.05, 3.3, 0.05, 0.998, -2.7], inv = Img.invertAffine(M), im = { w, h, c: 1, ch: [a], meta: {} };
  for (const m of ['bicubique', 'lanczos', 'bilinéaire']) await T('rééchantillonnage ' + m, () => gpu.call('warp', { a, sw: w, sh: h, w, h, inv, method: m }), () => Img.warp(im, M, { method: m, fill: NaN }).ch[0], 1e-4);
  lines.forEach(l => log(l));
  return { ok: failed === 0, failed, lines };
}
module.exports = { run, runGpu };
