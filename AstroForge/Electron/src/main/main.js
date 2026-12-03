'use strict';
/* Lanceur Electron d'AstroForge
   - AstroForge.exe est le programme Electron (jamais remplacé par une mise à jour) ;
   - resources\app.asar contient ce lanceur ET le code Python d'AstroForge (dossier py/) ;
   - resources\python contient le Python embarqué et ses bibliothèques (numpy, Qt, astropy…).
   Au démarrage, le code Python est extrait (une fois par version) dans AstroForge_donnees\code\<version>,
   puis AstroForge est lancé avec le Python embarqué. La fenêtre du lanceur se masque dès que la fenêtre
   d'AstroForge est affichée ; elle revient pour les mises à jour (menu Aide › Mise à jour d'AstroForge…). */
const { app, BrowserWindow, ipcMain, net, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const maj = require('./updater');
const Code = require('./code');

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
const LANCEUR_DIR = path.join(DATA_DIR, 'lanceur');
fs.mkdirSync(LANCEUR_DIR, { recursive: true });
app.setPath('userData', path.join(LANCEUR_DIR, 'electron'));
const CONFIG_FILE = path.join(LANCEUR_DIR, 'config.json');
const LOG_FILE = path.join(LANCEUR_DIR, 'journal.log');
const SORTIE_FILE = path.join(LANCEUR_DIR, 'sortie_astroforge.log');
const MARQUEUR = path.join(LANCEUR_DIR, 'demarrage_ok.txt');
const MAJ_DIR = path.join(LANCEUR_DIR, 'maj');
const PY_SRC = path.join(__dirname, '..', '..', 'py');          // dans app.asar

let CONFIG = { majSource: 'github', majDossier: '', majAuto: true };
try { Object.assign(CONFIG, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch (e) { /* première ouverture */ }
function saveConfig() { const t = CONFIG_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(CONFIG, null, 2)); fs.renameSync(t, CONFIG_FILE); }

const LOG = [];
function log(msg) {
  const line = new Date().toLocaleString('fr-FR') + ' · ' + msg;
  LOG.push(line); if (LOG.length > 300) LOG.shift();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2 * 1048576) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    fs.appendFileSync(LOG_FILE, line + os.EOL);
  } catch (e) { /* journal non inscriptible */ }
  if (SELFTEST) console.log(line);
}

/* ---------- Python embarqué ---------- */
function pythonExe(console_ = false) {
  if (process.env.ASTROFORGE_PYTHON) return process.env.ASTROFORGE_PYTHON;     // développement / tests
  const dir = path.join(process.resourcesPath, 'python');
  if (IS_WIN) return path.join(dir, console_ ? 'python.exe' : 'pythonw.exe');
  return path.join(dir, 'bin', 'python3');
}
function runtimeId() {
  try { return fs.readFileSync(path.join(process.resourcesPath, 'python', 'RUNTIME_ID'), 'utf8').trim(); } catch (e) { return null; }
}

let codeDir = null;
function preparerCode() {
  if (codeDir) return codeDir;
  const r = Code.extraire(PY_SRC, path.join(DATA_DIR, 'code'), VERSION, log);
  codeDir = r.dir;
  ecrireCli();
  return codeDir;
}
/* astroforge-cli.cmd à côté du programme : ligne de commande d'AstroForge (python.exe console) */
function ecrireCli() {
  if (!IS_WIN || !app.isPackaged) return;
  const f = path.join(path.dirname(process.execPath), 'astroforge-cli.cmd');
  const txt = ['@echo off', 'rem Ligne de commande AstroForge (créée par AstroForge.exe ; ne pas modifier)',
    `set "ASTROFORGE_HOME=${DATA_DIR}"`,
    `"${pythonExe(true)}" -I -X utf8 "${path.join(codeDir, 'lancer.py')}" --cli %*`, ''].join('\r\n');
  try { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== txt) fs.writeFileSync(f, txt); } catch (e) { /* dossier protégé */ }
}

