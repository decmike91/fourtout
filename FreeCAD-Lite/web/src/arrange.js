// Outils d'arrangement : aligner, répartir, même orientation, uniformiser les épaisseurs.
import { Matrix4, Vector3, Euler, Quaternion } from 'three';
import { SCHEMAS, placementMatrix } from './model.js';

const DEG = Math.PI / 180;
export const AXES = ['X', 'Y', 'Z'];

const hasPlacement = (o) => !!o && (SCHEMAS[o.type] || []).some((f) => f.type === 'placement');

/**
 * Objets à arranger à partir d'une sélection : un groupe donne ses pièces, une fonction de corps
 * donne son corps ; les esquisses et objets sans géométrie sont écartés (liste « skipped »).
 */
export function arrangeTargets(doc, ids) {
  const out = [], skipped = [];
  const add = (id, depth = 0) => {
    const o = doc.get(id);
    if (!o || depth > 20) return;
    if (o.type === 'App::Group') { for (const c of doc.childrenOf(o)) add(c, depth + 1); return; }
    const body = doc.bodyOf(id);
    const t = body && o.type !== 'PartDesign::Body' ? body : o;
    if (!hasPlacement(t) || !worldBox(doc, t.id)) { skipped.push(o.name); return; }
    if (!out.includes(t.id)) out.push(t.id);
  };
  for (const id of ids) add(id);
  return { ids: out, skipped };
}

