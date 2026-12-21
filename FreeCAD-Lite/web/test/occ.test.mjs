// Moteur exact (OpenCascade via replicad) : reconstruction parallèle d'un corps, congés / chanfreins / coques exacts
// sur toute arête, export et import STEP. Ce moteur n'est livré que dans la version Windows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import opencascade from 'replicad-opencascadejs';
import { initGeom, volume } from '../src/geom.js';
import { Doc, newSketchData } from '../src/model.js';
import { createOccEngine } from '../src/occ.js';
import { exampleFlange } from '../src/examples.js';

const require = createRequire(import.meta.url);
await initGeom();
const t0 = Date.now();
const oc = await opencascade({ wasmBinary: readFileSync(require.resolve('replicad-opencascadejs/wasm')), print: () => {}, printErr: () => {} });
const occ = createOccEngine(oc);
console.log(`moteur exact chargé en ${Date.now() - t0} ms`);
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-3, msg = '') => assert.ok(Math.abs(a - b) < e, `${msg} ${a} ≈ ${b}`);

function rect(w, h) {
  const s = newSketchData();
  [[0, 0], [w, 0], [w, h], [0, h]].forEach((p, i) => s.points.push({ id: i + 1, x: p[0], y: p[1] }));
  for (let i = 0; i < 4; i++) s.geo.push({ id: 10 + i, type: 'line', p1: i + 1, p2: ((i + 1) % 4) + 1 });
  s.nextId = 20;
  return s;
}

await t('bride : le moteur exact donne le même solide que le moteur maillé', () => {
  const doc = new Doc();
  doc.load(exampleFlange());
  doc.recompute();
  const body = doc.objects.find((o) => o.type === 'PartDesign::Body');
  const vMesh = volume(doc.cache.get(body.id).shape);
  // Congé sur une arête extérieure de la semelle : le corps passe par le moteur exact.
  const bb = doc.cache.get(body.id).shape.boundingBox();
  const fil = doc.add('PartDesign::Fillet', { edges: [[bb.max[0], bb.max[1], (bb.min[2] + 4)]], radius: 3 }, 'Congé');
  body.props.features.push(fil.id); body.props.tip = fil.id;
  doc.setOcc(occ);
  doc.recompute();
  const e = doc.cache.get(fil.id);
  assert.ok(!e.error && e.exact, `congé exact : ${e.error || e.note}`);
  const v = volume(doc.cache.get(body.id).shape);
  const h = doc.objects.find((o) => o.type === 'PartDesign::Pad').props.length;
  near(v, vMesh - h * 9 * (1 - Math.PI / 4), 3, 'volume avec le congé exact');
});

await t('arêtes courbes et coque exactes (moteur maillé impossible)', () => {
  const doc = new Doc();
  doc.setOcc(occ);
  const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
  // Profil avec un arc : la coque et le congé portent sur des surfaces courbes.
  const s = newSketchData();
  [[0, 0], [40, 0], [40, 20], [0, 20], [20, 20]].forEach((p, i) => s.points.push({ id: i + 1, x: p[0], y: p[1] }));
  s.geo.push({ id: 10, type: 'line', p1: 1, p2: 2 }, { id: 11, type: 'line', p1: 2, p2: 3 }, { id: 12, type: 'arc', c: 5, s: 3, e: 4 }, { id: 13, type: 'line', p1: 4, p2: 1 });
  s.nextId = 20;
  const sk = doc.add('Sketcher::Sketch', { ...s, support: { mode: 'XY', offset: 0 } }, 'Profil');
  const pad = doc.add('PartDesign::Pad', { sketch: sk.id, length: 10 }, 'Extrusion');
  const top = [20, 40, 10]; // sommet de l'arc, sur l'arête du dessus
  const fil = doc.add('PartDesign::Fillet', { edges: [top], radius: 2 }, 'Congé');
  b.props.features.push(sk.id, pad.id, fil.id); b.props.tip = fil.id;
  doc.recompute();
  const vPad = 40 * 20 * 10 + Math.PI * 400 / 2 * 10;
  const e = doc.cache.get(fil.id);
  assert.ok(e.exact, e.error || e.note);
  const v = volume(doc.cache.get(b.id).shape);
  assert.ok(v < vPad - 50 && v > vPad - 200, `congé sur l'arête en arc : ${v}`);
  const sh = doc.add('PartDesign::Thickness', { faces: [{ p: [20, 10, 0], n: [0, 0, -1] }], thickness: 1.5 }, 'Coque');
  b.props.features.push(sh.id); b.props.tip = sh.id;
  doc.recompute();
  assert.ok(doc.cache.get(sh.id).exact, doc.cache.get(sh.id).error || doc.cache.get(sh.id).note);
  const vs = volume(doc.cache.get(b.id).shape);
  assert.ok(vs > 1500 && vs < 4000, `coque exacte, fond ouvert : ${vs}`);
});

