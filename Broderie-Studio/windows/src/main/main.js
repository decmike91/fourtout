'use strict';
/*
 * Broderie Studio — application de bureau Windows (portable, sans installateur), même principe que FreeCAD Lite et STL Studio :
 *  - le programme est l'electron.exe officiel non modifié (renommé Broderie_Studio.exe) ;
 *  - seul resources\app.asar change d'une version à l'autre (mise à jour intégrée par zip) ;
 *  - les données sont à côté du programme (Broderie_Studio_donnees) quand le dossier est modifiable.
 * L'interface (../web) est servie par le protocole interne broderie://app/.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, screen, protocol, net } = require('electron');
if (!app.requestSingleInstanceLock()) { app.exit(0); process.exit(0); }
const path = require('path'), fs = require('fs'), os = require('os'), { spawn } = require('child_process');
const maj = require('./updater');
const APP_ID = 'fr.fourtout.broderiestudio', UI = path.join(__dirname, '..', 'renderer'), ORIGINE = 'broderie://app', MAX = 120 * 1048576;
const OUVRABLES = /\.(brod|svg|dxf|png|jpe?g|webp|bmp)$/i, MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.dxf': 'text/plain' };
protocol.registerSchemesAsPrivileged([{ scheme: 'broderie', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/* ---------- Données : à côté du programme portable, sinon profil utilisateur ---------- */
function dossierDonnees() {
  if (process.env.BDS_DATA_DIR) return process.env.BDS_DATA_DIR;
  if (app.isPackaged) { const d = path.join(path.dirname(process.execPath), 'Broderie_Studio_donnees'); try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, '.ecriture'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return d; } catch (e) { /* dossier protégé */ } }
  return path.join(app.getPath('userData'), 'donnees');
}
const DATA = dossierDonnees(); fs.mkdirSync(DATA, { recursive: true }); app.setPath('userData', path.join(DATA, 'profil'));
const F = (n) => path.join(DATA, n), CONFIG = F('config.json'), LOG = F('journal.log'), MARQUEUR = F('demarrage_ok.txt'), RECUP = F('recuperation.brod'), MAJ_DIR = F('maj');
let C = { reglages: null, fenetre: null, dossiers: {} }; try { C = Object.assign(C, JSON.parse(fs.readFileSync(CONFIG, 'utf8'))); } catch (e) { /* première ouverture */ }
const ecrire = (f, t) => { fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); }, garder = () => ecrire(CONFIG, JSON.stringify(C, null, 2));
function log(m) { try { if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2 * 1048576) fs.renameSync(LOG, LOG + '.1'); fs.appendFileSync(LOG, new Date().toLocaleString('fr-FR') + ' · ' + m + os.EOL); } catch (e) { /* journal indisponible */ } }

let win = null, pret = false, fermer = false; let attente = null; const envoyer = (n, v) => { if (win && !win.isDestroyed()) win.webContents.send('evenement', n, v); };
function servir(req) {
  try { const u = new URL(req.url); if (u.host !== 'app' || req.method !== 'GET') return new Response(null, { status: 403 }); const f = path.normalize(path.join(UI, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname))); if (!f.startsWith(UI + path.sep)) return new Response(null, { status: 403 }); return new Response(fs.readFileSync(f), { headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' } }); } catch (e) { return new Response(null, { status: 404 }); }
}

/* ---------- Fenêtre ---------- */
function creer() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize, f = C.fenetre || {};
  win = new BrowserWindow({ width: f.width || Math.min(1440, width), height: f.height || Math.min(900, height), x: f.x, y: f.y, minWidth: 900, minHeight: 560, title: 'Broderie Studio', backgroundColor: '#1b2230', show: false, icon: path.join(UI, 'icone.png'), webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false } });
  Menu.setApplicationMenu(null); win.once('ready-to-show', () => { win.show(); if (f.maximized !== false && !process.env.BDS_DATA_DIR) win.maximize(); }); const w = win.webContents;
  w.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; }); w.on('will-navigate', (e) => e.preventDefault()); w.session.setPermissionRequestHandler((x, p, cb) => cb(false));
  w.on('before-input-event', (e, i) => { if (i.type !== 'keyDown') return; if (i.key === 'F12') w.toggleDevTools(); if (i.key === 'F11') win.setFullScreen(!win.isFullScreen()); });
  w.on('render-process-gone', (e, d) => { log('Affichage interrompu : ' + d.reason); if (d.reason !== 'clean-exit') { pret = false; w.reload(); } });
  win.on('close', (e) => {
    try { C.fenetre = Object.assign(win.getNormalBounds(), { maximized: win.isMaximized() }); garder(); } catch (x) { /* lecture seule */ }
    if (fermer || !pret) return; e.preventDefault(); envoyer('fermeture');
  }); win.on('unresponsive', () => { log('Interface sans réponse'); fermer = true; });
  win.loadURL(ORIGINE + '/index.html');
}
function lireFichier(p) { const s = fs.statSync(p); if (s.size > MAX) throw new Error('fichier trop volumineux (120 Mo au plus)'); log('Ouverture : ' + p); return { nom: path.basename(p), chemin: p, data: new Uint8Array(fs.readFileSync(p)) }; }
const dArgs = (a) => a.slice(1).find((x) => !x.startsWith('-') && OUVRABLES.test(x) && fs.existsSync(x));
function ouvrir(p) { if (!p) return; try { const f = lireFichier(path.resolve(p)); pret ? envoyer('ouvrir', f) : (attente = f); } catch (e) { log('Ouverture impossible : ' + p + ' : ' + e.message); } }

