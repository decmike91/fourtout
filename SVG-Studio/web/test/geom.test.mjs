import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const G = require('../src/geom.js');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('matrices : parse, produit, inverse', () => {
  const m = G.M.parse('translate(10,20) scale(2) rotate(90)');
  const p = G.M.apply(m, { x: 1, y: 0 });
  close(p.x, 10); close(p.y, 22);
  const q = G.M.apply(G.M.inv(m), p);
  close(q.x, 1); close(q.y, 0);
  assert.equal(G.M.toString(G.M.translate(3, 4)), 'translate(3,4)');
  assert.equal(G.M.toString(G.M.id()), '');
});

test('chemins relatifs, H/V, S, Q, T, Z', () => {
  const s = G.parsePath('m10 10 h20 v20 h-20 z m 50 0 l 10 0 10 10 z');
  assert.deepEqual(s.map((x) => x.c), ['M', 'L', 'L', 'L', 'Z', 'M', 'L', 'L', 'Z']);
  close(s[5].x, 60); close(s[7].y, 20);
  const c = G.parsePath('M0 0 C 0 10 10 10 10 0 S 20 -10 20 0 Q 25 10 30 0 T 40 0');
  assert.equal(c.length, 5);
  close(c[2].x1, 10); close(c[2].y1, -10); // réflexion S
  close(c[4].x, 40);
});

test('commandes après Z sans M', () => {
  const s = G.parsePath('M0 0 L10 0 L10 10 Z l 5 5');
  assert.deepEqual(s.map((x) => x.c), ['M', 'L', 'L', 'Z', 'M', 'L']);
  close(s[5].x, 5); close(s[5].y, 5);
});

test('arcs convertis en cubiques', () => {
  const s = G.parsePath('M 0 0 A 50 50 0 0 1 100 0');
  const last = s[s.length - 1];
  assert.equal(last.c, 'C'); close(last.x, 100); close(last.y, 0);
  const bb = G.segsBBox(s);
  close(bb.height, 50, 0.5); // demi-cercle : hauteur = rayon
  assert.ok(bb.y < -49, 'arc vers le haut (sweep=1 en repère y bas)');
});

test('nombres compacts (1.5.5, -1-2)', () => {
  const s = G.parsePath('M1.5.5L-1-2');
  close(s[0].x, 1.5); close(s[0].y, 0.5); close(s[1].x, -1); close(s[1].y, -2);
});

test('nœuds : aller-retour cercle fermé', () => {
  const segs = G.ellipseSegs(0, 0, 10, 10);
  const nodes = G.segsToNodes(segs);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].nodes.length, 4);
  assert.ok(nodes[0].closed);
  assert.equal(nodes[0].nodes[0].type, 'symm');
  const back = G.nodesToSegs(nodes);
  const bb = G.segsBBox(back);
  close(bb.width, 20, 1e-3); close(bb.height, 20, 1e-3);
});

test('rectangle arrondi et polygone', () => {
  const r = G.shapeSegs('rect', (k) => ({ x: 0, y: 0, width: 100, height: 50, rx: 10 })[k]);
  const bb = G.segsBBox(r); close(bb.width, 100); close(bb.height, 50);
  const p = G.shapeSegs('polygon', (k) => ({ points: '0,0 10,0 10,10' })[k]);
  assert.equal(p[p.length - 1].c, 'Z');
});

test('étoile et spirale', () => {
  const s = G.starSegs(0, 0, 10, 5, 0.5, false, 0, 0);
  assert.equal(s.length, 11);
  const sp = G.spiralSegs(0, 0, 50, 3, 1, 0);
  assert.ok(sp.length > 10);
});

test('inversion de sens', () => {
  const r = G.reverseSegs(G.parsePath('M0 0 L10 0 L10 10'));
  close(r[0].x, 10); close(r[0].y, 10); close(r[2].x, 0);
});

test('couleurs et styles', () => {
  assert.deepEqual(G.parseColor('#f00'), { r: 255, g: 0, b: 0, a: 1 });
  assert.equal(G.toHex(G.parseColor('rgb(0, 128, 255)')), '#0080ff');
  const hsv = G.rgb2hsv(255, 0, 0); close(hsv.h, 0); close(hsv.s, 1);
  assert.deepEqual(G.hsv2rgb(120, 1, 1), { r: 0, g: 255, b: 0 });
  const st = G.parseStyle('fill:#fff; stroke : none;;');
  assert.equal(st.stroke, 'none');
  assert.equal(G.styleToString({ fill: 'red', stroke: '' }), 'fill:red');
});

test('unités', () => {
  close(G.toPx('210mm'), 793.7007874);
  close(G.toPx('1in'), 96);
  assert.equal(G.toPx('50%'), null);
});
