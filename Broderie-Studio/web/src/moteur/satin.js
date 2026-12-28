// Satin : colonnes brodées en travers. Pour une surface, la ligne médiane donne le sens de chaque branche.
import { boite, anneauxDe, dist, longueur, echantillonner, enRegions, aireRegion, soustraire, unir, decaler } from './geo.js';
import { masque, distances, squelette, branches, centre, Trajets } from './raster.js';
import { rangs } from './tatami.js';

/** Largeur maximale et moyenne d'une région (mm). */
export function largeurs(region, cellule) {
  const an = anneauxDe([region]), b = boite(an), c = cellule || Math.max(0.1, Math.sqrt((b.l * b.h) / 900000)), g = masque(an, b, c), D = distances(g);
  return { g, D, maxi: 2 * D.max + c * 0.5 };
}

/* ---------- Colonne : centres c[i], demi-largeurs g[i] et d[i], normales n[i] ---------- */
function colonne(A, C, o, T) {
  let n = C.length; if (n < 2) return; const inverse = A.pos && !C.ferme && dist(A.pos, C[n - 1].c) < dist(A.pos, C[0].c) - 0.3; if (inverse) C = C.map((q) => ({ c: q.c, n: [-q.n[0], -q.n[1]], g: q.d, d: q.g })).reverse();
  const tri = C.map((q) => q.g + q.d).sort((a, b) => a - b), med = tri[n >> 1], cote = (q, s, k = 1, plus = 0) => { const r = s ? q.d * k + plus : q.g * k + plus, f = s ? -1 : 1; return [q.c[0] + q.n[0] * r * f, q.c[1] + q.n[1] * r * f]; };
  A.aller(C[0].c, T); const axe = C.map((q) => q.c);
  if (med < (o.finDroit ?? 0.8)) { A.ligne(axe, 1.8); A.ligne([...axe].reverse(), 1.8); if (med > 0.45) A.ligne(axe, 1.8); return; }
  let retour = false;
  if (o.sous?.satin !== false) {
    if (med < 2.4) { A.ligne(axe, 2); retour = true; }
    else {
      const e = (q, s) => cote(q, s, 1, -Math.min(0.5, (s ? q.d : q.g) * 0.4)); A.ligne(C.map((q) => e(q, 0)), 2.2); A.ligne(C.map((q) => e(q, 1)).reverse(), 2.2);
      if (med > 3.6 || o.sous?.zigzag) { let l = 0, k = 0, u = C[0].c; for (const q of C) { l += dist(u, q.c); u = q.c; if (l >= 0.9) { l = 0; A.point(cote(q, k++ % 2, 0.72)); } } retour = true; }
    }
  }
  if (retour) C = [...C].reverse(); n = C.length;
  // Avance réglée sur le bord extérieur : la densité reste juste dans les courbes.
  const pas = (o.ecart ?? 0.4) / 2, comp = o.comp || 0; let k = 0, acc = pas; const deja = [null, null], brefs = [0, 0];
  const piquer = (q) => {
    const s = k++ % 2, larg = q.g + q.d; let p = cote(q, s, 1, comp);
    if (deja[s] && dist(deja[s], p) < pas * 0.75 && larg > 1.2) { if (++brefs[s] % 2) p = cote(q, s, 0.62, 0); } else brefs[s] = 0;
    if (A.pos && larg > (o.maxi || 7)) { const m = Math.ceil(larg / (o.maxi || 7)), a = A.pos, dec = [(0), 0.18, -0.18][k % 3]; for (let i = 1; i < m; i++) { const t = (i + dec) / m; A.point([a[0] + (p[0] - a[0]) * t, a[1] + (p[1] - a[1]) * t]); } }
    A.point(p); if (brefs[s] % 2 === 0) deja[s] = cote(q, s, 1, comp);
  };
  piquer(C[0]);
  for (let i = 1; i < n; i++) {
    const a = C[i - 1], b = C[i], L = Math.max(dist(cote(a, 0), cote(b, 0)), dist(cote(a, 1), cote(b, 1)), dist(a.c, b.c)); if (L < 1e-9) continue; let t = 0;
    while (acc <= L - t + 1e-9) { t += acc; acc = pas; const f = t / L, m = (x, y) => x + (y - x) * f; let nx = m(a.n[0], b.n[0]), ny = m(a.n[1], b.n[1]); const h = Math.hypot(nx, ny) || 1; piquer({ c: [m(a.c[0], b.c[0]), m(a.c[1], b.c[1])], n: [nx / h, ny / h], g: m(a.g, b.g), d: m(a.d, b.d) }); }
    acc -= L - t;
  }
  if (T) for (let i = 1; i < n; i += 2) T.marquer(cote(C[i], 0), cote(C[i], 1));
}

