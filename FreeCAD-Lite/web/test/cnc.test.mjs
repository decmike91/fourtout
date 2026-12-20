// Tests : machines et outils de CNC Studio (durée avec accélérations, contrôles, G-code).
import assert from 'node:assert/strict';
import * as C from '../src/cncstudio.js';
import { camPath, toGcode } from '../src/cam.js';
import { initGeom } from '../src/geom.js';

await initGeom();
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const near = (a, b, e = 1e-6, m = '') => assert.ok(Math.abs(a - b) < e, `${m} ${a} ≈ ${b}`);

// Données telles que CNC Studio les enregistre (machines.json, outils.json, profils.json).
const donnees = {
  machines: {
    fraiseuse: { name: 'Fraiseuse atelier', kind: 'mill', max_spindle_rpm: 24000, min_spindle_rpm: 6000, axes: { X: { name: 'X', travel: 300, max_rate: 2000, accel: 200, enabled: true }, Y: { name: 'Y', travel: 180, max_rate: 2000, accel: 200, enabled: true }, Z: { name: 'Z', travel: 60, max_rate: 500, accel: 100, enabled: true } } },
  },
  outils: [
    { number: 1, name: 'Plaquette CNMG', kind: 'turning', diameter: 0 },
    { number: 7, name: 'Fraise 2T Ø6', kind: 'endmill', diameter: 6, rpm: 9000, feed: 450, plunge_feed: 140, depth_of_cut: 2.4 },
    { number: 4, name: 'Foret HSS Ø8', kind: 'drill', diameter: 8, rpm: 1500, feed: 200, plunge_feed: 200, depth_of_cut: 4 },
  ],
  profils: { 'Petite CNC 3018': { name: '3018', kind: 'mill', axes: { X: { travel: 300 }, Y: { travel: 180 }, Z: { travel: 45 } } } },
};

await t('machines de CNC Studio : postes enregistrés, valeurs par défaut, profils', () => {
  const ms = C.machinesFrom(donnees);
  assert.deepEqual(ms.map((m) => m.key), ['fraiseuse', 'laser', 'tour', 'profil:Petite CNC 3018']);
  const f = ms[0];
  assert.equal(f.name, 'Fraiseuse atelier'); assert.equal(f.axes.Z.travel, 60); assert.equal(f.axes.X.maxRate, 2000); assert.equal(f.spindleMin, 6000);
  assert.ok(ms[1].laser && /par défaut/.test(ms[1].label) && ms[1].axes.Z.enabled === false);
  assert.equal(C.machinesFrom(null)[0].axes.X.travel, 400, 'machines.json absent : fraiseuse par défaut de CNC Studio');
});

await t('outils : fraises et forets seulement, paramètres repris dans l\'opération', () => {
  const tl = C.toolsFrom(donnees);
  assert.deepEqual(tl.map((x) => x.number), [7, 4]);
  assert.equal(C.toolLabel(tl[0]), 'T7 Fraise 2T Ø6 (⌀6)');
  assert.deepEqual(C.paramsFromTool(tl[0], 'contour'), { tool: 7, toolName: 'Fraise 2T Ø6', toolD: 6, spindle: 9000, feed: 450, plunge: 140, stepDown: 2.4 });
  assert.equal(C.paramsFromTool(tl[1], 'drill').peck, 4);
});

await t('durée : accélérations et vitesses max de la machine', () => {
  const moves = [{ g: 0, p: [0, 0, 5] }, { g: 1, p: [100, 0, 5], f: 6000 }];
  const libre = C.timeline(moves, { feed: 6000 });
  near(libre[1], 100 / 6000);
  const m = C.machinesFrom(donnees)[0];
  const tl = C.timeline(moves, { feed: 6000 }, m);
  // limitée à 2000 mm/min, accélération 200 mm/s² : 100/2000 min + v/a
  near(tl[1], 100 / 2000 + 2000 / (200 * 3600), 1e-9);
  const court = C.timeline([{ g: 1, p: [0, 0, 0] }, { g: 1, p: [1, 0, 0], f: 2000 }], {}, m);
  near(court[1], 2 * Math.sqrt(1 / (200 * 3600)), 1e-9, 'déplacement trop court pour atteindre la vitesse');
});

await t('contrôles : course dépassée, avance et broche hors limites', () => {
  const m = C.machinesFrom(donnees)[0];
  const r = camPath({ kind: 'contour', side: 'out', toolD: 6, depth: 70, stepDown: 10, feed: 2500, spindle: 30000, top: 0 }, { loops: [[[0, 0], [320, 0], [320, 50], [0, 50]]] });
  const w = C.checkOps([{ name: 'Contour', params: { feed: 2500, plunge: 250, spindle: 30000 }, moves: r.moves }], m);
  assert.ok(w.some((x) => /course de la machine \(300 mm\)/.test(x) && /en X/.test(x)));
  assert.ok(w.some((x) => /en Z/.test(x)), 'profondeur plus grande que la course Z');
  assert.ok(w.some((x) => /avance 2500/.test(x)));
  assert.ok(w.some((x) => /broche 30000/.test(x)));
  const g = toGcode([{ name: 'Contour', params: { kind: 'contour', toolD: 6, depth: 70, spindle: 30000, tool: 7, toolName: 'Fraise 2T Ø6' }, moves: r.moves }], { machine: m });
  assert.match(g, /\(Machine : Fraiseuse atelier, broche 6000 à 24000 tr\/min\)/);
  assert.match(g, /M3 S24000/); assert.match(g, /T7 Fraise 2T Ø6/);
});

await t('CNC Studio neuf (sans outils.json) : bibliothèque par défaut, avances calculées, tour aligné', () => {
  const outils = C.toolsFrom({ outils: null });
  assert.equal(outils.length, 6, 'fraises et forets par défaut de CNC Studio');
  assert.ok(outils.some((x) => x.number === 7 && x.diameter === 6 && x.feed === 450));
  const calc = C.toolsFrom({ outils: [{ number: 3, name: 'F', kind: 'endmill', diameter: 4, flutes: 3, rpm: 10000, feed_per_tooth: 0.02 }] })[0];
  assert.equal(calc.feed, 600, 'avance = vitesse × dents × avance par dent'); assert.equal(calc.plunge, 200);
  const tour = C.machinesFrom({}).find((m) => m.kind === 'lathe');
  assert.equal(tour.axes.X.travel, 120); assert.equal(tour.axes.Z.travel, 400); assert.equal(tour.axes.Z.maxRate, 3000);
});

console.log(`\n${n} tests réussis`);
