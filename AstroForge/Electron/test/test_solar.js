/* Imagerie solaire : éphémérides, limbe, géométrie héliographique, régions NOAA, orientation automatique, Wolf,
   protubérances, disque noir, HDR, fusion, palettes, mosaïque */
'use strict';
const { ok, near, done, rng } = require('./helpers');
const Img = require('../src/core/image');
const Sun = require('../src/core/sunephem');
const Sol = require('../src/core/solar');

/* Soleil synthétique : assombrissement centre-bord, taches aux positions héliographiques données, protubérance */
function fakeSun({ w = 600, h = 500, cx = 300, cy = 250, r = 200, angle = 0, mirror = false, B0 = 0, spots = [], noise = 0.005, prom = true, seed = 3 } = {}) {
  const img = Img.create(w, h, 1), a = img.ch[0], R = rng(seed), view = Sun.makeView({ cx, cy, r }, { angle, mirror, B0 });
  const sp = spots.map(s => Object.assign({}, s, view.helioToImage(s.lat, s.lon)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - cx, y - cy);
    let v;
    if (d <= r) { const mu = Math.sqrt(1 - (d / r) ** 2); v = 0.8 * (0.4 + 0.6 * mu); for (const s of sp) if (s.x != null) { const e = Math.hypot(x - s.x, y - s.y); if (e < s.size) v *= 0.25 + 0.75 * (e / s.size) ** 2; } }
    else { v = 0.03 * Math.exp(-(d - r) / 20); if (prom) { const t = Math.atan2(y - cy, x - cx); if (Math.abs(t - 0.8) < 0.05 && d < r + 30) v += 0.05; } }
    a[y * w + x] = v + noise * (R() - 0.5);
  }
  return img;
}