function normales(P, ferme, f = 2) { const n = P.length; return P.map((p, i) => { const a = ferme ? P[(i - f + n) % n] : P[Math.max(0, i - f)], b = ferme ? P[(i + f) % n] : P[Math.min(n - 1, i + f)], d = dist(a, b) || 1; return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d]; }); }
function lisser(P, tours, ferme) { for (let t = 0; t < tours; t++) { const n = P.length; P = P.map((p, i) => { if (!ferme && (!i || i === n - 1)) return p; const a = P[(i - 1 + n) % n], b = P[(i + 1) % n]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; }); } return P; }

/** Satin le long d'une ligne d'épaisseur connue. Les angles vifs séparent les colonnes. */
export function satinLigne(A, ligne, larg, o, ferme) {
  const pts = ferme ? [...ligne, ligne[0]] : ligne, morceaux = [[pts[0]]]; let angles = 0;
  for (let i = 1; i < pts.length; i++) {
    morceaux[morceaux.length - 1].push(pts[i]); if (i === pts.length - 1) break; const a = pts[i - 1], b = pts[i], c = pts[i + 1], t = Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]));
    if (Math.abs(t) > 1.05) { morceaux.push([b]); angles++; }
  }
  const boucle = ferme && !angles;
  for (const [i, m] of morceaux.entries()) {
    if (longueur(m) < 0.3) continue; let P = echantillonner(m, 0.25); P = lisser(P, 3, false);
    if (angles) { const e = larg / 2, ext = (p, q) => { const d = dist(p, q) || 1; return [p[0] + ((p[0] - q[0]) / d) * e, p[1] + ((p[1] - q[1]) / d) * e]; }; if (i || ferme) P.unshift(ext(P[0], P[Math.min(3, P.length - 1)])); if (i < morceaux.length - 1 || ferme) P.push(ext(P[P.length - 1], P[Math.max(0, P.length - 4)])); P = echantillonner(P, 0.25); }
    const N = normales(P, false); if (boucle) { const q = [N[0][0] + N[N.length - 1][0], N[0][1] + N[N.length - 1][1]], h = Math.hypot(...q) || 1; N[0] = N[N.length - 1] = [q[0] / h, q[1] / h]; }
    const C = P.map((c, j) => ({ c, n: N[j], g: larg / 2, d: larg / 2 })); C.ferme = boucle; colonne(A, C, o, null);
  }
}

/** Index des bords pour lancer des rayons rapidement. */
class Bords {
  constructor(an, c = 2) { this.c = c; this.k = new Map(); for (const r of an) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[j], b = r[i], n = Math.ceil(dist(a, b) / c) + 1; for (let q = 0; q <= n; q++) { const cle = Math.floor((a[0] + ((b[0] - a[0]) * q) / n) / c) * 73856093 + Math.floor((a[1] + ((b[1] - a[1]) * q) / n) / c); let l = this.k.get(cle); if (!l) this.k.set(cle, (l = [])); if (l[l.length - 1]?.[0] !== a || l[l.length - 1]?.[1] !== b) l.push([a, b]); } } }
  rayon(p, d, max) {
    let m = max; const c = this.c, x0 = Math.floor(Math.min(p[0], p[0] + d[0] * max) / c) - 1, x1 = Math.floor(Math.max(p[0], p[0] + d[0] * max) / c) + 1, y0 = Math.floor(Math.min(p[1], p[1] + d[1] * max) / c) - 1, y1 = Math.floor(Math.max(p[1], p[1] + d[1] * max) / c) + 1;
    for (let X = x0; X <= x1; X++) for (let Y = y0; Y <= y1; Y++) { const l = this.k.get(X * 73856093 + Y); if (l) for (const [a, b] of l) { const ex = b[0] - a[0], ey = b[1] - a[1], D = d[0] * ey - d[1] * ex; if (Math.abs(D) < 1e-12) continue; const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / D, u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / D; if (t > 1e-6 && t < m && u >= -1e-6 && u <= 1.000001) m = t; } }
    return m;
  }
}