/* ---------- Mise à jour ---------- */
let majPrete = null; const relire = (...a) => net.fetch(...a);
function majBase() { const r = process.resourcesPath, bak = path.join(r, 'app.asar.bak'); let precedente = null; try { process.noAsar = true; if (fs.existsSync(bak)) precedente = maj.asarPackage(fs.readFileSync(bak)).version; } catch (e) { /* */ } finally { process.noAsar = false; } return { precedente, prete: majPrete && majPrete.version, installable: app.isPackaged && process.platform === 'win32', ecriture: app.isPackaged && maj.canWrite(r) }; }
const preparer = async (f, sha) => { process.noAsar = true; try { majPrete = await maj.prepare(f, { current: app.getVersion(), electron: process.versions.electron, expectedSha: sha, outDir: MAJ_DIR }); } finally { process.noAsar = false; } log('Mise à jour préparée : ' + majPrete.version); return { version: majPrete.version, plusRecente: majPrete.plusRecente, sha: !!sha }; };
function script(o) {
  const b = majBase(); if (!b.installable) return { ok: false, msg: 'Installation possible uniquement depuis Broderie_Studio.exe.' }; if (!b.ecriture) return { ok: false, msg: 'Le dossier du programme n’est pas modifiable par cet utilisateur.' };
  const f = path.join(app.getPath('temp'), 'broderie_studio_maj_' + Date.now() + '.cmd'); fs.writeFileSync(f, maj.installScript(Object.assign({ pid: process.pid, exe: process.execPath, resources: process.resourcesPath, marqueur: MARQUEUR }, o))); spawn('cmd.exe', ['/d', '/c', f], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); fermer = true; setTimeout(() => app.quit(), 300); return { ok: true };
}

