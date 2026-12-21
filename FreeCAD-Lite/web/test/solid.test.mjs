// Tests de l'atelier Conception : paramètres et expressions, historique (retour arrière, suppression),
// perçages, extrusion « intersection » et « à travers tout ».
import assert from 'node:assert/strict';
import { initGeom, volume } from '../src/geom.js';
import { Doc, newSketchData, applyHolePreset } from '../src/model.js';
import { evaluate, parseAssign, renameRef, refsOf } from '../src/expr.js';

await initGeom();
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-3, msg) => assert.ok(Math.abs(a - b) < e, `${msg || ''} ${a} ≈ ${b}`);

function rect(w, h, extra = {}) {
  const s = newSketchData();
  const P = [[0, 0], [w, 0], [w, h], [0, h]];
  P.forEach((p, i) => s.points.push({ id: i + 1, x: p[0], y: p[1] }));
  for (let i = 0; i < 4; i++) s.geo.push({ id: 10 + i, type: 'line', p1: i + 1, p2: ((i + 1) % 4) + 1 });
  s.constraints.push({ id: 30, type: 'horizontal', g: 10 }, { id: 31, type: 'vertical', g: 11 }, { id: 32, type: 'horizontal', g: 12 }, { id: 33, type: 'vertical', g: 13 },
    { id: 34, type: 'distanceX', g: 10, value: w }, { id: 35, type: 'distanceY', g: 11, value: h }, { id: 36, type: 'lock', a: 1, x: 0, y: 0 });
  s.nextId = 40;
  return { ...s, ...extra };
}
function plate(doc, w = 60, h = 40, th = 8) {
  const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
  const sk = doc.add('Sketcher::Sketch', { ...rect(w, h), support: { mode: 'XY', offset: 0 } }, 'Base');
  const pad = doc.add('PartDesign::Pad', { sketch: sk.id, length: th }, 'Extrusion');
  b.props.features.push(sk.id, pad.id); b.props.tip = pad.id;
  return { b, sk, pad };
}
function points(doc, pts, offset = 8) {
  const s = newSketchData();
  let id = 1;
  for (const [x, y] of pts) { s.points.push({ id, x, y }); s.geo.push({ id: id + 1, type: 'point', p: id }); id += 2; }
  s.nextId = id;
  return doc.add('Sketcher::Sketch', { ...s, support: { mode: 'XY', offset } }, 'Positions');
}

t('expressions : unités, fonctions, paramètres, virgule décimale', () => {
  const P = { largeur: 40 };
  near(evaluate('2 * largeur + 5 mm', (k) => P[k]), 85);
  near(evaluate('1 in + 3 mm'), 28.4);
  near(evaluate('2,5 cm'), 25);
  near(evaluate('max(2, 5) + if(gt(3, 2), 1, 0)'), 6);
  near(evaluate('sqrt(16) ^ 2 % 5'), 1);
  assert.deepEqual(parseAssign('epaisseur = 12'), { name: 'epaisseur', expr: '12' });
  assert.equal(renameRef('a*2 + ab + a', 'a', 'L'), 'L*2 + ab + L');
  assert.deepEqual(refsOf('2*a + max(b, Corps.x)'), ['a', 'b', 'Corps.x']);
  assert.throws(() => evaluate('x + 1'), /inconnu/);
});

t('paramètres : la valeur pilote la fonction et la reconstruction suit', () => {
  const doc = new Doc();
  const { b, pad } = plate(doc);
  doc.params.push({ name: 'ep', expr: '5', comment: '' }, { name: 'double', expr: 'ep * 2', comment: '' });
  pad.exprs = { length: 'double' };
  doc.recompute();
  near(pad.props.length, 10);
  near(volume(doc.cache.get(b.id).shape), 60 * 40 * 10, 1);
  doc.params[0].expr = '3 mm';
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), 60 * 40 * 6, 1);
  // Référence à une propriété d'objet.
  doc.params.push({ name: 'triple', expr: 'Extrusion.length * 3 / 2', comment: '' });
  doc.recompute();
  near(doc.paramVals.get('triple'), 9);
  // Erreurs : paramètre inconnu, référence circulaire, valeur sous le minimum.
  doc.params.push({ name: 'boucle', expr: 'boucle + 1', comment: '' });
  pad.exprs.length = 'inconnu * 2';
  doc.recompute();
  assert.match(doc.paramErrs.get('boucle'), /circulaire/);
  assert.match(doc.exprErrs.get(pad.id).length, /inconnu/);
  assert.deepEqual(doc.usersOf('ep', refsOf), ['paramètre double']);
});

