/* Mise à jour intégrée d'AstroForge (même mécanisme que Vecto Plans et SPRE Terrain)
   - recherche : releases GitHub « astroforge-vX.Y.Z » (fichier AstroForge-X.Y.Z-mise-a-jour.zip),
                 dossier (réseau) contenant ces fichiers, ou fichier zip choisi à la main dans l'application
   - contrôle : empreinte SHA-256 (.sha256 à côté du zip ou dans la release), app.asar présent,
                nom de l'application, version, même moteur Electron
   - installation : après fermeture de l'appli, un petit script remplace resources\app.asar
     (copie de l'ancien en app.asar.bak) puis relance AstroForge.exe. Le programme .exe n'est jamais remplacé.
   - app.asar contient aussi le code Python d'AstroForge (dossier py/) : le lanceur l'extrait au démarrage
     dans le dossier des données. Le Python embarqué (resources\python) et ses bibliothèques ne changent
     qu'avec un zip complet : un zip de mise à jour n'est accepté que pour le même « runtime ». */
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const REPO = 'decmike91/fourtout';
const APP_NAME = 'astroforge';
const RE_ZIP = /^AstroForge-(\d+\.\d+\.\d+)-mise-a-jour\.zip$/i;
const RE_TAG = /^astroforge-v(\d+\.\d+\.\d+)$/;
const UA = 'AstroForge';

function cmpVer(a, b) {
  const A = String(a).split('.').map(Number), B = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (A[i] || 0) - (B[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/* ---------- lecture minimale d'un zip (méthodes « stocké » et « deflate ») ---------- */
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('fichier zip illisible');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  if (p === 0xffffffff) throw new Error('zip64 non pris en charge');
  const out = [];
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('répertoire du zip corrompu');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const fl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + fl).replace(/\\/g, '/');
    out.push({ name, method, csize, usize, lho });
    p += 46 + fl + el + cl;
  }
  return out;
}
function zipRead(buf, e) {
  if (buf.readUInt32LE(e.lho) !== 0x04034b50) throw new Error('entrée du zip corrompue');
  const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
  const data = buf.subarray(start, start + e.csize);
  if (e.method === 0) return Buffer.from(data);
  if (e.method === 8) return zlib.inflateRawSync(data);
  throw new Error('méthode de compression non prise en charge (' + e.method + ')');
}

/* ---------- lecture du package.json contenu dans un app.asar (format asar, sans Electron) ---------- */
function asarPackage(buf) {
  const headerSize = buf.readUInt32LE(4);
  const strLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + strLen));
  const f = header.files && header.files['package.json'];
  if (!f || f.unpacked) throw new Error('package.json absent de app.asar');
  const off = 8 + headerSize + Number(f.offset);
  return JSON.parse(buf.toString('utf8', off, off + f.size));
}

/* Extrait et contrôle app.asar d'un zip (zip de mise à jour ou zip complet) */
async function prepare(zipPath, { current, electron, runtime, expectedSha, outDir }) {
  const zbuf = await fsp.readFile(zipPath);
  if (expectedSha) {
    const h = crypto.createHash('sha256').update(zbuf).digest('hex');
    if (h.toLowerCase() !== expectedSha.toLowerCase()) throw new Error('empreinte SHA-256 différente de celle publiée : fichier incomplet ou modifié');
  }
  const e = zipEntries(zbuf).find(x => /(^|\/)resources\/app\.asar$/i.test(x.name));
  if (!e) throw new Error('ce zip ne contient pas resources/app.asar');
  const asar = zipRead(zbuf, e);
  if (asar.length !== e.usize) throw new Error('app.asar tronqué');
  const pkg = asarPackage(asar);
  if (pkg.name !== APP_NAME) throw new Error(`ce fichier n'est pas une mise à jour d'AstroForge (${pkg.name})`);
  const cfg = pkg.astroforge || {};
  if (cfg.electron && electron && cfg.electron !== electron) throw new Error(`la version ${pkg.version} utilise le moteur Electron ${cfg.electron} (installé : ${electron}) : télécharger le zip complet et remplacer tout le dossier`);
  if (cfg.runtime && runtime && cfg.runtime !== runtime) throw new Error(`la version ${pkg.version} utilise un autre Python embarqué (${cfg.runtime}, installé : ${runtime}) : télécharger le zip complet et remplacer tout le dossier`);
  await fsp.mkdir(outDir, { recursive: true });
  const dest = path.join(outDir, 'app-' + pkg.version + '.asar.new');   // extension .new : Electron ne l'ouvre pas comme archive
  await fsp.writeFile(dest, asar);
  return { version: pkg.version, file: dest, plusRecente: cmpVer(pkg.version, current) > 0, taille: asar.length };
}

