'use strict';
/*
 * FreeCAD Lite — application de bureau Windows (portable, sans installateur).
 * Même philosophie que Mes Tâches, SPRE Terrain et Vecto Plans :
 *  - le programme est l'electron.exe officiel non modifié (renommé FreeCAD_Lite.exe) ;
 *  - seul resources\app.asar change d'une version à l'autre (mise à jour intégrée par zip) ;
 *  - les données sont à côté du programme (FreeCAD_Lite_donnees) quand le dossier est modifiable.
 * L'interface est l'application web commune (Android, navigateur, Windows) : src/renderer/index.html.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, screen, net } = require('electron');
if (!app.requestSingleInstanceLock()) { app.exit(0); process.exit(0); }
const path = require('path');
const fs = require('fs');
const os = require('os');
const maj = require('./updater');
const cnc = require('./cncstudio');

const APP_ID = 'fr.fourtout.freecadlite';
const UI = path.join(__dirname, '..', 'renderer');
const MAX_FILE = 300 * 1048576;
const OUVRABLES = /\.(fcl|json|obj|glb|gltf|dxf|step|stp)$/i;

/* ---------- Dossier de données : à côté du programme portable, sinon profil utilisateur ---------- */
function pickDataDir() {
  if (process.env.FCL_DATA_DIR) return process.env.FCL_DATA_DIR;
  if (app.isPackaged) {
    const d = path.join(path.dirname(process.execPath), 'FreeCAD_Lite_donnees');
    try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, '.ecriture'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return d; } catch (e) { /* dossier protégé */ }
  }
  return path.join(app.getPath('userData'), 'donnees');
}
const DATA_DIR = pickDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
// Profil Chromium (sauvegarde automatique du document, réglages de l'interface) rangé avec les données.
app.setPath('userData', path.join(DATA_DIR, 'profil'));
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const LOG_FILE = path.join(DATA_DIR, 'journal.log');
const MARQUEUR = path.join(DATA_DIR, 'demarrage_ok.txt');

const DEFAUT = { majSource: 'github', majDossier: '', majAuto: true, fenetre: null };
let CONFIG = Object.assign({}, DEFAUT);
try { Object.assign(CONFIG, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch (e) { /* première ouverture */ }
function saveConfig() {
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(CONFIG, null, 2)); fs.renameSync(tmp, CONFIG_FILE);
}
try { saveConfig(); } catch (e) { /* lecture seule */ }

const LOG = [];
function log(msg) {
  const line = new Date().toLocaleString('fr-FR') + ' · ' + msg;
  LOG.push(line); if (LOG.length > 300) LOG.shift();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2 * 1048576) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    fs.appendFileSync(LOG_FILE, line + os.EOL);
  } catch (e) { /* journal indisponible */ }
}

