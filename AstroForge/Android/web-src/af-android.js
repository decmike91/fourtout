/* Pont « window.af » de la version Android : remplace le preload d'Electron.
   - moteur de calcul : Web Worker (engine.worker.js) ;
   - ouverture : sélecteur de fichiers Android (les fichiers sont lus à la demande, sans copie) ;
   - enregistrement : dossier Documents/AstroForge de l'appareil, puis partage possible ;
   - réglages : stockage local de l'application. */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';

const VERSION = '__VERSION__';
const NATIVE = Capacitor.isNativePlatform();
const REPO = 'decmike91/fourtout';
const listeners = {};
const emit = (ch, p) => (listeners[ch] || []).forEach(f => { try { f(p); } catch (e) { console.error(e); } });
const LOG = [];
const log = (t) => { LOG.push(new Date().toLocaleString('fr-FR') + ' · ' + t); if (LOG.length > 300) LOG.shift(); console.log('[AstroForge] ' + t); };

/* ---------- réglages ---------- */
const DEFAULT_CONFIG = { lang: 'fr', profiles: [{ name: 'Par défaut', focal: 0, pixel: 0, observer: 'Obs' }], profile: 0, catalog: '', gpu: 'auto', majAuto: true };
let CONFIG = Object.assign({}, DEFAULT_CONFIG);
try { Object.assign(CONFIG, JSON.parse(localStorage.getItem('astroforge.config') || '{}')); } catch (e) { /* première ouverture */ }
const saveConfig = () => { try { localStorage.setItem('astroforge.config', JSON.stringify(CONFIG)); } catch (e) { /* stockage plein */ } };

/* ---------- moteur ---------- */
const worker = new Worker('engine.worker.js');
let nextId = 1; const calls = new Map();
let bootResolve; const booted = new Promise(r => { bootResolve = r; });
worker.onmessage = (e) => {
  const m = e.data;
  if (m && m.type === 'boot') { bootResolve(); return; }
  if (m && m.id != null && calls.has(m.id)) { const c = calls.get(m.id); calls.delete(m.id); m.ok ? c.resolve(m.result) : c.reject(new Error(m.error)); return; }
  if (m && m.type === 'net') {   // téléchargement demandé par le moteur (rapports NOAA)
    const get = NATIVE ? CapacitorHttp.get({ url: m.url, responseType: 'text' }).then(r => { if (r.status !== 200) throw new Error('HTTP ' + r.status); return String(r.data); })
      : fetch(m.url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
    get.then(text => worker.postMessage({ type: 'netResult', nid: m.nid, text }), e => worker.postMessage({ type: 'netResult', nid: m.nid, error: e.message }));
    return;
  }
  if (m && m.type === 'log') log(m.text);
  emit('engine-event', m);
};
worker.onerror = (e) => { log('Moteur : ' + (e.message || 'erreur')); emit('engine-event', { type: 'crash' }); };
function send(msg, transfer) { const id = nextId++; return new Promise((resolve, reject) => { calls.set(id, { resolve, reject }); worker.postMessage(Object.assign({ id }, msg), transfer || []); }); }

/* ---------- fichiers ---------- */
function pick({ multi = true, accept = '*/*' } = {}) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = !!multi; inp.accept = accept; inp.style.display = 'none';
    let done = false;
    inp.onchange = () => { done = true; resolve([...inp.files]); inp.remove(); };
    // annulation : le focus revient sans sélection
    window.addEventListener('focus', () => setTimeout(() => { if (!done) { resolve([]); inp.remove(); } }, 1500), { once: true });
    document.body.append(inp); inp.click();
  });
}
const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
/* copie d'un fichier produit par le moteur vers Documents/AstroForge (ou téléchargement dans un navigateur) */
async function exportFile(p, { share = false } = {}) {
  const bytes = await send({ type: 'export', path: p });
  const name = p.split('/').pop();
  if (!NATIVE) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes])); a.download = name; document.body.append(a); a.click(); a.remove();
    return { uri: name };
  }
  const target = 'AstroForge/' + name;
  const CH = 3 * 1024 * 1024;     // écriture par morceaux (base64) pour les gros fichiers
  for (let o = 0; o < bytes.length || o === 0; o += CH) {
    const chunk = toB64(bytes.subarray(o, o + CH));
    if (o === 0) await Filesystem.writeFile({ path: target, data: chunk, directory: Directory.Documents, recursive: true });
    else await Filesystem.appendFile({ path: target, data: chunk, directory: Directory.Documents });
    if (o + CH >= bytes.length) break;
  }
  const { uri } = await Filesystem.getUri({ path: target, directory: Directory.Documents });
  log(`Enregistré dans Documents/AstroForge : ${name}`);
  if (share) await Share.share({ title: name, url: uri }).catch(() => {});
  return { uri };
}
let lastExport = null;