/* ---------- recherche des versions disponibles ---------- */
async function checkGithub(fetchFn, cache = {}) {
  const headers = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
  if (cache.etag) headers['If-None-Match'] = cache.etag;
  const r = await fetchFn(`https://api.github.com/repos/${REPO}/releases?per_page=40`, { headers });
  let L;
  if (r.status === 304 && cache.data) L = cache.data;   // inchangé : ne compte pas dans la limite de GitHub
  else {
    if (r.status === 403 || r.status === 429) throw new Error('limite de requêtes GitHub atteinte (60 par heure depuis cette adresse) : réessayer plus tard ou utiliser un dossier réseau');
    if (!r.ok) throw new Error('GitHub a répondu ' + r.status);
    L = await r.json();
    const et = r.headers && r.headers.get && r.headers.get('etag'); if (et) { cache.etag = et; cache.data = L; }
  }
  let best = null;
  for (const rel of L) {
    const m = RE_TAG.exec(rel.tag_name || ''); if (!m || rel.draft || rel.prerelease) continue;
    const z = (rel.assets || []).find(a => RE_ZIP.test(a.name)); if (!z) continue;
    const sha = (rel.assets || []).find(a => a.name === z.name + '.sha256');
    if (!best || cmpVer(m[1], best.version) > 0) best = { version: m[1], source: 'github', nom: z.name, url: z.browser_download_url, shaUrl: sha ? sha.browser_download_url : null, taille: z.size, notes: rel.body || '', page: rel.html_url, date: rel.published_at };
  }
  return best;
}
async function checkDir(dir) {
  const files = await fsp.readdir(dir);
  let best = null;
  for (const f of files) {
    const m = RE_ZIP.exec(f); if (!m) continue;
    if (!best || cmpVer(m[1], best.version) > 0) best = { version: m[1], source: 'dossier', nom: f, chemin: path.join(dir, f), shaChemin: files.includes(f + '.sha256') ? path.join(dir, f + '.sha256') : null };
  }
  if (best) { const st = await fsp.stat(best.chemin); best.taille = st.size; best.date = st.mtime.toISOString(); }
  return best;
}

/* ---------- téléchargement / copie ---------- */
async function fetchTo(fetchFn, url, dest, onProgress) {
  const r = await fetchFn(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('téléchargement refusé (' + r.status + ')');
  const total = +r.headers.get('content-length') || 0;
  const out = fs.createWriteStream(dest);
  let done = 0;
  const reader = r.body.getReader();
  try {
    for (;;) {
      const { value, done: fin } = await reader.read();
      if (fin) break;
      done += value.length;
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      onProgress && onProgress(done, total);
    }
  } finally { await new Promise(res => out.end(res)); }
  return dest;
}
async function shaOf(fetchFn, info) {
  try {
    const txt = info.source === 'github' ? (info.shaUrl ? await (await fetchFn(info.shaUrl, { headers: { 'User-Agent': UA } })).text() : '')
      : (info.shaChemin ? await fsp.readFile(info.shaChemin, 'utf8') : '');
    const m = /([0-9a-f]{64})/i.exec(txt); return m ? m[1] : null;
  } catch (e) { return null; }
}

/* ---------- installation (Windows) : script lancé après la fermeture de l'appli ---------- */
function canWrite(dir) {
  try { const t = path.join(dir, '.astroforge_ecriture'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return true; } catch (e) { return false; }
}
function installScript({ pid, exe, resources, newAsar, restore, marqueur, controles = 60 }) {   // controles : nb de vérifications du marqueur (≈ 2 s chacune)
  const q = s => '"' + s + '"';
  const asar = path.win32.join(resources, 'app.asar'), bak = path.win32.join(resources, 'app.asar.bak');   // script Windows
  return [
    '@echo off', 'chcp 65001 >nul', 'setlocal',
    'rem Mise à jour AstroForge : attend la fermeture de l\'application, remplace resources\\app.asar puis relance',
    'set N=0',
    ':attente',
    `tasklist /FI "PID eq ${pid}" 2>nul | find " ${pid} " >nul`,
    'if not errorlevel 1 (', '  set /a N+=1', '  if %N% GEQ 60 goto copie', '  ping -n 2 127.0.0.1 >nul', '  goto attente', ')',
    ':copie',
    restore ? 'rem retour à la version précédente' : `copy /y ${q(asar)} ${q(bak)} >nul`,
    'set M=0',
    ':remplace',
    `copy /y ${q(restore ? bak : newAsar)} ${q(asar)} >nul`,
    'if errorlevel 1 (', '  set /a M+=1', '  if %M% GEQ 30 goto echec', '  ping -n 2 127.0.0.1 >nul', '  goto remplace', ')',
    restore ? '' : `del /q ${q(newAsar)} >nul 2>&1`,
    marqueur ? `del /q ${q(marqueur)} >nul 2>&1` : '',
    `start "" ${q(exe)}`,
    // contrôle : la nouvelle version doit écrire son marqueur de démarrage réussi en moins de 2 minutes, sinon retour à l'ancienne
    ...(marqueur && !restore ? [
      'set W=0',
      ':controle',
      'ping -n 3 127.0.0.1 >nul',
      `if exist ${q(marqueur)} goto fin`,
      'set /a W+=1',
      `if %W% LSS ${controles} goto controle`,
      `taskkill /F /IM ${q(path.win32.basename(exe))} >nul 2>&1`,
      'ping -n 3 127.0.0.1 >nul',
      `copy /y ${q(bak)} ${q(asar)} >nul`,
      `start "" ${q(exe)}`] : []),
    'goto fin',
    ':echec',
    `if exist ${q(bak)} copy /y ${q(bak)} ${q(asar)} >nul`,
    `start "" ${q(exe)}`,
    ':fin',
    '(goto) 2>nul & del "%~f0"'
  ].filter(l => l !== '').join('\r\n') + '\r\n';
}

module.exports = { cmpVer, zipEntries, zipRead, asarPackage, prepare, checkGithub, checkDir, fetchTo, shaOf, canWrite, installScript, RE_ZIP, RE_TAG, REPO, APP_NAME };
