// Congés, chanfreins et coques sur le moteur maillé (sans moteur exact).
// - Arêtes vives droites entre deux faces planes (arêtes d'extrusion, de perçage…) : construction exacte.
// - Arêtes circulaires entre une face plane et une face cylindrique (dessus d'un fût, bord d'un trou) : exacte.
// - Coque : érosion du solide par une sphère (somme de Minkowski), donc approchée et plus lente.
// Les arêtes sont désignées par un point posé dessus (repère du corps), retrouvées sur le maillage courant.
import { Matrix4, Vector3 } from 'three';
import * as G from './geom.js';

const V = (a) => new Vector3(a[0], a[1], a[2]);

// Arêtes vives d'un maillage : segments dont les deux faces voisines font un angle supérieur à minDeg.
export function sharpSegments(me, minDeg = 25) {
  const P = me.pos, np = me.numProp || 3, T = me.tri;
  // Soudure par position (les maillages peuvent dupliquer des sommets).
  const key = new Map(), canon = new Int32Array(P.length / np);
  const pts = [];
  for (let i = 0; i < canon.length; i++) {
    const k = `${Math.round(P[i * np] * 1e5)},${Math.round(P[i * np + 1] * 1e5)},${Math.round(P[i * np + 2] * 1e5)}`;
    let c = key.get(k);
    if (c === undefined) { c = pts.length; key.set(k, c); pts.push([P[i * np], P[i * np + 1], P[i * np + 2]]); }
    canon[i] = c;
  }
  const nT = T.length / 3, normals = [], cents = [];
  for (let t = 0; t < nT; t++) {
    const a = V(pts[canon[T[t * 3]]]), b = V(pts[canon[T[t * 3 + 1]]]), c = V(pts[canon[T[t * 3 + 2]]]);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    normals.push(n.lengthSq() > 0 ? n.normalize() : n);
    cents.push(a.add(b).add(c).multiplyScalar(1 / 3));
  }
  const edges = new Map();
  for (let t = 0; t < nT; t++) {
    for (let k = 0; k < 3; k++) {
      const i = canon[T[t * 3 + k]], j = canon[T[t * 3 + (k + 1) % 3]];
      if (i === j) continue;
      const kk = i < j ? `${i}_${j}` : `${j}_${i}`;
      const e = edges.get(kk);
      if (e) e.t2 = t; else edges.set(kk, { i: Math.min(i, j), j: Math.max(i, j), t1: t, t2: -1 });
    }
  }
  const cosMin = Math.cos(minDeg * Math.PI / 180);
  const out = [];
  for (const e of edges.values()) {
    if (e.t2 < 0) continue;
    const n1 = normals[e.t1], n2 = normals[e.t2];
    if (n1.dot(n2) > cosMin) continue;
    const a = pts[e.i], b = pts[e.j];
    // Convexe si la face 2 est du côté intérieur du plan de la face 1.
    const convex = new Vector3().subVectors(cents[e.t2], V(a)).dot(n1) < 0;
    out.push({ a, b, ia: e.i, ib: e.j, n1: n1.toArray(), n2: n2.toArray(), convex });
  }
  return out;
}

function distSeg(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-30;
  let t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1], a[2] + ab[2] * t - p[2]);
}

// Chaîne d'arête passant près du point p : segments voisins qui se prolongent sans cassure (< maxTurn degrés).
export function edgeChainAt(segs, p, tol = 1, maxTurn = 40) {
  let best = -1, bd = Infinity;
  segs.forEach((s, i) => { const d = distSeg(p, s.a, s.b); if (d < bd) { bd = d; best = i; } });
  if (best < 0 || bd > tol) return null;
  const byV = new Map();
  segs.forEach((s, i) => { for (const v of [s.ia, s.ib]) { if (!byV.has(v)) byV.set(v, []); byV.get(v).push(i); } });
  const used = new Set([best]);
  const dirOf = (s, from) => { const q = from === s.ia ? [s.a, s.b] : [s.b, s.a]; return V(q[1]).sub(V(q[0])).normalize(); };
  const grow = (startV, dir) => {
    const out = [];
    let v = startV, d = dir;
    for (let guard = 0; guard < 100000; guard++) {
      const cands = (byV.get(v) || []).filter((i) => !used.has(i));
      let pick = -1, pc = Math.cos(maxTurn * Math.PI / 180);
      for (const i of cands) { const c = dirOf(segs[i], v).dot(d); if (c > pc) { pc = c; pick = i; } }
      if (pick < 0) break;
      used.add(pick);
      const s = segs[pick];
      const nv = s.ia === v ? s.ib : s.ia;
      out.push({ i: pick, v: nv });
      d = dirOf(s, v);
      v = nv;
    }
    return out;
  };
  const s0 = segs[best];
  const fwd = grow(s0.ib, V(s0.b).sub(V(s0.a)).normalize());
  const bwd = grow(s0.ia, V(s0.a).sub(V(s0.b)).normalize());
  const ptsIdx = [...bwd.map((x) => x.v).reverse(), s0.ia, s0.ib, ...fwd.map((x) => x.v)];
  const segIdx = [...bwd.map((x) => x.i).reverse(), best, ...fwd.map((x) => x.i)];
  const P = new Map();
  for (const s of segs) { P.set(s.ia, s.a); P.set(s.ib, s.b); }
  const closed = ptsIdx.length > 3 && ptsIdx[0] === ptsIdx[ptsIdx.length - 1];
  return { pts: ptsIdx.map((v) => P.get(v)), segIdx, closed, seg: segs[best] };
}

