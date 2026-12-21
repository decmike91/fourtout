'use strict';
/* AstroForge 3 — application Electron complète (aucun programme externe).
   - processus principal : fenêtre, menus, dialogues, mise à jour, décodage JPEG/BMP/WebP (nativeImage) ;
   - moteur de calcul : processus utilitaire Electron (src/engine/engine.js) qui garde les images en mémoire ;
   - interface : src/renderer (aucun accès direct au disque, tout passe par window.af). */
const { app, BrowserWindow, ipcMain, net, dialog, shell, Menu, nativeImage, utilityProcess, MessageChannelMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const maj = require('./updater');
const Video = require('./video');

const ARGS = process.argv.slice(app.isPackaged ? 1 : 2);
const SELFTEST = ARGS.includes('--selftest');
if (!SELFTEST && !app.requestSingleInstanceLock()) { app.exit(0); process.exit(0); }

const VERSION = app.getVersion();
const ELECTRON_V = process.versions.electron;
const IS_WIN = process.platform === 'win32';

/* ---------- Dossiers ---------- */
function pickDataDir() {
  if (process.env.ASTROFORGE_DATA_DIR) return process.env.ASTROFORGE_DATA_DIR;
  if (app.isPackaged) {
    const d = path.join(path.dirname(process.execPath), 'AstroForge_donnees');
    try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, '.ecriture'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return d; } catch (e) { /* dossier protégé */ }
  }
  return path.join(app.getPath('appData'), 'AstroForge_donnees');
}
const DATA_DIR = pickDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
app.setPath('userData', path.join(DATA_DIR, 'electron'));
const TMP_DIR = path.join(DATA_DIR, 'temp');
fs.mkdirSync(TMP_DIR, { recursive: true });
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const LOG_FILE = path.join(DATA_DIR, 'journal.log');
const MARQUEUR = path.join(DATA_DIR, 'demarrage_ok.txt');
const MAJ_DIR = path.join(DATA_DIR, 'maj');
const CAT_DIR = path.join(DATA_DIR, 'catalogues');

const DEFAULT_CONFIG = {
  lang: 'fr', majSource: 'github', majDossier: '', majAuto: true,
  profiles: [{ name: 'Par défaut', focal: 0, pixel: 0, observer: 'Obs' }], profile: 0,
  lastDir: '', recent: [], catalog: '', gpu: 'auto'
};
let CONFIG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
try { Object.assign(CONFIG, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch (e) { /* première ouverture */ }
function saveConfig() { try { const t = CONFIG_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(CONFIG, null, 2)); fs.renameSync(t, CONFIG_FILE); } catch (e) { log('config non enregistrée : ' + e.message); } }

const LOG = [];
function log(msg) {
  const line = new Date().toLocaleString('fr-FR') + ' · ' + msg;
  LOG.push(line); if (LOG.length > 500) LOG.shift();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2 * 1048576) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    fs.appendFileSync(LOG_FILE, line + os.EOL);
  } catch (e) { /* journal non inscriptible */ }
  if (SELFTEST || !app.isPackaged) console.log(line);
}

/* ---------- Moteur de calcul ---------- */
let engine = null, engineReady = null, nextId = 1;
const calls = new Map();
function startEngine() {
  const script = path.join(__dirname, '..', 'engine', 'engine.js');
  engine = utilityProcess.fork(script, [], { serviceName: 'AstroForge — moteur de calcul', stdio: 'pipe', env: Object.assign({}, process.env, { ASTROFORGE_TMP: TMP_DIR, ASTROFORGE_DATA: DATA_DIR }) });
  engine.stdout && engine.stdout.on('data', d => log('[moteur] ' + d.toString().trim()));
  engine.stderr && engine.stderr.on('data', d => log('[moteur] ' + d.toString().trim()));
  engine.on('message', onEngineMessage);
  engine.on('exit', (code) => {
    log('Moteur de calcul arrêté (code ' + code + ')');
    for (const [, c] of calls) c.reject(new Error('le moteur de calcul s\'est arrêté (mémoire insuffisante ?) — les images ouvertes sont perdues'));
    calls.clear();
    engine = null;
    send('engine-event', { type: 'crash', code });
  });
  engineReady = callEngine('ping', {});
  // la carte graphique est préparée après l'affichage de la fenêtre principale (ou tout de suite pour l'auto-test)
  const go = () => { if (CONFIG.gpu !== 'off') connectGpu().catch(e => log('Carte graphique : ' + e.message)); };
  if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', go); else if (win || SELFTEST) go(); else gpuPending = go;
}