function ensurePlacement(o) {
  if (!o.props.placement) o.props.placement = { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
  if (!o.props.placement.scale) o.props.placement.scale = [1, 1, 1];
  return o.props.placement;
}

// Points de la géométrie calculée d'un objet (coordonnées du document).
function pointsOf(doc, id) {
  const e = doc.cache.get(id);
  if (!e || e.error) return null;
  if (e.shape || e.mesh) {
    const m = doc.entryMesh(id);
    return { P: m.pos, np: m.numProp };
  }
  if (e.profile) {
    const v = new Vector3(), pts = [];
    for (const l of e.profile.loops) for (const [x, y] of l) { v.set(x, y, 0).applyMatrix4(e.profile.matrix); pts.push(v.x, v.y, v.z); }
    return { P: pts, np: 3 };
  }
  return null;
}

export function worldBox(doc, id) {
  const e = doc.cache.get(id);
  if (e?.shape) { const b = e.shape.boundingBox(); return { min: [...b.min], max: [...b.max] }; }
  const pts = pointsOf(doc, id);
  if (!pts) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.P.length; i += pts.np) for (let k = 0; k < 3; k++) { const v = pts.P[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return min[0] === Infinity ? null : { min, max };
}

const anchor = (b, k, mode) => (mode === 'min' ? b.min[k] : mode === 'max' ? b.max[k] : (b.min[k] + b.max[k]) / 2);

/**
 * Aligne les objets : axes (indices 0..2), mode 'min' | 'center' | 'max',
 * ref 'first' (premier sélectionné) | 'all' (boîte de la sélection) | 'value' (cote donnée, 0 = origine).
 */
export function align(doc, ids, { axes, mode = 'min', ref = 'first', value = 0 }) {
  const boxes = ids.map((id) => worldBox(doc, id));
  let refBox = null;
  if (ref === 'first') refBox = boxes[0];
  else if (ref === 'all') {
    refBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const b of boxes) for (let k = 0; k < 3; k++) { refBox.min[k] = Math.min(refBox.min[k], b.min[k]); refBox.max[k] = Math.max(refBox.max[k], b.max[k]); }
  }
  let moved = 0;
  ids.forEach((id, i) => {
    const pl = ensurePlacement(doc.get(id));
    let any = false;
    for (const k of axes) {
      const target = refBox ? anchor(refBox, k, mode) : value;
      const d = target - anchor(boxes[i], k, mode);
      if (Math.abs(d) > 1e-9) { pl.pos[k] = round(pl.pos[k] + d); any = true; }
    }
    if (any) moved++;
  });
  return moved;
}

/** Répartit régulièrement le long d'un axe : 'gaps' (espaces égaux) ou 'centers' (centres équidistants). */
export function distribute(doc, ids, { axis, mode = 'gaps' }) {
  if (ids.length < 3) throw new Error('Il faut au moins trois objets pour répartir');
  const items = ids.map((id) => ({ id, b: worldBox(doc, id) })).sort((a, b) => anchor(a.b, axis, 'center') - anchor(b.b, axis, 'center'));
  const first = items[0], last = items[items.length - 1];
  const n = items.length;
  if (mode === 'centers') {
    const c0 = anchor(first.b, axis, 'center'), c1 = anchor(last.b, axis, 'center');
    items.forEach((it, i) => {
      const d = c0 + ((c1 - c0) * i) / (n - 1) - anchor(it.b, axis, 'center');
      const pl = ensurePlacement(doc.get(it.id));
      pl.pos[axis] = round(pl.pos[axis] + d);
    });
  } else {
    const span = last.b.max[axis] - first.b.min[axis];
    const sizes = items.reduce((s, it) => s + it.b.max[axis] - it.b.min[axis], 0);
    const gap = (span - sizes) / (n - 1);
    let cur = first.b.min[axis];
    for (const it of items) {
      const d = cur - it.b.min[axis];
      const pl = ensurePlacement(doc.get(it.id));
      pl.pos[axis] = round(pl.pos[axis] + d);
      cur += it.b.max[axis] - it.b.min[axis] + gap;
    }
    return gap;
  }
  return null;
}

/** Donne à tous les objets l'orientation du premier (rotation autour de leur centre). */
export function sameRotation(doc, ids) {
  const r0 = ensurePlacement(doc.get(ids[0])).rot.slice();
  for (const id of ids.slice(1)) {
    const o = doc.get(id);
    const pl = ensurePlacement(o);
    const b = worldBox(doc, id);
    const c = new Vector3(...b.min.map((v, k) => (v + b.max[k]) / 2));
    // M' = T(c) R' R^-1 T(-c) M : même centre, nouvelle orientation.
    const R = new Matrix4().makeRotationFromEuler(new Euler(...pl.rot.map((a) => a * DEG), 'ZYX'));
    const R2 = new Matrix4().makeRotationFromEuler(new Euler(...r0.map((a) => a * DEG), 'ZYX'));
    const D = new Matrix4().makeTranslation(c.x, c.y, c.z).multiply(R2).multiply(R.invert()).multiply(new Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    const p = new Vector3(...pl.pos).applyMatrix4(D);
    pl.pos = p.toArray().map(round);
    pl.rot = r0.slice();
  }
}

// ---------- Épaisseurs ----------

// Dimensions de l'objet dans son propre repère (axes tournés avec lui).
export function localExtents(doc, id) {
  const o = doc.get(id);
  const pl = o.props.placement || { pos: [0, 0, 0], rot: [0, 0, 0] };
  const pts = pointsOf(doc, id);
  if (!pts) return null;
  const q = new Quaternion().setFromEuler(new Euler(...pl.rot.map((a) => a * DEG), 'ZYX')).invert();
  const v = new Vector3();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.P.length; i += pts.np) {
    v.set(pts.P[i] - pl.pos[0], pts.P[i + 1] - pl.pos[1], pts.P[i + 2] - pl.pos[2]).applyQuaternion(q);
    for (let k = 0; k < 3; k++) { const x = v.getComponent(k); if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  }
  return { min, max, size: min.map((m, k) => max[k] - m) };
}

/** Épaisseur actuelle : plus petite dimension (axe 'auto') ou dimension selon l'axe local donné. */
export function thicknessOf(doc, id, axis = 'auto') {
  const o = doc.get(id);
  const e = doc.cache.get(id);
  // Surface ouverte : épaisseur réelle donnée au maillage.
  if (o.type === 'Mesh::Import' && (e?.mesh || o.props.thickness > 0) && axis === 'auto') return { kind: 'surface', value: o.props.thickness || 0 };
  const ex = localExtents(doc, id);
  if (!ex) return null;
  let k = axis;
  if (axis === 'auto') { k = 0; for (let i = 1; i < 3; i++) if (ex.size[i] < ex.size[k]) k = i; }
  return { kind: 'axis', axis: k, value: ex.size[k], ex };
}

/**
 * Donne la même épaisseur à tous les objets. Une surface ouverte reçoit cette épaisseur réelle ;
 * les autres objets sont étirés selon l'axe choisi (centre ou côté minimum conservé).
 */
export function setThickness(doc, ids, { value, axis = 'auto', anchor: anc = 'center' }) {
  if (!(value > 0)) throw new Error("L'épaisseur doit être positive");
  const report = [];
  for (const id of ids) {
    const o = doc.get(id);
    const th = thicknessOf(doc, id, axis);
    if (!th) { report.push({ name: o.name, skipped: true }); continue; }
    if (th.kind === 'surface') {
      report.push({ name: o.name, from: th.value, to: value, how: 'surface' });
      o.props.thickness = value;
      continue;
    }
    if (th.value < 1e-9) { report.push({ name: o.name, skipped: true }); continue; }
    const k = th.axis, f = value / th.value;
    const pl = ensurePlacement(o);
    // Étirement autour de l'origine locale, puis translation pour garder le point d'ancrage.
    const a = anc === 'min' ? th.ex.min[k] : (th.ex.min[k] + th.ex.max[k]) / 2;
    const shift = a - a * f;
    const dir = new Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0)
      .applyQuaternion(new Quaternion().setFromEuler(new Euler(...pl.rot.map((r) => r * DEG), 'ZYX')));
    pl.scale[k] = round(pl.scale[k] * f, 8);
    pl.pos = pl.pos.map((p, i) => round(p + dir.getComponent(i) * shift));
    report.push({ name: o.name, from: th.value, to: value, how: AXES[k] });
  }
  return report;
}

function round(v, d = 6) { const x = +v.toFixed(d); return Object.is(x, -0) ? 0 : x; }

export { placementMatrix };