/** Décompose une région étroite en traits (comme on écrirait une lettre). Renvoie des colonnes. */
export function traits(region, L = largeurs(region)) {
  const { g, D } = L; let sk = squelette(g), B; const lg = (b) => b.pts.length < 2 ? 0 : longueur(b.pts.map((i) => centre(g, i)));
  for (let t = 0; t < 6; t++) { // ébarbage : les petites pointes vers les coins ne sont pas des traits
    B = branches(g, sk); let n = 0;
    for (const b of B.liste) { const nd = b.a || b.b; if (b.ferme || (b.a && b.b) || !nd) continue; const R = Math.max(...nd.cells.map((c) => D.d[c])); if (lg(b) < 1.6 * R + 2 * g.c) { const libre = new Set(nd.cells); for (const i of b.pts) if (!libre.has(i)) sk[i] = 0; n++; } }
    if (!n) break; sk = squelette({ ...g, m: sk });
  }
  B = branches(g, sk); const total = B.liste.reduce((s, b) => s + lg(b), 0); if (!B.liste.length || total < L.maxi * 0.9) return null;
  const an = anneauxDe([region]), bords = new Bords(an), liste = B.liste.map((b) => ({ ...b, P: b.pts.map((i) => centre(g, i)), R: b.pts.map((i) => D.d[i]) })).filter((b) => b.P.length > 1);
  // Aux croisements, on prolonge la branche la plus droite.
  const lien = new Map(), cle = (b, f) => liste.indexOf(b) * 2 + f;
  for (const nd of B.noeuds) {
    const R = Math.max(...nd.cells.map((c) => D.d[c])), arr = []; for (const b of liste) { if (b.a === nd) arr.push([b, 0]); if (b.b === nd) arr.push([b, 1]); }
    const dir = arr.map(([b, f]) => { const P = f ? [...b.P].reverse() : b.P, k = Math.min(P.length - 1, Math.max(3, Math.round((2 * R) / g.c))), i = Math.min(k - 1, Math.round(R / g.c / 2)); return Math.atan2(P[k][1] - P[i][1], P[k][0] - P[i][0]); });
    const paires = []; for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) { const e = Math.PI - Math.abs(Math.atan2(Math.sin(dir[i] - dir[j]), Math.cos(dir[i] - dir[j]))); paires.push([e, i, j]); }
    paires.sort((a, b) => a[0] - b[0]); const pris = new Set(); let prem = true;
    for (const [e, i, j] of paires) { if (pris.has(i) || pris.has(j) || e > (prem ? 1.75 : 0.85)) continue; if (arr[i][0] === arr[j][0] && arr.length > 2) continue; prem = false; pris.add(i); pris.add(j); lien.set(cle(...arr[i]), arr[j]); lien.set(cle(...arr[j]), arr[i]); }
  }
  const vus = new Set(), out = [];
  const chaine = (b, f) => { const P = [], R = []; let deb = b.ferme ? null : f ? b.b : b.a, fin, boucle = false; if (lien.has(cle(b, f))) boucle = true; for (;;) { vus.add(b); const p = f ? [...b.P].reverse() : b.P, r = f ? [...b.R].reverse() : b.R; P.push(...p); R.push(...r); const s = lien.get(cle(b, 1 - f)); if (!s) { fin = f ? b.a : b.b; boucle = false; break; } if (vus.has(s[0])) { fin = null; break; } [b, f] = s; } return { P, R, deb, fin, ferme: boucle }; };
  for (const b of liste) if (!vus.has(b)) { if (b.ferme) { vus.add(b); out.push({ P: b.P, R: b.R, ferme: true }); } else if (!lien.has(cle(b, 0))) out.push(chaine(b, 0)); else if (!lien.has(cle(b, 1))) out.push(chaine(b, 1)); }
  for (const b of liste) if (!vus.has(b)) out.push(chaine(b, 0));
  // Près d'un croisement, on limite la largeur ; ailleurs, le satin va jusqu'au bord (pointes, triangles).
  const noeuds = B.noeuds.map((nd) => ({ p: centre(g, nd.cells[0]), r: Math.max(...nd.cells.map((i) => D.d[i])) })), cols = [];
  for (const t of out) {
    let { P, R, ferme } = t; const tri = [...R].sort((a, b) => a - b), med = tri[tri.length >> 1];
    const couper = (nd, rev) => { if (!nd) return; const c = nd.cells.map((i) => centre(g, i)), m = [c.reduce((s, p) => s + p[0], 0) / c.length, c.reduce((s, p) => s + p[1], 0) / c.length], r = Math.max(...nd.cells.map((i) => D.d[i])) * 0.7; if (rev) { P = [...P].reverse(); R = [...R].reverse(); } let i = 0; while (i < P.length && dist(P[i], m) < r) i++; P = P.slice(i); R = R.slice(i); if (rev) { P.reverse(); R.reverse(); } };
    if (!ferme) { couper(t.deb, false); couper(t.fin, true); } if (P.length < 3) continue;
    // Rayon interpolé sur la ligne lissée
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + dist(P[i - 1], P[i])); const Lt = cum[cum.length - 1]; if (Lt < 0.3) continue;
    let Q = lisser(P, Math.round(Math.min(60, 4 + (med / g.c) * 2)), ferme); Q = echantillonner(Q, 0.2, { ferme }); Q = lisser(Q, Math.round(Math.min(30, 3 + med * 4)), ferme); let k = 0;
    const rr = Q.map((_, i) => { const s = (i / (Q.length - 1)) * Lt; while (k < cum.length - 2 && cum[k + 1] < s) k++; return R[k]; });
    if (!ferme) { // prolonge les bouts libres jusqu'au bord
      const bout = (rev) => { if (rev) { Q.reverse(); rr.reverse(); } if (Lt > med * 3) { const j = Math.round(Math.min(med * 1.6, Lt * 0.3) / 0.2); Q = Q.slice(j); rr.splice(0, j); } const a = Q[0], b = Q[Math.min(Q.length - 1, Math.max(3, Math.round(med / 0.2)))], d = dist(a, b) || 1, u = [(a[0] - b[0]) / d, (a[1] - b[1]) / d], l = Math.min(bords.rayon(a, u, 20), rr[0] * 3.6 + 0.5) - 0.08; const n = Math.floor(l / 0.2), pre = []; for (let i = n; i >= 1; i--) pre.push([a[0] + u[0] * i * 0.2, a[1] + u[1] * i * 0.2]); Q = [...pre, ...Q]; rr.unshift(...pre.map(() => rr[0])); if (rev) { Q.reverse(); rr.reverse(); } };
      if (!t.deb) bout(false); if (!t.fin) bout(true);
    }
    const N = normales(Q, ferme, Math.max(2, Math.round(med * 2))), C = Q.map((c, i) => { const m = rr[i] * (noeuds.some((q) => dist(q.p, c) < q.r * 2.2) ? 1.4 : 2.6) + 0.12; return { c, n: N[i], g: bords.rayon(c, N[i], m), d: bords.rayon(c, [-N[i][0], -N[i][1]], m) }; });
    if (ferme) { C.push(C[0]); C.ferme = true; } cols.push(C);
  }
  return cols.length ? cols : null;
}

