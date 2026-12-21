/* Test d'interface de bout en bout de la version Windows (Electron + Playwright, sous Xvfb) :
   xvfb-run -a node test/ui_smoke.js */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || '/tmp/fcl-win-shots'; fs.mkdirSync(OUT, { recursive: true });
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'fcl-ui-'));
const FILES = fs.mkdtempSync(path.join(os.tmpdir(), 'fcl-fichiers-'));
const http = require('http');
// CNC Studio simulé : dossier de données (machines, outils) et serveur de réception /api/import.
const CNC = fs.mkdtempSync(path.join(os.tmpdir(), 'fcl-cnc-'));
const CNC_DATA = path.join(CNC, 'CNC_Studio_donnees');
const recus = [];
const cncSrv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/info') { res.end(JSON.stringify({ app: 'CNC Studio', version: '2.1.0', nom: 'ATELIER', reception: true })); return; }
    if (req.url === '/api/import' && req.method === 'POST') { const d = JSON.parse(b); recus.push(d); res.end(JSON.stringify({ ok: true, poste: d.poste, message: `Reçu de FreeCAD Lite : « ${d.nom} »` })); return; }
    res.statusCode = 404; res.end('{}');
  });
});
const errors = [];
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };

async function lancer(args = []) {
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox', ...args], env: Object.assign({}, process.env, { FCL_DATA_DIR: DATA, FCL_CNC_DIR: CNC_DATA }) });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await win.waitForFunction(() => window.fcReady === true, null, { timeout: 60000 });
  return { app, win };
}