// Partie droite d'une chaîne autour du segment cliqué (segments alignés).
export function straightRun(ch, segs) {
  const k = ch.segIdx.indexOf(segs.indexOf(ch.seg));
  const dirOf = (i) => { const s = segs[ch.segIdx[i]]; return V(s.b).sub(V(s.a)).normalize(); };
  const d0 = dirOf(k);
  const par = (i) => Math.abs(dirOf(i).dot(d0)) > 1 - 1e-6;
  let lo = k, hi = k;
  while (lo > 0 && par(lo - 1)) lo--;
  while (hi < ch.segIdx.length - 1 && par(hi + 1)) hi++;
  return { pts: ch.pts.slice(lo, hi + 2), segIdx: ch.segIdx.slice(lo, hi + 1), closed: false, seg: ch.seg };
}

// Forme de la chaîne : droite, cercle complet, ou autre.
export function classifyChain(ch, segs) {
  const pts = ch.pts.map(V);
  const a = pts[0], b = pts[pts.length - 1];
  const L = a.distanceTo(b);
  const tol = 1e-3 * Math.max(1, L);
  if (!ch.closed && L > 1e-9) {
    const d = new Vector3().subVectors(b, a).normalize();
    if (pts.every((p) => new Vector3().subVectors(p, a).cross(d).length() < tol)) {
      const s = segs[ch.segIdx[0]];
      return { type: 'line', a: a.toArray(), b: b.toArray(), n1: s.n1, n2: s.n2, convex: s.convex };
    }
  }
  if (ch.closed && pts.length >= 7) {
    const q = pts.slice(0, -1);
    const c = q.reduce((s, p) => s.add(p), new Vector3()).multiplyScalar(1 / q.length);
    const r = c.distanceTo(q[0]);
    const axis = new Vector3().subVectors(q[0], c).cross(new Vector3().subVectors(q[Math.floor(q.length / 4)], c)).normalize();
    const tolR = Math.max(1e-3, r * 0.02);
    if (q.every((p) => Math.abs(p.distanceTo(c) - r) < tolR && Math.abs(new Vector3().subVectors(p, c).dot(axis)) < tolR)) {
      const s = segs[ch.segIdx[0]];
      return { type: 'circle', c: c.toArray(), axis: axis.toArray(), r, n1: s.n1, n2: s.n2, convex: s.convex, p0: s.a };
    }
  }
  return { type: 'other' };
}

// Polygone 2D (repère de la section) à enlever (arête convexe) ou ajouter (concave) pour un congé ou un chanfrein.
// E : point de l'arête ; n1, n2 : normales sortantes des faces ; size : rayon ou distance.
export function cornerPolygon(E, n1, n2, size, kind, convex, size2 = size) {
  const dot = n1[0] * n2[0] + n1[1] * n2[1];
  const s = convex ? 1 : -1;
  let poly;
  if (kind === 'chamfer') {
    const u = (m, o) => { const x = [o[0] - dot * m[0], o[1] - dot * m[1]]; const l = Math.hypot(...x) || 1; return [s * -x[0] / l, s * -x[1] / l]; };
    const u1 = u(n1, n2), u2 = u(n2, n1);
    poly = [E, [E[0] + size * u1[0], E[1] + size * u1[1]], [E[0] + size2 * u2[0], E[1] + size2 * u2[1]]];
  } else {
    if (1 + dot < 1e-6) throw new Error('Faces opposées : congé impossible');
    const a = [(n1[0] + n2[0]) / (1 + dot), (n1[1] + n2[1]) / (1 + dot)];
    const C = [E[0] - s * size * a[0], E[1] - s * size * a[1]];
    const t1 = Math.atan2(s * n1[1], s * n1[0]), t2 = Math.atan2(s * n2[1], s * n2[0]);
    let d = t2 - t1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const N = Math.max(6, Math.ceil(Math.abs(d) / (Math.PI / 32)));
    poly = [E];
    for (let i = 0; i <= N; i++) { const t = t1 + d * i / N; poly.push([C[0] + size * Math.cos(t), C[1] + size * Math.sin(t)]); }
  }
  // Sens trigonométrique.
  let ar = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; ar += p[0] * q[1] - q[0] * p[1]; }
  if (ar < 0) poly.reverse();
  return poly;
}

