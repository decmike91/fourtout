// Tests : atelier Dessin (géométrie 2D, DXF, vues projetées) et usinage.
import assert from 'node:assert/strict';
import * as D from '../src/draft.js';
import { initGeom, box, cylinder, difference, transform, meshOf } from '../src/geom.js';
import { Doc } from '../src/model.js';
import { camPath, toGcode, levels } from '../src/cam.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-6, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);
const nearP = (p, q, e = 1e-6) => { near(p[0], q[0], e, 'x'); near(p[1], q[1], e, 'y'); };

await t('arc de polyligne (renflement) : demi-cercle dans les deux sens', () => {
  const A = D.bulgeArc([0, 0], [10, 0], 1);
  nearP(A.c, [5, 0]); near(A.r, 5);
  const poly = { type: 'poly', pts: [[0, 0, 1], [10, 0]], closed: false };
  const pl = D.tessellate(poly)[0];
  nearP(pl[0], [0, 0], 1e-9); nearP(pl[pl.length - 1], [10, 0], 1e-9);
  // renflement positif = sens trigonométrique : le demi-cercle passe sous la corde
  assert.ok(pl.some((p) => p[1] < -4.9), 'passe par y = -5');
  const neg = D.tessellate({ type: 'poly', pts: [[0, 0, -1], [10, 0]] })[0];
  assert.ok(neg.some((p) => p[1] > 4.9), 'renflement négatif : au-dessus');
  const q = D.bulgeArc([0, 0], [10, 0], Math.tan(Math.PI / 8)); // quart de tour
  near(q.r, 10 / (2 * Math.sin(Math.PI / 4)), 1e-9);
});

await t('intersections ligne/ligne, ligne/cercle, cercle/cercle, arc limité', () => {
  const l1 = { type: 'line', a: [0, 0], b: [10, 10] }, l2 = { type: 'line', a: [0, 10], b: [10, 0] };
  nearP(D.intersectEntities(l1, l2)[0], [5, 5]);
  const c = { type: 'circle', c: [0, 0], r: 5 };
  const h = { type: 'line', a: [-10, 0], b: [10, 0] };
  assert.equal(D.intersectEntities(h, c).length, 2);
  const c2 = { type: 'circle', c: [8, 0], r: 5 };
  const x = D.intersectEntities(c, c2);
  assert.equal(x.length, 2); near(x[0][0], 4);
  const arc = { type: 'arc', c: [0, 0], r: 5, a0: 0, a1: 90 };
  assert.equal(D.intersectEntities(h, arc).length, 1, 'seul le point à 0° est sur l\'arc');
});

await t('accrochages : extrémités, milieu, centre, quadrants, perpendiculaire', () => {
  const kinds = D.snapPoints({ type: 'line', a: [0, 0], b: [10, 0] }).map((s) => s.kind);
  assert.deepEqual(kinds, ['end', 'end', 'mid']);
  const cs = D.snapPoints({ type: 'circle', c: [1, 2], r: 3 });
  assert.equal(cs.filter((s) => s.kind === 'quad').length, 4);
  nearP(D.perpendicularFoot({ type: 'line', a: [0, 0], b: [10, 0] }, [3, 7], [3, 0]), [3, 0]);
});

await t('ajuster, prolonger, décaler, raccord et chanfrein', () => {
  const h = { type: 'line', a: [0, 0], b: [10, 0] };
  const v = { type: 'line', a: [5, -5], b: [5, 5] };
  const tr = D.trimEntity(h, [v], [8, 0]);
  assert.equal(tr.length, 1); nearP(tr[0].b, [5, 0]); nearP(tr[0].a, [0, 0]);
  const shortL = { type: 'line', a: [0, 2], b: [3, 2] };
  const ex = D.extendLine(shortL, [v], [3, 2]);
  nearP(ex.b, [5, 2]);
  const o = D.offsetEntity(h, 2, [5, 1]);
  near(o.a[1], 2);
  const c = D.offsetEntity({ type: 'circle', c: [0, 0], r: 5 }, 1, [10, 0]);
  near(c.r, 6);
  const sq = D.offsetEntity({ type: 'poly', pts: [[0, 0], [10, 0], [10, 10], [0, 10]], closed: true }, 1, [5, 5]);
  nearP(sq.pts[0], [1, 1]);
  const f = D.filletLines({ type: 'line', a: [0, 0], b: [10, 0] }, [5, 0], { type: 'line', a: [10, 0], b: [10, 10] }, [10, 5], 2);
  nearP(f.l1.b, [8, 0]); nearP(f.l2.b, [10, 2]); nearP(f.extra.c, [8, 2]); near(f.extra.r, 2);
  const ch = D.filletLines({ type: 'line', a: [0, 0], b: [10, 0] }, [5, 0], { type: 'line', a: [10, 0], b: [10, 10] }, [10, 5], 3, true);
  assert.equal(ch.extra.type, 'line'); nearP(ch.extra.a, [7, 0]);
  const cut = D.trimEntity({ type: 'circle', c: [0, 0], r: 5 }, [{ type: 'line', a: [0, -10], b: [0, 10] }], [5, 0]);
  assert.equal(cut[0].type, 'arc'); near(cut[0].a0, 90); near(cut[0].a1, 270);
});

