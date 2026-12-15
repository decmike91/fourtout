// Tests des booléens entre objets non solides : esquisses 2D et surfaces ouvertes.
import assert from 'node:assert/strict';
import { initGeom } from '../src/geom.js';
import { packPart } from '../src/meshio.js';
import { Doc } from '../src/model.js';
import { addRect, addCircle } from '../src/examples.js';
import { newSketchData } from '../src/model.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-3, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);
const sketch = (d, support, fill) => d.add('Sketcher::Sketch', { ...fill({ ...newSketchData(), support }) });

await t('esquisses : union, soustraction, intersection, différence symétrique', () => {
  const d = new Doc();
  const a = sketch(d, { mode: 'XY', offset: 0 }, (s) => addRect(s, 0, 0, 20, 10));
  const b = sketch(d, { mode: 'XY', offset: 0 }, (s) => addRect(s, 10, 0, 20, 10));
  const bo = d.add('Part::Boolean', { op: 'fuse', base: a.id, tools: [b.id] });
  const area = (op) => { bo.props.op = op; d.recompute(); const e = d.cache.get(bo.id); assert.equal(e.error, null, e.error); return e.area; };
  near(area('fuse'), 300); near(area('cut'), 100); near(area('common'), 100); near(area('xor'), 200);
  assert.equal(d.displayShapes().length, 0, 'une forme 2D n\'est pas un solide');
});

await t('esquisses : trou circulaire puis extrusion du résultat 2D', () => {
  const d = new Doc();
  const a = sketch(d, { mode: 'XY', offset: 5 }, (s) => addRect(s, -10, -10, 20, 20));
  const c = sketch(d, { mode: 'XY', offset: 5 }, (s) => addCircle(s, 0, 0, 4));
  const bo = d.add('Part::Boolean', { op: 'cut', base: a.id, tools: [c.id] });
  const ex = d.add('Part::Extrusion', { sketch: bo.id, length: 3 });
  d.recompute();
  near(d.cache.get(bo.id).area, 400 - Math.PI * 16, 0.2);
  const sh = d.cache.get(ex.id).shape;
  near(sh.volume(), (400 - Math.PI * 16) * 3, 0.6);
  near(sh.boundingBox().min[2], 5); near(sh.boundingBox().max[2], 8);
});

await t('esquisses : plans différents refusés, esquisse + volume refusé', () => {
  const d = new Doc();
  const a = sketch(d, { mode: 'XY', offset: 0 }, (s) => addRect(s, 0, 0, 10, 10));
  const b = sketch(d, { mode: 'XY', offset: 3 }, (s) => addRect(s, 0, 0, 10, 10));
  const box = d.add('Part::Box');
  const b1 = d.add('Part::Boolean', { op: 'fuse', base: a.id, tools: [b.id] });
  const b2 = d.add('Part::Boolean', { op: 'cut', base: box.id, tools: [a.id] });
  d.recompute();
  assert.match(d.cache.get(b1.id).error, /même plan/);
  assert.match(d.cache.get(b2.id).error, /esquisse/);
});

// Plaque carrée ouverte 100 × 100 en z = 0.
function plate(d, name, size = 100, z = 0) {
  const pos = new Float32Array([0, 0, z, size, 0, z, size, size, z, 0, size, z]);
  const { key, b64 } = packPart({ pos, idx: new Uint32Array([0, 1, 2, 0, 2, 3]) });
  d.addBlob(key, b64);
  return d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', weld: 0, simplify: 0 }, name);
}

await t('surface ouverte : soustraction d\'un cylindre, union, différence symétrique', () => {
  const d = new Doc();
  const pl = plate(d, 'pont');
  const cyl = d.add('Part::Cylinder', { radius: 10, height: 20, placement: { pos: [50, 50, -10], rot: [0, 0, 0] } });
  const bo = d.add('Part::Boolean', { op: 'cut', base: pl.id, tools: [cyl.id], shellThickness: 2 });
  d.recompute();
  const e = d.cache.get(bo.id);
  assert.equal(e.error, null, e.error);
  near(e.shape.volume(), (10000 - Math.PI * 100) * 2, 3);
  assert.match(e.note, /2 mm/);
  bo.props.op = 'fuse'; d.recompute();
  near(d.cache.get(bo.id).shape.volume(), 20000 + Math.PI * 100 * 20 - Math.PI * 100 * 2, 30);
  bo.props.op = 'xor'; d.recompute();
  near(d.cache.get(bo.id).shape.volume(), 20000 + Math.PI * 100 * 20 - 2 * Math.PI * 100 * 2, 30);
  bo.props.op = 'common'; d.recompute();
  near(d.cache.get(bo.id).shape.volume(), Math.PI * 100 * 2, 3);
});

await t('deux surfaces ouvertes entre elles', () => {
  const d = new Doc();
  const a = plate(d, 'a'), b = plate(d, 'b', 50);
  const bo = d.add('Part::Boolean', { op: 'cut', base: a.id, tools: [b.id], shellThickness: 1 });
  d.recompute();
  near(d.cache.get(bo.id).shape.volume(), 10000 - 2500, 2);
});

await t('surface non manifold : coque par champ de distance', () => {
  const d = new Doc();
  // Trois triangles partageant une même arête (arête non manifold).
  const pos = new Float32Array([0, 0, 0, 10, 0, 0, 5, 8, 0, 5, -8, 0, 5, 0, 8]);
  const { key, b64 } = packPart({ pos, idx: new Uint32Array([0, 1, 2, 1, 0, 3, 0, 1, 4]) });
  d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', weld: 0, simplify: 0 });
  const box = d.add('Part::Box', { length: 100, width: 100, height: 100, placement: { pos: [-50, -50, -50], rot: [0, 0, 0] } });
  const bo = d.add('Part::Boolean', { op: 'common', base: box.id, tools: [m.id], shellThickness: 1 });
  d.recompute();
  const e = d.cache.get(bo.id);
  assert.equal(e.error, null, e.error);
  near(e.shape.volume(), 3 * 40 * 1, 25);
});

console.log(`\n${n} tests réussis`);