// Outil (solide) d'une arête classée, et s'il faut l'enlever (convexe) ou l'ajouter (concave).
export function edgeTool(cl, size, kind, size2 = size) {
  if (cl.type === 'line') {
    const a = V(cl.a), b = V(cl.b), e = new Vector3().subVectors(b, a);
    const L = e.length(); e.normalize();
    const n1 = V(cl.n1), n2 = V(cl.n2);
    const U = n1.clone().addScaledVector(e, -n1.dot(e)).normalize();
    const W = new Vector3().crossVectors(e, U);
    const m2 = [n2.dot(U), n2.dot(W)], l2 = Math.hypot(...m2);
    const poly = cornerPolygon([0, 0], [1, 0], [m2[0] / l2, m2[1] / l2], size, kind, cl.convex, size2);
    const M = new Matrix4().makeBasis(U, W, e).setPosition(a);
    return { shape: G.transform(G.extrude([poly], L), M.elements), remove: cl.convex };
  }
  if (cl.type === 'circle') {
    const c = V(cl.c), A = V(cl.axis).normalize(), p0 = V(cl.p0);
    const R = new Vector3().subVectors(p0, c); R.addScaledVector(A, -R.dot(A)).normalize();
    const n1 = V(cl.n1), n2 = V(cl.n2);
    const to2 = (n) => { const v = [n.dot(R), n.dot(A)]; const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l]; };
    // Normales idéalisées : la face plane suit l'axe, la face cylindrique est radiale.
    const snap = (v) => (Math.abs(v[1]) > Math.abs(v[0]) ? [0, Math.sign(v[1])] : [Math.sign(v[0]), 0]);
    const m1 = snap(to2(n1)), m2 = snap(to2(n2));
    if (m1[0] === m2[0] && m1[1] === m2[1]) throw new Error('Arête circulaire non prise en charge');
    const poly = cornerPolygon([cl.r, 0], m1, m2, size, kind, cl.convex, size2);
    if (poly.some((q) => q[0] < -1e-9)) throw new Error('Rayon trop grand pour ce cercle');
    const { shape, mirrored } = G.revolve([poly.map(([x, y]) => [Math.max(0, x), y])], 360);
    const X0 = R.clone(), Y0 = new Vector3().crossVectors(A, X0);
    const M = new Matrix4().makeBasis(X0, Y0, A).setPosition(c);
    // La révolution de Manifold donne déjà l'axe du profil (y) sur Z et le rayon (x) dans le plan XY.
    if (mirrored) M.multiply(new Matrix4().makeScale(-1, 1, 1));
    return { shape: G.transform(shape, M.elements), remove: cl.convex };
  }
  throw new Error('Arête non prise en charge par le calcul maillé (ni droite entre deux plans, ni cercle) : utilisez le moteur exact de la version Windows');
}

// Congé ou chanfrein des arêtes désignées par des points (repère du solide).
export function filletMesh(shape, points, size, kind = 'fillet', size2 = size) {
  if (!points?.length) throw new Error('Choisir au moins une arête');
  if (!(size > 0)) throw new Error(kind === 'fillet' ? 'Rayon invalide' : 'Distance invalide');
  const me = G.meshOf(shape);
  const segs = sharpSegments(me);
  const bb = shape.boundingBox();
  const diag = Math.hypot(...bb.max.map((v, i) => v - bb.min[i]));
  const rem = [], add = [], seen = new Set();
  for (const p of points) {
    const ch = edgeChainAt(segs, p, Math.max(0.05, diag * 0.01));
    if (!ch) throw new Error(`Aucune arête vive près du point (${p.map((v) => +v.toFixed(2)).join(' ; ')}) : la pièce a changé ?`);
    const k = ch.segIdx.slice().sort((a, b) => a - b).join(',');
    if (seen.has(k)) continue;
    seen.add(k);
    let cl = classifyChain(ch, segs);
    // Arête droite prolongée par une courbe (ex. après un congé voisin) : on garde la partie droite.
    if (cl.type === 'other') cl = classifyChain(straightRun(ch, segs), segs);
    const t = edgeTool(cl, size, kind, size2);
    (t.remove ? rem : add).push(t.shape);
  }
  let out = shape;
  if (rem.length) out = G.difference(out, G.unionAll(rem));
  if (add.length) out = G.union(out, G.unionAll(add));
  return out;
}

// Coque approchée : intérieur = érosion par une sphère d'épaisseur t ; faces ouvertes = intérieur poussé à travers.
export function shellMesh(shape, faces, t) {
  if (!(t > 0)) throw new Error('Épaisseur invalide');
  const ball = G.api().Manifold.sphere(t, 20);
  const inner = G.track(shape.minkowskiDifference(ball));
  ball.delete();
  if (G.isEmpty(inner)) throw new Error('Épaisseur trop grande : la pièce disparaît');
  const parts = [inner];
  for (const f of faces || []) {
    const n = V(f.n).normalize();
    for (const k of [0.6, 1.2, 1.8]) parts.push(G.transform(inner, new Matrix4().makeTranslation(n.x * t * k, n.y * t * k, n.z * t * k).elements));
  }
  return G.difference(shape, G.unionAll(parts));
}