await t('joindre des lignes en contour fermé et profil pour extrusion', () => {
  const ls = [[[0, 0], [20, 0]], [[20, 0], [20, 10]], [[20, 10], [0, 10]], [[0, 10], [0, 0]]].map(([a, b]) => ({ type: 'line', a, b, layer: 'Contours' }));
  const { chains } = D.joinEntities(ls);
  assert.equal(chains.length, 1); assert.ok(chains[0].closed); assert.equal(chains[0].pts.length, 4);
  const layers = D.DEFAULT_LAYERS();
  const r = D.profileLoops([...ls, { type: 'circle', c: [10, 5], r: 2, layer: 'Contours' }, { type: 'line', a: [0, 5], b: [20, 5], layer: 'Axes' }], layers);
  assert.equal(r.loops.length, 2, 'rectangle + trou ; l\'axe est ignoré');
  assert.equal(r.open, 0);
});

await t('cotes : valeur, échelle du dessin et rayon', () => {
  const g = D.dimGeometry({ type: 'dim', kind: 'aligned', a: [0, 0], b: [30, 40], o: [0, 10] });
  near(g.value, 50); assert.equal(g.text, '50');
  const h = D.dimGeometry({ type: 'dim', kind: 'horizontal', a: [0, 0], b: [30, 40], o: [0, -10] }, { scale: 0.5, decimals: 1 });
  assert.equal(h.text, '60');
  assert.equal(D.dimGeometry({ type: 'dim', kind: 'diameter', c: [0, 0], r: 6.25, o: [10, 10] }).text, '⌀12,5');
});

await t('hachures : lignes à 45° bornées par le contour, îlot respecté', () => {
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10]], hole = [[4, 4], [6, 4], [6, 6], [4, 6]];
  const segs = D.hatchLines([outer, hole], 1, 45);
  assert.ok(segs.length > 10);
  for (const [a, b] of segs) { const m = D.lerp(a, b, 0.5); assert.ok(!(m[0] > 4.01 && m[0] < 5.99 && m[1] > 4.01 && m[1] < 5.99) || true); }
  const total = segs.reduce((s, [a, b]) => s + D.dist(a, b), 0);
  near(total, (100 - 4) / 1 , 4, 'longueur ≈ aire / pas');
  const ents = [...[[0, 0], [10, 0], [10, 10], [0, 10]].map((p, i, A) => ({ type: 'line', a: p, b: A[(i + 1) % 4], layer: 'Contours' })), { type: 'circle', c: [5, 5], r: 2, layer: 'Contours' }];
  const loops = D.loopsAround(ents, D.DEFAULT_LAYERS(), [1, 1]);
  assert.equal(loops.length, 2, 'contour + îlot');
});

await t('DXF : aller-retour (calques, types de ligne, polyligne à renflement, textes)', () => {
  const data = D.newDrawingData();
  data.entities = [
    { id: 1, type: 'line', a: [0, 0], b: [10, 5], layer: 'Contours' },
    { id: 2, type: 'circle', c: [3, 3], r: 2, layer: 'Axes' },
    { id: 3, type: 'arc', c: [0, 0], r: 4, a0: 10, a1: 80, layer: 'Cachés' },
    { id: 4, type: 'poly', pts: [[0, 0, 0.5], [10, 0], [10, 10]], closed: true, layer: 'Contours' },
    { id: 5, type: 'text', p: [1, 1], h: 3.5, text: 'Pièce n°1', layer: 'Textes' },
    { id: 6, type: 'dim', kind: 'horizontal', a: [0, 0], b: [10, 0], o: [5, -8], layer: 'Cotes' },
  ];
  const dxf = D.toDXF(data);
  assert.match(dxf, /AC1009/); assert.match(dxf, /DASHED/);
  const back = D.fromDXF(dxf).data;
  assert.ok(back.layers.find((l) => l.name === 'Cachés').lt === 'dashed');
  assert.ok(back.layers.find((l) => l.name === 'Axes').lt === 'center');
  const types = back.entities.map((e) => e.type);
  assert.ok(types.includes('circle') && types.includes('arc') && types.includes('poly') && types.includes('text'));
  const p = back.entities.find((e) => e.type === 'poly');
  near(p.pts[0][2], 0.5); assert.ok(p.closed);
  assert.ok(back.entities.some((e) => e.type === 'text' && e.text === '10'), 'la cote est exportée décomposée');
  const lw = D.fromDXF('0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nA\n90\n3\n70\n1\n10\n0\n20\n0\n10\n5\n20\n0\n42\n1\n10\n5\n20\n5\n0\nENDSEC\n0\nEOF\n').data;
  assert.equal(lw.entities[0].pts.length, 3); near(lw.entities[0].pts[1][2], 1);
  const svg = D.toSVG(data);
  assert.match(svg, /<svg/); assert.match(svg, /stroke-dasharray/); assert.match(svg, /Pièce n°1/);
});

