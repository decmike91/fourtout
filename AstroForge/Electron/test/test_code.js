/* Extraction du code Python (dossier py/) : une fois par contenu, marqueur .complet, nettoyage des anciennes versions */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const C = require('../src/main/code');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'astroforge-code-'));
const src = path.join(tmp, 'py');
fs.mkdirSync(path.join(src, 'astroforge', '__pycache__'), { recursive: true });
fs.mkdirSync(path.join(src, 'astroforge', '_res', 'ui'), { recursive: true });
fs.writeFileSync(path.join(src, 'lancer.py'), 'print(1)');
fs.writeFileSync(path.join(src, 'astroforge', '__init__.py'), '__version__ = "x"');
fs.writeFileSync(path.join(src, 'astroforge', '__pycache__', 'x.pyc'), 'cache');
fs.writeFileSync(path.join(src, 'astroforge', '_res', 'ui', 'main.ui'), '<ui/>');
fs.writeFileSync(path.join(src, 'BUILD_ID'), 'aaaaaaaaaaaa\n');
const base = path.join(tmp, 'code');
const journal = [];
const r1 = C.extraire(src, base, '2.1.0', m => journal.push(m));
ok(r1.nom === '2.1.0-aaaaaaaaaaaa' && fs.existsSync(path.join(r1.dir, '.complet')), 'extraction dans code/<version>-<empreinte>');
ok(fs.readFileSync(path.join(r1.dir, 'astroforge', '_res', 'ui', 'main.ui'), 'utf8') === '<ui/>', 'arborescence copiée');
ok(!fs.existsSync(path.join(r1.dir, 'astroforge', '__pycache__')), '__pycache__ non copié');
fs.writeFileSync(path.join(r1.dir, 'temoin'), 'x');
C.extraire(src, base, '2.1.0');
ok(fs.existsSync(path.join(r1.dir, 'temoin')), 'pas de seconde extraction pour le même contenu');
// extraction interrompue (pas de .complet) : refaite
fs.unlinkSync(path.join(r1.dir, '.complet'));
C.extraire(src, base, '2.1.0');
ok(!fs.existsSync(path.join(r1.dir, 'temoin')) && fs.existsSync(path.join(r1.dir, '.complet')), 'extraction incomplète refaite');
// nouvelles versions : on garde la courante et la précédente
for (const [v, id] of [['2.1.1', 'bbbbbbbbbbbb'], ['2.1.2', 'cccccccccccc']]) {
  fs.writeFileSync(path.join(src, 'BUILD_ID'), id);
  const t = Date.now(); while (Date.now() - t < 20) { /* dates de .complet distinctes */ }
  C.extraire(src, base, v);
}
const restants = fs.readdirSync(base).sort();
ok(restants.join(',') === '2.1.1-bbbbbbbbbbbb,2.1.2-cccccccccccc', 'anciennes versions supprimées, la précédente conservée : ' + restants);
ok(C.buildId(path.join(tmp, 'absent')) === 'dev', 'sans BUILD_ID : mode développement');
console.log(`test_code : ${n} contrôles OK`);
