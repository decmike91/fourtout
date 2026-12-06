// Solveur de contraintes d'esquisse (Levenberg-Marquardt, jacobienne numérique par contrainte).
//
// Esquisse : { points:[{id,x,y}], geo:[...], constraints:[...] }
// Géométries : line {id,type:'line',p1,p2} ; circle {id,type:'circle',c,r} ;
//              arc {id,type:'arc',c,s,e} (sens trigonométrique de s vers e) ; point {id,type:'point',p}
// Le point d'id 0 est l'origine (fixe). Les géométries -1 et -2 sont les axes H et V.

export const ROOT = 0;
export const HAXIS = -1;
export const VAXIS = -2;

const DEG = Math.PI / 180;

export function geoById(sk, id) {
  if (id === HAXIS) return { id, type: 'line', p1: 'h0', p2: 'h1', axis: true };
  if (id === VAXIS) return { id, type: 'line', p1: 'v0', p2: 'v1', axis: true };
  return sk.geo.find((g) => g.id === id);
}

// Points et cercles dont dépend une contrainte.
function depsOf(sk, c) {
  const pts = new Set();
  const circ = new Set();
  const addGeo = (gid) => {
    const g = geoById(sk, gid);
    if (!g) throw new Error('Géométrie absente : ' + gid);
    if (g.type === 'line') { pts.add(g.p1); pts.add(g.p2); }
    else if (g.type === 'circle') { pts.add(g.c); circ.add(g.id); }
    else if (g.type === 'arc') { pts.add(g.c); pts.add(g.s); pts.add(g.e); }
    else if (g.type === 'point') pts.add(g.p);
  };
  for (const k of ['a', 'b']) if (c[k] !== undefined) pts.add(c[k]);
  for (const k of ['g', 'g1', 'g2']) if (c[k] !== undefined) addGeo(c[k]);
  return { pts: [...pts], circ: [...circ] };
}

// Résidus d'une contrainte. P(id) -> [x,y], R(gid) -> rayon.
function residuals(sk, c, P, R) {
  const G = (id) => geoById(sk, id);
  const dir = (g) => { const a = P(g.p1), b = P(g.p2); return [b[0] - a[0], b[1] - a[1]]; };
  const len = (v) => Math.hypot(v[0], v[1]);
  const radius = (g) => (g.type === 'circle' ? R(g.id) : len(sub(P(g.s), P(g.c))));
  const center = (g) => P(g.c);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const lineDist = (p, g) => { // distance signée point-droite
    const a = P(g.p1), d = dir(g), l = len(d) || 1e-12;
    return ((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / l;
  };
  const twoPoints = () => {
    if (c.g !== undefined) { const g = G(c.g); return [P(g.p1), P(g.p2)]; }
    return [P(c.a), P(c.b)];
  };
  switch (c.type) {
    case 'coincident': { const a = P(c.a), b = P(c.b); return [a[0] - b[0], a[1] - b[1]]; }
    case 'horizontal': { const [a, b] = twoPoints(); return [b[1] - a[1]]; }
    case 'vertical': { const [a, b] = twoPoints(); return [b[0] - a[0]]; }
    case 'distance': {
      if (c.a !== undefined && c.g !== undefined && c.b === undefined) return [Math.abs(lineDist(P(c.a), G(c.g))) - c.value];
      const [a, b] = twoPoints();
      return [len(sub(b, a)) - c.value];
    }
    case 'distanceX': { const [a, b] = twoPoints(); return [b[0] - a[0] - c.value]; }
    case 'distanceY': { const [a, b] = twoPoints(); return [b[1] - a[1] - c.value]; }
    case 'radius': return [radius(G(c.g)) - c.value];
    case 'diameter': return [2 * radius(G(c.g)) - c.value];
    case 'parallel': {
      const d1 = dir(G(c.g1)), d2 = dir(G(c.g2));
      return [(d1[0] * d2[1] - d1[1] * d2[0]) / ((len(d1) * len(d2)) || 1e-12) * 10];
    }
    case 'perpendicular': {
      const d1 = dir(G(c.g1)), d2 = dir(G(c.g2));
      return [(d1[0] * d2[0] + d1[1] * d2[1]) / ((len(d1) * len(d2)) || 1e-12) * 10];
    }
    case 'angle': {
      const d1 = c.g1 !== undefined ? dir(G(c.g1)) : [1, 0];
      const d2 = dir(G(c.g2 !== undefined ? c.g2 : c.g));
      const a = Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]);
      let e = a - c.value * DEG;
      e = Math.atan2(Math.sin(e), Math.cos(e));
      return [e * 10];
    }
    case 'equal': {
      const g1 = G(c.g1), g2 = G(c.g2);
      const m = (g) => (g.type === 'line' ? len(dir(g)) : radius(g));
      return [m(g1) - m(g2)];
    }
    case 'pointOnObject': {
      const p = P(c.a), g = G(c.g);
      if (g.type === 'line') return [lineDist(p, g)];
      return [len(sub(p, center(g))) - radius(g)];
    }
    case 'tangent': {
      let g1 = G(c.g1), g2 = G(c.g2);
      if (g1.type !== 'line' && g2.type === 'line') [g1, g2] = [g2, g1];
      if (g1.type === 'line') return [Math.abs(lineDist(center(g2), g1)) - radius(g2)];
      const d = len(sub(center(g1), center(g2)));
      return c.inner ? [d - Math.abs(radius(g1) - radius(g2))] : [d - radius(g1) - radius(g2)];
    }
    case 'midpoint': { // point a au milieu de la ligne g
      const g = G(c.g), p = P(c.a), a = P(g.p1), b = P(g.p2);
      return [p[0] - (a[0] + b[0]) / 2, p[1] - (a[1] + b[1]) / 2];
    }
    case 'symmetric': { // a et b symétriques par rapport à la ligne g
      const g = G(c.g), a = P(c.a), b = P(c.b);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const d = dir(g), ab = sub(b, a);
      return [lineDist(m, g), (ab[0] * d[0] + ab[1] * d[1]) / (len(d) || 1e-12)];
    }
    case 'lock': { const p = P(c.a); return [p[0] - c.x, p[1] - c.y]; }
    default: return [];
  }
}

