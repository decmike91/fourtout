// Remplissages : tatami (rangs parallèles), contour (échos) et point de croix.
import { boite, decaler, dist, echantillonner, tourner, anneauxDe, commencerPres, longueur, simplifier, dansAnneaux } from './geo.js';
import { Trajets } from './raster.js';

/** Découpe une surface tournée en rangs, puis en sections brodables d'une traite. */
export function sections(anneaux, ecart, comp) {
  const b = boite(anneaux); if (!b) return []; const n = Math.max(1, Math.floor(b.h / ecart)), y0 = b.y0 + (b.h - (n - 1) * ecart) / 2, rangs = Array.from({ length: n }, () => []);
  for (const r of anneaux) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    let [ax, ay] = r[j], [bx, by] = r[i]; if (ay === by) continue; if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
    for (let k = Math.max(0, Math.ceil((ay - y0) / ecart)); k < n && y0 + k * ecart < by; k++) rangs[k].push(ax + ((y0 + k * ecart - ay) / (by - ay)) * (bx - ax));
  }
  const segs = rangs.map((t, k) => { t.sort((p, q) => p - q); const s = []; for (let i = 0; i + 1 < t.length; i += 2) if (t[i + 1] - t[i] > 0.15) s.push({ a: t[i], b: t[i + 1], y: y0 + k * ecart }); return s; });
  const finies = []; let ouvertes = [];
  for (const s of segs) {
    const suite = [];
    const croise = (p, q) => p.a < q.b && q.a < p.b;
    const vers = s.map((q) => ouvertes.filter((o) => croise(o[o.length - 1], q)));
    for (const o of ouvertes) if (s.filter((q) => croise(o[o.length - 1], q)).length !== 1) finies.push(o); else if (vers[s.findIndex((q) => croise(o[o.length - 1], q))].length !== 1) finies.push(o);
    const clos = new Set(finies);
    s.forEach((q, i) => { const o = vers[i].length === 1 && !clos.has(vers[i][0]) ? vers[i][0] : null; if (o) { o.push(q); suite.push(o); } else suite.push([q]); });
    ouvertes = suite;
  }
  finies.push(...ouvertes);
  if (comp) for (const s of segs) { const o = s.map((q) => [q.a, q.b]); s.forEach((q, i) => { q.a -= i ? Math.min(comp, (o[i][0] - o[i - 1][1]) * 0.4) : comp; q.b += i + 1 < o.length ? Math.min(comp, (o[i + 1][0] - o[i][1]) * 0.4) : comp; }); }
  return finies;
}

const DECALAGES = [0, 0.5, 0.25, 0.75];
/** Brode des rangs. « longueur » infinie : chaque rang va d'un bord à l'autre (aspect satin). */
export function rangs(A, anneaux, { angle = 0, ecart = 0.27, longueur: L = 4, comp = 0, maxi = 7 }, T) {
  const t = (angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), mon = (x, y) => [x * c - y * s, x * s + y * c], loc = (p) => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c];
  const S = sections(tourner(anneaux, -t), ecart, comp); const reste = new Set(S);
  while (reste.size) {
    const p = A.pos ? loc(A.pos) : [-1e6, -1e6]; let m = Infinity, choix = null;
    for (const q of reste) { const h = q[0], b = q[q.length - 1]; for (const [x, y, bas, dr] of [[h.a, h.y, 0, 0], [h.b, h.y, 0, 1], [b.a, b.y, 1, 0], [b.b, b.y, 1, 1]]) { const d = Math.hypot(x - p[0], y - p[1]); if (d < m) { m = d; choix = [q, bas, dr]; } } }
    const [q, bas, dr] = choix; reste.delete(q); const R = bas ? [...q].reverse() : q; let droite = !!dr;
    A.aller(mon(droite ? R[0].b : R[0].a, R[0].y), T);
    for (const r of R) {
      const de = droite ? r.b : r.a, a = droite ? r.a : r.b, debut = mon(de, r.y);
      if (dist(A.pos, debut) > maxi) A.ligne([A.pos, debut], Math.min(L, 4), false); else A.point(debut);
      const k = Math.round(r.y / ecart), larg = r.b - r.a, xs = [];
      if (Number.isFinite(L)) { const o = DECALAGES[((k % 4) + 4) % 4] * L; for (let i = Math.ceil((r.a + 0.9 - o) / L); i * L + o < r.b - 0.9; i++) xs.push(i * L + o); }
      else if (larg > maxi) { const n = Math.ceil(larg / maxi); for (let i = 1; i < n; i++) xs.push(r.a + (larg * (i + (k % 3 - 1) * 0.15)) / n); }
      if (droite) xs.reverse(); for (const x of xs) A.point(mon(x, r.y)); A.point(mon(a, r.y));
      if (T) T.marquer(debut, mon(a, r.y)); droite = !droite;
    }
  }
}