/* ---------- mises à jour (APK sur GitHub) ---------- */
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
async function checkRelease() {
  const url = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
  const r = NATIVE ? await CapacitorHttp.get({ url, headers: { Accept: 'application/vnd.github+json' } }) : await fetch(url).then(async x => ({ status: x.status, data: await x.json() }));
  if (r.status !== 200) throw new Error('GitHub : HTTP ' + r.status);
  for (const rel of r.data) {
    const m = /^astroforge-android-v(\d+\.\d+\.\d+)$/.exec(rel.tag_name || '');
    if (!m || rel.draft || rel.prerelease) continue;
    const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
    if (apk) return { version: m[1], url: apk.browser_download_url, page: rel.html_url, size: apk.size };
  }
  return null;
}

/* ---------- API window.af (mêmes noms que la version Windows) ---------- */
window.af = {
  platform: 'android',
  engine: (cmd, args) => booted.then(() => send({ cmd, args })),
  info: async () => ({ version: VERSION, electron: 'WebView ' + ((navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || ''), data: 'Documents/AstroForge', program: '', platform: 'android',
    config: CONFIG, log: LOG.slice(-80), cpus: navigator.hardwareConcurrency || 4, mem: (navigator.deviceMemory || 4) * 1073741824, tmp: '', catDir: '/catalogues', home: '' }),
  setConfig: async (c) => { Object.assign(CONFIG, c || {}); saveConfig(); return CONFIG; },
  ready: async () => { log(`AstroForge ${VERSION} prêt (Android)`); checkLaunch(); return true; },
  pending: async () => [],
  open: async (o = {}) => {
    const accept = o.kind === 'csv' ? '.csv,.txt,text/*' : o.kind === 'js' ? '.js,text/*' : o.kind === 'zip' ? '.zip' : o.kind === 'srs' ? '.txt,text/*' : '*/*';
    const files = await pick({ multi: o.multi || o.folder, accept });
    if (!files.length) return null;
    const paths = await send({ type: 'import', files });
    // « dossier » : Android ne permet pas de choisir un dossier ici ; les fichiers choisis forment le dossier importé
    return o.folder ? [paths[0].replace(/\/[^/]*$/, '')] : paths;
  },
  saveAs: async (o = {}) => { lastExport = '/export/' + (o.name || 'image.fits').replace(/[\\/:*?"<>|]/g, '_'); return lastExport; },
  afterSave: async (p) => exportFile(p),
  readBytes: (p) => send({ type: 'export', path: p }),
  readText: (p) => send({ type: 'readText', path: p }),
  writeText: async (p, t) => { await send({ type: 'writeFile', path: p, data: t }); await exportFile(p); return true; },
  writeBytes: async (p, b) => { await send({ type: 'writeFile', path: p, data: b }); await exportFile(p); return true; },
  exists: async () => true,
  openPath: async () => { emit('engine-event', { type: 'log', text: 'Fichiers enregistrés dans Documents/AstroForge' }); return ''; },
  showItem: async (p) => { await exportFile(p, { share: true }); return true; },
  openUrl: async (u) => { window.open(u, '_blank'); return true; },
  pathOf: () => null,
  gaia: async ({ ra, dec, radius, maxMag = 15, limit = 3000 }) => {
    const adql = `SELECT TOP ${limit | 0} ra, dec, phot_g_mean_mag FROM gaiadr3.gaia_source WHERE 1=CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', ${ra}, ${dec}, ${radius})) AND phot_g_mean_mag < ${maxMag} ORDER BY phot_g_mean_mag`;
    const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: adql }).toString();
    const url = 'https://gea.esac.esa.int/tap-server/tap/sync';
    const txt = NATIVE ? (await CapacitorHttp.post({ url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: body, responseType: 'text' })).data
      : await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })).text();
    if (!/^\s*"?ra"?,/i.test(String(txt))) throw new Error('réponse Gaia inattendue');
    const p = `/catalogues/gaia_${ra.toFixed(2)}_${dec.toFixed(2)}_${radius.toFixed(2)}.csv`;
    await send({ type: 'writeFile', path: p, data: String(txt) });
    log(`Catalogue Gaia téléchargé : ${String(txt).split('\n').length - 2} étoiles`);
    return { path: p, cached: false };
  },
  gpuSet: async (v) => { CONFIG.gpu = v; saveConfig(); await send({ type: 'gpu', enabled: v !== 'off' }); return true; },
  gpuStatus: async () => ({ setting: CONFIG.gpu }),
  // mises à jour : nouvel APK publié sur GitHub
  majEtat: async () => ({ actuelle: VERSION, electron: '', installable: false, android: true, auto: CONFIG.majAuto }),
  majCheck: async () => { try { const d = await checkRelease(); return { actuelle: VERSION, android: true, dispo: d, nouvelle: !!d && cmpVer(d.version, VERSION) > 0 }; } catch (e) { return { actuelle: VERSION, android: true, erreur: e.message }; } },
  majTelecharger: async () => { const d = await checkRelease(); if (d) window.open(d.url, '_blank'); return { version: d && d.version }; },
  majFichier: async () => ({}), majInstaller: async () => ({ ok: false, msg: 'Sur Android, installez le fichier APK téléchargé.' }), majRetour: async () => ({ ok: false, msg: '' }),
  on: (ch, fn) => { (listeners[ch] = listeners[ch] || []).push(fn); }
};

