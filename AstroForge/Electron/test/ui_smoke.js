/* Test de bout en bout de l'interface (Electron sous Xvfb) : démarrage, ouverture d'une image, visionneuse,
   aperçu et application d'un filtre, annuler, empilement ciel profond depuis l'interface, onglets, captures.
   Variable : SHOTS (dossier des captures). */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'astroforge-shots');
fs.mkdirSync(OUT, { recursive: true });
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };
const attendre = async (f, ms = 60000, pas = 200) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) return v; await new Promise(r => setTimeout(r, pas)); } };

/* images de test : champ d'étoiles décalé */
async function fixtures(dir) {
  const IO = require('../src/core/io');
  const { starField } = require('./helpers');
  const out = [], { stars } = starField({ w: 400, h: 300, n: 80, seed: 4, noise: 0 });
  for (let i = 0; i < 5; i++) {
    const { img } = starField({ w: 400, h: 300, stars, seed: 20 + i, noise: 0.01, M: [1, 0, i * 1.3, 0, 1, i * 0.7] });
    const p = path.join(dir, `M42_light_${i}.fits`);
    await IO.save(p, require('../src/core/image').clampInPlace(img), { header: { IMAGETYP: 'Light Frame', OBJECT: 'M42', EXPTIME: 30 } });
    out.push(p);
  }
  return out;
}