// Contraintes implicites : extrémités d'arc à égale distance du centre.
function implicitConstraints(sk) {
  return sk.geo.filter((g) => g.type === 'arc').map((g) => ({ type: '_arc', g: g.id }));
}

function implicitResidual(sk, c, P) {
  const g = geoById(sk, c.g);
  const C = P(g.c), S = P(g.s), E = P(g.e);
  return [Math.hypot(E[0] - C[0], E[1] - C[1]) - Math.hypot(S[0] - C[0], S[1] - C[1])];
}

function solveLinear(A, b) { // élimination de Gauss avec pivot partiel ; A est n×n (modifiée)
  const n = b.length;
  for (let k = 0; k < n; k++) {
    let piv = k, best = Math.abs(A[k][k]);
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > best) { best = Math.abs(A[i][k]); piv = i; }
    if (best < 1e-300) return null;
    if (piv !== k) { [A[k], A[piv]] = [A[piv], A[k]]; [b[k], b[piv]] = [b[piv], b[k]]; }
    const rk = A[k];
    for (let i = k + 1; i < n; i++) {
      const f = A[i][k] / rk[k];
      if (f === 0) continue;
      const ri = A[i];
      for (let j = k; j < n; j++) ri[j] -= f * rk[j];
      b[i] -= f * b[k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

function matrixRank(J, n) { // rang par élimination sur une copie
  const M = J.map((r) => r.slice());
  const m = M.length;
  let rank = 0;
  const scale = Math.max(1e-12, ...M.map((r) => Math.max(...r.map(Math.abs), 0)));
  const tol = 1e-7 * scale;
  for (let col = 0; col < n && rank < m; col++) {
    let piv = rank, best = Math.abs(M[rank][col]);
    for (let i = rank + 1; i < m; i++) if (Math.abs(M[i][col]) > best) { best = Math.abs(M[i][col]); piv = i; }
    if (best <= tol) continue;
    [M[rank], M[piv]] = [M[piv], M[rank]];
    for (let i = rank + 1; i < m; i++) {
      const f = M[i][col] / M[rank][col];
      if (f) for (let j = col; j < n; j++) M[i][j] -= f * M[rank][j];
    }
    rank++;
  }
  return rank;
}

/**
 * Résout l'esquisse sur place.
 * opts.fixed : ids de points à maintenir (ex. point en cours de déplacement).
 * Renvoie { ok, dof, residual, conflicting }.
 */
export function solve(sk, opts = {}) {
  const fixed = new Set(opts.fixed || []);
  fixed.add(ROOT);
  const ptIndex = new Map();
  const circIndex = new Map();
  const x = [];
  for (const p of sk.points) {
    if (fixed.has(p.id)) continue;
    ptIndex.set(p.id, x.length);
    x.push(p.x, p.y);
  }
  for (const g of sk.geo) if (g.type === 'circle') { circIndex.set(g.id, x.length); x.push(g.r); }
  const n = x.length;
  const ptMap = new Map(sk.points.map((p) => [p.id, p]));
  const special = { h0: [0, 0], h1: [1, 0], v0: [0, 0], v1: [0, 1] };

  const makeP = (X) => (id) => {
    if (special[id]) return special[id];
    const i = ptIndex.get(id);
    if (i !== undefined) return [X[i], X[i + 1]];
    const p = ptMap.get(id);
    if (!p) throw new Error('Point absent : ' + id);
    return [p.x, p.y];
  };
  const makeR = (X) => (id) => {
    const i = circIndex.get(id);
    return i !== undefined ? X[i] : geoById(sk, id).r;
  };

  // Liste des blocs de résidus avec leurs variables.
  const blocks = [];
  const all = [...sk.constraints.filter((c) => !c.disabled), ...implicitConstraints(sk)];
  for (const c of all) {
    let d;
    try { d = depsOf(sk, c); } catch (e) { continue; }
    const vars = [];
    for (const id of d.pts) { const i = ptIndex.get(id); if (i !== undefined) vars.push(i, i + 1); }
    for (const id of d.circ) { const i = circIndex.get(id); if (i !== undefined) vars.push(i); }
    const f = c.type === '_arc' ? (X) => implicitResidual(sk, c, makeP(X)) : (X) => residuals(sk, c, makeP(X), makeR(X));
    blocks.push({ c, vars, f });
  }

  const evalR = (X) => { const r = []; for (const b of blocks) r.push(...b.f(X)); return r; };
  const jac = (X) => {
    const rows = [];
    for (const b of blocks) {
      const r0 = b.f(X);
      const brow = r0.map(() => new Array(n).fill(0));
      for (const v of b.vars) {
        const h = 1e-7 * Math.max(1, Math.abs(X[v]));
        const old = X[v];
        X[v] = old + h; const rp = b.f(X);
        X[v] = old - h; const rm = b.f(X);
        X[v] = old;
        for (let k = 0; k < r0.length; k++) brow[k][v] += (rp[k] - rm[k]) / (2 * h);
      }
      rows.push(...brow);
    }
    return rows;
  };
  const cost = (r) => r.reduce((s, v) => s + v * v, 0);

  let r = evalR(x);
  let c0 = cost(r);
  let lambda = 1e-3;
  const tol = 1e-16;
  for (let it = 0; it < 200 && c0 > tol && n > 0; it++) {
    const J = jac(x);
    const m = J.length;
    const A = Array.from({ length: n }, () => new Array(n).fill(0));
    const g = new Array(n).fill(0);
    for (let k = 0; k < m; k++) {
      const row = J[k];
      const nz = [];
      for (let j = 0; j < n; j++) if (row[j] !== 0) nz.push(j);
      for (const i of nz) {
        g[i] += row[i] * r[k];
        for (const j of nz) A[i][j] += row[i] * row[j];
      }
    }
    let accepted = false;
    for (let tries = 0; tries < 30; tries++) {
      const Ad = A.map((row, i) => { const rr = row.slice(); rr[i] += lambda; return rr; });
      const dx = solveLinear(Ad, g.map((v) => -v));
      if (!dx) { lambda *= 10; continue; }
      const xn = x.map((v, i) => v + dx[i]);
      const rn = evalR(xn);
      const cn = cost(rn);
      if (cn < c0) {
        for (let i = 0; i < n; i++) x[i] = xn[i];
        r = rn; c0 = cn;
        lambda = Math.max(1e-12, lambda / 4);
        accepted = true;
        break;
      }
      lambda *= 6;
    }
    if (!accepted) break;
  }

  const ok = c0 <= 1e-12;
  // Degrés de liberté.
  let dof = n;
  if (n > 0 && blocks.length) {
    const J = jac(x);
    dof = n - matrixRank(J, n);
  }
  if (ok || opts.applyAnyway) {
    for (const [id, i] of ptIndex) { const p = ptMap.get(id); p.x = x[i]; p.y = x[i + 1]; }
    for (const [id, i] of circIndex) { geoById(sk, id).r = Math.abs(x[i]); }
  }
  return { ok, dof, residual: Math.sqrt(c0) };
}

// Valeur actuelle d'une contrainte dimensionnelle (pour proposer une valeur par défaut).
export function measure(sk, c) {
  const save = c.value;
  const probe = { ...c, value: 0 };
  const P = (id) => {
    if (id === 'h0' || id === 'v0') return [0, 0];
    if (id === 'h1') return [1, 0];
    if (id === 'v1') return [0, 1];
    const p = sk.points.find((q) => q.id === id); return [p.x, p.y];
  };
  const R = (id) => geoById(sk, id).r;
  const r = residuals(sk, probe, P, R)[0];
  c.value = save;
  if (c.type === 'angle') return r / 10 / DEG;
  return r;
}