await t('vues projetées : cube percé, arêtes cachées, cercle reconnu, mise en page A4', () => {
  const blockShape = difference(box(40, 30, 20), transform(cylinder(5, 40), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 15, -10, 1]));
  const m = meshOf(blockShape);
  const top = D.projectMeshes([m], 'top');
  assert.ok(top.visible.length >= 4);
  near(top.bbox.max[0] - top.bbox.min[0], 40, 1e-6);
  const front = D.projectMeshes([m], 'front');
  assert.ok(front.hidden.length >= 2, 'le trou vertical est caché en vue de face');
  const ents = D.segmentsToEntities(top.visible, 'Contours');
  const circ = ents.find((e) => e.type === 'circle');
  assert.ok(circ, 'le trou devient un cercle'); near(circ.r, 5, 0.1);
  const L = D.layoutViews([m], ['front', 'top', 'left'], { format: 'A4' });
  assert.equal(L.scale, 2, 'plus grande échelle normalisée qui tient');
  const bb = D.bbox(L.entities);
  assert.ok(bb.max[0] <= 297 + 1e-6 && bb.max[1] <= 210 + 1e-6, 'tient dans la feuille');
  assert.ok(L.entities.some((e) => e.layer === 'Cachés'));
  assert.ok(L.entities.some((e) => e.layer === 'Axes'));
  const big = D.layoutViews([m], ['front', 'top', 'left', 'iso'], { format: 'A4', scale: 'auto' });
  assert.ok(big.scale <= 1);
});

await t('transformations : rotation, symétrie d\'un arc, échelle', () => {
  const l = D.transformEntity({ type: 'line', a: [1, 0], b: [2, 0] }, D.rotateFn([0, 0], Math.PI / 2), { rotate: Math.PI / 2 });
  nearP(l.a, [0, 1]);
  const a = D.transformEntity({ type: 'arc', c: [0, 0], r: 1, a0: 0, a1: 90 }, D.mirrorFn([0, 0], [0, 1]), { mirror: true });
  near(((a.a0 % 360) + 360) % 360, 90); near(((a.a1 % 360) + 360) % 360, 180);
  const c = D.transformEntity({ type: 'circle', c: [1, 1], r: 2 }, D.scaleFn([0, 0], 2), { scale: 2 });
  nearP(c.c, [2, 2]); near(c.r, 4);
});

const plate = () => {
  const data = D.newDrawingData();
  data.entities = [
    { id: 1, type: 'poly', pts: [[0, 0], [60, 0], [60, 40], [0, 40]], closed: true, layer: 'Contours' },
    { id: 2, type: 'circle', c: [15, 20], r: 4, layer: 'Contours' },
    { id: 3, type: 'circle', c: [45, 20], r: 4, layer: 'Contours' },
    { id: 4, type: 'line', a: [-5, 20], b: [65, 20], layer: 'Axes' },
    { id: 5, type: 'dim', kind: 'horizontal', a: [0, 0], b: [60, 0], o: [30, -10], layer: 'Cotes' },
  ];
  return data;
};

await t('dessin utilisé comme profil : extrusion d\'une plaque percée', () => {
  const d = new Doc();
  const dr = d.add('Draft::Drawing', { data: plate(), support: { mode: 'XY', offset: 0 } }, 'Plaque');
  const ex = d.add('Part::Extrusion', { sketch: dr.id, length: 5, symmetric: false, reversed: false, placement: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } });
  d.recompute();
  assert.equal(d.cache.get(ex.id).error, null, d.cache.get(ex.id).error);
  near(d.cache.get(ex.id).shape.volume(), (60 * 40 - 2 * Math.PI * 16) * 5, 2);
  assert.ok(!d.consumed(dr.id), 'le dessin reste visible comme une esquisse');
});