/* ---------- Carte graphique : fenêtre cachée WebGPU reliée au moteur par un port direct ---------- */
let gpuPending = null;
let gpuWin = null, gpuStatus = { ok: false, reason: CONFIG.gpu === 'off' ? 'désactivée dans la configuration' : 'initialisation…' };
ipcMain.on('gpu:status', (e, st) => { gpuStatus = st; send('gpu-status', st); });
async function connectGpu() {
  if (!gpuWin || gpuWin.isDestroyed()) {
    gpuWin = new BrowserWindow({ show: false, width: 200, height: 200,
      webPreferences: { preload: path.join(__dirname, '..', 'gpu', 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    gpuWin.on('closed', () => { gpuWin = null; });
    await gpuWin.loadFile(path.join(__dirname, '..', 'gpu', 'gpu.html'));
  }
  if (!engine) return;
  const { port1, port2 } = new MessageChannelMain();
  engine.postMessage({ type: 'gpu-port' }, [port1]);
  gpuWin.webContents.postMessage('gpu:port', { allowSoftware: !!process.env.ASTROFORGE_GPU_SOFT || CONFIG.gpu === 'logiciel' }, [port2]);
}
function callEngine(cmd, args, transfer) {
  if (!engine) startEngine();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    calls.set(id, { resolve, reject });
    engine.postMessage({ id, cmd, args }, transfer);
  });
}
async function onEngineMessage(m) {
  if (m && m.id != null && calls.has(m.id)) {
    const c = calls.get(m.id); calls.delete(m.id);
    if (m.ok) c.resolve(m.result); else c.reject(new Error(m.error));
    return;
  }
  if (m && m.type === 'request') {
    try { engine.postMessage({ type: 'response', rid: m.rid, result: await external(m.kind, m.payload) }); }
    catch (e) { engine && engine.postMessage({ type: 'response', rid: m.rid, error: e.message }); }
    return;
  }
  if (m && m.type === 'log') log(m.text);
  send('engine-event', m);
}
/* décodage / encodage par Electron (JPEG, BMP, WebP, GIF) — échange en BGRA */
let videoCancel = false;
async function external(kind, p) {
  if (kind === 'fetchText') {
    const r = await net.fetch(p.url, { headers: { 'User-Agent': 'AstroForge' } });
    if (!r.ok) throw new Error(`HTTP ${r.status} (${p.url.replace(/^https:\/\/([^/]+).*/, '$1')})`);
    return await r.text();
  }
  if (kind === 'video') {
    videoCancel = false;
    return Video.convertToSer(p.path, p.out, { log, isCancelled: () => videoCancel,
      onProgress: (d, t) => send('engine-event', { type: 'progress', job: 'video', d, t, label: 'Décodage vidéo' }) });
  }
  if (kind === 'decode') {
    const img = nativeImage.createFromPath(p.path);
    if (img.isEmpty()) throw new Error('image illisible : ' + path.basename(p.path));
    const { width, height } = img.getSize();
    return { rgba: new Uint8Array(img.toBitmap()), w: width, h: height };
  }
  if (kind === 'encode') {
    const src = p.rgba, bgra = Buffer.alloc(src.length);
    for (let i = 0; i < src.length; i += 4) { bgra[i] = src[i + 2]; bgra[i + 1] = src[i + 1]; bgra[i + 2] = src[i]; bgra[i + 3] = src[i + 3]; }
    const img = nativeImage.createFromBitmap(bgra, { width: p.w, height: p.h });
    return new Uint8Array(p.fmt === 'png' ? img.toPNG() : img.toJPEG(95));
  }
  throw new Error('requête inconnue : ' + kind);
}

/* ---------- Fenêtre ---------- */
let win = null;
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }
function createWindow(show = true) {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1000, minHeight: 640, title: 'AstroForge ' + VERSION,
    backgroundColor: '#0b0f1a', show: false, autoHideMenuBar: false,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false }
  });
  buildMenu();
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (e, d) => log('Interface arrêtée : ' + d.reason));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (show) win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.on('closed', () => { win = null; if (!SELFTEST) app.quit(); });
}
function menuSend(action) { return () => send('menu', action); }
function buildMenu() {
  const fr = CONFIG.lang !== 'en';
  const T = (a, b) => fr ? a : b;
  const tpl = [
    { label: T('&Fichier', '&File'), submenu: [
      { label: T('Ouvrir…', 'Open…'), accelerator: 'CmdOrCtrl+O', click: menuSend('open') },
      { label: T('Enregistrer sous…', 'Save as…'), accelerator: 'CmdOrCtrl+S', click: menuSend('save') },
      { label: T("Fermer l'image", 'Close image'), accelerator: 'CmdOrCtrl+W', click: menuSend('close') },
      { type: 'separator' },
      { label: T('Dossier des données', 'Data folder'), click: () => shell.openPath(DATA_DIR) },
      { type: 'separator' },
      { label: T('Quitter', 'Quit'), role: 'quit' }] },
    { label: T('&Édition', '&Edit'), submenu: [
      { label: T('Annuler', 'Undo'), accelerator: 'CmdOrCtrl+Z', click: menuSend('undo') },
      { label: T('Rétablir', 'Redo'), accelerator: 'CmdOrCtrl+Y', click: menuSend('redo') },
      { type: 'separator' }, { role: 'copy', label: T('Copier', 'Copy') }, { role: 'paste', label: T('Coller', 'Paste') }] },
    { label: T('&Affichage', '&View'), submenu: [
      { label: T('Ajuster à la fenêtre', 'Fit to window'), accelerator: 'CmdOrCtrl+0', click: menuSend('fit') },
      { label: '100 %', accelerator: 'CmdOrCtrl+1', click: menuSend('zoom100') },
      { label: T('Zoom +', 'Zoom in'), accelerator: 'CmdOrCtrl+=', click: menuSend('zoomIn') },
      { label: T('Zoom −', 'Zoom out'), accelerator: 'CmdOrCtrl+-', click: menuSend('zoomOut') },
      { label: T('Étirement automatique (affichage)', 'Auto stretch (display)'), accelerator: 'CmdOrCtrl+A', click: menuSend('stf') },
      { type: 'separator' }, { role: 'togglefullscreen', label: T('Plein écran', 'Full screen') },
      { role: 'toggleDevTools', label: T('Outils de développement', 'Developer tools') }] },
    { label: T('&Aide', '&Help'), submenu: [
      { label: T('Aide', 'Help'), accelerator: 'F1', click: menuSend('help') },
      { label: T("Mise à jour d'AstroForge…", 'Update AstroForge…'), click: menuSend('update') },
      { label: T('Journal', 'Log'), click: () => shell.openPath(LOG_FILE) },
      { label: T('À propos', 'About'), click: () => dialog.showMessageBox(win, { type: 'info', title: 'AstroForge', message: `AstroForge ${VERSION}`,
        detail: `Traitement d'images astronomiques.\nElectron ${ELECTRON_V} · Node ${process.versions.node}\nDonnées : ${DATA_DIR}\n© 2026 decmike91 — licence MIT\nCatalogue OpenNGC (CC-BY-SA 4.0).` }) }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

/* ---------- IPC ---------- */
function h(ch, fn) { ipcMain.handle(ch, async (e, ...a) => { try { return await fn(...a); } catch (err) { log('Erreur ' + ch + ' : ' + err.message); throw err; } }); }
h('engine', (cmd, args) => { if (cmd === 'cancel') videoCancel = true; return callEngine(cmd, args); });
h('gpu:status', () => Object.assign({ setting: CONFIG.gpu }, gpuStatus));
h('gpu:set', async (v) => { CONFIG.gpu = v; saveConfig(); if (v === 'off') { await callEngine('gpuEnable', { enabled: false }); gpuStatus = { ok: false, reason: 'désactivée dans la configuration' }; } else { await callEngine('gpuEnable', { enabled: true }); await connectGpu(); } return true; });
/* raccourci sur le Bureau : le programme est l'electron.exe officiel non modifié (sans icône propre, pour garder la
   même empreinte et donc la réputation antivirus — Norton « Unproven.Insight ») ; l'icône vient de AstroForge.ico */
h('app:shortcut', () => {
  if (!IS_WIN) return { ok: false, msg: 'Disponible uniquement sous Windows.' };
  const lnk = path.join(app.getPath('desktop'), 'AstroForge.lnk');
  const ico = path.join(path.dirname(process.execPath), 'AstroForge.ico');
  const ok = shell.writeShortcutLink(lnk, 'create', { target: process.execPath, cwd: path.dirname(process.execPath), description: 'AstroForge', icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0, appUserModelId: 'fr.astroforge.app' });
  log(ok ? 'Raccourci créé : ' + lnk : 'Création du raccourci impossible.');
  return { ok, path: lnk };
});
h('app:info', () => ({ version: VERSION, electron: ELECTRON_V, data: DATA_DIR, program: path.dirname(process.execPath), platform: process.platform,
  config: CONFIG, log: LOG.slice(-80), cpus: os.cpus().length, mem: os.totalmem(), tmp: TMP_DIR, catDir: CAT_DIR, home: os.homedir() }));
h('config:set', (c) => { Object.assign(CONFIG, c || {}); saveConfig(); if (c && c.lang) buildMenu(); return CONFIG; });
const RAW_EXT = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2', 'rwl', 'pef', 'srw', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'mef', 'mos', 'iiq', 'x3f', 'raw'];
const IMG_FILTERS = [{ name: 'Images', extensions: ['fits', 'fit', 'fts', 'xisf', 'tif', 'tiff', 'png', 'jpg', 'jpeg', 'bmp', 'webp', ...RAW_EXT] }, { name: 'RAW (appareils photo)', extensions: RAW_EXT }, { name: 'Tous', extensions: ['*'] }];
function rememberDir(p) { if (p) { CONFIG.lastDir = path.dirname(p); saveConfig(); } }
h('dlg:open', async (o = {}) => {
  const filters = o.kind === 'video' ? [{ name: 'Vidéos (SER, AVI, MP4, MOV) ou images', extensions: ['ser', 'avi', 'mp4', 'mov', 'm4v', 'fits', 'fit', 'tif', 'tiff', 'png', 'jpg', ...RAW_EXT] }, { name: 'Tous', extensions: ['*'] }]
    : o.kind === 'csv' ? [{ name: 'CSV', extensions: ['csv', 'txt', 'tsv'] }]
    : o.kind === 'zip' ? [{ name: 'Zip', extensions: ['zip'] }]
    : o.kind === 'js' ? [{ name: 'Script JavaScript', extensions: ['js'] }]
    : o.kind === 'session' ? [{ name: 'Session AstroForge', extensions: ['afsession'] }]
    : o.kind === 'srs' ? [{ name: 'Rapport NOAA (SRS)', extensions: ['txt'] }] : IMG_FILTERS;
  const d = await dialog.showOpenDialog(win, { title: o.title || 'Ouvrir', defaultPath: CONFIG.lastDir || undefined, filters,
    properties: o.folder ? ['openDirectory'] : (o.multi ? ['openFile', 'multiSelections'] : ['openFile']) });
  if (d.canceled || !d.filePaths.length) return null;
  rememberDir(o.folder ? path.join(d.filePaths[0], 'x') : d.filePaths[0]);
  return d.filePaths;
});
h('dlg:save', async (o = {}) => {
  const d = await dialog.showSaveDialog(win, { title: o.title || 'Enregistrer', defaultPath: path.join(CONFIG.lastDir || os.homedir(), o.name || 'image.fits'),
    filters: o.filters || [{ name: 'FITS', extensions: ['fits'] }, { name: 'XISF', extensions: ['xisf'] }, { name: 'TIFF', extensions: ['tif'] }, { name: 'PNG', extensions: ['png'] }, { name: 'JPEG', extensions: ['jpg'] }] });
  if (d.canceled || !d.filePath) return null;
  rememberDir(d.filePath);
  return d.filePath;
});
h('fs:readText', (p) => fs.readFileSync(p, 'utf8'));
h('fs:writeText', (p, t) => { fs.writeFileSync(p, t); return true; });
h('fs:writeBytes', (p, b) => { fs.writeFileSync(p, Buffer.from(b)); return true; });
h('fs:exists', (p) => fs.existsSync(p));
h('shell:open', (p) => shell.openPath(p));
/* aide Windows : le .chm est copié hors de l'archive app.asar (hh.exe ne lit pas dans l'archive, et une copie locale
   n'est pas bloquée comme un fichier téléchargé), puis ouvert */
h('aide:chm', async () => {
  const src = path.join(__dirname, '..', '..', 'docs', 'AstroForge.chm');
  if (!fs.existsSync(src)) throw new Error('aide Windows (.chm) absente de cette installation');
  const dir = path.join(DATA_DIR, 'aide'), dst = path.join(dir, 'AstroForge.chm');
  fs.mkdirSync(dir, { recursive: true });
  const data = fs.readFileSync(src);
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== data.length) fs.writeFileSync(dst, data);
  const err = await shell.openPath(dst);
  if (err) throw new Error(err);
  return dst;
});
h('shell:show', (p) => { shell.showItemInFolder(p); return true; });
h('shell:url', (u) => { if (/^https:\/\//.test(u)) shell.openExternal(u); return true; });
h('app:ready', () => { if (SELFTEST && uiReadyResolve) uiReadyResolve(); return true; });
h('app:pending', () => { const p = pendingFiles; pendingFiles = []; return p; });

/* catalogue Gaia DR3 autour d'un centre (service TAP de l'ESA), mis en cache dans AstroForge_donnees\catalogues */
h('gaia:fetch', async ({ ra, dec, radius, maxMag = 15, limit = 3000 }) => {
  fs.mkdirSync(CAT_DIR, { recursive: true });
  const name = `gaia_${ra.toFixed(2)}_${dec.toFixed(2)}_${radius.toFixed(2)}_${maxMag}.csv`, file = path.join(CAT_DIR, name);
  if (fs.existsSync(file)) return { path: file, cached: true };
  const adql = `SELECT TOP ${limit | 0} ra, dec, phot_g_mean_mag FROM gaiadr3.gaia_source WHERE 1=CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', ${ra}, ${dec}, ${radius})) AND phot_g_mean_mag < ${maxMag} ORDER BY phot_g_mean_mag`;
  const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: adql }).toString();
  const r = await net.fetch('https://gea.esac.esa.int/tap-server/tap/sync', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (!r.ok) throw new Error('service Gaia : HTTP ' + r.status);
  const txt = await r.text();
  if (!/^\s*"?ra"?,/i.test(txt)) throw new Error('réponse Gaia inattendue');
  fs.writeFileSync(file, txt);
  log(`Catalogue Gaia téléchargé : ${txt.split('\n').length - 2} étoiles (${name})`);
  return { path: file, cached: false };
});

/* ---------- Mise à jour ---------- */
let majPrete = null, majDispo = null;
const majCache = {};
function majInfoBase() {
  const res = process.resourcesPath, bak = path.join(res, 'app.asar.bak');
  let bakVersion = null;
  try { if (fs.existsSync(bak)) bakVersion = maj.asarPackage(fs.readFileSync(bak)).version; } catch (e) { /* ignoré */ }
  return { actuelle: VERSION, electron: ELECTRON_V, installable: app.isPackaged && IS_WIN,
    ecriture: app.isPackaged ? maj.canWrite(res) : false, dossierProgramme: path.dirname(process.execPath), precedente: bakVersion,
    prete: majPrete ? majPrete.version : null, source: CONFIG.majSource, dossier: CONFIG.majDossier, auto: CONFIG.majAuto };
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
    return Object.assign(base, { dispo, nouvelle: !!dispo && maj.cmpVer(dispo.version, base.actuelle) > 0 });
  } catch (e) { return Object.assign(base, { erreur: e.message }); }
}
h('maj:etat', () => majInfoBase());
h('maj:check', () => majCheck());
h('maj:telecharger', async () => {
  const info = majDispo;
  if (!info) throw new Error("rechercher d'abord une mise à jour");
  await fs.promises.mkdir(MAJ_DIR, { recursive: true });
  const zip = path.join(MAJ_DIR, path.basename(info.nom));
  if (info.source === 'github') await maj.fetchTo(net.fetch, info.url, zip, (d, t) => send('maj-progress', { d, t }));
  else { send('maj-progress', { d: 0, t: info.taille }); await fs.promises.copyFile(info.chemin, zip); send('maj-progress', { d: info.taille, t: info.taille }); }
  const sha = await maj.shaOf(net.fetch, info);
  const r = await maj.prepare(zip, { current: VERSION, electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR });
  fs.promises.unlink(zip).catch(() => {});
  majPrete = r; log(`Mise à jour ${r.version} téléchargée et contrôlée${sha ? ' (SHA-256 vérifié)' : ''}.`);
  return Object.assign({ sha: !!sha }, r);
});
h('maj:fichier', async (f) => {
  let sha = null; try { const t = fs.readFileSync(f + '.sha256', 'utf8'); const m = /([0-9a-f]{64})/i.exec(t); sha = m ? m[1] : null; } catch (e) { /* pas d'empreinte */ }
  const r = await maj.prepare(f, { current: VERSION, electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR });
  majPrete = r; log(`Mise à jour ${r.version} préparée depuis ${f}.`);
  return Object.assign({ sha: !!sha }, r);
});
function lancerScript(opts) {
  const base = majInfoBase();
  if (!base.installable) return { ok: false, msg: "Installation possible uniquement depuis l'application Windows (AstroForge.exe)." };
  if (!base.ecriture) return { ok: false, msg: `Le dossier du programme (${base.dossierProgramme}) n'est pas modifiable par cet utilisateur : copier app.asar à la main.` };
  const script = path.join(app.getPath('temp'), 'astroforge_maj_' + Date.now() + '.cmd');
  fs.writeFileSync(script, maj.installScript(Object.assign({ pid: process.pid, exe: process.execPath, resources: process.resourcesPath, marqueur: MARQUEUR, controles: 45 }, opts)));
  spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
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
  if (!CONFIG.majAuto) return;
  const r = await majCheck();
  if (r.nouvelle) { log(`Mise à jour disponible : version ${r.dispo.version}.`); send('maj-dispo', r); }
}
function marquerDemarrageReussi() { try { fs.writeFileSync(MARQUEUR, new Date().toISOString() + ' ' + VERSION); } catch (e) { /* ignoré */ } }

function waitGpu(ms) {
  return new Promise((res) => { const t0 = Date.now(); const tick = () => { if (gpuStatus.ok || (gpuStatus.reason && !/initialisation/.test(gpuStatus.reason)) || Date.now() - t0 > ms) res(gpuStatus); else setTimeout(tick, 200); }; tick(); });
}
/* ---------- Auto-test : AstroForge.exe --selftest (moteur, formats, JPEG via Electron, démarrage de l'interface) ---------- */
let uiReadyResolve = null;
async function selftest() {
  const timeout = setTimeout(() => { log('Auto-test : délai dépassé'); app.exit(2); }, 300000);
  try {
    log(`Auto-test AstroForge ${VERSION} (Electron ${ELECTRON_V}, ${process.platform})`);
    startEngine();
    await engineReady;
    const r = await callEngine('selftest', {});
    if (!r.ok) throw new Error(r.failed + ' contrôle(s) en échec');
    try { const pv = await Video.probe(); log('Décodeur vidéo d\'Electron : ' + Object.entries(pv).map(([k, v]) => `${k} ${v ? 'oui' : 'non'}`).join(', ')); if (!pv['H.264']) throw new Error('décodeur H.264 indisponible'); }
    catch (e) { throw new Error('vidéo : ' + e.message); }
    const sample = path.join(TMP_DIR, 'selftest_video.mp4');
    if (process.env.ASTROFORGE_TEST_MP4 && fs.existsSync(process.env.ASTROFORGE_TEST_MP4)) {
      const rv = await Video.convertToSer(process.env.ASTROFORGE_TEST_MP4, path.join(TMP_DIR, 'selftest_video.ser'), { log });
      log(`✓ MP4 décodé : ${rv.frames} images`);
    }
    void sample;
    const g = await waitGpu(15000);
    log('Carte graphique : ' + (g.ok ? `${g.description || g.architecture || g.vendor}${g.software ? ' (logiciel)' : ''}` : 'non utilisée — ' + g.reason));
    if (g.ok) {
      const t = await callEngine('selftestGpu', {});
      if (!t.ok) throw new Error('carte graphique : résultats différents du processeur');
    }
    const uiReady = new Promise(res => { uiReadyResolve = res; });
    createWindow(false);
    await Promise.race([uiReady, new Promise((_, rej) => setTimeout(() => rej(new Error("l'interface ne s'est pas initialisée")), 60000))]);
    log('Interface initialisée.');
    log('Auto-test réussi.');
    marquerDemarrageReussi();
    clearTimeout(timeout);
    app.exit(0);
  } catch (e) {
    log('Auto-test : ÉCHEC — ' + e.message);
    app.exit(1);
  }
}

/* ---------- Démarrage ---------- */
let pendingFiles = [];
function fichiersArgs(argv) { return argv.filter(a => !a.startsWith('-') && fs.existsSync(a) && fs.statSync(a).isFile()); }
app.on('second-instance', (e, argv) => {
  const files = fichiersArgs(argv.slice(app.isPackaged ? 1 : 2));
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (files.length) send('open-files', files); }
});
if (IS_WIN) app.setAppUserModelId('fr.astroforge.app');
app.commandLine.appendSwitch('lang', 'fr-FR');
// tests sans carte graphique : autoriser le rendu WebGPU logiciel (SwiftShader)
if (process.env.ASTROFORGE_GPU_SOFT) app.commandLine.appendSwitch('enable-unsafe-webgpu');
if (process.platform === 'linux' && CONFIG.gpu !== 'off') app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.whenReady().then(() => {
  log(`Démarrage d'AstroForge ${VERSION} · Electron ${ELECTRON_V} · données : ${DATA_DIR}`);
  // nettoyage des fichiers temporaires d'une session précédente
  try { for (const n of fs.readdirSync(TMP_DIR)) fs.rmSync(path.join(TMP_DIR, n), { recursive: true, force: true }); } catch (e) { /* ignoré */ }
  if (SELFTEST) { selftest(); return; }
  pendingFiles = fichiersArgs(ARGS);
  createWindow();
  startEngine();
  win.webContents.once('did-finish-load', () => { marquerDemarrageReussi(); if (gpuPending) { const g = gpuPending; gpuPending = null; g(); } });
  setTimeout(majAuto, 20000); setInterval(majAuto, 6 * 3600 * 1000);
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { try { Video.closeDecoder(); if (gpuWin && !gpuWin.isDestroyed()) gpuWin.destroy(); } catch (e) { /* ignoré */ } });
app.on('will-quit', () => { try { engine && engine.kill(); } catch (e) { /* ignoré */ } });
