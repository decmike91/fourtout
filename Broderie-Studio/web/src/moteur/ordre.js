// Ordre de broderie : respecte les superpositions, regroupe les couleurs, limite les déplacements.
import { boite, boitesSeTouchent, intersecter, aireRegion } from './geo.js';

const POIDS = { tatami: 0, echo: 0, croix: 0, applique: 0, satin: 1, mousse: 3, zigzag: 2, triple: 2, droit: 2 };
/** formes : [{ id, z, couleur, type, regions, boite }] → liste d'identifiants. */
export function ordreAuto(formes, { casquette = false } = {}) {
  const n = formes.length, F = formes.map((f) => ({ ...f, b: f.boite || boite(f.regions.flatMap((r) => [r.ext])) })), avant = F.map(() => new Set());
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = F[i].z <= F[j].z ? i : j, b = a === i ? j : i; if (!boitesSeTouchent(F[a].b, F[b].b)) continue;
    const s = intersecter(F[a].regions, F[b].regions).reduce((t, r) => t + aireRegion(r), 0); if (s > 0.8) avant[b].add(a);
  }
  const c = F.reduce((t, f) => (f.b ? { x0: Math.min(t.x0, f.b.x0), x1: Math.max(t.x1, f.b.x1), y1: Math.max(t.y1, f.b.y1) } : t), { x0: 1e9, x1: -1e9, y1: -1e9 }), mx = (c.x0 + c.x1) / 2, mil = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const reste = new Set(F.map((_, i) => i)), out = []; let coul = null, pos = null;
  const pretes = () => [...reste].filter((i) => ![...avant[i]].some((k) => reste.has(k)));
  // Combien de formes d'une couleur peuvent s'enchaîner sans changer de fil ?
  const suite = (k) => { const fait = new Set(); let n = 0, bouge = true; while (bouge) { bouge = false; for (const i of reste) if (!fait.has(i) && F[i].couleur === k && ![...avant[i]].some((q) => reste.has(q) && !fait.has(q))) { fait.add(i); n++; bouge = true; } } return { n, complet: ![...reste].some((i) => F[i].couleur === k && !fait.has(i)) }; };
  while (reste.size) {
    let P = pretes(); if (!P.length) P = [...reste]; let C = P.filter((i) => F[i].couleur === coul);
    if (!C.length) {
      const cs = [...new Set(P.map((i) => F[i].couleur))].map((k) => { const s = suite(k), L = P.filter((i) => F[i].couleur === k); return { k, s, p: L.reduce((t, i) => t + (POIDS[F[i].type] ?? 1), 0) / L.length, z: Math.min(...L.map((i) => F[i].z)) }; });
      cs.sort((a, b) => b.s.complet - a.s.complet || a.p - b.p || a.z - b.z); coul = cs[0].k; C = P.filter((i) => F[i].couleur === coul);
    }
    const pm = Math.min(...C.map((i) => POIDS[F[i].type] ?? 1)); C = C.filter((i) => (POIDS[F[i].type] ?? 1) === pm);
    let m = Infinity, k = C[0];
    for (const i of C) { const [x, y] = mil(F[i].b), d = casquette ? Math.abs(x - mx) * 2 + (c.y1 - y) * 0.6 + (pos ? Math.hypot(x - pos[0], y - pos[1]) * 0.3 : 0) : pos ? Math.hypot(x - pos[0], y - pos[1]) : F[i].z; if (d < m) { m = d; k = i; } }
    reste.delete(k); out.push(F[k].id); pos = mil(F[k].b);
  }
  return out;
}
