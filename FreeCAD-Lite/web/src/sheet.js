// Tôlerie : plaque de base (profil d'esquisse × épaisseur) et bords tombés sur ses arêtes droites, avec rayon de
// pliage et coefficient K ; mise à plat (développé) avec lignes de pliage.
// Repère de l'esquisse : plaque de z = 0 à z = épaisseur ; un bord tombé « vers le haut » part vers +z.
import { Matrix4, Vector3 } from 'three';
import * as G from './geom.js';

const area = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

// Arêtes droites du contour extérieur (sens trigonométrique), avec leur milieu.
export function sheetEdges(loops) {
  if (!loops.length) return { outer: [], edges: [] };
  let outer = loops.reduce((a, b) => (Math.abs(area(b)) > Math.abs(area(a)) ? b : a));
  if (area(outer) < 0) outer = outer.slice().reverse();
  const edges = [];
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const a = outer[i], b = outer[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    edges.push({ i, a, b, L, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
  }
  // Les cercles et arcs (nombreux petits segments) ne reçoivent pas de bord tombé : on ne garde que les segments
  // dont la longueur dépasse nettement celle des facettes.
  const Ls = edges.map((e) => e.L).sort((x, y) => x - y);
  const med = Ls[Math.floor(Ls.length / 2)] || 0;
  const straight = edges.length > 12 ? edges.filter((e) => e.L > med * 1.5 || e.L > 3) : edges;
  return { outer, edges: straight };
}

// Arête désignée par son milieu : la plus proche (robuste aux modifications du profil).
export function findEdge(edges, mid) {
  let best = null, bd = Infinity;
  for (const e of edges) { const d = Math.hypot(e.mid[0] - mid[0], e.mid[1] - mid[1]); if (d < bd) { bd = d; best = e; } }
  return best;
}

// Section d'un pli + bord droit, dans le plan (u = vers l'extérieur, w = épaisseur).
export function flangeSection(T, R, angleDeg, h, up = true) {
  const phi = Math.max(1, Math.min(180, angleDeg)) * Math.PI / 180;
  const N = Math.max(4, Math.ceil(phi / (Math.PI / 24)));
  const C = [0, T + R];
  const at = (rho, th) => [C[0] + rho * Math.sin(th), C[1] - rho * Math.cos(th)];
  const outer = [], inner = [];
  for (let i = 0; i <= N; i++) { const th = phi * i / N; outer.push(at(R + T, th)); inner.push(at(R, th)); }
  const dir = [Math.cos(phi), Math.sin(phi)];
  const oe = outer[N], ie = inner[N];
  const poly = [...outer, [oe[0] + dir[0] * h, oe[1] + dir[1] * h], [ie[0] + dir[0] * h, ie[1] + dir[1] * h], ...inner.reverse()];
  let out = up ? poly : poly.map(([u, w]) => [u, T - w]);
  if (area(out) < 0) out = out.reverse();
  return out;
}

// Longueur développée d'un pli (allongement) : angle × (R + K·T).
export const bendAllowance = (T, R, K, angleDeg) => (Math.max(0, angleDeg) * Math.PI / 180) * (R + K * T);

export function buildSheet(pr, p) {
  const T = p.thickness, R = Math.max(0, p.radius), K = Math.min(1, Math.max(0, p.k ?? 0.44));
  if (!(T > 0)) throw new Error('Épaisseur de tôle invalide');
  const { outer, edges } = sheetEdges(pr.loops);
  let shape = G.extrude(pr.loops, T);
  const flat = { loops: [], bends: [] };
  const flatAdd = [];
  for (const f of p.flanges || []) {
    const e = findEdge(edges, f.mid || [0, 0]);
    if (!e) throw new Error('Arête du bord tombé introuvable');
    const ang = f.angle ?? 90, h = Math.max(0, f.length ?? 10);
    const sec = flangeSection(T, R, ang, h, f.up !== false);
    const d = new Vector3(e.b[0] - e.a[0], e.b[1] - e.a[1], 0).normalize();
    const n = new Vector3(d.y, -d.x, 0);
    const M = new Matrix4().makeBasis(n, new Vector3(0, 0, 1), d.clone().negate()).setPosition(e.b[0], e.b[1], 0);
    shape = G.union(shape, G.transform(G.extrude([sec], e.L), M.elements));
    // Développé : bande de largeur (allongement + longueur droite) au-delà de l'arête.
    const ba = bendAllowance(T, R, K, ang);
    const off = (k) => [n.x * k, n.y * k];
    const o1 = off(ba), o2 = off(ba + h);
    flatAdd.push([e.a, e.b, [e.b[0] + o2[0], e.b[1] + o2[1]], [e.a[0] + o2[0], e.a[1] + o2[1]]]);
    flat.bends.push({ a: e.a, b: e.b, up: f.up !== false, angle: ang }, { a: [e.a[0] + o1[0], e.a[1] + o1[1]], b: [e.b[0] + o1[0], e.b[1] + o1[1]], up: f.up !== false, angle: ang });
  }
  // Contour du développé : profil (avec ses trous) ∪ bandes des bords tombés.
  const { CrossSection } = G.api();
  let cs = CrossSection.ofPolygons(pr.loops, 'EvenOdd');
  for (const q of flatAdd) {
    let qq = q;
    if (area(qq) < 0) qq = qq.slice().reverse();
    const r = CrossSection.ofPolygons([qq], 'Positive');
    const u = cs.add(r);
    cs.delete(); r.delete();
    cs = u;
  }
  flat.loops = cs.toPolygons().map((l) => l.map((v) => [v[0], v[1]]));
  flat.area = cs.area();
  cs.delete();
  flat.thickness = T;
  return { shape, flat, edges: edges.map((e) => ({ mid: e.mid, a: e.a, b: e.b, L: e.L })), outer };
}

// Développé -> entités de dessin (calques Contours et Axes pour les lignes de pliage).
export function flatEntities(flat) {
  const ents = [];
  for (const l of flat.loops) ents.push({ type: 'poly', pts: l.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]), closed: true, layer: 'Contours' });
  for (const b of flat.bends) ents.push({ type: 'line', a: b.a.map((v) => +v.toFixed(4)), b: b.b.map((v) => +v.toFixed(4)), layer: 'Axes' });
  return ents;
}