/* ---------- Processus AstroForge ---------- */
const enfants = new Map();     // pid -> { proc, pret }
let installationEnAttente = null;
function envPython(readyFile) {
  const env = Object.assign({}, process.env, {
    ASTROFORGE_HOME: DATA_DIR,
    ASTROFORGE_LAUNCHER: process.execPath,
    ASTROFORGE_LAUNCHER_VERSION: VERSION,
    ASTROFORGE_READY_FILE: readyFile
  });
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
function lancerAstroForge(args = []) {
  const dir = preparerCode();
  const py = pythonExe(false);
  if (!fs.existsSync(py)) throw new Error('Python embarqué introuvable : ' + py + ' (dossier resources\\python manquant : décompresser à nouveau le zip complet)');
  const ready = path.join(LANCEUR_DIR, `pret_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.txt`);
  const argv = ['-I', '-X', 'utf8', path.join(dir, 'lancer.py'), ...args];
  log(`Lancement d'AstroForge ${VERSION} : ${path.basename(py)} ${argv.slice(3).join(' ')}`);
  const proc = spawn(py, argv, { env: envPython(ready), cwd: os.homedir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const info = { proc, pret: false, ready, sortie: [] };
  const garder = (buf) => {
    const t = buf.toString('utf8');
    info.sortie.push(t); if (info.sortie.length > 200) info.sortie.shift();
    try { fs.appendFileSync(SORTIE_FILE, t); } catch (e) { /* ignoré */ }
  };
  proc.stdout.on('data', garder);
  proc.stderr.on('data', garder);
  proc.on('error', (e) => { log('Erreur au lancement de Python : ' + e.message); etat({ phase: 'erreur', message: e.message }); });
  const timer = setInterval(() => {
    if (!info.pret && fs.existsSync(ready)) {
      info.pret = true; clearInterval(timer);
      try { fs.unlinkSync(ready); } catch (e) { /* ignoré */ }
      log('Fenêtre AstroForge affichée.');
      marquerDemarrageReussi();
      etat({ phase: 'ouvert' });
      if (win && !win.isDestroyed() && !panneauDemande) win.hide();
    }
  }, 250);
  proc.on('exit', (code, signal) => {
    clearInterval(timer);
    enfants.delete(proc.pid);
    try { fs.unlinkSync(ready); } catch (e) { /* ignoré */ }
    log(`AstroForge terminé (code ${code}${signal ? ', ' + signal : ''}).`);
    if (!info.pret || (code && code !== 0)) {
      const fin = info.sortie.join('').split(/\r?\n/).filter(Boolean).slice(-25).join('\n');
      etat({ phase: 'erreur', message: `AstroForge s'est arrêté (code ${code}).`, details: fin });
      montrer();
      return;
    }
    if (!enfants.size) apresFermeture();
  });
  enfants.set(proc.pid, info);
  etat({ phase: 'demarrage' });
  return proc.pid;
}
function apresFermeture() {
  if (installationEnAttente) { const o = installationEnAttente; installationEnAttente = null; lancerScript(o); return; }
  if (!win || win.isDestroyed() || !win.isVisible()) app.quit();
  else etat({ phase: 'ferme' });
}
function marquerDemarrageReussi() {
  try { fs.writeFileSync(MARQUEUR, new Date().toISOString() + ' ' + VERSION); } catch (e) { /* ignoré */ }
}

/* ---------- Fenêtre du lanceur ---------- */
let win = null, panneauDemande = false, dernierEtat = { phase: 'demarrage' };
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }
function etat(e) { dernierEtat = Object.assign({ enCours: enfants.size }, e); send('etat', dernierEtat); }
function montrer(panneau) {
  if (!win || win.isDestroyed()) createWindow();
  if (panneau) { panneauDemande = true; send('panneau', panneau); }
  win.show(); if (win.isMinimized()) win.restore(); win.focus();
}
function createWindow() {
  win = new BrowserWindow({
    width: 640, height: 600, minWidth: 520, minHeight: 460, resizable: true, title: 'AstroForge',
    backgroundColor: '#0d1220', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false }
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    // fermer la fenêtre du lanceur ne ferme pas AstroForge
    if (enfants.size) { e.preventDefault(); panneauDemande = false; win.hide(); }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // fenêtre de démarrage visible tant qu'AstroForge n'a pas affiché la sienne
  win.once('ready-to-show', () => { if (dernierEtat.phase !== 'ouvert' || panneauDemande) win.show(); });
}

/* ---------- IPC ---------- */
function h(ch, fn) { ipcMain.handle(ch, async (e, ...a) => { try { return await fn(...a); } catch (err) { log('Erreur ' + ch + ' : ' + err.message); throw err; } }); }
h('app:info', () => ({ version: VERSION, electron: ELECTRON_V, runtime: runtimeId(), donnees: DATA_DIR, programme: path.dirname(process.execPath),
  plateforme: process.platform, etat: dernierEtat, config: CONFIG, journal: LOG.slice(-60), panneau: panneauDemande ? 'maj' : null }));
h('app:lancer', () => lancerAstroForge());
h('app:masquer', () => { panneauDemande = false; if (enfants.size) win.hide(); return true; });
h('app:quitter', () => { if (enfants.size) return { ok: false, msg: 'AstroForge est encore ouvert.' }; app.quit(); return { ok: true }; });
h('app:donnees', () => shell.openPath(DATA_DIR));
h('app:journal', () => shell.openPath(fs.existsSync(SORTIE_FILE) ? SORTIE_FILE : LOG_FILE));
h('app:raccourci', () => {
  if (!IS_WIN) return { ok: false, msg: 'Raccourci disponible sous Windows uniquement.' };
  const lnk = path.join(app.getPath('desktop'), 'AstroForge.lnk');
  const ok = shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create',
    { target: process.execPath, cwd: path.dirname(process.execPath), icon: process.execPath, iconIndex: 0, description: "AstroForge — traitement d'images astronomiques" });
  log(ok ? 'Raccourci créé sur le Bureau.' : 'Échec de la création du raccourci.');
  return { ok, msg: ok ? 'Raccourci « AstroForge » créé sur le Bureau.' : 'Impossible de créer le raccourci.' };
});
h('config:set', (c) => { Object.assign(CONFIG, c || {}); saveConfig(); return CONFIG; });

/* ---------- Mise à jour ---------- */
let majPrete = null, majDispo = null;
const majCache = {};
function majInfoBase() {
  const res = process.resourcesPath, bak = path.join(res, 'app.asar.bak');
  let bakVersion = null;
  try { if (fs.existsSync(bak)) bakVersion = maj.asarPackage(fs.readFileSync(bak)).version; } catch (e) { /* ignoré */ }
  return { actuelle: VERSION, electron: ELECTRON_V, runtime: runtimeId(), installable: app.isPackaged && IS_WIN,
    ecriture: app.isPackaged ? maj.canWrite(res) : false, dossierProgramme: path.dirname(process.execPath), precedente: bakVersion,
    prete: majPrete ? majPrete.version : null, ouverts: enfants.size, attente: !!installationEnAttente };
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
  const r = await maj.prepare(zip, { current: VERSION, electron: ELECTRON_V, runtime: runtimeId(), expectedSha: sha, outDir: MAJ_DIR });
  fs.promises.unlink(zip).catch(() => {});
  majPrete = r; log(`Mise à jour ${r.version} téléchargée et contrôlée${sha ? ' (SHA-256 vérifié)' : ''}.`);
  return Object.assign({ sha: !!sha }, r);
});
h('maj:fichier', async () => {
  const d = await dialog.showOpenDialog(win, { title: "Zip de mise à jour d'AstroForge", properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] });
  if (d.canceled) return null;
  const f = d.filePaths[0];
  let sha = null; try { const t = fs.readFileSync(f + '.sha256', 'utf8'); const m = /([0-9a-f]{64})/i.exec(t); sha = m ? m[1] : null; } catch (e) { /* pas d'empreinte */ }
  const r = await maj.prepare(f, { current: VERSION, electron: ELECTRON_V, runtime: runtimeId(), expectedSha: sha, outDir: MAJ_DIR });
  majPrete = r; log(`Mise à jour ${r.version} préparée depuis ${f}.`);
  return Object.assign({ sha: !!sha }, r);
});
function lancerScript(opts) {
  const base = majInfoBase();
  if (!base.installable) return { ok: false, msg: "Installation possible uniquement depuis l'application Windows (AstroForge.exe)." };
  if (!base.ecriture) return { ok: false, msg: `Le dossier du programme (${base.dossierProgramme}) n'est pas modifiable par cet utilisateur : copier app.asar à la main.` };
  const script = path.join(app.getPath('temp'), 'astroforge_maj_' + Date.now() + '.cmd');
  // 90 contrôles ≈ 3 min : le premier démarrage d'une version extrait et compile le code Python
  fs.writeFileSync(script, maj.installScript(Object.assign({ pid: process.pid, exe: process.execPath, resources: process.resourcesPath, marqueur: MARQUEUR, controles: 90 }, opts)));
  spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  setTimeout(() => app.quit(), 300);
  return { ok: true };
}
function installer(opts, forcer) {
  const base = majInfoBase();
  if (!base.installable) return { ok: false, msg: "Installation possible uniquement depuis l'application Windows (AstroForge.exe)." };
  if (!base.ecriture) return { ok: false, msg: `Le dossier du programme (${base.dossierProgramme}) n'est pas modifiable par cet utilisateur : copier app.asar à la main.` };
  if (enfants.size && !forcer) {
    installationEnAttente = opts;
    log("Installation en attente de la fermeture d'AstroForge.");
    return { ok: true, attente: true, msg: "L'installation se fera dès que vous aurez fermé AstroForge (enregistrez votre travail puis fermez sa fenêtre)." };
  }
  if (enfants.size && forcer) {
    installationEnAttente = opts;
    for (const { proc } of enfants.values()) { try { proc.kill(); } catch (e) { /* déjà terminé */ } }
    return { ok: true, attente: true, msg: 'Fermeture d\'AstroForge puis installation…' };
  }
  return lancerScript(opts);
}
h('maj:installer', (forcer) => {
  if (!majPrete || !fs.existsSync(majPrete.file)) return { ok: false, msg: "Aucune mise à jour prête : la télécharger ou choisir le zip d'abord." };
  log(`Installation de la version ${majPrete.version} (redémarrage).`);
  return installer({ newAsar: majPrete.file }, !!forcer);
});
h('maj:retour', (forcer) => {
  if (!fs.existsSync(path.join(process.resourcesPath, 'app.asar.bak'))) return { ok: false, msg: 'Aucune version précédente conservée.' };
  log('Retour à la version précédente (redémarrage).');
  return installer({ restore: true }, !!forcer);
});
h('maj:annuler', () => { installationEnAttente = null; return true; });
async function majAuto() {
  if (!CONFIG.majAuto) return;
  const r = await majCheck();
  if (r.nouvelle) { log(`Mise à jour disponible : version ${r.dispo.version}.`); send('maj-dispo', r); }
}

