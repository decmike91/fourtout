// Copie l'application (fichier HTML unique construit dans ../web) dans src/renderer.
// La même source sert à Android, au navigateur et à Windows.
'use strict';
const fs = require('fs'), path = require('path');
const { execSync } = require('child_process');
const web = path.join(__dirname, '..', '..', 'web');
const built = path.join(web, 'dist', 'index.html');
if (process.env.FCL_SKIP_WEB_BUILD !== '1') {
  if (!fs.existsSync(path.join(web, 'node_modules'))) execSync('npm ci', { cwd: web, stdio: 'inherit' });
  execSync('npm run build', { cwd: web, stdio: 'inherit' });
  execSync('npm run build:occ', { cwd: web, stdio: 'inherit' });
}
if (!fs.existsSync(built)) throw new Error('Application web absente : ' + built);
const dest = path.join(__dirname, '..', 'src', 'renderer', 'index.html');
fs.copyFileSync(built, dest);
// Moteur exact OpenCascade (Windows seulement) : script + wasm dans src/renderer/occ.
const occDir = path.join(__dirname, '..', 'src', 'renderer', 'occ');
fs.mkdirSync(occDir, { recursive: true });
const occJs = path.join(web, 'dist-occ', 'occ-engine.js');
if (!fs.existsSync(occJs)) execSync('npm run build:occ', { cwd: web, stdio: 'inherit' });
fs.copyFileSync(occJs, path.join(occDir, 'occ-engine.js'));
fs.copyFileSync(require.resolve('replicad-opencascadejs/wasm', { paths: [web] }), path.join(occDir, 'replicad_single.wasm'));
fs.writeFileSync(path.join(occDir, 'LICENCE.txt'), 'Moteur exact : OpenCascade Technology (LGPL 2.1 avec exception), compilation replicad-opencascadejs (LGPL 2.1), bibliothèque replicad (MIT).\nSources : https://dev.opencascade.org, https://github.com/sgenoud/replicad\n');
const web_pkg = require(path.join(web, 'package.json'));
const pkg = require(path.join(__dirname, '..', 'package.json'));
if (web_pkg.version !== pkg.version) throw new Error(`Versions différentes : web ${web_pkg.version}, Windows ${pkg.version}`);
console.log(`Application web ${web_pkg.version} copiée (${Math.round(fs.statSync(dest).size / 1024)} Ko)`);
