// Documents d'exemple.
import { newSketchData, newDocument } from './model.js';

function sk(support) { return { ...newSketchData(), support }; }

// Rectangle entièrement contraint (coin bas-gauche bloqué).
export function addRect(s, x0, y0, w, h) {
  let id = s.nextId;
  const P = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]].map(([x, y]) => { const p = { id: id++, x, y }; s.points.push(p); return p.id; });
  const L = [0, 1, 2, 3].map((i) => { const g = { id: id++, type: 'line', p1: P[i], p2: P[(i + 1) % 4] }; s.geo.push(g); return g.id; });
  s.constraints.push(
    { id: id++, type: 'horizontal', g: L[0] }, { id: id++, type: 'vertical', g: L[1] },
    { id: id++, type: 'horizontal', g: L[2] }, { id: id++, type: 'vertical', g: L[3] },
    { id: id++, type: 'distanceX', g: L[0], value: w }, { id: id++, type: 'distanceY', g: L[1], value: h },
    { id: id++, type: 'distanceX', a: 0, b: P[0], value: x0 }, { id: id++, type: 'distanceY', a: 0, b: P[0], value: y0 },
  );
  s.nextId = id;
  return s;
}

export function addCircle(s, cx, cy, r) {
  let id = s.nextId;
  let c;
  if (cx === 0 && cy === 0) c = 0;
  else {
    c = id++;
    s.points.push({ id: c, x: cx, y: cy });
    s.constraints.push({ id: id++, type: 'distanceX', a: 0, b: c, value: cx }, { id: id++, type: 'distanceY', a: 0, b: c, value: cy });
  }
  const g = id++;
  s.geo.push({ id: g, type: 'circle', c, r });
  s.constraints.push({ id: id++, type: 'radius', g, value: r });
  s.nextId = id;
  return s;
}

export function exampleFlange() {
  const d = newDocument();
  d.name = 'Bride';
  let id = 1;
  const add = (type, name, props, visible = true) => { const o = { id: id++, type, name, visible, props }; d.objects.push(o); return o; };
  const body = add('PartDesign::Body', 'Corps', { features: [], tip: null });
  const s1 = add('Sketcher::Sketch', 'Esquisse', addRect(sk({ mode: 'XY', offset: 0 }), -25, -25, 50, 50), false);
  const pad = add('PartDesign::Pad', 'Protrusion', { sketch: s1.id, mode: 'length', length: 8, length2: 0, reversed: false });
  const s2 = add('Sketcher::Sketch', 'Esquisse001', addCircle(sk({ mode: 'XY', offset: 8 }), 0, 0, 13), false);
  const pad2 = add('PartDesign::Pad', 'Protrusion001', { sketch: s2.id, mode: 'length', length: 14, length2: 0, reversed: false });
  const s3 = add('Sketcher::Sketch', 'Esquisse002', addCircle(sk({ mode: 'XY', offset: 22 }), 0, 0, 7), false);
  const p1 = add('PartDesign::Pocket', 'Cavité', { sketch: s3.id, mode: 'through', length: 5, reversed: false });
  const s4 = add('Sketcher::Sketch', 'Esquisse003', addCircle(sk({ mode: 'XY', offset: 8 }), 18, 18, 3.5), false);
  const p2 = add('PartDesign::Pocket', 'Cavité001', { sketch: s4.id, mode: 'through', length: 5, reversed: false });
  const pat = add('PartDesign::PolarPattern', 'RépétitionCirculaire', { feature: p2.id, axis: 'Z', angle: 360, count: 4 });
  body.props.features = [s1.id, pad.id, s2.id, pad2.id, s3.id, p1.id, s4.id, p2.id, pat.id];
  body.props.tip = pat.id;
  d.activeBody = body.id;
  d.nextId = id;
  return d;
}

export function exampleBooleans() {
  const d = newDocument();
  d.name = 'Booléens';
  let id = 1;
  const add = (type, name, props, visible = true) => { const o = { id: id++, type, name, visible, props }; d.objects.push(o); return o; };
  const pl = (x, y, z) => ({ pos: [x, y, z], rot: [0, 0, 0] });
  const box = add('Part::Box', 'Cube', { length: 30, width: 30, height: 30, placement: pl(-15, -15, 0) });
  const sph = add('Part::Sphere', 'Sphère', { radius: 20, placement: pl(0, 0, 15) });
  const common = add('Part::Boolean', 'Intersection', { op: 'common', base: box.id, tool: sph.id });
  const cx = add('Part::Cylinder', 'Cylindre', { radius: 7, height: 40, placement: { pos: [0, 0, -5], rot: [0, 0, 0] } });
  const cut = add('Part::Boolean', 'Soustraction', { op: 'cut', base: common.id, tool: cx.id });
  const cy = add('Part::Cylinder', 'Cylindre001', { radius: 7, height: 40, placement: { pos: [-20, 0, 15], rot: [0, 90, 0] } });
  add('Part::Boolean', 'Soustraction001', { op: 'cut', base: cut.id, tool: cy.id });
  add('Part::Torus', 'Tore', { radius1: 26, radius2: 3, placement: pl(0, 0, 15) });
  d.nextId = id;
  return d;
}