/** Petite forme compacte : rangs d'un bord à l'autre, en travers de la plus grande dimension. */
function compact(A, region, o, T) {
  let sx = 0, sy = 0, a = 0, xx = 0, yy = 0, xy = 0; const r = region.ext; // moments d'inertie
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const f = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += f; sx += (r[j][0] + r[i][0]) * f; sy += (r[j][1] + r[i][1]) * f; xx += (r[j][0] ** 2 + r[j][0] * r[i][0] + r[i][0] ** 2) * f; yy += (r[j][1] ** 2 + r[j][1] * r[i][1] + r[i][1] ** 2) * f; xy += (r[j][0] * r[i][1] + 2 * r[j][0] * r[j][1] + 2 * r[i][0] * r[i][1] + r[i][0] * r[j][1]) * f; }
  const cx = sx / (3 * a), cy = sy / (3 * a), ix = xx / (6 * a) - cx * cx, iy = yy / (6 * a) - cy * cy, c = xy / (12 * a) - cx * cy, axe = 0.5 * Math.atan2(2 * c, ix - iy);
  rangs(A, anneauxDe([region]), { angle: (axe * 180) / Math.PI + 90, ecart: (o.ecart ?? 0.4) / 2, longueur: Infinity, comp: o.comp, maxi: o.maxi || 7 }, T);
}

export function satinRegion(A, region, o, L = largeurs(region)) {
  const an = anneauxDe([region]), T = new Trajets(an, boite(an), 0.35), cols = traits(region, L); if (!cols) return compact(A, region, o, T);
  while (cols.length) { let k = 0, m = Infinity; cols.forEach((C, i) => { const d = A.pos ? Math.min(dist(A.pos, C[0].c), dist(A.pos, C[C.length - 1].c)) : i; if (d < m) { m = d; k = i; } }); colonne(A, cols.splice(k, 1)[0], o, T); }
}

/** Sépare une région en parties larges (tatami) et parties fines (satin). */
export function separer(region, L, limite) {
  if (L.maxi <= limite) return { larges: [], fines: [region] };
  const coeur = decaler(decaler([region], -limite / 2), limite / 2 + 0.05), restes = soustraire([region], coeur), fines = [];
  for (const r of restes) { const s = aireRegion(r); if (s < 6) continue; const l = largeurs(r); if (s / l.maxi > 2.2 * l.maxi && s / l.maxi > 5 && l.maxi > 0.7) fines.push(r); }
  if (!fines.length) return { larges: [region], fines: [] };
  const larges = soustraire([region], decaler(fines, -0.25)).filter((r) => aireRegion(r) > 1.5); return { larges, fines };
}
export { enRegions, unir };
