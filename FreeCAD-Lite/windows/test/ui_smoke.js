/* Test d'interface de bout en bout de la version Windows (Electron + Playwright, sous Xvfb) :
   xvfb-run -a node test/ui_smoke.js */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || '/tmp/fcl-win-shots'; fs.mkdirSync(OUT, { recursive: true });
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'fcl-ui-'));
const FILES = fs.mkdtempSync(path.join(os.tmpdir(), 'fcl-fichiers-'));
const errors = [];
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };

async function lancer(args = []) {
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox', ...args], env: Object.assign({}, process.env, { FCL_DATA_DIR: DATA }) });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await win.waitForFunction(() => window.fcReady === true, null, { timeout: 60000 });
  return { app, win };
}

(async () => {
  // Maillage de test (glTF binaire : deux cubes d'un seul tenant), écrit avec le code de l'application.
  const { writeGLB } = await import('../../web/src/meshio.js');
  const cube = (x) => { const p = [], t = []; for (let i = 0; i < 8; i++) p.push(x + (i & 1) * 0.02, ((i >> 1) & 1) * 0.02, ((i >> 2) & 1) * 0.02);
    for (const f of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) t.push(f[0], f[1], f[2], f[0], f[2], f[3]); return { p, t }; };
  const a = cube(0), b = cube(0.05);
  const pos = new Float32Array([...a.p, ...b.p]), idx = new Uint32Array([...a.t, ...b.t.map((v) => v + 8)]);
  const glb = path.join(FILES, 'pieces.glb');
  fs.writeFileSync(glb, writeGLB([{ name: 'Pieces', pos, idx, color: '#c8915a' }]));

  let { app, win } = await lancer();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1366, 820); });
  const shot = async (nom) => { await win.waitForTimeout(400); await win.screenshot({ path: path.join(OUT, nom + '.png') }); };
  const dialogs = { open: 0, save: 0 };
  await app.evaluate(({ dialog }, { out }) => {
    global.__d = { open: 0, save: 0, next: null };
    dialog.showOpenDialog = async () => { global.__d.open++; return { canceled: false, filePaths: [global.__d.next] }; };
    dialog.showSaveDialog = async (w, o) => { global.__d.save++; return { canceled: false, filePath: out + '/' + String((o && o.defaultPath) || 'x').split(/[\\/]/).pop() }; };
  }, { out: FILES });
  const compteurs = () => app.evaluate(() => global.__d);
  const menu = async (texte) => { await win.click('#btnMenu'); await win.locator('#menuList button', { hasText: texte }).first().click(); };

  ok(await win.evaluate(() => !!window.fcDesktop), 'pont Windows présent (fcDesktop)');
  ok(await win.evaluate(() => window.fcApp.doc.objects.length > 5), 'premier lancement : exemple de la bride chargé');
  ok(/FreeCAD Lite/.test(await win.title()), 'titre de fenêtre : ' + await win.title());
  await shot('01_demarrage');

  // Ouvrir un .glb par la boîte de dialogue Windows.
  await app.evaluate((x, f) => { global.__d.next = f; }, glb);
  await menu('Ouvrir');
  await win.waitForFunction(() => window.fcApp.doc.data.name === 'pieces', null, { timeout: 20000 });
  ok((await compteurs()).open === 1, 'boîte de dialogue « Ouvrir » de Windows utilisée');
  await win.locator('#toolbar .tool', { hasText: 'Décomposer' }).click();
  await win.waitForTimeout(300);
  ok(await win.evaluate(() => window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').length === 2), 'maillage .glb ouvert et décomposé en 2 pièces');

  // Enregistrer (Ctrl+S) : dialogue la première fois, puis au même endroit sans redemander.
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(500);
  const fcl = path.join(FILES, 'pieces.fcl');
  ok(fs.existsSync(fcl) && (await compteurs()).save === 1, 'Ctrl+S : document enregistré via la boîte de dialogue');
  const contenu = JSON.parse(fs.readFileSync(fcl, 'utf8'));
  ok(contenu.objects.filter((o) => o.type === 'Mesh::Import').every((o) => contenu.blobs && contenu.blobs[o.props.blob]), 'le .fcl contient les maillages de ses 2 pièces');
  await win.evaluate(() => { const a = window.fcApp; a.doc.objects[0].props.color = '#3366cc'; a.refresh(); });
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(500);
  ok((await compteurs()).save === 1 && JSON.parse(fs.readFileSync(fcl, 'utf8')).objects.some((o) => o.props.color === '#3366cc'), 'Ctrl+S suivant : réécrit au même endroit sans redemander');
  ok(/pieces\.fcl/.test(await win.title()), 'chemin du document dans le titre');

  // Exports.
  await menu('Exporter en STL');
  await win.waitForTimeout(500);
  ok(fs.existsSync(path.join(FILES, 'pieces.stl')) && fs.statSync(path.join(FILES, 'pieces.stl')).size > 84, 'export STL écrit sur le disque');
  await menu('Exporter en GLB');
  await win.waitForTimeout(500);
  ok(fs.existsSync(path.join(FILES, 'pieces.glb')), 'export GLB écrit sur le disque');

  // Fenêtre de mise à jour et éléments propres à Windows.
  await win.click('#btnMenu');
  const items = await win.locator('#menuList button').allTextContents();
  ok(['Mise à jour…', 'Créer un raccourci sur le Bureau', 'Ouvrir le dossier des données', 'Enregistrer sous… (.fcl)'].every((t) => items.includes(t)), 'menu Windows : mise à jour, raccourci, dossier des données, enregistrer sous');
  await win.locator('#menuList button', { hasText: 'Mise à jour…' }).click();
  await win.waitForSelector('#dialogBox .note');
  ok(/Version installée : 1\.\d+\.\d+ · moteur Electron 45\.6\.0/.test(await win.locator('#dialogBox .note').first().textContent()), 'fenêtre « Mise à jour » : version et moteur affichés');
  await shot('02_mise_a_jour');
  await win.locator('#dialogBox button', { hasText: 'Fermer' }).click();
  ok(fs.existsSync(path.join(DATA, 'demarrage_ok.txt')) && fs.existsSync(path.join(DATA, 'config.json')), 'marqueur de démarrage et configuration dans le dossier de données');
  await win.waitForTimeout(800); // sauvegarde automatique
  await app.close();

  // Relance avec un fichier en argument (« Ouvrir avec ») ; la sauvegarde automatique est dans le dossier de données.
  ok(fs.existsSync(path.join(DATA, 'profil')), 'profil (sauvegarde automatique) rangé dans le dossier de données');
  ({ app, win } = await lancer([fcl]));
  await win.waitForFunction(() => window.fcApp.doc.data.name === 'pieces' && window.fcApp.state.filePath, null, { timeout: 20000 });
  ok(await win.evaluate(() => window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').length === 2), 'fichier .fcl passé au lancement ouvert (« Ouvrir avec »)');
  await win.evaluate(() => { window.fcApp.viewer.setView('iso'); window.fcApp.viewer.fit(); });
  await shot('03_ouvrir_avec');

  // Clic droit : menu contextuel ; fermeture de la fenêtre avec un document modifié.
  await win.evaluate(() => { window.fcApp.viewer.setView('top'); window.fcApp.viewer.fit(); });
  await win.waitForTimeout(300);
  const nomPiece = await win.evaluate(() => window.fcApp.doc.objects.find((o) => o.type === 'Mesh::Import').name);
  await win.locator('.tree-row', { hasText: nomPiece }).first().click({ button: 'right' });
  await win.waitForTimeout(300);
  ok(await win.locator('#ctxMenu:not([hidden]) .ctx-item', { hasText: 'Supprimer' }).count() === 1, 'clic droit sur l\'arborescence : menu contextuel avec « Supprimer »');
  await win.locator('#ctxMenu .ctx-item', { hasText: 'Supprimer' }).click();
  await win.waitForTimeout(300);
  if (await win.locator('#dialogBox button', { hasText: 'Supprimer' }).count()) await win.locator('#dialogBox button', { hasText: /Supprimer|Tout supprimer/ }).last().click();
  await win.waitForTimeout(300);
  ok(await win.evaluate(() => window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').length === 1), 'pièce supprimée par le menu contextuel');
  ok(/^• /.test(await win.title()), 'titre marqué « modifié » : ' + await win.title());
  const ferme = app.waitForEvent('close').catch(() => {});
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  await win.waitForSelector('#dialogBox h3:has-text("Enregistrer les modifications")', { timeout: 10000 });
  ok(true, 'fermeture : le document modifié déclenche la demande d\'enregistrement');
  await shot('04_fermeture');
  await win.locator('#dialogBox button', { hasText: 'Ne pas enregistrer' }).click();
  await ferme;
  ok(true, 'fenêtre fermée après « Ne pas enregistrer »');
  ({ app, win } = await lancer());
  await win.waitForTimeout(500);
  ok(await win.evaluate(() => window.fcApp.doc.data.name === 'pieces' && window.fcApp.doc.objects.filter((o) => o.type === 'Mesh::Import').length === 1), 'relance : on reprend le dernier projet tel qu\'il était (pièce supprimée)');
  ok(await win.evaluate(() => !!window.fcApp.state.filePath), 'relance : le chemin du fichier est conservé');
  // Atelier Dessin dans Electron.
  await win.evaluate(() => { window.fcApp.setWorkbench('draft'); window.fcApp.newDrawing(null, {}); });
  await win.waitForSelector('#draftUI:not([hidden])');
  for (const t of ['L', '0,0', '50,0', '@0,30', '']) { await win.fill('.draft-input', t); await win.press('.draft-input', 'Enter'); }
  ok(await win.evaluate(() => window.fcApp.draft.data.entities.length === 2), 'atelier Dessin : ligne de commande');
  await shot('05_dessin');
  await win.locator('.draft-top .tool', { hasText: 'Fermer' }).click();
  await win.evaluate(async () => { window.fcApp.state.markSaved = true; window.fcApp.refresh(); await window.fcFlush(); });
  await app.close();

  ok(errors.length === 0, 'aucune erreur JavaScript' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  console.log(`ui_smoke : ${n} contrôles OK`);
})().catch((e) => { console.error(e); process.exit(1); });
