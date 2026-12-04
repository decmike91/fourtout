'use strict';
/* Finition, planétaire et outils : étirements, filtres neutres, gradient, couleur, ondelettes, déconvolution,
   planétaire multipoint, alignement RVB, composition, mosaïque, comète, direct, astrométrie, GIF. */
const fs = require('fs'), os = require('os'), path = require('path');
const { starField, rms, ok, near, done, rng, gauss } = require('./helpers');
const Img = require('../src/core/image'), S = require('../src/core/stretch'), C = require('../src/core/color'), Fin = require('../src/core/finishing');
const F = require('../src/core/filters'), Ser = require('../src/core/ser'), Planet = require('../src/core/planetary'), Tools = require('../src/core/tools');
const Astro = require('../src/core/astrometry'), Stars = require('../src/core/stars'), Fits = require('../src/core/fits');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'af-tools-'));

(async () => {
  // ---------- étirements
  near(S.mtf(0.5, 0.3), 0.3, 1e-9, 'MTF neutre à m = 0,5');
  const { img: lin } = starField({ w: 120, h: 100, bg: 0.02, noise: 0.002, color: true });
  const st = S.autoStretch(lin, { targetBg: 0.25 });
  near(Img.median(st.ch[1]), 0.25, 0.03, 'étirement automatique : fond amené à 0,25');
  const g = S.ghsCurve(3, 0, 0.1);
  ok(g(0) === 0 && Math.abs(g(1) - 1) < 1e-9 && g(0.1) > 0.1, 'GHS : bornes conservées, ombres relevées');
  let mono = true; { const f = S.ghsCurve(5, 2, 0.2, 0.05, 0.9); let p = -1; for (let x = 0; x <= 1; x += 0.01) { const v = f(x); if (v < p - 1e-9) mono = false; p = v; } }
  ok(mono, 'GHS avec protections : courbe croissante');
  const as = S.arcsinh(lin, { stretch: 50 });
  { const q = 50 * 120 + 50, r0 = lin.ch[0][q] / lin.ch[2][q], r1 = as.ch[0][q] / as.ch[2][q]; near(r1, r0, 0.02, 'arcsinh : rapport des couleurs conservé'); }
  // ---------- tous les filtres : paramètres neutres = identité (sauf filtres non neutres par nature)
  let neutralOk = true;
  for (const f of Fin.FILTERS) {
    if (f.neutralIsIdentity === false || f.id === 'curves' || f.id === 'levels') continue;
    const out = Fin.apply(f.id, Img.clampInPlace(Img.clone(lin)), Fin.defaults(f.id));
    const d = rms(out.ch[0], Img.clampInPlace(Img.clone(lin)).ch[0], 0, 0, 120, 100, 120);
    if (d > 1e-4) { neutralOk = false; console.log('    ', f.id, d); }
  }
  ok(neutralOk, `${Fin.FILTERS.length} filtres : réglages neutres sans effet`);
  let allRun = true;
  for (const f of Fin.FILTERS) {
    const p = Fin.defaults(f.id);
    for (const s of f.params) if (s[6] >= 0) p[s[0]] = s[2] + (s[3] - s[2]) * 0.6;
    try { const o = Fin.apply(f.id, Img.clampInPlace(Img.clone(lin)), p, { type: 'Luminance', blur: 1 }); if (!o.ch[0].every(v => v >= 0 && v <= 1)) throw new Error('hors plage'); } catch (e) { allRun = false; console.log('    ', f.id, e.message); }
  }
  ok(allRun, 'tous les filtres s\'appliquent (réglages actifs, avec masque)');
  // ---------- gradient
  {
    const { img } = starField({ w: 160, h: 120, n: 30, noise: 0.003 });
    const grad = Img.clone(img); for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) grad.ch[0][y * 160 + x] += 0.15 * x / 160 + 0.05 * (y / 120) ** 2;
    const fixed = C.removeGradient(grad, { degree: 2 });
    const L = Img.median(Img.crop(fixed, 5, 40, 25, 40).ch[0]), R = Img.median(Img.crop(fixed, 130, 40, 25, 40).ch[0]);
    ok(Math.abs(L - R) < 0.01, `gradient supprimé (fond gauche ${L.toFixed(3)} / droite ${R.toFixed(3)})`);
  }
  // ---------- couleur
  {
    const im = Img.create(50, 40, 3); im.ch[0].fill(0.2); im.ch[1].fill(0.3); im.ch[2].fill(0.1);
    const bn = C.backgroundNeutral(im);
    ok(Math.abs(bn.ch[0][5] - bn.ch[1][5]) < 1e-6 && Math.abs(bn.ch[1][5] - bn.ch[2][5]) < 1e-6, 'neutralisation du fond');
    const sc = C.scnrGreen(im, { strength: 1 }); near(sc.ch[1][0], 0.15, 1e-6, 'SCNR : vert ramené à la moyenne R/B');
    const [h, s, l] = C.rgb2hsl(0.8, 0.4, 0.2), back = C.hsl2rgb(h, s, l);
    ok(Math.abs(back[0] - 0.8) < 1e-6 && Math.abs(back[2] - 0.2) < 1e-6, 'conversion TSL aller-retour');
    const { img: col } = starField({ w: 200, h: 160, n: 60, color: true, noise: 0.002 });
    const cal = C.starColorCalibration(col);
    ok(cal.stars > 10 && Math.abs(cal.gains[0] - 0.8) < 0.15 && Math.abs(cal.gains[2] - 0.8 / 0.6) < 0.25, `étalonnage sur les étoiles : gains R ${cal.gains[0].toFixed(2)}, B ${cal.gains[2].toFixed(2)}`);
  }
  // ---------- ondelettes et déconvolution
  {
    const { img } = starField({ w: 96, h: 96, n: 30, noise: 0 });
    const layers = F.atrous(img.ch[0], 96, 96, 5), rec = F.atrousRecompose(layers, [1, 1, 1, 1, 1]);
    near(rms(rec, img.ch[0], 0, 0, 96, 96, 96), 0, 1e-5, 'ondelettes à trous : recomposition exacte');
    const { img: sharp } = starField({ w: 96, h: 96, n: 25, noise: 0, fwhm: 2.2, seed: 6 });
    const blurred = F.gaussian(sharp.ch[0], 96, 96, 1.5), dec = F.richardsonLucy(blurred, 96, 96, 1.5, 25);
    ok(rms(dec, sharp.ch[0], 5, 5, 91, 91, 96) < rms(blurred, sharp.ch[0], 5, 5, 91, 91, 96) * 0.7, 'déconvolution Richardson-Lucy : image plus proche de l\'original');
  }
  // ---------- planétaire : vidéo SER à turbulence locale
  {
    const W = 128, frames = [], r = rng(3), truth = Img.create(W, W, 1);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const d = Math.hypot(x - 64, y - 64); truth.ch[0][y * W + x] = d < 40 ? 0.5 + 0.25 * Math.sin(x / 3) * Math.cos(y / 4) * (1 - d / 45) : 0.02; }
    for (let i = 0; i < 40; i++) {
      const blur = i % 4 === 0 ? 0.6 : 1.8 + r(), gx = 4 * (r() - 0.5), gy = 4 * (r() - 0.5);
      let f = Img.translate(truth, gx, gy);
      // déformation locale (turbulence) : moitié gauche décalée différemment
      const def = Img.like(f); for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const s = Math.sin(y / 20 + i) * 2.0 * (x < 64 ? 1 : -1); def.ch[0][y * W + x] = Img.sampleBilinear(f.ch[0], W, W, Math.min(W - 1, Math.max(0, x - s)), y) || 0; }
      f = { w: W, h: W, c: 1, ch: [F.gaussian(def.ch[0], W, W, blur)] };
      for (let q = 0; q < W * W; q++) f.ch[0][q] = Math.min(1, Math.max(0, f.ch[0][q] + 0.01 * gauss(r)));
      frames.push(f);
    }
    const p = path.join(TMP, 'saturne.ser'); Ser.writeSer(p, frames);
    const g1 = await Planet.run([p], { keepPercent: 25, align: 'Global', size: 128 });
    const g2 = await Planet.run([p], { keepPercent: 25, align: 'Multi-points local (AS!)', size: 128, apSize: 32 });
    const best = g1.kept.every(i => i % 4 === 0);
    ok(best, 'sélection : les images nettes (1 sur 4) sont retenues');
    const sh = im => F.laplacianVariance(im.ch[0], 128, 128, 30, 30, 98, 98);
    ok(sh(g2.image) >= sh(g1.image) * 0.98, `multipoint local au moins aussi net que l'alignement global (${sh(g2.image).toExponential(2)} / ${sh(g1.image).toExponential(2)})`);
    ok(g1.image.w === 128 && g1.rows.length === 40, 'empilement planétaire : dimensions et tableau de qualité');
  }
  {
    const { img } = starField({ w: 128, h: 128, n: 30, color: true, noise: 0 });
    const shifted = Img.clone(img); shifted.ch[0] = Img.translate({ w: 128, h: 128, c: 1, ch: [img.ch[0]] }, 2.5, -1.5).ch[0];
    const a = Planet.alignRGB(shifted);
    ok(Math.abs(a.shifts[0][0] + 2.5) < 0.2 && Math.abs(a.shifts[0][1] - 1.5) < 0.2, `alignement RVB : décalage du rouge corrigé (${a.shifts[0].map(v => v.toFixed(2))})`);
    const n = Planet.winjuposName(new Date(Date.UTC(2026, 9, 3, 21, 47, 33)), 'Mike', 'RGB');
    ok(n === '2026-10-03-2147_5-Mike-RGB.png' && Planet.parseWinjupos(n).getUTCMinutes() === 47, 'nom WinJUPOS (écriture et lecture)');
  }
  // ---------- composition, LRGB
  {
    const { img: ha } = starField({ w: 100, h: 80, n: 30, seed: 4 }), oiii = Img.map(ha, v => v * 0.5);
    const hoo = Tools.compose({ Ha: ha, OIII: oiii }, 'HOO');
    ok(hoo.c === 3 && Math.abs(hoo.ch[1][500] - hoo.ch[2][500]) < 1e-6, 'composition HOO');
    let threw = false; try { Tools.compose({ Ha: ha }, 'SHO (Hubble)'); } catch (e) { threw = /SII/.test(e.message); }
    ok(threw, 'palette SHO : canal manquant signalé');
    const L = Img.map(ha, v => Math.min(1, v * 1.5)), rgbI = Img.toColor(ha); rgbI.ch[0] = rgbI.ch[0].map(v => v * 0.8);
    const lr = Tools.lrgb(L, rgbI); ok(lr.c === 3 && Math.abs(Img.luminance(lr)[600] - L.ch[0][600]) < 0.02, 'LRGB : luminance remplacée');
  }
  // ---------- mosaïque
  {
    const { img: big } = starField({ w: 300, h: 200, n: 150, seed: 12, noise: 0.002 });
    const a = Img.crop(big, 0, 0, 180, 200), b = Img.crop(big, 120, 0, 180, 200);
    const m = Tools.mosaic([a, b]);
    ok(Math.abs(m.image.w - 300) <= 2 && Math.abs(m.transforms[1][2] - 120) < 0.3, `mosaïque : panneaux assemblés (${m.image.w}×${m.image.h}, décalage ${m.transforms[1][2].toFixed(2)})`);
  }
  // ---------- comète
  {
    const { stars } = starField({ w: 160, h: 120, n: 40, seed: 14 });
    const imgs = [], times = [];
    for (let i = 0; i < 6; i++) {
      const { img } = starField({ w: 160, h: 120, stars, noise: 0.004, seed: 40 + i });
      const cx = 40 + 8 * i, cy = 60 + 3 * i;
      for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) img.ch[0][y * 160 + x] += 0.5 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 8);
      imgs.push(img); times.push(i * 120);
    }
    const res = Tools.cometStack(imgs, times, [40, 60], [80, 75]);
    const pk = res.comet.ch[0][60 * 160 + 40];
    ok(pk > 0.4 && res.positions.every((p, i) => Math.hypot(p[0] - (40 + 8 * i), p[1] - (60 + 3 * i)) < 0.8), `comète : noyau suivi et net (pic ${pk.toFixed(2)})`);
  }
  // ---------- empilement en direct
  {
    const dir = path.join(TMP, 'direct'); fs.mkdirSync(dir);
    const { stars } = starField({ w: 140, h: 110, n: 50, seed: 22 });
    const live = new Tools.LiveStacker(), watch = new Tools.FolderWatcher(dir, true);
    for (let i = 0; i < 4; i++) { const { img } = starField({ w: 140, h: 110, stars, M: [1, 0, i * 1.3, 0, 1, -i], noise: 0.01, seed: 50 + i }); fs.writeFileSync(path.join(dir, `f${i}.fits`), Fits.write(Img.clampInPlace(img))); }
    watch.poll(); const ready = watch.poll();
    for (const p of ready) await live.add(p);
    ok(ready.length === 4 && live.accepted.length === 4 && /4 image/.test(live.status()), 'empilement en direct : 4 images détectées et empilées');
  }
  // ---------- astrométrie : champ synthétique projeté depuis un catalogue
  {
    const ra0 = 83.82, dec0 = -5.39, scale = 2.0, w = 400, h = 300, r = rng(17), cat = [];
    for (let i = 0; i < 400; i++) cat.push({ ra: ra0 + (r() - 0.5) * 0.6 / Math.cos(dec0 * Math.PI / 180), dec: dec0 + (r() - 0.5) * 0.6, mag: 8 + 6 * r() });
    const rot = 30 * Math.PI / 180, s = scale / 3600;
    const truth = { crval: [ra0 + 0.02, dec0 - 0.01], crpix: [w / 2, h / 2], cd: [[-s * Math.cos(rot), s * Math.sin(rot)], [s * Math.sin(rot), s * Math.cos(rot)]] };
    const stars = cat.map(c => { const p = Astro.skyToPix(truth, c.ra, c.dec); return p && { x: p[0], y: p[1], a: Math.pow(10, -0.4 * (c.mag - 8)) * 0.8 }; }).filter(p => p && p.x > 5 && p.y > 5 && p.x < w - 5 && p.y < h - 5);
    const { img } = starField({ w, h, stars, noise: 0.002, fwhm: 2.5 });
    const sol = Astro.solve(img, Astro.loadCatalog('ra,dec,mag\n' + cat.map(c => `${c.ra},${c.dec},${c.mag}`).join('\n')), { ra0, dec0, radius: 1, scale: 2.1 });
    const [rr, dd] = Astro.pixToSky(sol, 50, 250), [tr, td] = Astro.pixToSky(truth, 50, 250);
    const err = Astro.separation(rr, dd, tr, td) * 3600;
    ok(err < 0.5, `résolution astrométrique : erreur ${err.toFixed(2)}" (échelle ${sol.scaleArcsec.toFixed(3)}"/px, ${sol.matched} étoiles)`);
    const hdr = Astro.toHeader(sol, h), back = Astro.fromHeader(hdr, h);
    const [r2, d2] = Astro.pixToSky(back, 50, 250);
    ok(Astro.separation(r2, d2, rr, dd) * 3600 < 1e-6, 'en-tête WCS : écriture puis relecture identiques');
    const objs = Astro.objectsInField({ crval: [83.82, -5.39], crpix: [1000, 750], cd: [[-1.5 / 3600, 0], [0, 1.5 / 3600]] }, 2000, 1500);
    ok(objs.some(o => /M\s?42/.test(o.label) || /NGC 1976/.test(o.name)), `annotation : M 42 trouvée dans le champ (${objs.length} objets)`);
    near(Astro.parseAngle('05:35:17.3', true), 83.822, 0.001, 'lecture d\'une ascension droite sexagésimale');
  }
  // ---------- photométrie
  {
    const imgs = [], times = [];
    for (let i = 0; i < 5; i++) {
      const target = { x: 40, y: 40, a: 0.3 * (1 + 0.2 * Math.sin(i)) }, comp = { x: 90, y: 60, a: 0.3 };
      imgs.push(starField({ w: 130, h: 100, stars: [target, comp], noise: 0.002, seed: 60 + i }).img); times.push(2460000 + i / 24);
    }
    const lc = Tools && Astro.lightCurve(imgs, times, [40, 40], [[90, 60]]);
    near(lc[1].mag - lc[0].mag, -2.5 * Math.log10((1 + 0.2 * Math.sin(1)) / 1), 0.02, 'courbe de lumière : variation de magnitude mesurée');
  }
  // ---------- GIF
  {
    const frames = [0, 1].map(i => { const { img } = starField({ w: 32, h: 24, seed: 3 + i, noise: 0 }); return Img.toRGBA8(Img.toColor(Img.clampInPlace(img))); });
    const gif = Tools.gifEncode(frames, 32, 24, 20);
    ok(gif.toString('latin1', 0, 6) === 'GIF89a' && gif[gif.length - 1] === 0x3b, 'GIF animé : structure valide');
    fs.writeFileSync(path.join(os.tmpdir(), 'af_test.gif'), gif);
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  done('test_tools');
})().catch(e => { console.error(e); process.exit(1); });
