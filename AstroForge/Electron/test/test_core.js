'use strict';
/* Cœur de calcul : formats, dématriçage, étoiles, appariement, corrélation de phase, empilement,
   calibration, drizzle, chaîne ciel profond complète — sur données synthétiques à vérité connue. */
const fs = require('fs'), os = require('os'), path = require('path');
const { starField, rms, ok, near, done, rng, gauss } = require('./helpers');
const Img = require('../src/core/image');
const Fits = require('../src/core/fits'), Xisf = require('../src/core/xisf'), Tiff = require('../src/core/tiff'), Png = require('../src/core/png');
const Ser = require('../src/core/ser'), IO = require('../src/core/io');
const Debayer = require('../src/core/debayer'), Stars = require('../src/core/stars'), Match = require('../src/core/match');
const FFT = require('../src/core/fft'), Stack = require('../src/core/stack'), Calib = require('../src/core/calib');
const Deep = require('../src/core/deepsky'), Session = require('../src/core/session'), { Drizzle } = require('../src/core/drizzle');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'af-core-'));

(async () => {
  // ---------- formats
  const { img: col } = starField({ w: 97, h: 61, color: true, noise: 0.005 });
  const maxDiff = (a, b, tol) => { let m = 0; for (let k = 0; k < a.c; k++) for (let i = 0; i < a.ch[k].length; i++) m = Math.max(m, Math.abs(a.ch[k][i] - b.ch[k][i])); return m <= tol; };
  const clamp = Img.clampInPlace(Img.clone(col));
  const f1 = Fits.read(Fits.write(clamp, { OBJECT: "M 42 l'Orion", EXPTIME: 120.5, NCOMBINE: 7 }));
  ok(f1.w === 97 && f1.h === 61 && f1.c === 3 && maxDiff(f1, clamp, 1e-6), 'FITS float32 : aller-retour exact (couleur, orientation)');
  ok(f1.meta.header.OBJECT === "M 42 l'Orion" && f1.meta.header.NCOMBINE === 7 && Math.abs(f1.meta.header.EXPTIME - 120.5) < 1e-9, 'FITS : en-tête (texte avec apostrophe, entier, réel)');
  // FITS 16 bits non signé (BZERO 32768), comme les caméras
  {
    const w = 8, h = 4, cards = [Fits.card('SIMPLE', true), Fits.card('BITPIX', 16), Fits.card('NAXIS', 2), Fits.card('NAXIS1', w), Fits.card('NAXIS2', h), Fits.card('BZERO', 32768), Fits.card('BSCALE', 1), Fits.card('ROWORDER', 'TOP-DOWN'), Fits.card('BAYERPAT', 'RGGB'), 'END'.padEnd(80)].join('');
    const head = Buffer.from(cards.padEnd(2880), 'latin1'), data = Buffer.alloc(2880);
    for (let i = 0; i < w * h; i++) data.writeInt16BE(i * 2000 - 32768, i * 2);
    const im = Fits.read(Buffer.concat([head, data]));
    near(im.ch[0][5], 10000 / 65535, 1e-6, 'FITS 16 bits non signé : valeur relue');
    ok(im.meta.bayer === 'RGGB', 'FITS : matrice de Bayer lue (BAYERPAT, TOP-DOWN)');
  }
  const x1 = Xisf.read(Xisf.write(clamp, { OBJECT: 'NGC 7000', NCOMBINE: 12 }));
  ok(maxDiff(x1, clamp, 1e-6) && x1.meta.header.NCOMBINE === 12 && x1.meta.header.OBJECT === 'NGC 7000', 'XISF : aller-retour et mots-clés FITS');
  { // XISF compressé zlib + brassage d'octets, UInt16
    const zlib = require('zlib'); const w = 6, h = 3, raw = Buffer.alloc(w * h * 2); for (let i = 0; i < w * h; i++) raw.writeUInt16LE(i * 3000, i * 2);
    const comp = zlib.deflateSync(Xisf.shuffle(raw, 2));
    const xml = `<?xml version="1.0"?><xisf version="1.0"><Image geometry="${w}:${h}:1" sampleFormat="UInt16" colorSpace="Gray" compression="zlib+sh:${raw.length}:2" location="attachment:4096:${comp.length}"/></xisf>`;
    const head = Buffer.alloc(4096); head.write('XISF0100', 0, 'latin1'); head.writeUInt32LE(Buffer.byteLength(xml), 8); head.write(xml, 16);
    const im = Xisf.read(Buffer.concat([head, comp]));
    near(im.ch[0][7], 21000 / 65535, 1e-7, 'XISF zlib + brassage : valeur relue');
  }
  const t16 = Tiff.read(Tiff.write(clamp, 16)), t32 = Tiff.read(Tiff.write(clamp, 32));
  ok(maxDiff(t16, clamp, 1 / 65535) && maxDiff(t32, clamp, 1e-7), 'TIFF 16 bits et 32 bits flottants : aller-retour');
  ok(Tiff.lzwDecode(Buffer.from([0x80, 0x00, 0x00, 0x60, 0x08, 0x08]), 10) instanceof Buffer, 'TIFF : décodeur LZW');
  const p16 = Png.read(Png.write(clamp, 16)), p8 = Png.read(Png.write(clamp, 8));
  ok(maxDiff(p16, clamp, 1 / 65535) && maxDiff(p8, clamp, 1 / 255 + 1e-6), 'PNG 8 et 16 bits : aller-retour');
  const mono = Img.toMono(clamp);
  ok(Png.read(Png.write(mono, 16)).c === 1, 'PNG niveaux de gris : un seul canal');
  // fichiers via io (chemins accentués)
  for (const e of ['.fits', '.xisf', '.tif', '.png']) {
    const p = path.join(TMP, 'Nébuleuse d’Orion' + e);
    await IO.save(p, clamp, { header: { OBJECT: 'M42' } });
    const back = await IO.load(p);
    ok(back.w === 97 && maxDiff(back, clamp, 1 / 65535 + 1e-6), `io : ${e} enregistré puis relu (nom accentué)`);
  }
  // SER
  {
    const frames = [0, 1, 2].map(i => starField({ w: 40, h: 30, seed: 5, M: [1, 0, i, 0, 1, 0], noise: 0 }).img).map(f => Img.clampInPlace(f));
    const times = [0, 1, 2].map(i => new Date(Date.UTC(2026, 0, 5, 22, 10, i)));
    const p = path.join(TMP, 'jupiter.ser'); Ser.writeSer(p, frames, { timestamps: times });
    const r = new Ser.SerReader(p);
    const f2 = r.frame(2);
    ok(r.count === 3 && r.h.w === 40 && maxDiff(f2, frames[2], 1 / 65535 + 1e-7), 'SER 16 bits : écriture puis lecture image par image');
    ok(r.timestamps && Math.abs(r.timestamps[1].getTime() - times[1].getTime()) < 1, 'SER : horodatages relus');
    r.close();
  }

  // ---------- dématriçage
  {
    const w = 32, h = 24, cfa = Img.create(w, h, 1), truth = [0.8, 0.5, 0.2];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = Debayer.colorAt('RGGB', x, y); cfa.ch[0][y * w + x] = truth[c === 'R' ? 0 : c === 'G' ? 1 : 2]; }
    const rgb = Debayer.debayer(cfa, 'RGGB'), q = 10 * w + 10;
    ok(Math.abs(rgb.ch[0][q] - 0.8) < 1e-6 && Math.abs(rgb.ch[1][q] - 0.5) < 1e-6 && Math.abs(rgb.ch[2][q] - 0.2) < 1e-6, 'dématriçage bilinéaire : couleur uniforme restituée');
    const sp = Debayer.superpixel(cfa, 'RGGB');
    ok(sp.w === 16 && Math.abs(sp.ch[0][20] - 0.8) < 1e-6 && Math.abs(sp.ch[2][20] - 0.2) < 1e-6, 'super-pixel : demi-résolution, couleurs exactes');
    const { ha } = Debayer.extractHaOiii(cfa, 'RGGB');
    near(ha.ch[0][5], 0.8, 1e-6, 'extraction Ha (photosites rouges)');
  }

  // ---------- étoiles : position et FWHM
  {
    const { img, stars } = starField({ w: 300, h: 300, n: 40, fwhm: 3.5, noise: 0.005 });
    const d = Stars.detect(img);
    ok(d.stars.length >= 30, `détection : ${d.stars.length} étoiles sur 40`);
    const fw = d.stars.filter(s => s.snr > 20).map(s => s.fwhm).sort((a, b) => a - b);
    near(fw[fw.length >> 1], 3.5, 0.35, 'FWHM mesurée');
    const errs = d.stars.slice(0, 20).map(s => { const t = stars.reduce((b, q) => Math.hypot(q.x - s.x, q.y - s.y) < Math.hypot(b.x - s.x, b.y - s.y) ? q : b); return Math.hypot(t.x - s.x, t.y - s.y); }).sort((a, b) => a - b);
    near(errs[errs.length >> 1], 0, 0.05, 'centroïdes : erreur médiane (px, étoiles non confondues)');
  }

  // ---------- appariement : rotation, translation, échelle, miroir
  for (const [name, M] of [['translation', [1, 0, 7.3, 0, 1, -4.6]], ['rotation 25°', [Math.cos(0.436), -Math.sin(0.436), 40, Math.sin(0.436), Math.cos(0.436), -30]], ['miroir', [1, 0, 0, 0, -1, 300]]]) {
    const { img: ref, stars } = starField({ w: 320, h: 320, n: 70, noise: 0.004, seed: 9 });
    const inv = Img.invertAffine(M);
    const { img: mov } = starField({ w: 320, h: 320, noise: 0.004, seed: 9, stars, M: inv });
    const r = Match.matchStars(Stars.detect(mov).stars, Stars.detect(ref).stars);
    ok(r && r.inliers >= 15, `appariement ${name} : ${r ? r.inliers : 0} étoiles appariées`);
    if (r) { const [x, y] = Match.apply(r.M, 100, 150), [ex, ey] = Match.apply(M, 100, 150); near(Math.hypot(x - ex, y - ey), 0, 0.15, `appariement ${name} : précision (px)`); }
  }

  // ---------- corrélation de phase
  {
    const { img: a } = starField({ w: 128, h: 128, n: 50, noise: 0.003, seed: 21 });
    const b = Img.translate(a, -5.4, 3.25);
    const r = FFT.phaseCorrelate(a.ch[0], b.ch[0], 128, 128);
    ok(Math.abs(r.dx - 5.4) < 0.15 && Math.abs(r.dy + 3.25) < 0.15, `corrélation de phase : (${r.dx.toFixed(2)}, ${r.dy.toFixed(2)}) ≈ (5.40, −3.25)`);
    const rec = Img.translate(b, r.dx, r.dy);
    ok(rms(rec.ch[0], a.ch[0], 10, 10, 118, 118, 128) < 0.006, 'translate(mov, dx, dy) recale bien sur la référence');
  }

  // ---------- empilement : bruit et rejet
  {
    const { img: truth } = starField({ w: 80, h: 60, n: 20, noise: 0, seed: 2 });
    const frames = [], r = rng(5);
    for (let i = 0; i < 15; i++) { const f = Img.clone(truth); for (let q = 0; q < f.ch[0].length; q++) f.ch[0][q] += 0.02 * gauss(r); frames.push(f); }
    for (let x = 0; x < 80; x++) frames[3].ch[0][30 * 80 + x] = 1;   // traînée de satellite
    const mean = Stack.stackImages(frames, { method: 'Moyenne' }), sc = Stack.stackImages(frames, { method: 'Sigma-clipping', kappa: 2.5 }), med = Stack.stackImages(frames, { method: 'Médiane' });
    const e1 = rms(frames[0].ch[0], truth.ch[0], 0, 0, 80, 29, 80), eS = rms(sc.ch[0], truth.ch[0], 0, 0, 80, 60, 80), eM = rms(mean.ch[0], truth.ch[0], 0, 29, 80, 32, 80), eSt = rms(sc.ch[0], truth.ch[0], 0, 29, 80, 32, 80);
    ok(eS < e1 / 3, `sigma-clipping : bruit divisé par ${(e1 / eS).toFixed(1)} (15 images)`);
    ok(eSt < eM / 5, `traînée de satellite rejetée (écart ${eSt.toFixed(4)} contre ${eM.toFixed(4)} en moyenne simple)`);
    ok(rms(med.ch[0], truth.ch[0], 0, 0, 80, 60, 80) < e1 / 2.5, 'médiane : bruit réduit');
    const w = Stack.stackImages(frames.slice(0, 4), { method: 'Winsorisé' });
    ok(w.ch[0].every(v => v === v), 'winsorisé : résultat valide');
  }

  // ---------- calibration
  {
    const w = 64, h = 48, r = rng(8);
    const bias = Img.create(w, h, 1, 0.05), dark = Img.create(w, h, 1), flat = Img.create(w, h, 1), sky = Img.create(w, h, 1, 0.3);
    for (let q = 0; q < w * h; q++) { dark.ch[0][q] = 0.05 + 0.02 * r(); const x = q % w; flat.ch[0][q] = 0.5 * (0.7 + 0.3 * Math.sin(Math.PI * x / w)); }
    dark.ch[0][100] = 0.9;   // pixel chaud
    const light = Img.create(w, h, 1);
    for (let q = 0; q < w * h; q++) light.ch[0][q] = sky.ch[0][q] * flat.ch[0][q] / 0.5 * 0.7 / 0.7 + (dark.ch[0][q] - 0.05) + 0.05;
    const flatNorm = Img.clone(flat);
    const cal = Calib.calibrate(light, { bias, dark, flat: flatNorm }, { darkScale: 1, badMap: Calib.hotPixelMap(dark) });
    const m = Img.median(cal.ch[0]); let dev = 0; for (const v of cal.ch[0]) dev = Math.max(dev, Math.abs(v - m));
    ok(dev / m < 0.02, `calibration : champ plat après dark + flat (écart max ${(100 * dev / m).toFixed(2)} %)`);
    const k = Calib.optimizeDarkScale(Calib.subtractImg(light, bias), Calib.subtractImg(dark, bias));
    near(k, 1, 0.15, 'mise à l\'échelle du dark optimisée');
  }

  // ---------- drizzle
  {
    const { img: hi, stars } = starField({ w: 160, h: 160, n: 40, noise: 0, seed: 4, fwhm: 2.4 });
    const dz = new Drizzle(80, 80, 1, 2, 0.6), shifts = [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5], [0.25, 0.75], [0.75, 0.25]];
    for (const [sx, sy] of shifts) {
      const low = Img.resize(Img.translate(hi, -2 * sx, -2 * sy, 'bicubique'), 80, 80);
      dz.add(low, [1, 0, sx, 0, 1, sy]);
    }
    const out = dz.result(), up = Img.resize(Img.resize(hi, 80, 80), 160, 160, 'bicubique');
    const eD = rms(out.ch[0], hi.ch[0], 10, 10, 150, 150, 160), eU = rms(up.ch[0], hi.ch[0], 10, 10, 150, 150, 160);
    ok(out.w === 160 && eD < eU, `drizzle ×2 plus fidèle qu'un agrandissement (${eD.toFixed(4)} < ${eU.toFixed(4)})`);
    void stars;
  }

  // ---------- chaîne ciel profond complète (fichiers FITS, darks, flats, décalages, traînée)
  {
    const dir = path.join(TMP, 'session'); fs.mkdirSync(dir);
    const { stars } = starField({ w: 200, h: 160, n: 60, seed: 31 });
    const flatField = Img.create(200, 160, 1); for (let q = 0; q < 200 * 160; q++) flatField.ch[0][q] = 0.8 + 0.2 * Math.cos((q % 200 - 100) / 120);
    const r = rng(77);
    const shifts = [[0, 0], [3.2, -1.5], [-2.7, 2.1], [1.1, 4.3], [-3.6, -2.2], [2.4, 1.8]];
    shifts.forEach(([dx, dy], i) => {
      const { img } = starField({ w: 200, h: 160, stars, M: [1, 0, dx, 0, 1, dy], noise: 0.012, seed: 31 + i, bg: 0.08 });
      for (let q = 0; q < img.ch[0].length; q++) img.ch[0][q] = img.ch[0][q] * flatField.ch[0][q] + 0.03;
      if (i === 2) for (let x = 0; x < 200; x++) img.ch[0][Math.floor(40 + x * 0.3) * 200 + x] += 0.6;   // satellite
      fs.writeFileSync(path.join(dir, `light_${i}.fits`), Fits.write(Img.clampInPlace(img), { IMAGETYP: 'Light Frame', EXPTIME: 120, OBJECT: 'M 31', FILTER: 'L', 'DATE-OBS': `2026-01-10T22:0${i}:00` }));
    });
    for (let i = 0; i < 4; i++) {
      const d = Img.create(200, 160, 1, 0.03); for (let q = 0; q < d.ch[0].length; q++) d.ch[0][q] += 0.002 * gauss(r);
      fs.writeFileSync(path.join(dir, `dark_${i}.fits`), Fits.write(d, { IMAGETYP: 'Dark Frame', EXPTIME: 120 }));
      const f = Img.create(200, 160, 1); for (let q = 0; q < f.ch[0].length; q++) f.ch[0][q] = 0.5 * flatField.ch[0][q] + 0.03 + 0.002 * gauss(r);
      fs.writeFileSync(path.join(dir, `flat_${i}.fits`), Fits.write(f, { IMAGETYP: 'Flat Field', EXPTIME: 2, FILTER: 'L' }));
    }
    const pl = Session.plan(IO.listImages(dir));
    ok(pl.groups.length === 1 && pl.groups[0].lights.length === 6 && pl.groups[0].darks.length === 4 && pl.groups[0].flats.length === 4, 'session : lumières, darks et flats triés automatiquement');
    const g = pl.groups[0];
    const res = await Deep.run({ lights: g.lights, darks: g.darks, flats: g.flats, method: 'Sigma-clipping', kappa: 2.5, weightMode: 'Mixte', normalize: 'Additive + échelle' });
    ok(res.image.w === 200 && res.image.meta.header.NCOMBINE === 6 && res.image.meta.header.EXPTIME === 720, 'empilement : en-tête (NCOMBINE 6, pose totale 720 s, objet)');
    const st = Stars.detect(res.image).stars, ref = Stars.detect(await IO.load(g.lights[0])).stars;
    ok(res.reference !== 2, 'référence choisie hors de l\'image à traînée');
    ok(st.length >= ref.length * 0.9, `résultat : ${st.length} étoiles (référence ${ref.length})`);
    const fw = st.slice(0, 15).map(s => s.fwhm).sort((a, b) => a - b)[7], fr = ref.slice(0, 15).map(s => s.fwhm).sort((a, b) => a - b)[7];
    ok(fw < fr * 1.2, `alignement précis : FWHM ${fw.toFixed(2)} px (brute ${fr.toFixed(2)} px)`);
    // traînée : la ligne du satellite ne doit pas ressortir
    const im = res.image.ch[0], refIm = (await IO.load(g.lights[res.reference]));
    // position de la traînée dans le repère de la référence : transformée de l'image 2
    const T = res.transforms[g.lights.slice().indexOf(g.lights[2])], sky = Img.median(im), ex = [];
    for (let x = 20; x < 180; x += 3) { const [u, v] = Match.apply(T, x, Math.floor(40 + x * 0.3)); const q = Math.round(v) * 200 + Math.round(u); if (q > 0 && q < im.length) ex.push(im[q] - sky); }
    ex.sort((a, b) => a - b);
    ok(ex[ex.length >> 1] < 0.03, `traînée de satellite rejetée (excès médian ${ex[ex.length >> 1].toFixed(4)})`);
    // champ plat (flat appliqué) : fond homogène gauche/droite
    const bgL = Img.median(Img.crop(res.image, 5, 60, 30, 40).ch[0]), bgR = Img.median(Img.crop(res.image, 95, 60, 30, 40).ch[0]);
    ok(Math.abs(bgL - bgR) / bgR < 0.06, `vignetage corrigé par les flats (fond ${bgL.toFixed(3)} / ${bgR.toFixed(3)})`);
    void refIm;
    const rows = await Deep.analyzeFiles(g.lights);
    ok(rows.length === 6 && rows.every(r => r.stars > 20), 'analyse des brutes : étoiles et FWHM mesurées');
    const dz = await Deep.run({ lights: g.lights.slice(0, 4), drizzle: { scale: 2, pixfrac: 0.7 } });
    ok(dz.image.w === 400 && dz.image.h === 320, 'drizzle ×2 dans la chaîne complète');
  }
  fs.rmSync(TMP, { recursive: true, force: true });
  done('test_core');
})().catch(e => { console.error(e); process.exit(1); });