(async () => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'af-ui-'));
  const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'af-fix-'));
  const lights = await fixtures(FIX);
  const app = await electron.launch({ executablePath: require('electron'), args: [ROOT, '--no-sandbox', lights[0]], env: Object.assign({}, process.env, { ASTROFORGE_DATA_DIR: DATA }) });
  // fenêtre principale (les fenêtres cachées de calcul GPU et de décodage vidéo sont ignorées)
  let win = null;
  for (let i = 0; i < 600 && !win; i++) { win = app.windows().find(w => /renderer[\\/]index\.html/.test(w.url())) || null; if (!win) await new Promise(r => setTimeout(r, 200)); }
  if (!win) throw new Error('fenêtre principale introuvable');
  const errors = [];
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  try {
    await win.waitForSelector('#p-deep .carte', { timeout: 90000 });
    ok(true, 'interface initialisée');
    // le fichier passé en argument est ouvert
    ok(await attendre(async () => (await win.locator('#docs .doc').count()) === 1, 20000), 'image passée en argument ouverte');
    await attendre(async () => win.evaluate(() => getComputedStyle(document.querySelector('#vide')).display === 'none'), 10000);
    await win.waitForTimeout(800);
    const lit = await win.evaluate(() => { const c = document.querySelector('#c-img'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); });
    ok(lit > 5, `image dessinée dans la visionneuse (niveau moyen ${lit.toFixed(1)})`);
    await win.screenshot({ path: path.join(OUT, '01_image.png') });
    ok(/400 × 300/.test(await win.textContent('#infos')), 'informations de l\'image');
    // lecture de pixel
    const box = await win.locator('#vue').boundingBox();
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    ok(await attendre(async () => /x \d+/.test(await win.textContent('#v-pix')), 5000), 'lecture des pixels sous la souris');
    // zoom molette
    await win.mouse.wheel(0, -300); await win.waitForTimeout(600);
    ok(/\d+ %/.test(await win.textContent('#v-zoom')), 'zoom molette : ' + await win.textContent('#v-zoom'));
    await win.keyboard.press('Control+0');
    // finition : aperçu et application
    await win.click('.onglet[data-tab=finish]');
    await win.selectOption('#p-finish select', 'autostretch');
    await win.waitForTimeout(800);
    ok(await win.evaluate(() => !!Viewer.S.filter), 'aperçu en direct du filtre');
    await win.screenshot({ path: path.join(OUT, '02_finition.png') });
    await win.click('#p-finish button.principal');
    ok(await attendre(async () => !(await win.locator('#b-undo').isDisabled()), 20000), 'filtre appliqué (annuler disponible)');
    await win.click('#b-undo');
    ok(await attendre(async () => await win.locator('#b-undo').isDisabled(), 10000), 'annulation');
    // ciel profond : empilement
    await win.click('.onglet[data-tab=deep]');
    const set = await win.evaluate((ls) => { const w = document.querySelector('#p-deep .carte:nth-child(2) > div'); if (!w || !w.set) return false; w.set(ls); return true; }, lights);
    ok(set, '5 images de lumière ajoutées');
    await win.click('#p-deep button.principal');
    ok(await attendre(async () => (await win.locator('#docs .doc').count()) === 2, 90000), 'empilement terminé, résultat ouvert');
    ok(/NCOMBINE\s*5/.test((await win.textContent('#infos')).replace(/\s+/g, ' ')), 'en-tête du résultat (NCOMBINE 5)');
    await win.waitForTimeout(600);
    await win.screenshot({ path: path.join(OUT, '03_empilement.png') });
    // enregistrement direct par le moteur (sans dialogue)
    const out = path.join(FIX, 'resultat.fits');
    await win.evaluate((p) => window.af.engine('save', { doc: State.cur.id, path: p }), out);
    ok(fs.existsSync(out) && fs.statSync(out).size > 400 * 300 * 4, 'résultat enregistré en FITS');
    // RAW : DNG ouvert par le moteur
    {
      const Raw = require('../src/core/raw'), w = 96, h = 64, v = new Float32Array(w * h);
      for (let i = 0; i < v.length; i++) v[i] = 2000 + (i % 97) * 300;
      const dng = Raw.writeTestDng(path.join(FIX, 'brute.dng'), w, h, v, 'RGGB');
      const info = await win.evaluate((p) => window.af.engine('open', { path: p }), dng);
      ok(info.w === w && info.bayer === 'RGGB', 'RAW (DNG) ouvert : matrice de Bayer RGGB');
    }
    // vidéo MP4 (décodeur d'Electron) → empilement planétaire avec dérotation demandée
    {
      const mp4 = path.join(__dirname, 'fixtures', 'test_h264.mp4');
      const v = await win.evaluate((p) => window.af.engine('videoOpen', { paths: [p] }), mp4);
      ok(v.count === 25 && v.w === 320, `MP4 H.264 ouvert : ${v.count} images ${v.w}×${v.h}`);
      const r = await win.evaluate((p) => window.af.engine('planetary', { paths: [p], opts: { keepPercent: 40, align: 'Global (disque entier)' } }), mp4);
      ok(r.doc && r.kept.length === 10, 'MP4 empilé (10 meilleures images)');
    }
    // dérotation de deux images datées
    {
      const Der = require('../src/core/derotation'), Img = require('../src/core/image'), IO = require('../src/core/io');
      const per = Der.PLANETS['Jupiter (Système II)'].period, f = 0.06487;
      const make = (t) => { const im = Img.create(160, 140, 1), G = Der.makeGeom({ cx: 80, cy: 70, R: 50, P: 0 }, f, false), om = 2 * Math.PI * t / (per * 3600);
        for (let y = 0; y < 140; y++) for (let x = 0; x < 160; x++) { const [X, Y] = G.toSphere(x, y), r2 = X * X + Y * Y; im.ch[0][y * 160 + x] = r2 >= 1 ? 0.02 : (0.5 + 0.2 * Math.sin(Math.asin(Y) * 9) + 0.2 * Math.cos((Math.atan2(X, Math.sqrt(1 - r2)) - om) * 5)) * Math.sqrt(Math.sqrt(1 - r2)); }
        return im; };
      const p1 = path.join(FIX, '2026-12-04-0200_0-Obs-R.fits'), p2 = path.join(FIX, '2026-12-04-0210_0-Obs-B.fits');
      await IO.save(p1, make(0)); await IO.save(p2, make(600));
      const items = await win.evaluate((ps) => window.af.engine('derotItems', { paths: ps }), [p1, p2]);
      ok(items.every(i => i.time) && items[1].time.startsWith('2026-12-04T02:10'), 'instants lus dans les noms WinJUPOS');
      const d = await win.evaluate((it) => window.af.engine('derotate', { items: it, planet: 'Jupiter (Système II)', P: 'auto' }), items);
      ok(d.doc && d.t0.startsWith('2026-12-04T02:05'), 'dérotation vers l\'instant moyen (02:05 UT)');
    }
    // carte graphique (rendu logiciel autorisé pour le test) : déconvolution appliquée par le GPU
    {
      const st = await attendre(async () => { const g = await win.evaluate(() => window.af.engine('gpuStatus', {})); return g.ok ? g : null; }, 15000);
      if (process.env.ASTROFORGE_GPU_SOFT) {
        ok(st && st.ok, 'carte graphique initialisée (' + (st ? st.architecture : '—') + ')');
        const b = await win.evaluate(() => window.af.engine('gpuBench', { size: 512 }));
        ok(b.gpu != null && b.maxDiff < 1e-4, `déconvolution GPU identique au processeur (écart ${b.maxDiff && b.maxDiff.toExponential(1)})`);
      }
    }
    // Soleil : limbe, éphémérides, régions NOAA (rapport fourni), orientation automatique, annotations, export, timelapse, session, lot
    {
      const Img = require('../src/core/image'), IO = require('../src/core/io'), Sun = require('../src/core/sunephem'), Sol = require('../src/core/solar');
      const date = new Date('2025-01-01T10:00:00Z'), eph = Sun.ephemeris(date), angle = 37, mirror = true;
      const srsText = ':Issued: 2025 Jan 01 0030 UTC\nI.  Regions with Sunspots.  Locations Valid at 31/2400Z\nNmbr Location  Lo  Area  Z   LL   NN Mag Type\n3932 S15W46   153  0010 Axx  02   02 Alpha\n3936 N13W09   146  0360 Fkc  16   20 Beta-Gamma-Delta\n3938 N19E28   105  0140 Cso  05   06 Beta\n3939 S17E50   084  0130 Cai  08   09 Beta-Gamma\nIA. H-alpha Plages without Spots.\n';
      const srs = Sol.parseSRS(srsText), disc = { cx: 300, cy: 250, r: 200 };
      const regs = Sol.regionsAt(srs, date, Sun.makeView(disc, { angle, mirror, B0: eph.B0 })).filter(r => r.x != null);
      const make = (shift = 0) => { const im = Img.create(600, 500, 1);
        for (let y = 0; y < 500; y++) for (let x = 0; x < 600; x++) { const d = Math.hypot(x - 300 - shift, y - 250); let v = d <= 200 ? 0.8 * (0.4 + 0.6 * Math.sqrt(1 - (d / 200) ** 2)) : 0.02;
          if (d <= 200) for (const r of regs) { const e = Math.hypot(x - r.x - shift, y - r.y), sz = 4 + Math.sqrt(r.area) / 4; if (e < sz) v *= 0.25 + 0.75 * (e / sz) ** 2; } im.ch[0][y * 600 + x] = v; }
        return im; };
      const sunP = path.join(FIX, 'soleil.fits'); await IO.save(sunP, make(), { header: { 'DATE-OBS': '2025-01-01T10:00:00', OBJECT: 'Soleil' } });
      const info = await win.evaluate(async (p) => { const i = await window.af.engine('open', { path: p }); added(i); return i; }, sunP);
      await win.click('.onglet[data-tab=solar]');
      ok(await attendre(async () => /26|P/.test(await win.textContent('#p-solar')) && (await win.evaluate(() => SolarUI.state() && SolarUI.state().ephem)), 10000), 'onglet Solaire : date lue dans l\'en-tête, éphémérides calculées');
      await win.click('#p-solar button.principal');
      ok(await attendre(async () => { const s2 = await win.evaluate(() => SolarUI.state()); return s2 && s2.disc && Math.abs(s2.disc.r - 200) < 1.5; }, 15000), 'limbe détecté (r ≈ 200 px)');
      const nr = await win.evaluate(async ([id, t]) => window.af.engine('solarNoaa', { doc: id, text: t }), [info.id, srsText]);
      ok(nr.regions.length === 4 && nr.wolf === 77, 'régions NOAA chargées (Wolf 77)');
      await win.evaluate(() => SolarUI.activate());
      await win.getByText(/Orientation automatique \(NOAA\)|Automatic orientation \(NOAA\)/).first().click();
      ok(await attendre(async () => { const s2 = await win.evaluate(() => SolarUI.state()); return s2 && Math.abs(((s2.angle - angle + 540) % 360) - 180) < 2 && s2.mirror === true; }, 30000), 'orientation automatique : nord solaire à 37°, miroir');
      ok(await attendre(async () => win.evaluate(() => Viewer.S.vectors && Viewer.S.vectors.lines.length > 15 && Viewer.S.vectors.rects.length === 4), 10000), 'grille de Stonyhurst et 4 régions dessinées');
      await win.waitForTimeout(500);
      await win.screenshot({ path: path.join(OUT, '05_solaire.png') });
      const m = await win.evaluate((id) => window.af.engine('solarMeasure', { doc: id, kind: 'distance', pts: [[300, 250], [400, 250]] }), info.id);
      ok(Math.abs(m.planeKm - 347850) < 2000, `mesure : ${Math.round(m.planeKm)} km`);
      const fil = await win.evaluate((id) => window.af.engine('solarMeasure', { doc: id, kind: 'filament', pts: [[260, 230], [340, 270], [300, 258]] }), info.id);
      ok(fil.lengthKm > fil.planeKm && fil.widthKm > 0 && (await win.getByText(/Filament \(longueur, largeur\)|Filament \(length, width\)/).count()) > 0, `outil filament : ${Math.round(fil.lengthKm)} km, largeur ${Math.round(fil.widthKm)} km`);
      const exp = path.join(FIX, '20250101_1000_a.png');
      await win.evaluate((p) => SolarUI.exportAnnotated(p), exp);
      ok(await attendre(() => fs.existsSync(exp) && fs.existsSync(path.join(FIX, '20250101_1000.png')), 20000), 'export annoté (avec et sans annotations)');
      // timelapse : trois images décalées
      const ids = [];
      for (const sh of [0, 6, 12]) { const pth = path.join(FIX, `soleil_${sh}.fits`); await IO.save(pth, make(sh), { header: { 'DATE-OBS': `2025-01-01T10:0${sh / 6}:00` } }); ids.push((await win.evaluate(async (p) => { const i = await window.af.engine('open', { path: p }); added(i); return i; }, pth)).id); }
      const mp4 = path.join(FIX, 'timelapse.mp4');
      await win.evaluate(([p, i]) => SolarUI.timelapse(p, i), [mp4, ids]);
      ok(await attendre(() => fs.existsSync(mp4) && fs.statSync(mp4).size > 2000, 30000), `timelapse MP4 (${fs.existsSync(mp4) ? fs.statSync(mp4).size : 0} octets)`);
      // filtre solaire, session, recette
      await win.evaluate(async (id) => { await window.af.engine('applyFilter', { doc: id, filter: 'solar_prominences', params: { gain: 5 } }); await window.af.engine('solarOp', { doc: id, op: 'crop', params: { margin: 0.1 } }); }, info.id);
      const sess = path.join(FIX, 'test.afsession');
      await win.evaluate(([id, p]) => window.af.engine('saveSession', { doc: id, path: p, ui: { grid: true } }), [info.id, sess]);
      const re = await win.evaluate((p) => window.af.engine('openSession', { path: p }), sess);
      ok(re.doc.w === Math.round(2 * 200 * 1.1) || Math.abs(re.doc.w - 440) <= 2, `session rouverte : 2 étapes rejouées (${re.doc.w}×${re.doc.h})`);
      const ops = await win.evaluate((id) => window.af.engine('recipe', { doc: id }), info.id);
      ok(ops.length === 2 && ops[0].id === 'solar_prominences' && ops[1].op === 'crop', 'recette de l\'image : protubérances → recadrage');
      // lot : une vidéo SER solaire empilée puis traitée avec la recette
      const Ser = require('../src/core/ser'); const frames = [0, 1, 2, 3, 4, 5].map(i => make(i % 3));
      const serP = path.join(FIX, 'soleil_video.ser'); Ser.writeSer(serP, frames, {});
      const outDir = path.join(FIX, 'lot');
      const b = await win.evaluate(([p, o2, ops2]) => window.af.engine('batch', { paths: [p], stack: { target: 'Soleil ou Lune (champ entier)', keepPercent: 50 }, ops: ops2, outDir: o2, format: 'png16', center: true }), [serP, outDir, ops]);
      ok(b.done.length === 1 && fs.existsSync(b.done[0]), 'traitement par lots : vidéo empilée, recette appliquée, image enregistrée');
      const b2 = await win.evaluate(([p, o2]) => window.af.engine('batch', { paths: [p], stack: { target: 'Soleil ou Lune (champ entier)' }, ops: [], outDir: o2, format: 'png16', resume: true }), [serP, outDir]);
      ok(b2.skipped.length === 1, 'lot repris : vidéo déjà traitée ignorée');
    }
    // autres onglets
    for (const t of ['planet', 'solar', 'tools', 'config', 'update', 'help']) {
      await win.click(`.onglet[data-tab=${t}]`); await win.waitForTimeout(400);
      await win.screenshot({ path: path.join(OUT, `04_${t}.png`) });
    }
    ok(/Version installée/.test(await win.textContent('#p-update')), 'onglet Mise à jour');
    await win.click('.onglet[data-tab=help]');
    ok(await attendre(async () => (await win.locator('#p-help .aide-sommaire a').count()) > 30, 15000), 'onglet Aide : sommaire chargé');
    ok(await attendre(async () => win.evaluate(() => { try { return /Aide d'AstroForge/.test(document.querySelector('.aide-cadre').contentDocument.title); } catch (e) { return false; } }), 15000), 'onglet Aide : page d\'accueil affichée');
    await win.fill('#p-help .aide-recherche', 'filament longueur');
    ok(await attendre(async () => (await win.locator('#p-help .aide-resultats a').count()) > 0, 5000), 'onglet Aide : recherche « filament longueur »');
    await win.locator('#p-help .aide-resultats a').first().click();
    ok(await attendre(async () => win.evaluate(() => { try { return /filament/i.test(document.querySelector('.aide-cadre').contentDocument.body.textContent); } catch (e) { return false; } }), 10000), 'onglet Aide : résultat ouvert');
    await win.fill('#p-help .aide-recherche', '');
    await win.click('.onglet[data-tab=solar]'); await win.keyboard.press('F1');
    ok(await attendre(async () => win.evaluate(() => { try { return /Onglet Solaire/.test(document.querySelector('.aide-cadre').contentDocument.title); } catch (e) { return false; } }), 10000), 'F1 : aide de l\'onglet actif');
    await win.screenshot({ path: path.join(OUT, '06_aide.png') });
    // anglais
    await win.click('.onglet[data-tab=config]');
    await win.selectOption('#p-config select', 'en');
    ok(await attendre(async () => /Deep sky/.test(await win.textContent('#onglets')), 5000), 'interface en anglais');
    await win.selectOption('#p-config select', 'fr');
    ok(errors.length === 0, 'aucune erreur dans la console' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  } finally {
    await app.close().catch(() => {});
  }
  console.log(`Interface : ${n} contrôles OK (captures : ${OUT})`);
})().catch(e => { console.error(e.message); process.exit(1); });