t('cotes d\'esquisse pilotées par une expression', () => {
  const doc = new Doc();
  const { b, sk } = plate(doc);
  doc.params.push({ name: 'L', expr: '80', comment: '' });
  sk.props.constraints.find((c) => c.type === 'distanceX').expr = 'L';
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), 80 * 40 * 8, 1);
});

t('historique : marqueur de retour arrière et suppression d\'une étape', () => {
  const doc = new Doc();
  const { b, pad } = plate(doc);
  const pos = points(doc, [[15, 20], [45, 20]]);
  const hole = doc.add('PartDesign::Hole', { sketch: pos.id, diameter: 6, extent: 'through' }, 'Perçage');
  b.props.features.push(pos.id, hole.id); b.props.tip = hole.id;
  doc.recompute();
  const full = 60 * 40 * 8, holes = 2 * Math.PI * 9 * 8;
  near(volume(doc.cache.get(b.id).shape), full - holes, 3);
  assert.deepEqual(doc.historyItems().map((o) => o.name), ['Base', 'Extrusion', 'Positions', 'Perçage']);
  doc.data.rollback = pad.id;
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), full, 1);
  assert.ok(doc.cache.get(hole.id).off && doc.cache.get(pos.id).off);
  doc.data.rollback = 0;
  doc.recompute();
  assert.ok(!doc.cache.get(b.id).shape && !doc.cache.get(b.id).error, 'tout est avant le marqueur : corps vide sans erreur');
  delete doc.data.rollback;
  hole.suppressed = true;
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), full, 1);
});

t('perçages : passage de vis, lamage, fraisure, taraudage', () => {
  const doc = new Doc();
  const { b } = plate(doc, 60, 40, 10);
  const pos = points(doc, [[30, 20]], 10);
  const hole = doc.add('PartDesign::Hole', { sketch: pos.id, tap: 'clearance', size: 'M6', fit: 'normal', head: 'counterbore', extent: 'through' }, 'Perçage');
  applyHolePreset(hole);
  near(hole.props.diameter, 6.6); near(hole.props.cbDiameter, 11); near(hole.props.cbDepth, 6.4);
  b.props.features.push(pos.id, hole.id); b.props.tip = hole.id;
  doc.recompute();
  const v0 = 60 * 40 * 10;
  const expect = v0 - Math.PI * (3.3 ** 2 * (10 - 6.4) + 5.5 ** 2 * 6.4);
  near(volume(doc.cache.get(b.id).shape), expect, expect * 0.01);
  hole.props.head = 'countersink';
  doc.recompute();
  assert.ok(volume(doc.cache.get(b.id).shape) < v0 - Math.PI * 3.3 ** 2 * 10);
  hole.props.tap = 'tapped'; hole.props.head = 'none'; applyHolePreset(hole);
  near(hole.props.diameter, 6);
  hole.props.extent = 'depth'; hole.props.depth = 8;
  doc.recompute();
  const v = volume(doc.cache.get(b.id).shape);
  assert.ok(!doc.cache.get(hole.id).error, doc.cache.get(hole.id).error);
  assert.ok(v < v0 - Math.PI * 2.4 ** 2 * 8 && v > v0 - Math.PI * 3.2 ** 2 * 8, `trou taraudé entre le fond et le sommet du filet (${v})`);
  // Esquisse sans point : erreur explicite.
  const vide = doc.add('Sketcher::Sketch', { ...newSketchData(), support: { mode: 'XY', offset: 10 } }, 'Vide');
  hole.props.sketch = vide.id;
  doc.recompute();
  assert.match(doc.cache.get(hole.id).error, /aucun point/);
});