/* ---------- Fenêtre ---------- */
let win = null;
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }
function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const f = CONFIG.fenetre || {};
  win = new BrowserWindow({
    width: f.width || Math.min(1440, width), height: f.height || Math.min(900, height), x: f.x, y: f.y, minWidth: 760, minHeight: 520,
    title: 'FreeCAD Lite', backgroundColor: '#1b2230', show: false, autoHideMenuBar: true,
    icon: path.join(UI, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => { win.show(); if (f.maximized !== false) win.maximize(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
  // Raccourcis de développement utiles au dépannage : F12 (outils), Ctrl+R (recharger), F11 (plein écran).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') win.webContents.toggleDevTools();
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if (input.control && input.key.toLowerCase() === 'r') win.webContents.reload();
  });
  // Fermeture : l'interface sauvegarde le travail en cours et demande s'il faut enregistrer le document.
  win.on('close', (e) => {
    try { CONFIG.fenetre = Object.assign(win.getNormalBounds(), { maximized: win.isMaximized() }); saveConfig(); } catch (err) { /* */ }
    if (peutFermer || !interfacePrete) return;
    e.preventDefault();
    if (fermetureEnCours) return;
    fermetureEnCours = true;
    send('fermeture');
    // Interface bloquée : on ferme quand même après 5 s sans réponse.
    clearTimeout(minuteurFermeture);
    minuteurFermeture = setTimeout(() => { if (!reponseFermeture) { log('Fermeture forcée (interface sans réponse).'); peutFermer = true; win.close(); } }, 5000);
  });
  win.loadFile(path.join(UI, 'index.html'));
}

let peutFermer = false, fermetureEnCours = false, reponseFermeture = false, interfacePrete = false, minuteurFermeture = 0;

/* ---------- Fichiers passés en argument (« Ouvrir avec », glisser sur l'icône) ---------- */
let enAttente = [];
function fichiersDe(argv) {
  return argv.slice(1).filter((a) => !a.startsWith('-') && OUVRABLES.test(a) && fs.existsSync(a));
}
function envoyerFichier(f) {
  try {
    const st = fs.statSync(f);
    if (st.size > MAX_FILE) throw new Error('fichier trop volumineux');
    CHOISIS.add(f);
    send('ouvrir', { name: path.basename(f), path: f, data: fs.readFileSync(f) });
    log('Ouverture : ' + f);
  } catch (e) { log('Ouverture impossible : ' + f + ' — ' + e.message); }
}

/* ---------- IPC ---------- */
function h(ch, fn) { ipcMain.handle(ch, async (e, ...a) => { try { return await fn(...a); } catch (err) { log('Erreur ' + ch + ' : ' + err.message); throw err; } }); }
// Fichiers choisis dans une boîte de dialogue pendant la session : seuls fichiers réécrits sans redemander.
const CHOISIS = new Set();

// Liaison CNC Studio (réseau local, http uniquement, 25 Mo au plus) : la requête part du processus principal.
h('cnc:requete', ({ url, pin, body } = {}) => new Promise((resolve) => {
  let u; try { u = new URL(String(url)); } catch (e) { return resolve({ status: 0, erreur: 'adresse invalide' }); }
  if (u.protocol !== 'http:' || !/^\/api\/(info|import)$/.test(u.pathname)) return resolve({ status: 0, erreur: 'adresse CNC Studio invalide' });
  const donnees = body == null ? null : Buffer.from(String(body), 'utf8');
  if (donnees && donnees.length > 25 * 1024 * 1024) return resolve({ status: 0, erreur: 'envoi trop volumineux (25 Mo au plus)' });
  const req = require('http').request(u, { method: donnees ? 'POST' : 'GET', timeout: 30000, headers: { 'X-CNC-Pin': String(pin || ''), ...(donnees ? { 'Content-Type': 'application/json', 'Content-Length': donnees.length } : {}) } }, (res) => {
    const parts = []; let taille = 0;
    res.on('data', (d) => { taille += d.length; if (taille < 1e6) parts.push(d); });
    res.on('end', () => resolve({ status: res.statusCode, texte: Buffer.concat(parts).toString('utf8') }));
  });
  req.on('timeout', () => req.destroy(new Error('délai dépassé')));
  req.on('error', (e) => { log('CNC Studio : ' + e.message); resolve({ status: 0, erreur: e.message }); });
  if (donnees) req.write(donnees);
  req.end();
}));
h('app:info', () => ({ version: app.getVersion(), electron: process.versions.electron, dataDir: DATA_DIR, packaged: app.isPackaged, log: LOG.slice(-80) }));
h('app:fermetureAck', () => { reponseFermeture = true; clearTimeout(minuteurFermeture); return true; });
h('app:fermer', (ok) => {
  fermetureEnCours = false; reponseFermeture = false;
  if (ok) { peutFermer = true; log('Fermeture.'); setImmediate(() => win && !win.isDestroyed() && win.close()); }
  return true;
});
h('app:pret', () => {
  interfacePrete = true;
  try { fs.writeFileSync(MARQUEUR, app.getVersion() + ' ' + new Date().toISOString()); } catch (e) { /* */ }
  const l = enAttente; enAttente = [];
  for (const f of l) envoyerFichier(f);
  return true;
});
// Moteur exact OpenCascade (congés, chanfreins, coques, STEP) : fichier .wasm livré à côté de l'interface.
h('occ:wasm', () => {
  const f = path.join(UI, 'occ', 'replicad_single.wasm');
  if (!fs.existsSync(f)) return null;
  return fs.readFileSync(f);
});
h('app:openDataDir', () => shell.openPath(DATA_DIR));
h('app:shortcut', () => {
  if (process.platform !== 'win32') return { ok: false, msg: 'Disponible uniquement sous Windows.' };
  const lnk = path.join(app.getPath('desktop'), 'FreeCAD Lite.lnk');
  // Le programme est l'electron.exe officiel non modifié (sans icône propre) : l'icône vient de FreeCAD_Lite.ico.
  const ico = path.join(path.dirname(process.execPath), 'FreeCAD_Lite.ico');
  const ok = shell.writeShortcutLink(lnk, 'create', { target: process.execPath, cwd: path.dirname(process.execPath), description: 'FreeCAD Lite', icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0, appUserModelId: APP_ID });
  log(ok ? 'Raccourci créé : ' + lnk : 'Création du raccourci impossible.');
  return { ok, path: lnk };
});
h('config:get', () => ({ majSource: CONFIG.majSource, majDossier: CONFIG.majDossier, majAuto: CONFIG.majAuto, cncDossier: CONFIG.cncDossier || '' }));
h('config:set', (c) => {
  for (const k of ['majSource', 'majDossier', 'majAuto']) if (c && k in c) CONFIG[k] = c[k];
  saveConfig();
  return true;
});

h('file:open', async ({ filters } = {}) => {
  const d = await dialog.showOpenDialog(win, { title: 'Ouvrir', properties: ['openFile'], filters: filters || [] });
  if (d.canceled || !d.filePaths.length) return null;
  const f = d.filePaths[0];
  const st = fs.statSync(f);
  if (st.size > MAX_FILE) throw new Error('fichier trop volumineux (' + Math.round(st.size / 1048576) + ' Mo)');
  CHOISIS.add(f);
  log('Ouverture : ' + f + ' (' + Math.round(st.size / 1024) + ' Ko)');
  return { name: path.basename(f), path: f, data: fs.readFileSync(f) };
});
h('file:save', async ({ name, data, path: chemin, filters } = {}) => {
  let f = chemin;
  if (!f || !CHOISIS.has(f)) {
    const d = await dialog.showSaveDialog(win, { title: 'Enregistrer', defaultPath: f || name, filters: filters || [] });
    if (d.canceled || !d.filePath) return null;
    f = d.filePath;
  }
  const buf = Buffer.from(data);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, buf); fs.renameSync(tmp, f);
  CHOISIS.add(f);
  log('Enregistré : ' + f + ' (' + Math.round(buf.length / 1024) + ' Ko)');
  return { path: f, name: path.basename(f), size: buf.length };
});

/* ---------- Liaison avec CNC Studio ---------- */
function cncDossier() {
  return cnc.trouverDossier({ configure: CONFIG.cncDossier, dossierProgramme: path.dirname(process.execPath), appData: app.getPath('appData'), extra: process.env.FCL_CNC_DIR ? [process.env.FCL_CNC_DIR] : [] });
}
function cncAdresse(port) { return `http://127.0.0.1:${port || 8686}`; }
h('cnc:etat', () => {
  const d = cncDossier();
  let port = 8686, programme = null;
  if (d) { try { const r = cnc.lireDonnees(d); port = r.config.port; programme = r.programme; } catch (e) { /* */ } }
  return { dossier: d, adresse: cncAdresse(port), programme: !!programme };
});
h('cnc:donnees', () => {
  const d = cncDossier();
  if (!d) throw new Error('dossier de CNC Studio introuvable : indiquez-le (Configuration → CNC Studio)');
  const r = cnc.lireDonnees(d);
  log('CNC Studio : machines lues dans ' + r.dossier);
  return Object.assign(r, { programme: !!r.programme, adresse: cncAdresse(r.config.port) });
});
h('cnc:choisirDossier', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Dossier de CNC Studio (ou CNC_Studio_donnees)', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths.length) return null;
  const d = cnc.normaliser(r.filePaths[0]);
  if (!d) throw new Error('ce dossier ne contient pas les données de CNC Studio (CNC_Studio_donnees)');
  CONFIG.cncDossier = d; saveConfig();
  log('CNC Studio : dossier ' + d);
  return d;
});
h('cnc:lancer', () => {
  const d = cncDossier();
  const exe = d && cnc.lireDonnees(d).programme;
  if (!exe || path.basename(exe).toLowerCase() !== 'cnc_studio.exe') throw new Error('CNC_Studio.exe introuvable à côté de son dossier de données');
  const { spawn } = require('child_process');
  spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref();
  log('Lancement de CNC Studio : ' + exe);
  return true;
});

