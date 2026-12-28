/* Tests du processus de mise à jour par zip (contrôle, extraction d'app.asar, recherche dans un dossier, script d'installation) */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const M = require('../src/main/updater');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bds-maj-'));

/* app.asar minimal (format asar) contenant un package.json */
function fauxAsar(pkg) {
  const data = Buffer.from(JSON.stringify(pkg));
  const str = Buffer.from(JSON.stringify({ files: { 'package.json': { size: data.length, offset: '0' }, 'src': { files: {} } } }));
  const pad = Math.ceil(str.length / 4) * 4, hp = Buffer.alloc(8 + pad);
  hp.writeUInt32LE(4 + pad, 0); hp.writeUInt32LE(str.length, 4); str.copy(hp, 8);
  const head = Buffer.alloc(8); head.writeUInt32LE(4, 0); head.writeUInt32LE(hp.length, 4);
  return Buffer.concat([head, hp, data]);
}
function fauxZip(nom, pkg, { complet = false } = {}) {
  const d = path.join(tmp, 'z_' + Math.random().toString(36).slice(2)); fs.mkdirSync(path.join(d, 'Broderie_Studio', 'resources'), { recursive: true });
  fs.writeFileSync(path.join(d, 'Broderie_Studio', 'resources', 'app.asar'), fauxAsar(pkg));
  if (complet) fs.writeFileSync(path.join(d, 'Broderie_Studio', 'Broderie_Studio.exe'), 'MZ');
  const z = path.join(tmp, nom); execFileSync('zip', ['-q', '-r', z, 'Broderie_Studio'], { cwd: d });
  return z;
}
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

(async () => {
  ok(M.cmpVer('1.10.0', '1.9.3') === 1 && M.cmpVer('1.4.0', '1.4.0') === 0 && M.cmpVer('1.3.9', '1.4.0') === -1, 'comparaison de versions');
  ok(M.asarPackage(fauxAsar({ name: 'broderie-studio-windows', version: '2.0.0' })).version === '2.0.0', 'lecture du package.json dans app.asar');
  const out = path.join(tmp, 'maj');
  const z1 = fauxZip('Broderie_Studio-1.0.1-mise-a-jour.zip', { name: 'broderie-studio-windows', version: '1.0.1', bds: { electron: '45.6.0' } });
  const r = await M.prepare(z1, { current: '1.0.0', electron: '45.6.0', expectedSha: sha(z1), outDir: out });
  ok(r.version === '1.0.1' && r.plusRecente && fs.existsSync(r.file) && M.asarPackage(fs.readFileSync(r.file)).version === '1.0.1', 'zip de mise à jour : app.asar extrait et contrôlé');
  ok(!/\.asar$/.test(r.file), 'fichier préparé sans extension .asar');
  await assert.rejects(M.prepare(z1, { current: '1.0.0', electron: '45.6.0', expectedSha: 'a'.repeat(64), outDir: out }), /SHA-256/); n++;
  await assert.rejects(M.prepare(z1, { current: '1.0.0', electron: '46.0.0', outDir: out }), /moteur Electron 45\.6\.0/); n++;
  const z2 = fauxZip('autre.zip', { name: 'spre-terrain', version: '9.0.0' });
  await assert.rejects(M.prepare(z2, { current: '1.0.0', outDir: out }), /n'est pas une mise à jour de Broderie Studio/); n++;
  const z3 = fauxZip('Broderie_Studio-1.1.0-windows-x64.zip', { name: 'broderie-studio-windows', version: '1.1.0' }, { complet: true });
  ok((await M.prepare(z3, { current: '1.0.0', outDir: out })).version === '1.1.0', 'le zip complet est aussi accepté (app.asar extrait)');
  fs.writeFileSync(path.join(tmp, 'pas_un_zip.zip'), 'xx');
  await assert.rejects(M.prepare(path.join(tmp, 'pas_un_zip.zip'), { current: '1', outDir: out }), /zip illisible/); n++;

  const dir = path.join(tmp, 'partage'); fs.mkdirSync(dir);
  for (const v of ['1.0.4', '1.10.2', '1.9.0']) fs.copyFileSync(z1, path.join(dir, `Broderie_Studio-${v}-mise-a-jour.zip`));
  fs.writeFileSync(path.join(dir, 'Broderie_Studio-1.10.2-mise-a-jour.zip.sha256'), sha(z1) + '  Broderie_Studio-1.10.2-mise-a-jour.zip');
  fs.writeFileSync(path.join(dir, 'SPRE_Terrain-9.9.9-mise-a-jour.zip'), 'x');
  const d = await M.checkDir(dir);
  ok(d.version === '1.10.2' && d.shaChemin, 'dossier : version la plus récente retenue avec son .sha256');
  ok(await M.shaOf(null, d) === sha(z1), 'lecture du .sha256');

  // GitHub (réponse simulée)
  const fakeFetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [
    { tag_name: 'spre-v9.0.0', assets: [{ name: 'SPRE_Terrain-9.0.0-mise-a-jour.zip' }] },
    { tag_name: 'broderie-studio-win-v1.2.0', assets: [{ name: 'Broderie_Studio-1.2.0-mise-a-jour.zip', browser_download_url: 'u', size: 5 }, { name: 'Broderie_Studio-1.2.0-mise-a-jour.zip.sha256', browser_download_url: 's' }] },
    { tag_name: 'broderie-studio-win-v1.1.0', assets: [{ name: 'Broderie_Studio-1.1.0-mise-a-jour.zip', browser_download_url: 'u2' }] }] });
  const g = await M.checkGithub(fakeFetch);
  ok(g.version === '1.2.0' && g.shaUrl === 's', 'GitHub : seules les releases broderie-studio-win-v* sont retenues');

  const sc = M.installScript({ pid: 123, exe: 'C:\\Outils\\Broderie_Studio\\Broderie_Studio.exe', resources: 'C:\\Outils\\Broderie_Studio\\resources', newAsar: 'C:\\x\\app-1.0.1.asar.new', marqueur: 'C:\\d\\ok.txt' });
  ok(/app\.asar\.bak/.test(sc) && /PID eq 123/.test(sc) && /\r\n/.test(sc) && /Broderie_Studio\.exe/.test(sc), "script d'installation Windows");
  console.log(`test_maj : ${n} contrôles OK`);
})().catch(e => { console.error(e); process.exit(1); });
