// Projet complet pour CNC Studio : rôles des contours, traduction des opérations, trous à percer.
import assert from 'node:assert/strict';
import { projetFromOps, roles } from '../src/cncprojet.js';

let n = 0;
const t = (nom, f) => { f(); n++; console.log('  ✓ ' + nom); };
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const cercle = (c, r, k = 48) => Array.from({ length: k }, (_, i) => [c[0] + r * Math.cos((2 * Math.PI * i) / k), c[1] + r * Math.sin((2 * Math.PI * i) / k)]);
const plaque = [rect(0, 0, 60, 40), cercle([15, 20], 4), cercle([45, 20], 4), rect(25, 10, 35, 30)];
const src = { loops: plaque, holes: [{ c: [15, 20], d: 8 }, { c: [45, 20], d: 8 }] };

t('rôles : extérieur et trous (pair-impair)', () => {
  assert.deepEqual(roles(plaque), ['exterieur', 'trou', 'trou', 'trou']);
  assert.deepEqual(roles([rect(0, 0, 100, 100), rect(10, 10, 90, 90), rect(20, 20, 30, 30)]), ['exterieur', 'trou', 'exterieur']);
});

t('contournage extérieur : contour dehors, trous dedans, ponts sur l\'extérieur seulement', () => {
  const p = projetFromOps([{ nom: 'Contour', srcId: 3, srcNom: 'Plaque', src, props: { kind: 'contour', side: 'out', toolD: 6, depth: 6, stepDown: 2, tabs: 4, tabW: 5, tabH: 1, tool: 7, toolName: 'Fraise 2T Ø6', feed: 450, plunge: 140, spindle: 9000 } }]);
  assert.equal(p.geometries.length, 1); assert.equal(p.geometries[0].contours.length, 4);
  const [a, b] = p.operations;
  assert.equal(a.nom, 'Contour (extérieur)'); assert.deepEqual(a.contours, [0]);
  assert.equal(a.params.op, 'contour'); assert.equal(a.params.side, 'exterieur'); assert.equal(a.params.z_depth, -6); assert.equal(a.params.ap, 2);
  assert.equal(a.params.tabs, true); assert.equal(a.params.tab_count, 4); assert.equal(a.params.tool_dia, 6); assert.equal(a.params.rpm, 9000);
  assert.equal(a.outil.numero, 7);
  assert.equal(b.params.side, 'interieur'); assert.equal(b.params.tabs, false); assert.deepEqual(b.contours, [1, 2, 3]);
});

t('poche, perçage (cercles du dessin réutilisés), surfaçage, gravure sur le trait', () => {
  const p = projetFromOps([
    { nom: 'Poche', srcId: 3, srcNom: 'Plaque', src, props: { kind: 'pocket', toolD: 3, depth: 1, stepDown: 1, finish: 0.2 } },
    { nom: 'Perçage', srcId: 3, srcNom: 'Plaque', src, props: { kind: 'drill', toolD: 5, depth: 8, peck: 3 } },
    { nom: 'Surfaçage', srcId: 9, srcNom: 'Bloc', src: { loops: [rect(0, 0, 30, 20)], holes: [], bounds: { min: [0, 0], max: [30, 20] } }, solid: { height: 10, min: [0, 0], max: [30, 20] }, props: { kind: 'face', toolD: 10, depth: 0.5, stepDown: 0.5 } },
    { nom: 'Gravure', srcId: 3, srcNom: 'Plaque', src, props: { kind: 'contour', side: 'on', toolD: 1, depth: 0.3 } },
  ]);
  const [po, pe, su, gr] = p.operations;
  assert.equal(po.params.op, 'poche'); assert.deepEqual(po.contours, [0, 1, 2, 3]); assert.equal(po.params.finish_pass, true); assert.equal(po.params.finish_offset, 0.2);
  assert.equal(pe.params.op, 'percage'); assert.deepEqual(pe.contours, [1, 2], 'les cercles du dessin servent au perçage'); assert.equal(pe.params.peck, true); assert.equal(pe.params.peck_depth, 3);
  assert.equal(su.params.op, 'surfacage'); assert.deepEqual(su.zone, [-2.5, -2.5, 32.5, 22.5]);
  assert.equal(gr.params.offset_comp, false); assert.equal(gr.contours.length, 4);
  assert.deepEqual(p.brut, { x0: 0, y0: 0, lx: 30, ly: 20, ep: 10 });
  assert.equal(p.geometries.length, 2);
});

t('trou d\'un solide sans contour correspondant : cercle ajouté pour le perçage ; départ sous la surface', () => {
  const p = projetFromOps([{ nom: 'Perçage', srcId: 5, srcNom: 'Bride', src: { loops: [rect(0, 0, 50, 50)], holes: [{ c: [25, 25], d: 6 }] }, props: { kind: 'drill', toolD: 6, depth: 10, top: -2 } }]);
  const g = p.geometries[0];
  assert.equal(g.contours.length, 2); assert.equal(g.contours[1].role, 'percage');
  assert.deepEqual(p.operations[0].contours, [1]); assert.equal(p.operations[0].params.z_depth, -12);
  assert.ok(p.notes.some((x) => /ramené à la surface/.test(x)));
});

console.log(`\n${n} tests réussis`);