/* ---------- Mise à jour de l'application (zip) ---------- */
const MAJ_DIR = path.join(DATA_DIR, 'maj');
const ELECTRON_V = process.versions.electron;
let majPrete = null, majDispo = null;
const majCache = {};
function majInfoBase() {
  const res = process.resourcesPath, bak = path.join(res, 'app.asar.bak');
  let bakVersion = null;
  try { if (fs.existsSync(bak)) bakVersion = maj.asarPackage(fs.readFileSync(bak)).version; } catch (e) { /* */ }
  return { actuelle: app.getVersion(), electron: ELECTRON_V, installable: app.isPackaged && process.platform === 'win32',
    ecriture: app.isPackaged ? maj.canWrite(res) : false, dossierProgramme: path.dirname(process.execPath), precedente: bakVersion, prete: majPrete ? majPrete.version : null };
}
async function majCheck() {
  const base = majInfoBase();
  try {
    let dispo = null;
    if (CONFIG.majSource === 'dossier') {
      if (!CONFIG.majDossier) throw new Error('aucun dossier de mise à jour configuré');
      dispo = await Promise.race([maj.checkDir(CONFIG.majDossier), new Promise((_, r) => setTimeout(() => r(new Error('dossier inaccessible')), 8000))]);
    } else dispo = await maj.checkGithub(net.fetch, majCache);
    majDispo = dispo;
    return Object.assign(base, { dispo, nouvelle: !!dispo && maj.cmpVer(dispo.version, base.actuelle) > 0, source: CONFIG.majSource });
  } catch (e) { return Object.assign(base, { erreur: e.message, source: CONFIG.majSource }); }
}
h('maj:etat', () => majInfoBase());
h('maj:check', () => majCheck());
h('maj:dossier', async () => {
  const d = await dialog.showOpenDialog(win, { title: 'Dossier contenant les zips de mise à jour', properties: ['openDirectory'] });
  return d.canceled ? null : d.filePaths[0];
});
h('maj:telecharger', async () => {
  const info = majDispo;
  if (!info) throw new Error("rechercher d'abord une mise à jour");
  await fs.promises.mkdir(MAJ_DIR, { recursive: true });
  const zip = path.join(MAJ_DIR, path.basename(info.nom));
  if (info.source === 'github') await maj.fetchTo(net.fetch, info.url, zip, (d, t) => send('maj-progress', { d, t }));
  else { send('maj-progress', { d: 0, t: info.taille }); await fs.promises.copyFile(info.chemin, zip); send('maj-progress', { d: info.taille, t: info.taille }); }
  const sha = await maj.shaOf(net.fetch, info);
  const r = await maj.prepare(zip, { current: app.getVersion(), electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR });
  fs.promises.unlink(zip).catch(() => {});
  majPrete = r; log(`Mise à jour ${r.version} téléchargée et contrôlée${sha ? ' (SHA-256 vérifié)' : ''}.`);
  return Object.assign({ sha: !!sha }, r);
});
h('maj:fichier', async () => {
  const d = await dialog.showOpenDialog(win, { title: 'Zip de mise à jour FreeCAD Lite', properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] });
  if (d.canceled) return null;
  const f = d.filePaths[0];
  let sha = null; try { const t = fs.readFileSync(f + '.sha256', 'utf8'); const m = /([0-9a-f]{64})/i.exec(t); sha = m ? m[1] : null; } catch (e) { /* pas de .sha256 */ }
  const r = await maj.prepare(f, { current: app.getVersion(), electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR });
  majPrete = r; log(`Mise à jour ${r.version} préparée depuis ${f}.`);
  return Object.assign({ sha: !!sha }, r);
});
function lancerScript(opts) {
  const base = majInfoBase();
  if (!base.installable) return { ok: false, msg: "Installation possible uniquement depuis l'application Windows (FreeCAD_Lite.exe)." };
  if (!base.ecriture) return { ok: false, msg: `Le dossier du programme (${base.dossierProgramme}) n'est pas modifiable par cet utilisateur : copier app.asar à la main.` };
  const script = path.join(app.getPath('temp'), 'freecad_lite_maj_' + Date.now() + '.cmd');
  fs.writeFileSync(script, maj.installScript(Object.assign({ pid: process.pid, exe: process.execPath, resources: process.resourcesPath, marqueur: MARQUEUR }, opts)));
  require('child_process').spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  setTimeout(() => app.quit(), 300);
  return { ok: true };
}
h('maj:installer', () => {
  if (!majPrete || !fs.existsSync(majPrete.file)) return { ok: false, msg: "Aucune mise à jour prête : la télécharger ou choisir le zip d'abord." };
  log(`Installation de la version ${majPrete.version} (redémarrage).`);
  return lancerScript({ newAsar: majPrete.file });
});
h('maj:retour', () => {
  if (!fs.existsSync(path.join(process.resourcesPath, 'app.asar.bak'))) return { ok: false, msg: 'Aucune version précédente conservée.' };
  log('Retour à la version précédente (redémarrage).');
  return lancerScript({ restore: true });
});
async function majAuto() {
  if (!CONFIG.majAuto || !app.isPackaged) return;
  const r = await majCheck();
  if (r.nouvelle) { log(`Mise à jour disponible : version ${r.dispo.version}.`); send('maj-dispo', r); }
}

/* ---------- Démarrage ---------- */
app.commandLine.appendSwitch('lang', 'fr-FR');
// Sans carte graphique utilisable (bureau à distance, machine virtuelle, pilote bloqué), la 3D passe
// par le rendu logiciel de Chromium au lieu d'échouer.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('second-instance', (e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  for (const f of fichiersDe(argv)) envoyerFichier(f);
});
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
app.whenReady().then(() => {
  log(`Démarrage FreeCAD Lite ${app.getVersion()} · Electron ${ELECTRON_V} · données : ${DATA_DIR}`);
  enAttente = fichiersDe(process.argv);
  createWindow();
  setTimeout(majAuto, 15000); setInterval(majAuto, 6 * 3600 * 1000);
});
app.on('window-all-closed', () => app.quit());
