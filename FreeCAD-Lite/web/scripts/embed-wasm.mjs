// Intègre le moteur Manifold (WebAssembly) en base64 pour un fichier HTML unique hors ligne.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const wasm = readFileSync(require.resolve('manifold-3d/manifold.wasm'));
writeFileSync(new URL('../src/wasm-inline.js', import.meta.url), `// Fichier généré par scripts/embed-wasm.mjs\nexport const WASM_B64 = "${wasm.toString('base64')}";\n`);
console.log(`wasm intégré : ${(wasm.length / 1024).toFixed(0)} Kio`);
