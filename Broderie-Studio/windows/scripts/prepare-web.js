/* Construit l'interface (../web) et la copie dans src/renderer. BDS_SKIP_WEB_BUILD=1 : copie seulement. */
'use strict';
const { execSync } = require('child_process'), fs = require('fs'), path = require('path');
const web = path.join(__dirname, '..', '..', 'web'), cible = path.join(__dirname, '..', 'src', 'renderer');
if (!process.env.BDS_SKIP_WEB_BUILD) { if (!fs.existsSync(path.join(web, 'node_modules'))) execSync('npm ci', { cwd: web, stdio: 'inherit' }); execSync('npm run build', { cwd: web, stdio: 'inherit' }); }
fs.rmSync(cible, { recursive: true, force: true }); fs.cpSync(path.join(web, 'dist'), cible, { recursive: true }); const a = require(path.join(web, 'package.json')).version, b = require('../package.json').version; if (a !== b) throw new Error(`Versions différentes : web ${a}, Windows ${b}`); console.log('Interface copiée dans src/renderer');
