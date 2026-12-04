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
    // autres onglets
    for (const t of ['planet', 'tools', 'config', 'update', 'help']) {
      await win.click(`.onglet[data-tab=${t}]`); await win.waitForTimeout(400);
      await win.screenshot({ path: path.join(OUT, `04_${t}.png`) });
    }
    ok(/Version installée/.test(await win.textContent('#p-update')), 'onglet Mise à jour');
    ok(/aide/i.test(await win.textContent('#p-help')), 'onglet Aide');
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
