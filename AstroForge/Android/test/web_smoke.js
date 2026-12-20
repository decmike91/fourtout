/* Test de la version Android dans Chromium (format téléphone) : démarrage, auto-test du moteur dans le worker
   (formats, RAW, AVI, dérotation, empilements, JPEG par OffscreenCanvas), ouverture d'images par le sélecteur,
   filtre, empilement, export, vidéo MP4 (WebCodecs), captures d'écran. */
'use strict';
const path = require('path'), fs = require('fs'), os = require('os');
const E = path.join(__dirname, '..', '..', 'Electron');
const { _electron: electron } = require(path.join(E, 'node_modules', 'playwright-core'));
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'astroforge-android-shots');
fs.mkdirSync(OUT, { recursive: true });
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };
const attendre = async (f, ms = 60000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) return v; await new Promise(r => setTimeout(r, 250)); } };

(async () => {
  const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'af-and-'));
  const IO = require(path.join(E, 'src/core/io')), { starField } = require(path.join(E, 'test/helpers')), Img = require(path.join(E, 'src/core/image'));
  const { stars } = starField({ w: 360, h: 260, n: 70, seed: 3, noise: 0 });
  const lights = [];
  for (let i = 0; i < 4; i++) { const { img } = starField({ w: 360, h: 260, stars, seed: 30 + i, noise: 0.01, M: [1, 0, i * 1.1, 0, 1, -i * 0.6] }); const p = path.join(FIX, `M31_light_${i}.fits`); await IO.save(p, Img.clampInPlace(img), { header: { IMAGETYP: 'Light Frame', OBJECT: 'M31', EXPTIME: 60 } }); lights.push(p); }

  const app = await electron.launch({ executablePath: require(path.join(E, 'node_modules', 'electron')), args: [path.join(__dirname, 'web_main.js'), '--no-sandbox'], env: Object.assign({}, process.env, { QUERY: '?selftest' }) });
  const win = await app.firstWindow();
  const logs = [], errors = [];
  win.on('console', m => { logs.push(m.text()); if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  try {
    await win.waitForSelector('#p-deep .carte', { timeout: 60000 });
    ok(await win.evaluate(() => window.af && window.af.platform === 'android'), 'interface chargée avec le pont Android');
    const res = await attendre(() => logs.find(l => /AUTO-TEST (RÉUSSI|ÉCHOUÉ)/.test(l)), 180000);
    for (const l of logs.filter(l => /✓|✗/.test(l))) console.log('    ' + l.replace(/^\[AstroForge\] /, ''));
    ok(res && /RÉUSSI/.test(res), 'auto-test du moteur dans le worker : ' + (res || 'pas de résultat'));
    await win.screenshot({ path: path.join(OUT, 'a1_accueil.png') });
    // ouverture par le sélecteur de fichiers
    win.once('filechooser', fc => fc.setFiles(lights[0]));
    await win.click('#b-open');
    ok(await attendre(async () => (await win.locator('#docs .doc').count()) === 1, 20000), 'image ouverte par le sélecteur de fichiers');
    await win.waitForTimeout(800);
    const lit = await win.evaluate(() => { const c = document.querySelector('#c-img'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); });
    ok(lit > 3, `image affichée (niveau moyen ${lit.toFixed(1)})`);
    await win.screenshot({ path: path.join(OUT, 'a2_image.png') });
    // tiroir (images, histogramme, journal)
    await win.click('#v-tiroir'); await win.waitForTimeout(400);
    ok(await win.evaluate(() => document.body.classList.contains('tiroir-ouvert')), 'tiroir latéral');
    await win.screenshot({ path: path.join(OUT, 'a3_tiroir.png') });
    await win.click('#tiroir-fond', { position: { x: 10, y: 400 } });
    // pincement (deux doigts) : simulé par des événements pointer
    const z0 = await win.evaluate(() => Viewer.S.zoom);
    await win.evaluate(() => {
      const v = document.querySelector('#vue'), r = v.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const ev = (type, id, x, y) => v.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', bubbles: true, isPrimary: id === 1 }));
      ev('pointerdown', 1, cx - 40, cy); ev('pointerdown', 2, cx + 40, cy);
      for (let k = 1; k <= 10; k++) { ev('pointermove', 1, cx - 40 - 8 * k, cy); ev('pointermove', 2, cx + 40 + 8 * k, cy); }
      ev('pointerup', 1, cx - 120, cy); ev('pointerup', 2, cx + 120, cy);
    });
    const z1 = await win.evaluate(() => Viewer.S.zoom);
    ok(z0 == null && z1 > 0 || z1 > z0, `zoom à deux doigts (${z1 && z1.toFixed(2)})`);
    // filtre en finition
    await win.click('.onglet[data-tab=finish]');
    await win.selectOption('#p-finish select', 'autostretch');
    await win.click('#p-finish button.principal');
    ok(await attendre(async () => !(await win.locator('#b-undo').isDisabled()), 30000), 'filtre appliqué');
    // empilement ciel profond depuis le sélecteur
    await win.click('.onglet[data-tab=deep]');
    win.once('filechooser', fc => fc.setFiles(lights));
    await win.locator('#p-deep .carte:nth-child(2) button.mini').first().click();
    ok(await attendre(async () => (await win.textContent('#p-deep .compte')) === '4', 10000), '4 images de lumière choisies');
    await win.click('#p-deep button.principal');
    ok(await attendre(async () => (await win.locator('#docs .doc').count()) === 2, 120000), 'empilement terminé');
    await win.waitForTimeout(500);
    await win.screenshot({ path: path.join(OUT, 'a4_empilement.png') });
    // enregistrement (export → téléchargement hors Android)
    const bytes = await win.evaluate(async () => { const p = await af.saveAs({ name: 'resultat.fits' }); await af.engine('save', { doc: State.cur.id, path: p }); return Array.from(await af.readBytes(p)); });
    const saved = path.join(FIX, 'resultat.fits'); fs.writeFileSync(saved, Buffer.from(bytes));
    ok(fs.statSync(saved).size > 360 * 260 * 4, 'résultat exporté en FITS');
    const back = await IO.load(saved); ok(back.meta.header.NCOMBINE === 4, 'FITS exporté relu : NCOMBINE 4');
    // vidéo MP4 (WebCodecs dans le worker)
    const mp4 = path.join(E, 'test', 'fixtures', 'test_h264.mp4');
    await win.click('.onglet[data-tab=planet]');
    win.once('filechooser', fc => fc.setFiles(mp4));
    await win.locator('#p-planet .carte button').first().click();
    const okv = await attendre(async () => /25 images/.test(await win.textContent('#p-planet')), 60000);
    if (!okv) console.log('    état :', await win.textContent('#etat'), '| toast :', await win.textContent('#toast'), '| panneau :', (await win.textContent('#p-planet')).slice(0, 200));
    ok(okv, 'vidéo MP4 décodée dans le worker (25 images)');
    await win.screenshot({ path: path.join(OUT, 'a5_planetaire.png') });
    // onglet Solaire sur téléphone
    await win.click('.onglet[data-tab=solar]'); await win.waitForTimeout(500);
    ok(/Stonyhurst/.test(await win.textContent('#p-solar')), 'onglet Solaire');
    const lim = await win.evaluate(async () => { const s = await af.engine('solarDetect', { doc: State.cur.id }).catch(e => ({ err: e.message })); return s; });
    ok(lim && (lim.disc || /limbe/.test(lim.err || '')), 'détection du limbe dans le worker');
    await win.screenshot({ path: path.join(OUT, 'a7_solaire.png') });
    for (const t of ['tools', 'config', 'update', 'help']) { await win.click(`.onglet[data-tab=${t}]`); await win.waitForTimeout(300); await win.screenshot({ path: path.join(OUT, `a6_${t}.png`) }); }
    { let n2 = 0; for (let i = 0; i < 50 && !n2; i++) { n2 = await win.locator('#p-help .aide-sommaire a').count(); if (!n2) await win.waitForTimeout(200); }
      if (n2 < 30) throw new Error('ÉCHEC : sommaire de l\'aide non chargé'); console.log('  ✓ aide : sommaire chargé (' + n2 + ' pages)'); }
    ok(/astroforge-android/.test(await win.textContent('#p-update')), 'onglet Mise à jour (APK)');
    ok(errors.length === 0, 'aucune erreur dans la console' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  } finally { await app.close().catch(() => {}); }
  console.log(`Android (web) : ${n} contrôles OK (captures : ${OUT})`);
})().catch(e => { console.error(e.message); process.exit(1); });
