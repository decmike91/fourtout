// Assemble l'application en un seul fichier HTML autonome : dist/index.html
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => readFileSync(join(root, p), 'utf8');
const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
const pkg = JSON.parse(rd('package.json'));

let html = rd('src/index.html');
const parts = {
  STYLE: rd('src/style.css'),
  PAPER: safe(rd('node_modules/paper/dist/paper-core.min.js')),
  GEOM: safe(rd('src/geom.js')),
  APP: safe(rd('src/app.js').replace('@@VERSION@@', pkg.version)),
  PANELS: safe(rd('src/panels.js')),
};
for (const [k, v] of Object.entries(parts)) {
  const tag = k === 'STYLE' ? `/*@@${k}@@*/` : `/*@@${k}@@*/`;
  if (!html.includes(tag)) throw new Error('Marqueur absent : ' + tag);
  html = html.replace(tag, () => v);
}
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/index.html'), html);
console.log('dist/index.html', (html.length / 1024).toFixed(0), 'Ko — version', pkg.version);