/** Remplissage complet d'une région : sous-couches puis tatami. */
export function remplir(A, region, o) {
  const an = anneauxDe([region]), b = boite(an), T = new Trajets(an, b);
  if (o.sous?.bord) for (const r of decaler([region], -0.6)) for (const anneau of [r.ext, ...r.trous]) if (longueur(anneau, true) > 6) { const l = commencerPres(simplifier(anneau, 0.05, true), A.pos || [b.x0, b.y1]); A.aller(l[0], T); A.ligne([...l, l[0]], 2.5); }
  if (o.sous?.tatami) { const r = decaler([region], -0.8); if (r.length) for (let i = 0; i < (o.sous.tatami === 2 ? 2 : 1); i++) for (const q of r) rangs(A, anneauxDe([q]), { angle: o.angle + (i ? 45 : 90), ecart: 2.4, longueur: 3.5 }, T); }
  T.cousu.fill(0); rangs(A, an, o, T);
}

/** Échos concentriques, du bord vers le centre. */
export function echos(A, region, { ecart = 0.45, longueur: L = 2.5, comp = 0 }) {
  const an = anneauxDe([region]), T = new Trajets(an, boite(an)); let niveau = decaler([region], comp - ecart / 2), n = 0;
  while (niveau.length && n++ < 800) {
    const tous = niveau.flatMap((r) => [r.ext, ...r.trous]).filter((r) => longueur(r, true) > 1.5);
    while (tous.length) { let k = 0, m = Infinity; tous.forEach((r, i) => { for (const p of r) { const d = A.pos ? dist(p, A.pos) : 0; if (d < m) { m = d; k = i; } } }); const l = commencerPres(simplifier(tous.splice(k, 1)[0], 0.04, true), A.pos || an[0][0]); A.aller(l[0], T); A.ligne([...l, l[0]], L); }
    niveau = decaler(niveau, -ecart);
  }
}

/** Point de croix : un aller et un retour en zigzag par rangée. */
export function croix(A, regions, { pas = 2 }) {
  const an = anneauxDe(regions), b = boite(an); if (!b) return; const nx = Math.ceil(b.l / pas), ny = Math.ceil(b.h / pas), x0 = b.x0 + (b.l - nx * pas) / 2, y0 = b.y0 + (b.h - ny * pas) / 2, suites = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (dansAnneaux([x0 + (i + 0.5) * pas, y0 + (j + 0.5) * pas], an)) { const s = suites[suites.length - 1]; if (s && s.j === j && s.b === i) s.b++; else suites.push({ j, a: i, b: i + 1 }); }
  while (suites.length) {
    let k = 0, m = Infinity, inv = false; suites.forEach((s, i) => { for (const f of [false, true]) { const d = A.pos ? Math.hypot(x0 + (f ? s.b : s.a) * pas - A.pos[0], y0 + (s.j + 1) * pas - A.pos[1]) : i; if (d < m) { m = d; k = i; inv = f; } } });
    const s = suites.splice(k, 1)[0], n = s.b - s.a, P = (i, h) => [x0 + (inv ? s.b - i : s.a + i) * pas, y0 + (s.j + (h ? 0 : 1)) * pas];
    A.aller(P(0, false), null); for (let i = 0; i <= n; i++) A.point(P(i, i % 2 === 1)); for (let i = n; i >= 0; i--) A.point(P(i, i % 2 === 0));
  }
}
export { echantillonner };