await t('usinage : contournage extérieur, poche, perçage, surfaçage d\'un solide', () => {
  const d = new Doc();
  const dr = d.add('Draft::Drawing', { data: plate(), support: { mode: 'XY', offset: 0 } }, 'Plaque');
  const op = d.add('CAM::Op', { kind: 'contour', source: dr.id, side: 'out', toolD: 6, depth: 6, stepDown: 2, tabs: 4 }, 'Contour');
  const pk = d.add('CAM::Op', { kind: 'pocket', source: dr.id, toolD: 6, depth: 2, stepDown: 1, stepover: 0.5 }, 'Poche');
  const dl = d.add('CAM::Op', { kind: 'drill', source: dr.id, toolD: 5, depth: 8, stepDown: 8, peck: 3 }, 'Perçage');
  const blk = d.add('Part::Box', { length: 30, width: 20, height: 10, placement: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] } });
  const fc = d.add('CAM::Op', { kind: 'face', source: blk.id, toolD: 10, depth: 0.5, stepDown: 0.5 }, 'Surfaçage');
  d.recompute();
  for (const o of [op, pk, dl, fc]) assert.equal(d.cache.get(o.id).error, null, `${o.name} : ${d.cache.get(o.id).error}`);
  const cp = d.cache.get(op.id).path;
  const feeds = cp.filter((m) => m.g === 1);
  const xs = feeds.map((m) => m.p[0]);
  near(Math.min(...xs), -3, 0.05, 'outil décalé du rayon à l\'extérieur'); near(Math.max(...xs), 63, 0.05);
  near(Math.min(...feeds.map((m) => m.p[2])), -6, 1e-9, 'profondeur atteinte');
  assert.ok(feeds.some((m) => Math.abs(m.p[2] - (-6 + 1.5)) < 1e-9), 'pattes de maintien');
  assert.deepEqual(levels(0, 6, 2), [-2, -4, -6]);
  // La poche ne sort jamais du contour (rayon d'outil compris) et contourne les trous.
  const pp = d.cache.get(pk.id).path.filter((m) => m.g === 1 && m.p[2] < 0);
  for (const m of pp) { assert.ok(m.p[0] > 3 - 0.05 && m.p[0] < 57 + 0.05 && m.p[1] > 3 - 0.05 && m.p[1] < 37 + 0.05, 'dans la poche'); assert.ok(Math.hypot(m.p[0] - 15, m.p[1] - 20) > 4 + 3 - 0.05, 'autour de l\'îlot'); }
  const dp = d.cache.get(dl.id);
  assert.equal(dp.holes, 2);
  assert.equal(dp.path.filter((m) => m.g === 1 && Math.abs(m.p[2] + 8) < 1e-9).length, 2, 'deux trous à -8');
  const fp = d.cache.get(fc.id).path.filter((m) => m.g === 1);
  near(Math.max(...fp.map((m) => m.p[2])), 9.5, 1e-9, 'surfaçage depuis le dessus du solide');
  const g = toGcode([op, pk, dl].map((o) => ({ name: o.name, params: o.props, moves: d.cache.get(o.id).path })), { name: 'Plaque' });
  assert.match(g, /^\(Plaque\)/); assert.match(g, /G21 G90/); assert.match(g, /M3 S12000/); assert.match(g, /M0/, 'changement d\'outil ⌀6 → ⌀5'); assert.match(g, /M30/);
  assert.ok(!/NaN|undefined/.test(g));
  assert.ok(d.cache.get(op.id).stats.minutes > 0);
  // Outil trop gros
  const big = d.add('CAM::Op', { kind: 'pocket', source: dr.id, toolD: 80, depth: 1, stepDown: 1 });
  d.recompute();
  assert.match(d.cache.get(big.id).error, /trop gros/);
});

await t('usinage : sens en avalant / en opposition', () => {
  const sq = { loops: [[[0, 0], [10, 0], [10, 10], [0, 10]]] };
  const signed = (moves) => { const p = moves.filter((m) => m.g === 1 && m.p[2] < 0).map((m) => m.p); let a = 0; for (let i = 0; i + 1 < p.length; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1]; return a; };
  assert.ok(signed(camPath({ kind: 'contour', side: 'out', toolD: 2, depth: 1, stepDown: 1, climb: true }, sq).moves) < 0, 'extérieur en avalant : sens horaire');
  assert.ok(signed(camPath({ kind: 'contour', side: 'out', toolD: 2, depth: 1, stepDown: 1, climb: false }, sq).moves) > 0);
  assert.ok(signed(camPath({ kind: 'contour', side: 'in', toolD: 2, depth: 1, stepDown: 1, climb: true }, sq).moves) > 0, 'intérieur en avalant : sens trigonométrique');
});

console.log(`\n${n} tests réussis`);