await t('révolution, rainure, perçage taraudé et répétitions repris par le moteur exact', () => {
  const doc = new Doc();
  doc.setOcc(occ);
  const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
  const sk = doc.add('Sketcher::Sketch', { ...rect(50, 50), support: { mode: 'XY', offset: 0 } }, 'Base');
  const pad = doc.add('PartDesign::Pad', { sketch: sk.id, length: 12 }, 'Plaque');
  const pts = newSketchData();
  pts.points.push({ id: 1, x: 10, y: 10 }); pts.geo.push({ id: 2, type: 'point', p: 1 }); pts.nextId = 3;
  const pos = doc.add('Sketcher::Sketch', { ...pts, support: { mode: 'XY', offset: 12 } }, 'Positions');
  const hole = doc.add('PartDesign::Hole', { sketch: pos.id, tap: 'tapped', size: 'M6', diameter: 6, extent: 'depth', depth: 10 }, 'Taraudage');
  const pat = doc.add('PartDesign::LinearPattern', { feature: hole.id, dir: 'X', length: 30, count: 3 }, 'Répétition');
  const fil = doc.add('PartDesign::Chamfer', { edges: [[25, 0, 12]], size: 1.5 }, 'Chanfrein');
  b.props.features.push(sk.id, pad.id, pos.id, hole.id, pat.id, fil.id); b.props.tip = fil.id;
  doc.recompute();
  const vOcc = volume(doc.cache.get(b.id).shape);
  assert.ok(doc.cache.get(fil.id).exact, doc.cache.get(fil.id).note);
  doc.setOcc(null);
  doc.recompute();
  const vMesh = volume(doc.cache.get(b.id).shape);
  near(vOcc, vMesh, vMesh * 0.003, 'même volume (filets compris) avec les deux moteurs');
});

await t('révolutions partielles (axes V et H) : même orientation dans les deux moteurs', () => {
  for (const axis of ['V', 'H']) for (const reversed of [false, true]) {
    const doc = new Doc();
    const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
    const s = rect(10, 6);
    s.points.forEach((q) => { q.x += 5; q.y += 3; });
    const sk = doc.add('Sketcher::Sketch', { ...s, support: { mode: 'XZ', offset: 0 } }, 'Profil');
    const rv = doc.add('PartDesign::Revolution', { sketch: sk.id, axis, angle: 90, reversed }, 'Révolution');
    const fil = doc.add('PartDesign::Fillet', { edges: [], radius: 0.5 }, 'Congé');
    b.props.features.push(sk.id, rv.id); b.props.tip = rv.id;
    doc.recompute();
    const m = doc.cache.get(b.id).shape.boundingBox();
    doc.setOcc(occ);
    // Passage forcé par le moteur exact : coque fictive retirée, on compare le solide exact maillé.
    const ox = { on: true, shape: null, tools: new Map(), threads: [], key: 'test' + axis + reversed };
    doc.cache.set(rv.id, { tool: null });
    doc.occStep(rv, ox, () => 1000);
    assert.ok(ox.on, ox.err);
    const me = occ.mesh(ox.shape, 0.01);
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < me.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], me.pos[i + k]); mx[k] = Math.max(mx[k], me.pos[i + k]); }
    for (let k = 0; k < 3; k++) { near(mn[k], m.min[k], 0.3, `axe ${axis}${reversed ? ' inversé' : ''} min[${k}]`); near(mx[k], m.max[k], 0.3, `axe ${axis}${reversed ? ' inversé' : ''} max[${k}]`); }
    void fil;
  }
});

await t('export STEP puis réimport', async () => {
  const s = occ.primitive('box', 20, 10, 5);
  const f = occ.fillet(s, [[20, 10, 2.5]], 2);
  const bytes = await occ.toSTEP([{ shape: f, name: 'Bloc' }]);
  assert.ok(new TextDecoder().decode(bytes.slice(0, 20)).startsWith('ISO-10303-21'), 'en-tête STEP');
  const back = await occ.fromSTEP(bytes);
  near(occ.volume(back), occ.volume(f), 1e-3, 'volume relu');
  const m = occ.mesh(back, 0.01);
  assert.ok(m.idx.length > 30);
});

console.log(`\n${n} tests réussis`);