/* ---------- Fonctions appelées par l'interface ---------- */
const propre = (n) => path.basename(String(n)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 150) || 'fichier', FILTRES = { brod: 'Projet Broderie Studio', dst: 'Fichier de broderie DST', exp: 'Fichier de broderie EXP', pes: 'Fichier de broderie PES', pdf: 'PDF' };
async function demanderChemin(nom, type) { const n = propre(nom), e = path.extname(n).slice(1), d = C.dossiers[type], base = d && fs.existsSync(d) ? d : app.getPath('documents'), r = await dialog.showSaveDialog(win, { title: 'Enregistrer', defaultPath: path.join(base, n), filters: [{ name: FILTRES[e] || e.toUpperCase(), extensions: [e] }] }); if (r.canceled || !r.filePath) return null; C.dossiers[type] = path.dirname(r.filePath); garder(); return r.filePath; }
const API = {
  infos: () => ({ version: app.getVersion(), electron: process.versions.electron }),
  pret: () => { pret = true; try { fs.writeFileSync(MARQUEUR, app.getVersion() + ' ' + new Date().toISOString()); } catch (e) { /* */ } if (attente) { const f = attente; attente = null; setTimeout(() => envoyer('ouvrir', f), 50); } return true; },
  journal: (m) => { log(String(m).slice(0, 5000)); return true; },
  lireReglages: () => C.reglages, garderReglages: (r) => { C.reglages = r; garder(); return true; },
  lireRecuperation: () => { try { return fs.readFileSync(RECUP, 'utf8'); } catch (e) { return null; } }, garderRecuperation: (t) => { ecrire(RECUP, String(t)); return true; },
  ouvrirDialogue: async (ext) => { const r = await dialog.showOpenDialog(win, { title: 'Ouvrir un dessin', defaultPath: C.dossiers.ouvrir, properties: ['openFile'], filters: [{ name: 'Dessins et projets', extensions: ext.map(String) }] }); if (r.canceled || !r.filePaths.length) return []; C.dossiers.ouvrir = path.dirname(r.filePaths[0]); garder(); return r.filePaths.filter((p) => OUVRABLES.test(p)).map(lireFichier); },
  enregistrer: async (nom, u8, type) => { const p = await demanderChemin(nom, String(type || 'projet')); if (!p) return null; fs.writeFileSync(p, Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)); if (type === 'projet') fs.rmSync(RECUP, { force: true }); log('Enregistré : ' + p); return { nom: path.basename(p), chemin: p }; },
  pdf: async (nom, html) => {
    const p = await demanderChemin(nom, 'pdf'); if (!p) return null; const t = path.join(app.getPath('temp'), `broderie_${Date.now()}.html`), w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    try { fs.writeFileSync(t, String(html)); await w.loadFile(t); fs.writeFileSync(p, await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })); } finally { w.destroy(); fs.rmSync(t, { force: true }); } log('PDF : ' + p); if (!process.env.BDS_DATA_DIR) shell.openPath(p); return { nom: path.basename(p) };
  },
  fermer: (ok) => { if (ok) { fermer = true; fs.rmSync(RECUP, { force: true }); setImmediate(() => win.close()); } return true; },
  dossierDonnees: () => { shell.openPath(DATA); return true; },
  raccourci: () => { if (process.platform !== 'win32') return { ok: false, msg: 'Disponible uniquement sous Windows.' }; const d = path.dirname(process.execPath), ico = path.join(d, 'Broderie_Studio.ico'), ok = shell.writeShortcutLink(path.join(app.getPath('desktop'), 'Broderie Studio.lnk'), 'create', { target: process.execPath, cwd: d, description: 'Broderie Studio', icon: fs.existsSync(ico) ? ico : process.execPath, iconIndex: 0, appUserModelId: APP_ID }); return { ok, msg: ok ? '' : 'Création du raccourci impossible' }; },
  majEtat: () => majBase(),
  majChercher: async () => { const i = await maj.checkGithub(relire); if (!i || maj.cmpVer(i.version, app.getVersion()) <= 0) return { plusRecente: false }; fs.mkdirSync(MAJ_DIR, { recursive: true }); const f = path.join(MAJ_DIR, i.nom); await maj.fetchTo(relire, i.url, f); const sha = await maj.shaOf(relire, i); if (!sha) throw new Error('empreinte de contrôle absente : mise à jour refusée'); return preparer(f, sha); },
  majFichier: async () => { const d = await dialog.showOpenDialog(win, { title: 'Zip de mise à jour Broderie Studio', properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] }); if (d.canceled) return null; const f = d.filePaths[0]; let sha = null; try { sha = (/([0-9a-f]{64})/i.exec(fs.readFileSync(f + '.sha256', 'utf8')) || [])[1] || null; } catch (e) { /* pas d'empreinte */ } return preparer(f, sha); },
  majInstaller: () => (majPrete && fs.existsSync(majPrete.file) ? script({ newAsar: majPrete.file }) : { ok: false, msg: 'Choisissez d’abord une mise à jour.' }),
  majRetour: () => (majBase().precedente ? script({ restore: true }) : { ok: false, msg: 'Aucune version précédente conservée.' }),
};
ipcMain.handle('api', async (e, m, args) => { try { if (!e.senderFrame || !e.senderFrame.url.startsWith(ORIGINE + '/')) throw new Error('appel refusé'); if (!Object.hasOwn(API, m)) throw new Error('fonction inconnue'); return await API[m](...args); } catch (x) { log(`Erreur ${m} : ${x.message}`); const t = x.message || 'Erreur'; return { __erreur: t[0].toUpperCase() + t.slice(1) }; } });

app.commandLine.appendSwitch('lang', 'fr-FR'); if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
app.on('second-instance', (e, a) => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } ouvrir(dArgs(a)); });
app.whenReady().then(() => { log(`Démarrage Broderie Studio ${app.getVersion()} · Electron ${process.versions.electron} · données : ${DATA}`); protocol.handle('broderie', servir); ouvrir(dArgs(process.argv)); creer(); });
app.on('window-all-closed', () => app.quit());