(async () => {
  await new Promise((r) => cncSrv.listen(0, '127.0.0.1', r));
  fs.mkdirSync(CNC_DATA, { recursive: true });
  fs.writeFileSync(path.join(CNC_DATA, 'config.json'), JSON.stringify({ nomPoste: 'ATELIER', supPort: cncSrv.address().port, supPin: '111222', recepActif: true }));
  fs.writeFileSync(path.join(CNC_DATA, 'machines.json'), JSON.stringify({ fraiseuse: { name: 'Petite fraiseuse', kind: 'mill', max_spindle_rpm: 10000, min_spindle_rpm: 3000, axes: { X: { travel: 100, max_rate: 1500, accel: 150, enabled: true }, Y: { travel: 80, max_rate: 1500, accel: 150, enabled: true }, Z: { travel: 40, max_rate: 400, accel: 80, enabled: true } } } }));
  fs.writeFileSync(path.join(CNC_DATA, 'outils.json'), JSON.stringify([{ number: 7, name: 'Fraise 2T Ø6', kind: 'endmill', diameter: 6, rpm: 9000, feed: 450, plunge_feed: 140, depth_of_cut: 2.4 }, { number: 1, name: 'Plaquette', kind: 'turning', diameter: 0 }]));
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
  // Moteur exact OpenCascade livré avec la version Windows : chargé en arrière-plan, congé exact sur la bride.
  const occOk = await win.evaluate(() => window.fcApp.loadOcc().then((e) => !!e));
  ok(occOk, 'moteur exact OpenCascade chargé (occ/replicad_single.wasm)');
  const exact = await win.evaluate(() => {
    const a = window.fcApp, d = a.doc;
    const b = d.objects.find((o) => o.type === 'PartDesign::Body');
    const bb = d.cache.get(b.id).shape.boundingBox();
    d.checkpoint();
    const f = d.add('PartDesign::Fillet', { edges: [[bb.max[0], bb.max[1], bb.min[2] + 4]], radius: 3 }, 'CongéTest');
    b.props.features.push(f.id); b.props.tip = f.id;
    a.refresh();
    const e = d.cache.get(f.id);
    const r = !!e.exact && !e.error;
    d.undo(); a.refresh();
    return r;
  });
  ok(exact, 'congé calculé par le moteur exact');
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

  // Liaison avec CNC Studio : machine, outil, simulation, envoi du G-code et du dessin.
  await win.evaluate(() => {
    const a = window.fcApp;
    const dr = a.doc.objects.find((o) => o.type === 'Draft::Drawing');
    dr.props.data.entities.push({ id: 99, type: 'poly', pts: [[0, 0], [120, 0], [120, 40], [0, 40]], closed: true, layer: 'Contours' });
    const op = a.doc.add('CAM::Op', { kind: 'contour', source: dr.id, side: 'out', toolD: 3, depth: 3, stepDown: 1.5, spindle: 12000, feed: 2000, plunge: 250, top: 0, safeZ: 5 }, 'Contour plaque');
    a.state.sel = op.id; a.state.sels = [op.id]; a.setWorkbench('cam'); a.refresh(true);
  });
  await win.locator('#toolbar .tool', { hasText: 'Machine' }).click();
  await win.waitForSelector('#dialogBox select');
  ok(/Petite fraiseuse/.test(await win.locator('#dialogBox select').first().textContent()), 'machines lues dans le dossier de CNC Studio');
  await shot('06_machine_cnc');
  await win.locator('#dialogBox button', { hasText: 'Utiliser cette machine' }).click();
  ok(await win.evaluate(() => window.fcApp.doc.data.cam.machine.name === 'Petite fraiseuse' && window.fcApp.doc.data.cam.tools.length === 1), 'machine et outils de fraisage retenus pour l\'atelier Usinage');
  await win.evaluate(() => { const a = window.fcApp; const op = a.doc.objects.find((o) => o.type === 'CAM::Op'); a.state.sel = op.id; a.state.sels = [op.id]; a.refresh(); });
  await win.locator('#panel button', { hasText: 'Propriétés' }).first().click();
  const outil = win.locator('#props label.field', { hasText: 'Outil (CNC Studio)' }).locator('select');
  await outil.selectOption('7');
  await win.waitForTimeout(300);
  const pr = await win.evaluate(() => { const o = window.fcApp.doc.objects.find((x) => x.type === 'CAM::Op'); return o.props; });
  ok(pr.toolD === 6 && pr.feed === 450 && pr.spindle === 9000 && pr.stepDown === 2.4 && pr.tool === 7, 'outil T7 de CNC Studio : diamètre, avance, broche et passe repris');
  await win.evaluate(() => { const a = window.fcApp; const o = a.doc.objects.find((x) => x.type === 'CAM::Op'); o.props.feed = 2000; o.props.spindle = 12000; a.refresh(); a.viewer.setView('iso'); a.viewer.fit(); });
  await win.locator('#toolbar .tool', { hasText: 'Simuler' }).click();
  await win.waitForTimeout(800);
  const sim = await win.locator('.cam-sim').textContent();
  ok(/Petite fraiseuse/.test(sim) && /⚠ [3-9]/.test(sim), 'simulation avec la machine : course X dépassée, avance et broche signalées (' + sim.replace(/\s+/g, ' ').slice(0, 90) + ')');
  await shot('07_simulation_machine');
  await win.locator('.cam-sim button', { hasText: '✕' }).click();
  await win.locator('#toolbar .tool', { hasText: 'CNC Studio' }).click();
  await win.waitForSelector('#dialogBox .note');
  await win.waitForFunction(() => /Connecté : CNC Studio 2\.1\.0/.test(document.querySelector('#dialogBox .note')?.textContent || ''), null, { timeout: 8000 });
  ok(await win.locator('#dialogBox input[placeholder="127.0.0.1:8686"]').inputValue() === '127.0.0.1:' + cncSrv.address().port, 'envoi : adresse de CNC Studio lue dans ses réglages, liaison vérifiée');
  await shot('08_envoi_cnc');
  await win.locator('#dialogBox button', { hasText: 'Envoyer' }).last().click();
  await win.waitForTimeout(800);
  const pj = recus[0] && recus[0].format === 'projet' ? JSON.parse(recus[0].contenu) : null;
  ok(pj && pj.operations.length >= 1 && pj.operations[0].outil.numero === 7 && pj.operations[0].params.tool_dia === 6 && pj.geometries[0].contours.length >= 1, 'projet complet envoyé par défaut (opérations modifiables, outil T7)');
  recus.length = 0;
  await win.evaluate(() => window.fcApp.cncDialog(null, 'gcode'));
  await win.waitForFunction(() => /Connecté/.test(document.querySelector('#dialogBox .note')?.textContent || ''), null, { timeout: 8000 });
  await win.locator('#dialogBox button', { hasText: 'Envoyer' }).last().click();
  await win.waitForTimeout(800);
  ok(recus.length === 1 && recus[0].format === 'gcode' && /\(Machine : Petite fraiseuse/.test(recus[0].contenu) && /M3 S10000/.test(recus[0].contenu), 'G-code envoyé à CNC Studio avec la machine (broche limitée à 10 000)');
  fs.writeFileSync(path.join(CNC_DATA, 'config.json'), JSON.stringify({ nomPoste: 'ATELIER', supPort: 1, recepActif: true }));
  fs.writeFileSync(path.join(CNC, 'CNC_Studio.exe'), 'MZ');
  await win.evaluate(() => { localStorage.removeItem('fcl_cnc_studio'); window.fcApp.cncDialog(null, 'gcode'); });
  await win.waitForFunction(() => /injoignable/.test(document.querySelector('#dialogBox .note')?.textContent || ''), null, { timeout: 8000 });
  ok(await win.locator('#dialogBox button', { hasText: 'Lancer CNC Studio' }).isVisible(), 'CNC Studio fermé : bouton « Lancer CNC Studio » proposé');
  await win.locator('#dialogBox button', { hasText: 'Fermer' }).click();
  await win.evaluate(async () => { window.fcApp.state.markSaved = true; window.fcApp.refresh(); await window.fcFlush(); });
  await app.close();

  ok(errors.length === 0, 'aucune erreur JavaScript' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  cncSrv.close();
  console.log(`ui_smoke : ${n} contrôles OK`);
})().catch((e) => { console.error(e); process.exit(1); });
