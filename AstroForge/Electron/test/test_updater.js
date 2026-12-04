/* Tests de la mise à jour par zip (contrôle, extraction d'app.asar, moteur Electron et Python embarqué,
   recherche dans un dossier et sur GitHub, script d'installation) */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const M = require('../src/main/updater');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'astroforge-maj-'));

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
  const d = path.join(tmp, 'z_' + Math.random().toString(36).slice(2)); fs.mkdirSync(path.join(d, 'AstroForge', 'resources'), { recursive: true });
  fs.writeFileSync(path.join(d, 'AstroForge', 'resources', 'app.asar'), fauxAsar(pkg));
  if (complet) fs.writeFileSync(path.join(d, 'AstroForge', 'AstroForge.exe'), 'MZ');
  const z = path.join(tmp, nom); execFileSync('zip', ['-q', '-r', z, 'AstroForge'], { cwd: d });
  return z;
}
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const AF = (v, extra = {}) => Object.assign({ name: 'astroforge', version: v, astroforge: { electron: '45.6.0', runtime: 'py3.12-psf-r2' } }, extra);

(async () => {
  ok(M.cmpVer('2.10.0', '2.9.3') === 1 && M.cmpVer('2.1.0', '2.1.0') === 0 && M.cmpVer('2.0.9', '2.1.0') === -1, 'comparaison de versions');
  ok(M.asarPackage(fauxAsar(AF('2.2.0'))).version === '2.2.0', 'lecture du package.json dans app.asar');
  const out = path.join(tmp, 'maj');
  const base = { current: '2.1.0', electron: '45.6.0', runtime: 'py3.12-psf-r2', outDir: out };
  const z1 = fauxZip('AstroForge-2.1.1-mise-a-jour.zip', AF('2.1.1'));
  const r = await M.prepare(z1, Object.assign({ expectedSha: sha(z1) }, base));
  ok(r.version === '2.1.1' && r.plusRecente && fs.existsSync(r.file) && M.asarPackage(fs.readFileSync(r.file)).version === '2.1.1', 'zip de mise à jour : app.asar extrait et contrôlé');
  ok(!/\.asar$/.test(r.file), 'fichier préparé sans extension .asar');
  await assert.rejects(M.prepare(z1, Object.assign({}, base, { expectedSha: 'a'.repeat(64) })), /SHA-256/); n++;
  await assert.rejects(M.prepare(z1, Object.assign({}, base, { electron: '46.0.0' })), /moteur Electron 45\.6\.0/); n++;
  await assert.rejects(M.prepare(z1, Object.assign({}, base, { runtime: 'py3.13.1-r1' })), /autre Python embarqué/); n++;
  const z2 = fauxZip('autre.zip', { name: 'vecto-plans', version: '9.0.0' });
  await assert.rejects(M.prepare(z2, base), /n'est pas une mise à jour d'AstroForge/); n++;
  const z3 = fauxZip('AstroForge-2.2.0-windows-x64.zip', AF('2.2.0'), { complet: true });
  ok((await M.prepare(z3, base)).version === '2.2.0', 'le zip complet est aussi accepté (app.asar extrait)');
  fs.writeFileSync(path.join(tmp, 'pas_un_zip.zip'), 'xx');
  await assert.rejects(M.prepare(path.join(tmp, 'pas_un_zip.zip'), base), /zip illisible/); n++;

  const dir = path.join(tmp, 'partage'); fs.mkdirSync(dir);
  for (const v of ['2.1.4', '2.10.2', '2.9.0']) fs.copyFileSync(z1, path.join(dir, `AstroForge-${v}-mise-a-jour.zip`));
  fs.writeFileSync(path.join(dir, 'AstroForge-2.10.2-mise-a-jour.zip.sha256'), sha(z1) + '  AstroForge-2.10.2-mise-a-jour.zip');
  fs.writeFileSync(path.join(dir, 'Vecto_Plans-9.9.9-mise-a-jour.zip'), 'x');
  const d = await M.checkDir(dir);
  ok(d.version === '2.10.2' && d.shaChemin, 'dossier : version la plus récente retenue avec son .sha256');
  ok(await M.shaOf(null, d) === sha(z1), 'lecture du .sha256');

  // GitHub (réponse simulée) : dépôt partagé avec d'autres logiciels (Trait Fin…)
  let url = null;
  const fakeFetch = async (u) => { url = u; return { ok: true, status: 200, headers: { get: () => null }, json: async () => [
    { tag_name: 'trait-fin-v9.0.0', assets: [{ name: 'Trait-Fin-Setup-9.0.0.exe' }] },
    { tag_name: 'astroforge-v2.3.0', draft: true, assets: [{ name: 'AstroForge-2.3.0-mise-a-jour.zip' }] },
    { tag_name: 'astroforge-v2.2.0', assets: [{ name: 'AstroForge-2.2.0-mise-a-jour.zip', browser_download_url: 'u', size: 5 }, { name: 'AstroForge-2.2.0-mise-a-jour.zip.sha256', browser_download_url: 's' }] },
    { tag_name: 'astroforge-v2.1.1', assets: [{ name: 'AstroForge-2.1.1-mise-a-jour.zip', browser_download_url: 'u2' }] }] }; };
  const g = await M.checkGithub(fakeFetch);
  ok(/repos\/decmike91\/fourtout\/releases/.test(url), 'GitHub : dépôt decmike91/fourtout');
  ok(g.version === '2.2.0' && g.shaUrl === 's', 'GitHub : seules les releases astroforge-v* publiées sont retenues');

  const sc = M.installScript({ pid: 123, exe: 'C:\\Outils\\AstroForge\\AstroForge.exe', resources: 'C:\\Outils\\AstroForge\\resources', newAsar: 'C:\\x\\app-2.1.1.asar.new', marqueur: 'C:\\d\\ok.txt', controles: 90 });
  ok(/app\.asar\.bak/.test(sc) && /PID eq 123/.test(sc) && /\r\n/.test(sc) && /AstroForge\.exe/.test(sc) && /LSS 90/.test(sc), "script d'installation Windows");
  console.log(`test_updater : ${n} contrôles OK`);
})().catch(e => { console.error(e); process.exit(1); });
