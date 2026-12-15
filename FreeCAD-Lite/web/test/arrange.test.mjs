// Tests des outils d'arrangement : aligner, répartir, orientation, épaisseurs, placement universel.
import assert from 'node:assert/strict';
import { initGeom } from '../src/geom.js';
import { packPart } from '../src/meshio.js';
import { Doc, newSketchData } from '../src/model.js';
import { addRect } from '../src/examples.js';
import { arrangeTargets, worldBox, align, distribute, sameRotation, thicknessOf, setThickness } from '../src/arrange.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-4, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);
const pl = (x, y, z, rot = [0, 0, 0]) => ({ pos: [x, y, z], rot, scale: [1, 1, 1] });

function scene() {
  const d = new Doc();
  const a = d.add('Part::Box', { length: 10, width: 10, height: 10, placement: pl(0, 0, 0) });
  const b = d.add('Part::Cylinder', { radius: 5, height: 20, placement: pl(30, 7, 4) });
  const c = d.add('Part::Sphere', { radius: 3, placement: pl(80, -5, 12) });
  d.recompute();
  return { d, a, b, c };
}

await t('aligner sur le premier : bas, centre, haut', () => {
  const { d, a, b, c } = scene();
  align(d, [a.id, b.id, c.id], { axes: [2], mode: 'min', ref: 'first' }); d.recompute();
  for (const o of [b, c]) near(worldBox(d, o.id).min[2], 0);
  align(d, [a.id, b.id, c.id], { axes: [0, 1], mode: 'center', ref: 'first' }); d.recompute();
  for (const o of [b, c]) { const w = worldBox(d, o.id); near((w.min[0] + w.max[0]) / 2, 5, 0.05); near((w.min[1] + w.max[1]) / 2, 5, 0.05); }
  align(d, [a.id, b.id], { axes: [2], mode: 'max', ref: 'value', value: 50 }); d.recompute();
  near(worldBox(d, a.id).max[2], 50); near(worldBox(d, b.id).max[2], 50);
});

await t('répartir : espaces égaux et centres équidistants', () => {
  const { d, a, b, c } = scene();
  const gap = distribute(d, [c.id, a.id, b.id], { axis: 0, mode: 'gaps' }); d.recompute();
  const A = worldBox(d, a.id), B = worldBox(d, b.id), C = worldBox(d, c.id);
  near(B.min[0] - A.max[0], gap, 0.05); near(C.min[0] - B.max[0], gap, 0.05);
  distribute(d, [a.id, b.id, c.id], { axis: 0, mode: 'centers' }); d.recompute();
  const cx = (o) => { const w = worldBox(d, o.id); return (w.min[0] + w.max[0]) / 2; };
  near(cx(b) - cx(a), cx(c) - cx(b), 0.05);
  assert.throws(() => distribute(d, [a.id, b.id], { axis: 0 }), /trois/);
});

await t('même orientation que le premier, centre conservé', () => {
  const { d, a, b } = scene();
  a.props.placement.rot = [0, 0, 30]; d.recompute();
  const before = worldBox(d, b.id);
  sameRotation(d, [a.id, b.id]); d.recompute();
  assert.deepEqual(b.props.placement.rot, [0, 0, 30]);
  const after = worldBox(d, b.id);
  for (let k = 0; k < 3; k++) near((after.min[k] + after.max[k]) / 2, (before.min[k] + before.max[k]) / 2, 0.1);
});

await t('épaisseurs : plus petite dimension, axe imposé, objet tourné, ancrage', () => {
  const d = new Doc();
  const p1 = d.add('Part::Box', { length: 100, width: 50, height: 4, placement: pl(0, 0, 0) });
  const p2 = d.add('Part::Box', { length: 6, width: 80, height: 40, placement: pl(200, 0, 0, [0, 0, 45]) });
  d.recompute();
  near(thicknessOf(d, p1.id).value, 4); assert.equal(thicknessOf(d, p1.id).axis, 2);
  near(thicknessOf(d, p2.id).value, 6, 1e-3); assert.equal(thicknessOf(d, p2.id).axis, 0);
  const before = worldBox(d, p2.id);
  setThickness(d, [p1.id, p2.id], { value: 10, axis: 'auto', anchor: 'center' }); d.recompute();
  near(thicknessOf(d, p1.id).value, 10, 1e-4); near(thicknessOf(d, p2.id).value, 10, 1e-3);
  near(d.cache.get(p1.id).shape.volume(), 100 * 50 * 10, 1e-2);
  near(worldBox(d, p1.id).min[2], -3, 1e-4, 'centre conservé');
  const after = worldBox(d, p2.id);
  for (let k = 0; k < 3; k++) near((after.min[k] + after.max[k]) / 2, (before.min[k] + before.max[k]) / 2, 1e-3);
  setThickness(d, [p1.id], { value: 2, axis: 2, anchor: 'min' }); d.recompute();
  near(worldBox(d, p1.id).min[2], -3, 1e-4, 'côté minimum conservé'); near(worldBox(d, p1.id).max[2], -1, 1e-4);
});

await t('épaisseur d\'une surface ouverte, groupe, corps et extrusion déplacés', () => {
  const d = new Doc();
  const { key, b64 } = packPart({ pos: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]), idx: new Uint32Array([0, 1, 2, 0, 2, 3]) });
  d.addBlob(key, b64);
  const m = d.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', weld: 0, simplify: 0 });
  const body = d.add('PartDesign::Body', { features: [], tip: null });
  const s = d.add('Sketcher::Sketch', { ...addRect({ ...newSketchData(), support: { mode: 'XY', offset: 0 } }, 0, 0, 20, 20) });
  const pad = d.add('PartDesign::Pad', { sketch: s.id, mode: 'length', length: 5 });
  body.props.features.push(s.id, pad.id); body.props.tip = pad.id;
  const s2 = d.add('Sketcher::Sketch', { ...addRect({ ...newSketchData(), support: { mode: 'XY', offset: 0 } }, 0, 0, 5, 5) });
  const ex = d.add('Part::Extrusion', { sketch: s2.id, length: 7 });
  const g = d.add('App::Group', { items: [m.id, ex.id], open: true });
  d.recompute();
  const { ids, skipped } = arrangeTargets(d, [g.id, pad.id, s.id, s2.id]); // l'esquisse du corps désigne le corps
  assert.deepEqual(ids, [m.id, ex.id, body.id]);
  assert.deepEqual(skipped, [s2.name]);
  const rep = setThickness(d, [m.id, ex.id, body.id], { value: 3, axis: 'auto' }); d.recompute();
  assert.equal(rep[0].how, 'surface');
  assert.ok(d.cache.get(m.id).shape, 'la surface est devenue un solide de 3 mm');
  near(thicknessOf(d, body.id).value, 3, 1e-4); near(thicknessOf(d, ex.id).value, 3, 1e-4);
  align(d, [body.id, ex.id], { axes: [0], mode: 'min', ref: 'value', value: 100 }); d.recompute();
  near(worldBox(d, body.id).min[0], 100); near(worldBox(d, ex.id).min[0], 100);
});

console.log(`\n${n} tests réussis`);