t('extrusion : intersection avec le corps', () => {
  const doc = new Doc();
  const { b } = plate(doc, 60, 40, 10);
  const sk2 = doc.add('Sketcher::Sketch', { ...rect(20, 20), support: { mode: 'XY', offset: 0 } }, 'Carré');
  const pad2 = doc.add('PartDesign::Pad', { sketch: sk2.id, length: 30, op: 'common' }, 'Inter');
  b.props.features.push(sk2.id, pad2.id); b.props.tip = pad2.id;
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), 20 * 20 * 10, 1);
});

t('congé et chanfrein maillés : arêtes droites et circulaires, désignées par un point', () => {
  const doc = new Doc();
  const { b } = plate(doc, 60, 40, 10);
  const pos = points(doc, [[20, 20]], 10);
  const hole = doc.add('PartDesign::Hole', { sketch: pos.id, diameter: 10, extent: 'through' }, 'Perçage');
  const fil = doc.add('PartDesign::Fillet', { edges: [[60, 40, 5], [0, 40, 5]], radius: 5 }, 'Congé');
  const ch = doc.add('PartDesign::Chamfer', { edges: [[30, 0, 10], [25, 20, 10]], size: 1 }, 'Chanfrein');
  b.props.features.push(pos.id, hole.id, fil.id, ch.id); b.props.tip = ch.id;
  doc.recompute();
  for (const o of [hole, fil, ch]) assert.ok(!doc.cache.get(o.id).error, o.name + ' : ' + doc.cache.get(o.id).error);
  const v0 = 60 * 40 * 10 - Math.PI * 25 * 10;
  const vf = 2 * 10 * 25 * (1 - Math.PI / 4);
  const v = volume(doc.cache.get(b.id).shape);
  near(v, v0 - vf - 0.5 * 60 - 0.5 * 2 * Math.PI * (5 + 1 / 3), 3, 'volume après congés et chanfreins');
  // Un point hors de toute arête : message clair.
  fil.props.edges = [[30, 20, 10]];
  doc.recompute();
  assert.match(doc.cache.get(fil.id).error, /Aucune arête vive/);
});

t('coque maillée : face du dessus ouverte', () => {
  const doc = new Doc();
  const { b } = plate(doc, 60, 40, 10);
  const sh = doc.add('PartDesign::Thickness', { faces: [{ p: [30, 20, 10], n: [0, 0, 1] }], thickness: 2 }, 'Coque');
  b.props.features.push(sh.id); b.props.tip = sh.id;
  doc.recompute();
  near(volume(doc.cache.get(b.id).shape), 60 * 40 * 10 - 56 * 36 * 8, 1);
});

t('tôlerie : plaque, deux bords tombés, développé', () => {
  const doc = new Doc();
  const sk = doc.add('Sketcher::Sketch', { ...rect(100, 50), support: { mode: 'XY', offset: 0 } }, 'Profil');
  const tole = doc.add('Sheet::Metal', { sketch: sk.id, thickness: 2, radius: 2, k: 0.44, flanges: [{ mid: [50, 0], length: 20, angle: 90, up: true }, { mid: [100, 25], length: 15, angle: 90, up: false }] }, 'Tôle');
  doc.recompute();
  const e = doc.cache.get(tole.id);
  assert.ok(!e.error, e.error);
  const vBend = (L) => Math.PI / 2 * ((4 ** 2) - (2 ** 2)) / 2 * L;
  const expect = 100 * 50 * 2 + vBend(100) + 2 * 20 * 100 + vBend(50) + 2 * 15 * 50;
  near(volume(e.shape), expect, expect * 0.01);
  const bb = e.shape.boundingBox();
  near(bb.min[1], -(2 + 2 + 0), 0.05); near(bb.max[2], 2 + 2 + 20, 0.05); near(bb.min[2], -(2 + 15), 0.05);
  const ba = Math.PI / 2 * (2 + 0.44 * 2);
  near(e.flat.area, 100 * 50 + 100 * (ba + 20) + 50 * (ba + 15), 0.5);
  assert.equal(e.flat.bends.length, 4);
});

console.log(`\n${n} tests réussis`);
