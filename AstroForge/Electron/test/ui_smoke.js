/* Test de bout en bout du lanceur (Electron sous Xvfb + AstroForge Python réel) :
   démarrage, extraction du code, fenêtre AstroForge affichée → lanceur masqué, marqueur de démarrage,
   panneau Mise à jour ouvert par « AstroForge.exe --maj » (instance déjà lancée), recherche GitHub simulée,
   zip de mise à jour choisi à la main, fermeture d'AstroForge, puis échec de démarrage affiché.
   Variables : ASTROFORGE_PYTHON (Python avec les dépendances d'AstroForge), SHOTS (captures). */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'astroforge-shots');
fs.mkdirSync(OUT, { recursive: true });
const PY = process.env.ASTROFORGE_PYTHON || 'python3';
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); n++; console.log('  ✓ ' + m); };
const attendre = async (f, ms = 60000, pas = 250) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) return v; await new Promise(r => setTimeout(r, pas)); } };

function zipMaj(version) {
  // vrai app.asar (contenu du projet) avec une autre version, dans AstroForge/resources/
  const asar = require('@electron/asar');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'af-zipmaj-'));
  const app = path.join(d, 'app');
  fs.mkdirSync(app);
  fs.cpSync(path.join(ROOT, 'src'), path.join(app, 'src'), { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); pkg.version = version;
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(pkg));
  fs.mkdirSync(path.join(d, 'AstroForge', 'resources'), { recursive: true });
  return asar.createPackage(app, path.join(d, 'AstroForge', 'resources', 'app.asar')).then(() => {
    const z = path.join(d, `AstroForge-${version}-mise-a-jour.zip`);
    execFileSync('zip', ['-q', '-r', z, 'AstroForge'], { cwd: d });
    return z;
  });
}

async function demarrer(env) {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'af-ui-'));
  const app = await electron.launch({
    executablePath: require('electron'), args: [ROOT, '--no-sandbox'],
    env: Object.assign({}, process.env, { ASTROFORGE_DATA_DIR: DATA, ASTROFORGE_PYTHON: PY, QT_QPA_PLATFORM: 'offscreen' }, env)
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  return { app, win, DATA, errors };
}
const visible = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());

(async () => {
  // ---- 1. démarrage normal
  const { app, win, DATA, errors } = await demarrer({});
  await win.waitForSelector('#etat-titre');
  await win.screenshot({ path: path.join(OUT, '01_demarrage.png') });
  ok(/Démarrage|ouvert/.test(await win.textContent('#etat-titre')), 'fenêtre de démarrage affichée');
  const ouvert = await attendre(async () => /ouvert/.test(await win.textContent('#etat-titre')), 90000);
  ok(ouvert, "AstroForge (Python) a affiché sa fenêtre et prévenu le lanceur");
  ok(await attendre(async () => !(await visible(app)), 5000), 'le lanceur se masque');
  const codes = fs.readdirSync(path.join(DATA, 'code'));
  ok(codes.length === 1 && fs.existsSync(path.join(DATA, 'code', codes[0], 'astroforge', '__init__.py')), 'code Python extrait : ' + codes[0]);
  ok(fs.existsSync(path.join(DATA, 'lanceur', 'demarrage_ok.txt')), 'marqueur de démarrage réussi écrit');
  ok(fs.existsSync(path.join(DATA, 'profiles')) || fs.existsSync(path.join(DATA, 'lanceur')), 'données AstroForge dans le dossier des données');

  // ---- 2. menu Aide › Mise à jour d'AstroForge… = AstroForge.exe --maj (seconde instance)
  await app.evaluate(({ app: a }) => a.emit('second-instance', {}, ['electron', '.', '--maj'], ''));
  ok(await attendre(() => visible(app), 5000), '« --maj » réaffiche le lanceur');
  await win.waitForSelector('#p-maj.actif');
  ok(true, 'panneau Mise à jour actif');
  ok((await win.textContent('#m-actuelle')).trim() === require('../package.json').version, 'version installée affichée');
  // recherche sur GitHub (réponse simulée : release plus récente)
  await app.evaluate(({ net }) => {
    net.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [
      { tag_name: 'astroforge-v2.2.0', assets: [{ name: 'AstroForge-2.2.0-mise-a-jour.zip', browser_download_url: 'https://example.invalid/x.zip', size: 4200000 }] }] });
  });
  await win.click('#m-check');
  await win.waitForFunction(() => /2\.2\.0 disponible/.test(document.querySelector('#m-resultat').textContent));
  ok(await win.isVisible('#m-telecharger'), 'nouvelle version signalée, bouton Télécharger');
  // zip choisi à la main
  const z = await zipMaj('2.1.1');
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, z);
  await win.click('#m-fichier');
  await win.waitForFunction(() => /2\.1\.1 prête/.test(document.querySelector('#m-resultat').textContent));
  ok(true, 'zip de mise à jour contrôlé (app.asar extrait)');
  ok(fs.readdirSync(path.join(DATA, 'lanceur', 'maj')).some(f => /app-2\.1\.1\.asar\.new/.test(f)), 'app.asar préparé dans lanceur/maj');
  await win.screenshot({ path: path.join(OUT, '02_mise_a_jour.png') });
  await win.click('#m-installer');
  await win.waitForFunction(() => /Windows/.test(document.querySelector('#m-resultat').textContent));
  ok(true, "installation refusée hors de l'exécutable Windows (message clair)");

  // ---- 3. fermeture d'AstroForge : le lanceur (visible) passe à « fermé »
  try { execFileSync('pkill', ['-f', 'lancer.py']); } catch (e) { /* aucun */ }
  await win.click('.onglet[data-p=accueil]');
  ok(await attendre(async () => /fermé|pas pu/.test(await win.textContent('#etat-titre')), 15000), 'fermeture d\'AstroForge détectée');
  ok(errors.length === 0, 'aucune erreur dans la fenêtre : ' + errors.join(' | '));
  await app.close();

  // ---- 4. Python absent / en échec : erreur affichée avec le détail
  const b = await demarrer({ ASTROFORGE_PYTHON: path.join(os.tmpdir(), 'python_absent') });
  ok(await attendre(async () => /pas pu démarrer/.test(await b.win.textContent('#etat-titre')), 15000), 'échec de démarrage affiché');
  ok(await visible(b.app), 'la fenêtre reste visible en cas d\'échec');
  ok(/introuvable|ENOENT/.test(await b.win.textContent('#etat-texte')), 'cause indiquée : ' + (await b.win.textContent('#etat-texte')).slice(0, 80));
  await b.win.screenshot({ path: path.join(OUT, '03_echec.png') });
  await b.app.close();
  console.log(`ui_smoke : ${n} contrôles OK`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