/* bouton « retour » d'Android : fermer la fenêtre modale, quitter un mode, sinon mettre l'appli en arrière-plan */
if (NATIVE) {
  App.addListener('backButton', () => {
    const modal = document.getElementById('modal');
    if (modal && !modal.hidden) { modal.hidden = true; return; }
    if (document.body.classList.contains('tiroir-ouvert')) { document.body.classList.remove('tiroir-ouvert'); return; }
    App.minimizeApp();
  });
}
/* auto-test lancé par le lien astroforge://selftest (contrôle de l'APK dans l'émulateur) */
async function checkLaunch() {
  if (!NATIVE && !/selftest/.test(location.search)) return;
  let url = location.search;
  if (NATIVE) { try { const l = await App.getLaunchUrl(); url = l && l.url || ''; } catch (e) { url = ''; } }
  if (!/selftest/.test(url || '')) return;
  runSelftest();
}
async function runSelftest() {
  log('Auto-test Android…');
  try {
    const r = await window.af.engine('selftest', {});
    for (const l of r.lines) log(l);
    log(r.ok ? 'AUTO-TEST RÉUSSI' : `AUTO-TEST ÉCHOUÉ (${r.failed})`);
  } catch (e) { log('AUTO-TEST ÉCHOUÉ : ' + e.message); }
}
if (NATIVE) App.addListener('appUrlOpen', (ev) => { if (/selftest/.test(ev.url || '')) runSelftest(); });
// carte graphique selon le réglage
booted.then(() => send({ type: 'gpu', enabled: CONFIG.gpu !== 'off' })).catch(() => {});
