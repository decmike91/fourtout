// Construction de l'application web d'AstroForge pour Android (dossier www/, emballé ensuite par Capacitor)
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const E = path.join(here, '..', 'Electron');
const www = path.join(here, 'www');
const pkg = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'assets'), { recursive: true });
const shim = (n) => path.join(here, 'web-src', 'shims', n);

// moteur de calcul (Web Worker)
await esbuild.build({
  entryPoints: [path.join(here, 'web-src', 'worker.js')], outfile: path.join(www, 'engine.worker.js'),
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome110'], minify: true, sourcemap: false, logLevel: 'warning',
  alias: { fs: shim('fs.js'), os: shim('os.js'), vm: shim('vm.js'), url: shim('url.js'), zlib: shim('zlib.js'), path: 'path-browserify', buffer: 'buffer' },
  inject: [shim('process.js'), shim('buffer-inject.js')],
  define: { __dirname: '"/app/src/core"', __filename: '"/app/src/core/module.js"', 'process.parentPort': 'undefined' },
  external: ['electron', 'child_process', 'worker_threads', 'crypto', 'module'],
  logOverride: { 'unsupported-require-call': 'silent', 'empty-import-meta': 'silent' }
});
// pont window.af (plugins Capacitor)
await esbuild.build({
  entryPoints: [path.join(here, 'web-src', 'af-android.js')], outfile: path.join(www, 'af-android.js'),
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome110'], minify: true, logLevel: 'warning',
  define: { __VERSION__: JSON.stringify(pkg.version) }
});
fs.writeFileSync(path.join(www, 'af-android.js'), fs.readFileSync(path.join(www, 'af-android.js'), 'utf8').replace(/__VERSION__/g, pkg.version));

// interface : fichiers communs avec la version Windows
const R = path.join(E, 'src', 'renderer');
for (const f of ['i18n.js', 'ui.js', 'viewer.js', 'renderer.js', 'solar.js', 'style.css']) fs.copyFileSync(path.join(R, f), path.join(www, f));
// aide (pages HTML communes avec Windows ; le .chm n'est utile que sous Windows)
fs.writeFileSync(path.join(www, 'renderer.js'), fs.readFileSync(path.join(www, 'renderer.js'), 'utf8').replace("const AIDE_BASE = '../../docs/aide/';", "const AIDE_BASE = 'aide/';"));
const AIDE = path.join(E, 'docs', 'aide');
fs.mkdirSync(path.join(www, 'aide', 'images'), { recursive: true });
for (const f of fs.readdirSync(AIDE)) if (/\.(html|js|css)$/.test(f)) fs.copyFileSync(path.join(AIDE, f), path.join(www, 'aide', f));
for (const f of fs.readdirSync(path.join(AIDE, 'images'))) fs.copyFileSync(path.join(AIDE, 'images', f), path.join(www, 'aide', 'images', f));
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
for (const f of fs.readdirSync(path.join(R, 'vendor'))) fs.copyFileSync(path.join(R, 'vendor', f), path.join(www, 'vendor', f));
let html = fs.readFileSync(path.join(R, 'index.html'), 'utf8')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">')
  .replace('../../build/icon.png', 'icon.png')
  .replace('<script src="i18n.js"></script>', '<script src="af-android.js"></script>\n<script src="i18n.js"></script>');
fs.writeFileSync(path.join(www, 'index.html'), html);
fs.copyFileSync(path.join(E, 'build', 'icon.png'), path.join(www, 'icon.png'));
fs.copyFileSync(path.join(E, 'data', 'openngc_lite.csv'), path.join(www, 'assets', 'openngc_lite.csv'));
fs.copyFileSync(path.join(E, 'src', 'vendor', 'libraw', 'libraw.wasm'), path.join(www, 'assets', 'libraw.wasm'));
const size = fs.readdirSync(www, { recursive: true }).map(f => path.join(www, f)).filter(f => fs.statSync(f).isFile()).reduce((a, f) => a + fs.statSync(f).size, 0);
console.log(`www/ prêt : AstroForge ${pkg.version} pour Android (${(size / 1048576).toFixed(1)} Mo)`);