/* ---------- Auto-test (CI et dépannage) : AstroForge.exe --selftest ---------- */
async function selftest() {
  const sortie = path.join(LANCEUR_DIR, 'selftest.log');
  try {
    log(`Auto-test AstroForge ${VERSION} (Electron ${ELECTRON_V}, runtime ${runtimeId()})`);
    const dir = preparerCode();
    const py = pythonExe(true);
    if (!fs.existsSync(py)) throw new Error('Python embarqué introuvable : ' + py);
    const code = await new Promise((resolve) => {
      const p = spawn(py, ['-I', '-X', 'utf8', path.join(dir, 'lancer.py'), '--check'],
        { env: Object.assign(envPython(path.join(LANCEUR_DIR, 'pret_selftest.txt')), { QT_QPA_PLATFORM: 'offscreen' }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const out = fs.createWriteStream(sortie);
      p.stdout.pipe(out, { end: false }); p.stderr.pipe(out, { end: false });
      p.stdout.on('data', d => process.stdout.write(d)); p.stderr.on('data', d => process.stderr.write(d));
      p.on('exit', c => { out.end(); resolve(c == null ? 1 : c); });
      p.on('error', e => { log('Erreur : ' + e.message); resolve(1); });
    });
    log(`Auto-test terminé : code ${code}`);
    if (code === 0) marquerDemarrageReussi();
    app.exit(code);
  } catch (e) {
    log('Auto-test : ' + e.message);
    app.exit(1);
  }
}

/* ---------- Démarrage ---------- */
function fichiersArgs(argv) { return argv.filter(a => !a.startsWith('-') && fs.existsSync(a) && fs.statSync(a).isFile()); }
app.on('second-instance', (e, argv) => {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  if (args.includes('--maj')) { montrer('maj'); return; }
  if (args.includes('--lanceur')) { montrer(); return; }
  try { lancerAstroForge(fichiersArgs(args)); if (!enfants.size) montrer(); } catch (err) { etat({ phase: 'erreur', message: err.message }); montrer(); }
});
if (IS_WIN) app.setAppUserModelId('fr.astroforge.app');
app.commandLine.appendSwitch('lang', 'fr-FR');
app.whenReady().then(() => {
  log(`Démarrage du lanceur AstroForge ${VERSION} · Electron ${ELECTRON_V} · données : ${DATA_DIR}`);
  if (SELFTEST) { selftest(); return; }
  createWindow();
  if (ARGS.includes('--maj') || ARGS.includes('--lanceur')) { panneauDemande = ARGS.includes('--maj'); montrer(panneauDemande ? 'maj' : null); return; }
  setImmediate(() => {
    try { lancerAstroForge(fichiersArgs(ARGS)); } catch (err) { log(err.message); etat({ phase: 'erreur', message: err.message }); montrer(); }
  });
  setTimeout(majAuto, 20000); setInterval(majAuto, 6 * 3600 * 1000);
});
app.on('window-all-closed', () => { if (!enfants.size) app.quit(); });
