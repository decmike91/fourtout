// Tests : tenon-mortaise et filetages.
import assert from 'node:assert/strict';
import { initGeom } from '../src/geom.js';
import { Doc, applyThreadSize } from '../src/model.js';
import { principalFrame } from '../src/joints.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-3, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);
const pl = (x, y, z, rot = [0, 0, 0]) => ({ pos: [x, y, z], rot, scale: [1, 1, 1] });

// Traverse (rail) 100 × 30 × 60 qui vient buter contre un montant 40 × 60 × 200.
function frame(railX = 0, rot = [0, 0, 0]) {
  const d = new Doc();
  const rail = d.add('Part::Box', { length: 100, width: 30, height: 60, placement: pl(railX, 15, 70, rot) }, 'Traverse');
  const post = d.add('Part::Box', { length: 40, width: 60, height: 200, placement: pl(100, 0, 0) }, 'Montant');
  const ten = d.add('Part::Tenon', { piece: rail.id, other: post.id, thickness: 0, width: 0, length: 0, through: false, clearance: 0, extraDepth: 0, offsetV: 0, offsetW: 0, peg: 0 });
  const mor = d.add('Part::Mortise', { piece: post.id, joint: ten.id });
  return { d, rail, post, ten, mor };
}

await t('tenon et mortaise automatiques (règle du tiers), pièces cachées', () => {
  const { d, ten, mor, rail, post } = frame();
  d.recompute();
  const e = d.cache.get(ten.id), m = d.cache.get(mor.id);
  assert.equal(e.error, null, e.error); assert.equal(m.error, null, m.error);
  near(e.dims.thickness, 10); near(e.dims.width, 40); near(e.dims.length, 40 * 2 / 3);
  const tv = 10 * 40 * (80 / 3);
  near(e.shape.volume(), 100 * 30 * 60 + tv, 0.5);
  near(m.shape.volume(), 40 * 60 * 200 - tv, 0.5);
  near(e.shape.intersect(m.shape).volume(), 0, 1e-3, 'aucune interférence');
  assert.deepEqual(d.displayShapes().map((s) => s.id).sort(), [ten.id, mor.id].sort());
  void rail; void post;
});

await t('traverse qui pénètre, jeu, traversant et cheville', () => {
  const { d, ten, mor } = frame(10); // la traverse entre de 10 mm dans le montant
  Object.assign(ten.props, { thickness: 12, width: 36, through: true, clearance: 0.2, peg: 8 });
  d.recompute();
  const e = d.cache.get(ten.id), m = d.cache.get(mor.id);
  assert.equal(e.error, null, e.error);
  near(e.dims.length, 40); // à travers tout le montant
  const bb = e.shape.boundingBox();
  near(bb.max[0], 140, 1e-3, 'le tenon débouche de l\'autre côté');
  near(e.shape.intersect(m.shape).volume(), 0, 1e-3);
  // Le trou de cheville traverse les deux pièces.
  assert.ok(e.shape.genus() >= 1 && m.shape.genus() >= 1);
});

await t('pièce tournée à 30° : repère principal suivi', () => {
  const d = new Doc();
  const rail = d.add('Part::Box', { length: 100, width: 30, height: 30, placement: pl(-100, -15, 0, [0, 0, 0]) });
  const post = d.add('Part::Box', { length: 50, width: 120, height: 60, placement: pl(-10, -60, -15) });
  // On tourne l'ensemble de 30° autour de Z : pos' = R·pos, rotation 30°.
  const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6);
  for (const o of [rail, post]) { const [x, y, z] = o.props.placement.pos; o.props.placement.pos = [c * x - sn * y, sn * x + c * y, z]; o.props.placement.rot = [0, 0, 30]; }
  const ten = d.add('Part::Tenon', { piece: rail.id, other: post.id, thickness: 0, width: 0, length: 20, through: false, clearance: 0, extraDepth: 0, offsetV: 0, offsetW: 0, peg: 0 });
  const mor = d.add('Part::Mortise', { piece: post.id, joint: ten.id });
  d.recompute();
  const e = d.cache.get(ten.id);
  assert.equal(e.error, null, e.error);
  near(e.dims.length, 20); near(e.dims.thickness, 10, 1e-6); near(e.dims.width, 20, 1e-6);
  near(e.shape.intersect(d.cache.get(mor.id).shape).volume(), 0, 1e-3);
  const f = principalFrame({ pos: new Float32Array([0, 0, 0, 10, 0, 0, 0, 1, 0, 10, 1, 0, 0, 0, 1, 10, 0, 1, 0, 1, 1, 10, 1, 1]), numProp: 3, tri: new Uint32Array([0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7]) });
  near(Math.abs(f.axes[0].x) + Math.abs(f.axes[1].x) + Math.abs(f.axes[2].x), 1, 1e-6);
});

await t('pièces éloignées : message clair', () => {
  const { d, ten } = frame(-20);
  d.recompute();
  assert.match(d.cache.get(ten.id).error, /ne se touchent pas/);
});

await t('filetages : vis, tige, écrou, taraudage d\'une pièce', () => {
  const d = new Doc();
  const v = d.add('Part::Thread', { kind: 'screw', size: 'M8', length: 20, head: 'hex', clearance: 0.15, left: false });
  applyThreadSize(v);
  assert.equal(v.props.diameter, 8); assert.equal(v.props.pitch, 1.25);
  const e = d.add('Part::Thread', { kind: 'nut', size: 'M8', diameter: 8, pitch: 1.25, length: 20, clearance: 0.15, placement: pl(0, 0, 5.3) }); // hauteur quelconque
  const block = d.add('Part::Box', { length: 30, width: 30, height: 15, placement: pl(20, -15, 0) });
  const tap = d.add('Part::Thread', { kind: 'tap', size: 'M8', diameter: 8, pitch: 1.25, length: 15, clearance: 0.15, target: block.id, placement: pl(35, 0, 0) });
  d.recompute();
  for (const o of [v, e, tap]) assert.equal(d.cache.get(o.id).error, null, d.cache.get(o.id).error);
  const vs = d.cache.get(v.id).shape, es = d.cache.get(e.id).shape;
  near(vs.boundingBox().min[2], -5.3, 1e-6, 'tête sous z = 0');
  near(vs.intersect(es).volume(), 0, 1e-3, 'la vis tourne dans l\'écrou sans interférence');
  assert.equal(es.genus(), 1);
  const ts = d.cache.get(tap.id).shape;
  assert.ok(ts.volume() < 30 * 30 * 15 - Math.PI * 3.3 * 3.3 * 15 && ts.volume() > 30 * 30 * 15 - Math.PI * 4.2 * 4.2 * 15, 'trou fileté entre le diamètre du fond et le nominal');
  assert.ok(!d.displayShapes().some((s) => s.id === block.id), 'la pièce taraudée remplace l\'originale');
  const bad = d.add('Part::Thread', { kind: 'rod', size: 'custom', diameter: 4, pitch: 3, length: 10 });
  d.recompute();
  assert.match(d.cache.get(bad.id).error, /Pas trop grand/);
});

console.log(`\n${n} tests réussis`);
