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
}
if (!fs.existsSync(built)) throw new Error('Application web absente : ' + built);
const dest = path.join(__dirname, '..', 'src', 'renderer', 'index.html');
fs.copyFileSync(built, dest);
const web_pkg = require(path.join(web, 'package.json'));
const pkg = require(path.join(__dirname, '..', 'package.json'));
if (web_pkg.version !== pkg.version) throw new Error(`Versions différentes : web ${web_pkg.version}, Windows ${pkg.version}`);
console.log(`Application web ${web_pkg.version} copiée (${Math.round(fs.statSync(dest).size / 1024)} Ko)`);
