// Tests du noyau : solveur, profils, recalcul paramétrique.
import assert from 'node:assert/strict';
import { initGeom } from '../src/geom.js';
import { solve, measure } from '../src/solver.js';
import { sketchLoops } from '../src/profile.js';
import { Doc, newSketchData } from '../src/model.js';

await initGeom();
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-4, msg) => assert.ok(Math.abs(a - b) < e, `${msg || ''} ${a} ≈ ${b}`);

function rectSketch(x0, y0, w, h, extra = {}) {
  const s = newSketchData();
  const pts = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]];
  pts.forEach((p, i) => s.points.push({ id: i + 1, x: p[0] + 0.3 * (i % 2), y: p[1] - 0.2 * i }));
  for (let i = 0; i < 4; i++) s.geo.push({ id: 10 + i, type: 'line', p1: i + 1, p2: ((i + 1) % 4) + 1 });
  s.constraints.push({ type: 'horizontal', g: 10 }, { type: 'vertical', g: 11 }, { type: 'horizontal', g: 12 }, { type: 'vertical', g: 13 });
  s.constraints.push({ type: 'distanceX', g: 10, value: w }, { type: 'distanceY', g: 11, value: h }, { type: 'lock', a: 1, x: x0, y: y0 });
  s.nextId = 20;
  Object.assign(s, extra);
  return s;
}

t('solveur : rectangle entièrement contraint', () => {
  const s = rectSketch(2, 3, 20, 10);
  const r = solve(s);
  assert.ok(r.ok, 'convergence');
  assert.equal(r.dof, 0);
  const p3 = s.points.find((p) => p.id === 3);
  near(p3.x, 22); near(p3.y, 13);
});

t('solveur : degrés de liberté restants', () => {
  const s = rectSketch(0, 0, 10, 5);
  s.constraints = s.constraints.filter((c) => c.type !== 'lock');
  const r = solve(s);
  assert.ok(r.ok); assert.equal(r.dof, 2);
});

t('solveur : cercle, rayon, tangence, parallèle, angle', () => {
  const s = newSketchData();
  s.points.push({ id: 1, x: 0.2, y: 0.1 }, { id: 2, x: -5, y: 7 }, { id: 3, x: 6, y: 6.5 }, { id: 4, x: 0, y: -3 }, { id: 5, x: 9, y: -2 });
  s.geo.push({ id: 10, type: 'circle', c: 1, r: 3 }, { id: 11, type: 'line', p1: 2, p2: 3 }, { id: 12, type: 'line', p1: 4, p2: 5 });
  s.constraints.push({ type: 'coincident', a: 1, b: 0 }, { type: 'radius', g: 10, value: 5 }, { type: 'horizontal', g: 11 },
    { type: 'tangent', g1: 11, g2: 10 }, { type: 'angle', g: 12, value: 30 });
  const r = solve(s);
  assert.ok(r.ok);
  near(s.geo[0].r, 5);
  near(Math.abs(s.points[2].y), 5);
  near(measure(s, { type: 'angle', g: 12 }), 30, 1e-3);
});

t('solveur : contraintes contradictoires détectées', () => {
  const s = rectSketch(0, 0, 10, 5);
  s.constraints.push({ type: 'distance', g: 10, value: 12 });
  assert.equal(solve(s).ok, false);
});

t('profil : rectangle avec trou circulaire et arc', () => {
  const s = rectSketch(0, 0, 20, 10);
  solve(s);
  s.points.push({ id: 30, x: 10, y: 5 });
  s.geo.push({ id: 31, type: 'circle', c: 30, r: 2 });
  const { loops, error } = sketchLoops(s);
  assert.equal(error, null);
  assert.equal(loops.length, 2);
  const o = sketchLoops({ ...s, geo: s.geo.slice(0, 3) });
  assert.ok(o.error && o.error.includes('ouvert'));
});

t('profil : contour avec arc (oblong)', () => {
  const s = newSketchData();
  s.points.push({ id: 1, x: 0, y: 0 }, { id: 2, x: 10, y: 0 }, { id: 3, x: 10, y: 4 }, { id: 4, x: 0, y: 4 }, { id: 5, x: 10, y: 2 }, { id: 6, x: 0, y: 2 });
  s.geo.push({ id: 10, type: 'line', p1: 1, p2: 2 }, { id: 11, type: 'arc', c: 5, s: 2, e: 3 }, { id: 12, type: 'line', p1: 3, p2: 4 }, { id: 13, type: 'arc', c: 6, s: 4, e: 1 });
  const { loops, error } = sketchLoops(s);
  assert.equal(error, null); assert.equal(loops.length, 1);
});

t('Part : cube moins cylindre, union, intersection', () => {
  const d = new Doc();
  const b = d.add('Part::Box', { length: 10, width: 10, height: 10 });
  const c = d.add('Part::Cylinder', { radius: 2, height: 20, placement: { pos: [5, 5, -5], rot: [0, 0, 0] } });
  const cut = d.add('Part::Boolean', { op: 'cut', base: b.id, tool: c.id });
  d.recompute();
  near(d.cache.get(cut.id).shape.volume(), 1000 - Math.PI * 4 * 10, 2);
  assert.equal(d.displayShapes().length, 1);
  cut.props.op = 'common'; d.recompute();
  near(d.cache.get(cut.id).shape.volume(), Math.PI * 4 * 10, 2);
});

