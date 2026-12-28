// Géométrie de base. Unités : millimètres, y vers le bas. Un anneau est une liste de points [x, y] non refermée.
import ClipperLib from 'clipper-lib';

const K = 1000; // précision de Clipper : le micron
const versC = (a) => a.map(([x, y]) => ({ X: Math.round(x * K), Y: Math.round(y * K) }));
const deC = (a) => a.map((p) => [p.X / K, p.Y / K]);
const { ClipType: CT, PolyType: PT, PolyFillType: PF, JoinType: JT, EndType: ET } = ClipperLib;

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function aire(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s / 2; }
export function longueur(l, ferme) { let s = 0; for (let i = 1; i < l.length; i++) s += dist(l[i - 1], l[i]); if (ferme && l.length > 1) s += dist(l[l.length - 1], l[0]); return s; }
export function boite(anneaux) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of anneaux) for (const [x, y] of r) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return a === Infinity ? null : { x0: a, y0: b, x1: c, y1: d, l: c - a, h: d - b };
}
export const boitesSeTouchent = (a, b, m = 0) => a && b && a.x0 - m <= b.x1 && b.x0 - m <= a.x1 && a.y0 - m <= b.y1 && b.y0 - m <= a.y1;

/** Transforme un PolyTree en régions connexes : { ext, trous }. */
function regionsDe(arbre) {
  const out = [];
  const voir = (n) => {
    for (const e of n.Childs()) {
      const r = { ext: deC(e.Contour()), trous: [] };
      for (const t of e.Childs()) { r.trous.push(deC(t.Contour())); voir(t); }
      if (r.ext.length > 2) out.push(r);
    }
  };
  voir(arbre); return out;
}
function operer(type, sujets, decoupes, regle = 'evenodd') {
  const c = new ClipperLib.Clipper(), t = new ClipperLib.PolyTree();
  const s = sujets.filter((r) => r.length > 2).map(versC), d = decoupes.filter((r) => r.length > 2).map(versC);
  if (!s.length) return [];
  c.AddPaths(s, PT.ptSubject, true); if (d.length) c.AddPaths(d, PT.ptClip, true);
  c.Execute(type, t, regle === 'nonzero' ? PF.pftNonZero : PF.pftEvenOdd, PF.pftNonZero);
  return regionsDe(t);
}
/** Normalise des anneaux quelconques en régions propres (croisements résolus). */
export const enRegions = (anneaux, regle) => operer(CT.ctUnion, anneaux, [], regle);
export const anneauxDe = (regions) => regions.flatMap((r) => [r.ext, ...r.trous]);
export const soustraire = (a, b) => (b.length ? operer(CT.ctDifference, anneauxDe(a), orienter(b)) : a);
export const intersecter = (a, b) => operer(CT.ctIntersection, anneauxDe(a), orienter(b));
export const unir = (listes) => operer(CT.ctUnion, listes.flatMap(orienter), [], 'nonzero');
/** Extérieurs dans un sens, trous dans l'autre : nécessaire pour la règle « non nul ». */
function orienter(regions) {
  return regions.flatMap((r) => [aire(r.ext) < 0 ? [...r.ext].reverse() : r.ext, ...r.trous.map((t) => (aire(t) > 0 ? [...t].reverse() : t))]);
}
/** Agrandit (d > 0) ou rétrécit (d < 0) des régions. */
export function decaler(regions, d, rond = true) {
  if (!d) return regions; if (!regions.length) return [];
  const o = new ClipperLib.ClipperOffset(2, 0.01 * K), t = new ClipperLib.PolyTree();
  o.AddPaths(orienter(regions).map(versC), rond ? JT.jtRound : JT.jtMiter, ET.etClosedPolygon); o.Execute(t, d * K);
  return regionsDe(t);
}
/** Trait d'épaisseur e transformé en surface. */
export function epaissir(lignes, e, { ferme = false, bout = 'butt', joint = 'miter' } = {}) {
  const o = new ClipperLib.ClipperOffset(4, 0.01 * K), t = new ClipperLib.PolyTree();
  o.AddPaths(lignes.map(versC), joint === 'round' ? JT.jtRound : JT.jtMiter, ferme ? ET.etClosedLine : bout === 'round' ? ET.etOpenRound : bout === 'square' ? ET.etOpenSquare : ET.etOpenButt);
  o.Execute(t, (e / 2) * K); return regionsDe(t);
}