(async () => {
  console.log('Éphémérides');
  {
    const e = Sun.ephemeris(new Date(Date.UTC(1992, 9, 13)));
    near(e.P, 26.27, 0.03, 'P (exemple de Meeus 29.a)'); near(e.B0, 5.99, 0.03, 'B0'); near(e.L0, 238.63, 0.05, 'L0');
    ok(e.carrington === 1861, 'rotation de Carrington 1861');
    const e2 = Sun.ephemeris(new Date('2025-01-01T00:00Z'));
    near(e2.sd, 975.9, 0.5, 'demi-diamètre au périhélie (″)'); ok(e2.carrington === 2292, 'rotation de Carrington 2292 (1er janv. 2025)');
  }
  console.log('Géométrie héliographique');
  {
    const disc = { cx: 300, cy: 250, r: 200 };
    for (const [angle, mirror, B0] of [[0, false, 0], [23, false, 5], [-140, true, -6]]) {
      const v = Sun.makeView(disc, { angle, mirror, B0 });
      let e = 0; for (const [lat, lon] of [[10, 20], [-35, -60], [0, 0], [60, 45]]) { const p = v.helioToImage(lat, lon); const q = v.imageToHelio(p.x, p.y); e = Math.max(e, Math.abs(q.lat - lat), Math.abs(q.lon - lon)); }
      ok(e < 1e-6, `aller-retour héliographique ↔ image (angle ${angle}°, miroir ${mirror}, B0 ${B0}°)`);
    }
    const v = Sun.makeView(disc, { angle: 0, B0: 0 });
    const n = v.helioToImage(90, 0), w = v.helioToImage(0, 90);
    ok(Math.abs(n.x - 300) < 1e-6 && Math.abs(n.y - 50) < 1e-6 && Math.abs(w.x - 500) < 1e-6, 'nord en haut, ouest à droite (image non inversée)');
    const g = Sun.stonyhurstGrid(Sun.makeView(disc, { angle: 15, B0: 4 }), { step: 15 });
    ok(g.lines.length >= 20 && g.poles.length >= 1, `grille de Stonyhurst (${g.lines.length} lignes)`);
    const d = Sun.distance(v, disc, [300, 250], [400, 250]);
    near(d.planeKm, 347850, 1, 'distance dans le plan du ciel (km)'); near(d.deg, 30, 0.01, 'distance héliographique (30°)');
    near(Sun.heightAboveLimb(disc, 300, 40), 10 * 3478.5, 1, 'hauteur au-dessus du limbe (km)');
    near(Sun.earthRadiusPx(disc), 200 * 6371 / 695700, 1e-9, 'Terre à l\'échelle');
    const a = Sun.areaEllipse(v, disc, 300, 250, 20, 20);
    near(a.msh, Math.PI * 400 / (2 * Math.PI * 40000) * 1e6, 1, 'surface au centre du disque (MSH)');
  }
  console.log('Limbe');
  {
    const im = fakeSun({ cx: 310.4, cy: 245.7, r: 201.3, prom: false });
    const L = Sol.limbFit(im);
    ok(Math.abs(L.cx - 310.4) < 0.5 && Math.abs(L.cy - 245.7) < 0.5 && Math.abs(L.r - 201.3) < 0.8, `disque entier (${L.cx.toFixed(2)}, ${L.cy.toFixed(2)}, r ${L.r.toFixed(2)})`);
    const part = fakeSun({ w: 500, h: 400, cx: 650, cy: 180, r: 420, prom: false });   // seul un arc de bord est visible
    const P = Sol.limbFit(part);
    ok(Math.abs(P.cx - 650) < 3 && Math.abs(P.cy - 180) < 3 && Math.abs(P.r - 420) < 3 && P.arc < 0.5, `arc de limbe seul (${P.cx.toFixed(1)}, ${P.cy.toFixed(1)}, r ${P.r.toFixed(1)}, arc ${(P.arc * 100).toFixed(0)} %)`);
  }
  console.log('Éclipse');
  {
    const im = fakeSun({ cx: 300, cy: 250, r: 200, prom: false });
    const mx = 420.6, my = 180.3, mr = 206;   // Lune légèrement plus grande, décalée
    for (let y = 0; y < 500; y++) for (let x = 0; x < 600; x++) if (Math.hypot(x - mx, y - my) < mr) im.ch[0][y * 600 + x] = 0.015;
    const L = Sol.limbFit(im);
    ok(Math.abs(L.cx - 300) < 1 && Math.abs(L.cy - 250) < 1 && Math.abs(L.r - 200) < 1.2, `éclipse partielle : limbe du Soleil (${L.cx.toFixed(1)}, ${L.cy.toFixed(1)}, r ${L.r.toFixed(1)})`);
    ok(L.moon && Math.abs(L.moon.cx - mx) < 2 && Math.abs(L.moon.cy - my) < 2 && Math.abs(L.moon.r - mr) < 2, `limbe de la Lune distingué (${L.moon ? `${L.moon.cx.toFixed(1)}, ${L.moon.cy.toFixed(1)}, r ${L.moon.r.toFixed(1)}` : 'absent'})`);
    const ex = Sol.eclipseCircles({ cx: 300, cy: 250, r: 200 }, { cx: mx, cy: my, r: mr });
    ok(L.eclipse && Math.abs(L.eclipse.magnitude - ex.eclipse.magnitude) < 0.01 && L.eclipse.kind === 'partielle', `grandeur ${L.eclipse.magnitude.toFixed(3)}, obscuration ${(L.eclipse.obscuration * 100).toFixed(1)} %`);
    near(Sol.eclipseCircles({ cx: 0, cy: 0, r: 100 }, { cx: 0, cy: 0, r: 100 }).eclipse.obscuration, 1, 1e-9, 'obscuration totale = 1');
    const ann = Sol.eclipseCircles({ cx: 0, cy: 0, r: 100 }, { cx: 3, cy: 0, r: 94 }).eclipse; ok(ann.kind === 'annulaire', 'éclipse annulaire reconnue');
    const plain = Sol.limbFit(fakeSun({ prom: false })); ok(!plain.moon, 'sans éclipse : pas de Lune détectée');
  }
  console.log('Taches, NOAA, orientation automatique, Wolf');
  {
    const date = new Date('2025-01-01T10:00:00Z'), eph = Sun.ephemeris(date);
    const srsText = `:Product: Solar Region Summary
:Issued: 2025 Jan 01 0030 UTC
# Prepared jointly by the U.S. Dept. of Commerce, NOAA,
Joint USAF/NOAA Solar Region Summary
SRS Number 1 Issued at 0030Z on 01 Jan 2025
Report compiled from data received at SWO on 31 Dec
I.  Regions with Sunspots.  Locations Valid at 31/2400Z
Nmbr Location  Lo  Area  Z   LL   NN Mag Type
3932 S15W46   153  0010 Axx  02   02 Alpha
3936 N13W09   146  0360 Fkc  16   20 Beta-Gamma-Delta
3938 N19E28   105  0140 Cso  05   06 Beta
3939 S17E50   084  0130 Cai  08   09 Beta-Gamma
IA. H-alpha Plages without Spots.  Locations Valid at 31/2400Z Dec
Nmbr  Location  Lo
3934  N13W86   163
II. Regions Due to Return 01 Jan to 03 Jan
Nmbr Lat    Lo
3920  N23    344
`;
    const srs = Sol.parseSRS(srsText);
    ok(srs.regions.length === 4 && srs.plages.length === 1 && srs.returning.length === 1 && srs.regions[1].lat === 13 && srs.regions[1].lon === 9 && srs.regions[3].lon === -50, 'rapport SRS lu (régions, plages, retours)');
    ok(srs.valid.toISOString() === '2025-01-01T00:00:00.000Z' && Sol.fullNumber(3936, srs.valid) === 13936, 'instant de validité et numéro complet (13936)');
    near(Sol.wolfFromRegions(srs.regions), 10 * 4 + 37, 0, 'nombre de Wolf d\'après les régions');
    const disc = { cx: 300, cy: 250, r: 200 }, angle = 37, mirror = true;
    const regionsNow = Sol.regionsAt(srs, date, Sun.makeView(disc, { angle, mirror, B0: eph.B0 }));
    const spots = regionsNow.filter(r => r.x != null).map(r => ({ lat: r.lat, lon: r.lonNow, size: 4 + Math.sqrt(r.area) / 4 }));
    const im = fakeSun({ angle, mirror, B0: eph.B0, spots, prom: false });
    const ss = Sol.sunspots(im, disc);
    ok(ss.groups.length === 4, `taches détectées : ${ss.spots.length} taches en ${ss.groups.length} groupes (Wolf ${ss.wolf})`);
    const o = Sol.autoOrient(im, disc, eph, srs, date);
    ok(Math.abs(((o.angle - angle + 540) % 360) - 180) < 1.5 && o.mirror === mirror && o.matched === 4, `orientation automatique : ${o.angle}° (attendu ${angle}°), miroir ${o.mirror}, ${o.matched}/4 régions`);
  }
  console.log('Traitements');
  {
    const im = fakeSun({ prom: true }), disc = Sol.limbFit(im);
    const bd = Sol.blackDisc(im, disc);
    ok(bd.ch[0][250 * 600 + 300] === 0 && bd.ch[0][250 * 600 + 5] === im.ch[0][250 * 600 + 5], 'disque noir (intérieur à 0, ciel intact)');
    const pr = Sol.prominences(im, disc, { gain: 4, dehalo: 0 });
    const q = Math.round(250 + 215 * Math.sin(0.8)) * 600 + Math.round(300 + 215 * Math.cos(0.8));
    ok(pr.ch[0][q] > im.ch[0][q] * 3, 'protubérance renforcée');
    const hd = Sol.hdrRadial(im, disc, { strength: 0.7 });
    ok(hd.ch[0][q] > im.ch[0][q] * 2 && Math.abs(hd.ch[0][250 * 600 + 300] - im.ch[0][250 * 600 + 300]) < 1e-6, 'HDR radial : ciel relevé, disque inchangé');
    const tm = Sol.toneMap(im, { compression: 0.6 });
    ok(tm.w === 600 && tm.ch[0][q] > 0, 'mappage de tons local');
    const f1 = Img.clone(im), f2 = Img.clone(im); for (let i = 0; i < f1.ch[0].length; i++) { f1.ch[0][i] = Math.min(1, im.ch[0][i] * 1.2); f2.ch[0][i] = Math.min(1, im.ch[0][i] * 12); }
    const fu = Sol.exposureFusion([f1, f2]);
    ok(fu.ch[0][q] > f1.ch[0][q] && fu.ch[0][250 * 600 + 300] < 0.99, 'fusion d\'expositions : protubérances de la pose longue, disque de la pose courte');
    const col = Sol.colorize(im, 'Hα (rouge)'), c0 = 250 * 600 + 300;
    ok(col.c === 3 && col.ch[0][c0] > col.ch[1][c0] && col.ch[1][c0] > col.ch[2][c0], 'palette Hα (rouge > vert > bleu)');
    const ck = Sol.colorize(im, 'Ca-K (violet)'); ok(ck.ch[2][c0] > ck.ch[1][c0], 'palette Ca-K (violet)');
    const cu = Sol.colorize(im, 'Personnalisée', { r: 0.9, g: 0.5, b: 0.1 }); const mid = Sol.colorize({ w: 1, h: 1, c: 1, ch: [new Float32Array([0.5])], meta: {} }, 'Personnalisée', { r: 0.9, g: 0.5, b: 0.1 });
    ok(Math.abs(mid.ch[0][0] - 0.9) < 0.01 && Math.abs(mid.ch[2][0] - 0.1) < 0.01 && cu.c === 3, 'couleur personnalisée (gris moyen → couleur choisie)');
    const fil = Sol.filaments(im, disc, { amount: 1 }); ok(fil.w === 600, 'filaments');
    const oi = Sol.orient(im, disc, { angle: 30, mirror: true }), d2 = Sol.limbFit(oi.image);
    ok(Math.hypot(d2.cx - oi.disc.cx, d2.cy - oi.disc.cy) < 1, 'redressement : position du disque suivie');
    const cr = Sol.cropDisc(im, disc, { margin: 0.1 }); ok(cr.image.w === Math.round(2 * disc.r * 1.1) && Math.abs(cr.disc.cx - cr.image.w / 2) < 1, 'recadrage carré centré sur le disque');
    const promShort = Img.clone(im), promLong = Img.clone(im); for (let i = 0; i < promLong.ch[0].length; i++) promLong.ch[0][i] = Math.min(1, im.ch[0][i] * 8);
    const comp = Sol.compositeDiscProminences(promShort, promLong, {});
    ok(Math.abs(comp.image.ch[0][c0] - im.ch[0][c0]) < 1e-3 && comp.image.ch[0][q] > im.ch[0][q] * 4, 'composition disque + protubérances');
  }
  console.log('Outil filament');
  {
    const disc = { cx: 500, cy: 500, r: 400 }, view = Sun.makeView(disc, { angle: 0, mirror: false, B0: 0 });
    const f0 = Sun.filament(view, disc, [[400, 500], [600, 500], [500, 510]]);
    const expect = 2 * Math.asin(100 / 400) * Sun.R_SUN_KM;
    ok(Math.abs(f0.lengthKm - expect) / expect < 0.01, `longueur au centre ${Math.round(f0.lengthKm)} km (attendu ${Math.round(expect)})`);
    ok(Math.abs(f0.widthKm - 20 * Sun.kmPerPixel(disc)) / f0.widthKm < 0.03 && f0.aspect > 9, `largeur ${Math.round(f0.widthKm)} km, allongement ${f0.aspect.toFixed(1)}`);
    const f1 = Sun.filament(view, disc, [[820, 500], [880, 500]]);
    ok(Math.abs(f1.lengthKm - (Math.asin(0.95) - Math.asin(0.8)) * Sun.R_SUN_KM) < 2000, `escorzo près du limbe corrigé (${Math.round(f1.planeKm)} km apparents → ${Math.round(f1.lengthKm)} km réels)`);
  }
  console.log('Vidéo : calibration darks/flats et seconde passe');
  {
    const fs = require('fs'), os = require('os'), path = require('path'), Ser = require('../src/core/ser'), Planet = require('../src/core/planetary'), F2 = require('../src/core/filters');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-cal-')), W = 256, H = 192, R = rng(21);
    const pattern = new Float32Array(W * H).map(() => 0.04 * R()), vign = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) vign[y * W + x] = 1 - 0.35 * (((x - W / 2) / W) ** 2 + ((y - H / 2) / H) ** 2) * 4;
    const tex = F2.gaussian(new Float32Array(400 * 300).map(() => R()), 400, 300, 1.4);
    const truth = (x, y) => 0.35 + 0.5 * tex[Math.min(299, Math.max(0, Math.round(y))) * 400 + Math.min(399, Math.max(0, Math.round(x)))];
    const video = (n, fn) => Array.from({ length: n }, (_, i) => { const im = Img.create(W, H, 1); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) im.ch[0][y * W + x] = fn(x, y, i) + 0.004 * (R() - 0.5); return im; });
    Ser.writeSer(path.join(dir, 'darks.ser'), video(8, (x, y) => pattern[y * W + x]), {});
    Ser.writeSer(path.join(dir, 'flats.ser'), video(8, (x, y) => 0.7 * vign[y * W + x] + pattern[y * W + x]), {});
    Ser.writeSer(path.join(dir, 'soleil.ser'), video(16, (x, y, i) => truth(x + 60 + 2 * Math.sin(i), y + 50 + 1.5 * Math.cos(i)) * vign[y * W + x] * 0.8 + pattern[y * W + x]), {});
    const dark = await Planet.buildMaster([path.join(dir, 'darks.ser')], { kind: 'dark' });
    const flat = await Planet.buildMaster([path.join(dir, 'flats.ser')], { kind: 'flat', subtract: dark });
    ok(dark.meta.header.NCOMBINE === 8 && Math.abs(Img.mean(dark.ch[0]) - 0.02) < 0.003, 'master dark créé depuis une vidéo');
    const profile = (im) => { const a = im.ch[0], w = im.w, h = im.h, c = a[Math.round(h / 2) * w + Math.round(w / 2)]; let edge = 0, n = 0; for (let y = 10; y < h - 10; y += 4) { edge += a[y * w + 8] + a[y * w + w - 9]; n += 2; } return edge / n / c; };
    const base = { target: Planet.TARGETS[1], keepPercent: 100, sizeMode: Planet.SIZE_MODES[1] };
    const raw = await Planet.run([path.join(dir, 'soleil.ser')], base), cal = await Planet.run([path.join(dir, 'soleil.ser')], Object.assign({}, base, { calibImgs: { dark, flat } }));
    const blur = (im) => F2.gaussian(im.ch[0], im.w, im.h, 12);
    const flatness = (im) => { const b = blur(im), w = im.w, h = im.h; const cen = b[Math.round(h / 2) * w + Math.round(w / 2)], ed = (b[Math.round(h / 2) * w + 15] + b[Math.round(h / 2) * w + w - 16]) / 2; return ed / cen; };
    ok(flatness(raw.image) < 0.8 && Math.abs(flatness(cal.image) - 1) < 0.08, `vignetage corrigé par le flat (bord/centre ${flatness(raw.image).toFixed(2)} → ${flatness(cal.image).toFixed(2)})`);
    void profile;
    const one = await Planet.run([path.join(dir, 'soleil.ser')], Object.assign({}, base, { calibImgs: { dark, flat }, align: 'Multi-points local (AS!)', apSize: 32 }));
    const two = await Planet.run([path.join(dir, 'soleil.ser')], Object.assign({}, base, { calibImgs: { dark, flat }, align: 'Multi-points local (AS!)', apSize: 32, secondPass: true }));
    ok(two.image.w > 100 && two.image.h > 100 && two.image.w <= one.image.w + 4, `seconde passe de référence (${two.image.w}×${two.image.h})`);
    let mismatch = false; try { await Planet.run([path.join(dir, 'soleil.ser')], Object.assign({}, base, { calibImgs: { dark: Img.create(10, 10, 1) } })); } catch (e) { mismatch = /ne correspond pas/.test(e.message); }
    ok(mismatch, 'dark de taille différente refusé avec un message clair');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('Recalage et mosaïque');
  {
    const big = fakeSun({ w: 900, h: 700, cx: 450, cy: 350, r: 300, noise: 0.002 });
    // granulation pour la corrélation
    const R = rng(11); for (let i = 0; i < big.ch[0].length; i++) big.ch[0][i] *= 0.9 + 0.2 * R();
    const blur = require('../src/core/filters').gaussian(big.ch[0], 900, 700, 1.2); big.ch[0] = blur;
    const t1 = Img.crop(big, 0, 0, 520, 420), t2 = Img.crop(big, 380, 0, 520, 420), t3 = Img.crop(big, 0, 280, 520, 420), t4 = Img.crop(big, 380, 280, 520, 420);
    const m = Sol.mosaicCorr([t1, t2, t3, t4]);
    ok(Math.abs(m.image.w - 900) <= 2 && Math.abs(m.image.h - 700) <= 2, `mosaïque de 4 panneaux : ${m.image.w}×${m.image.h} (attendu 900×700)`);
    const p = m.positions; ok(Math.abs(p[1][0] - 380) < 1 && Math.abs(p[2][1] - 280) < 1 && Math.abs(p[3][0] - 380) < 1, 'positions des panneaux au pixel près');
    let e = 0, nn = 0; for (let y = 100; y < 600; y += 7) for (let x = 100; x < 800; x += 7) { e += Math.abs(m.image.ch[0][y * m.image.w + x] - big.ch[0][y * 900 + x]); nn++; }
    ok(e / nn < 0.003, `mosaïque sans couture (écart moyen ${(e / nn).toFixed(4)})`);
    const sh = Img.translate(big, 7.3, -4.2), r = Sol.registerSolar(big, sh);
    ok(Math.abs(r.dx + 7.3) < 0.3 && Math.abs(r.dy - 4.2) < 0.3, `recalage du Soleil (${r.method}) : ${r.dx.toFixed(2)}, ${r.dy.toFixed(2)}`);
  }
  done('test_solar');
})().catch(e => { console.error(e); process.exit(1); });