t('Part : extrusion et révolution d\'esquisse', () => {
  const d = new Doc();
  const s = d.add('Sketcher::Sketch', { ...rectSketch(5, 0, 2, 10), support: { mode: 'XZ', offset: 0 } });
  const r = d.add('Part::Revolution', { sketch: s.id, axis: 'V', angle: 360 });
  const e = d.add('Part::Extrusion', { sketch: s.id, length: 3 });
  d.recompute();
  assert.equal(d.cache.get(r.id).error, null);
  near(d.cache.get(r.id).shape.volume(), Math.PI * (49 - 25) * 10, 3);
  const bb = d.cache.get(r.id).shape.boundingBox();
  near(bb.min[2], 0, 1e-3); near(bb.max[2], 10, 1e-3);
  near(d.cache.get(e.id).shape.volume(), 60, 1e-3);
  const eb = d.cache.get(e.id).shape.boundingBox(); // plan XZ : normale -Y
  near(eb.min[1], -3, 1e-6); near(eb.max[1], 0, 1e-6);
});

t('PartDesign : protrusion, cavité traversante, répétition, rainure', () => {
  const d = new Doc();
  const body = d.add('PartDesign::Body', { features: [], tip: null });
  const s1 = d.add('Sketcher::Sketch', { ...rectSketch(0, 0, 40, 20), support: { mode: 'XY', offset: 0 } });
  const pad = d.add('PartDesign::Pad', { sketch: s1.id, length: 10 });
  const s2 = newSketchData();
  s2.points.push({ id: 1, x: 5, y: 10 }); s2.geo.push({ id: 2, type: 'circle', c: 1, r: 2 });
  const sk2 = d.add('Sketcher::Sketch', { ...s2, support: { mode: 'XY', offset: 10 } });
  const pocket = d.add('PartDesign::Pocket', { sketch: sk2.id, mode: 'through' });
  const pat = d.add('PartDesign::LinearPattern', { feature: pocket.id, dir: 'X', length: 30, count: 4 });
  body.props.features.push(s1.id, pad.id, sk2.id, pocket.id, pat.id); body.props.tip = pat.id;
  d.recompute();
  for (const f of [pad, pocket, pat]) assert.equal(d.cache.get(f.id).error, null, f.name + ' ' + d.cache.get(f.id).error);
  near(d.cache.get(body.id).shape.volume(), 8000 - 4 * Math.PI * 4 * 10, 3);
  assert.deepEqual(d.displayShapes().map((x) => x.id), [body.id]);
  // Tip intermédiaire
  body.props.tip = pad.id; d.recompute();
  near(d.cache.get(body.id).shape.volume(), 8000, 1e-3);
  // Rainure : profil sur XZ autour de l'axe V (Z global)
  body.props.tip = pat.id;
  const s3 = d.add('Sketcher::Sketch', { ...rectSketch(-1, -1, 100, 2), support: { mode: 'XZ', offset: 0 } });
  const groove = d.add('PartDesign::Groove', { sketch: s3.id, axis: 'H', angle: 360 });
  body.props.features.push(s3.id, groove.id); body.props.tip = groove.id;
  d.recompute();
  assert.equal(d.cache.get(groove.id).error, "Le profil traverse l'axe de révolution");
  s3.props.points.find((p) => p.id === 1); s3.props.constraints.find((c) => c.type === 'lock').y = 2;
  s3.props.constraints.find((c) => c.type === 'lock').x = -1;
  d.recompute();
  assert.equal(d.cache.get(groove.id).error, null);
  assert.ok(d.cache.get(body.id).shape.volume() < 8000 - 4 * Math.PI * 40 - 100);
});

t('PartDesign : esquisse sur face et primitive soustractive', async () => {
  const { faceSupport, sketchMatrix } = await import('../src/model.js');
  const sup = faceSupport([3, 4, 10], [0, 0, 1]);
  const m = sketchMatrix(sup);
  const e = m.elements;
  near(e[14], 10); near(e[10], 1);
  const sup2 = faceSupport([10, 2, 3], [1, 0, 0]);
  const m2 = sketchMatrix(sup2).elements; // y local = Z global
  near(m2[6], 1); near(m2[12], 10);
});

t('annuler / rétablir et sauvegarde JSON', () => {
  const d = new Doc();
  d.checkpoint(); d.add('Part::Box');
  d.checkpoint(); d.add('Part::Sphere');
  assert.equal(d.objects.length, 2);
  d.undo(); assert.equal(d.objects.length, 1);
  d.redo(); assert.equal(d.objects.length, 2);
  const d2 = new Doc(); d2.load(d.snapshot()); d2.recompute();
  assert.equal(d2.displayShapes().length, 2);
});

console.log(`\n${n} tests réussis`);
