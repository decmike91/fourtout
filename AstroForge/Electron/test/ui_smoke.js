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
  const win = await app.firstWindow();
  const errors = [];
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  try {
    await win.waitForSelector('#p-deep .carte', { timeout: 30000 });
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