export const aireRegion = (r) => Math.abs(aire(r.ext)) - r.trous.reduce((s, t) => s + Math.abs(aire(t)), 0);

/** Simplification de Douglas-Peucker (itérative). */
export function simplifier(l, tol, ferme = false) {
  if (l.length < 4) return l;
  if (ferme) {
    let k = 0, m = 0; for (let i = 1; i < l.length; i++) { const d = dist(l[0], l[i]); if (d > m) { m = d; k = i; } }
    const a = simplifier(l.slice(0, k + 1), tol), b = simplifier([...l.slice(k), l[0]], tol); return [...a.slice(0, -1), ...b.slice(0, -1)];
  }
  const garde = new Uint8Array(l.length); garde[0] = garde[l.length - 1] = 1; const pile = [[0, l.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop(); let m = tol, k = -1; const [ax, ay] = l[a], dx = l[b][0] - ax, dy = l[b][1] - ay, n = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let t = n ? ((l[i][0] - ax) * dx + (l[i][1] - ay) * dy) / n : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(l[i][0] - ax - t * dx, l[i][1] - ay - t * dy); if (d > m) { m = d; k = i; }
    }
    if (k > 0) { garde[k] = 1; pile.push([a, k], [k, b]); }
  }
  return l.filter((_, i) => garde[i]);
}

/** Points régulièrement espacés le long d'une ligne ; les angles vifs sont conservés si « coins ». */
export function echantillonner(l, pas, { ferme = false, coins = false } = {}) {
  const pts = ferme && l.length > 1 ? [...l, l[0]] : l; if (pts.length < 2) return pts.map((p) => [...p]);
  const bornes = [0];
  if (coins) for (let i = 1; i < pts.length - 1; i++) {
    const a = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]), b = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
    if (Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) > 0.6) bornes.push(i);
  }
  bornes.push(pts.length - 1); const out = [[...pts[0]]];
  for (let q = 1; q < bornes.length; q++) {
    const seg = pts.slice(bornes[q - 1], bornes[q] + 1), L = longueur(seg); if (L < 1e-6) continue;
    const n = Math.max(1, Math.round(L / pas)), d = L / n; let i = 1, fait = 0, k = 1;
    while (k < n && i < seg.length) {
      const s = dist(seg[i - 1], seg[i]);
      if (fait + s >= k * d - 1e-9 && s > 0) { const t = (k * d - fait) / s; out.push([seg[i - 1][0] + t * (seg[i][0] - seg[i - 1][0]), seg[i - 1][1] + t * (seg[i][1] - seg[i - 1][1])]); k++; } else { fait += s; i++; }
    }
    out.push([...seg[seg.length - 1]]);
  }
  return out;
}
export function dansAnneaux(p, anneaux) {
  let dedans = false; const [x, y] = p;
  for (const r of anneaux) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) dedans = !dedans;
  }
  return dedans;
}
export const tourner = (anneaux, a) => { const c = Math.cos(a), s = Math.sin(a); return anneaux.map((r) => r.map(([x, y]) => [x * c - y * s, x * s + y * c])); };
/** Fait commencer un anneau au point le plus proche de p. */
export function commencerPres(r, p) { let k = 0, m = Infinity; for (let i = 0; i < r.length; i++) { const d = dist(r[i], p); if (d < m) { m = d; k = i; } } return [...r.slice(k), ...r.slice(0, k)]; }
