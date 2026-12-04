'use strict';
/* Appariement de listes d'étoiles par triangles invariants (rapports de côtés, insensibles à la
   translation, la rotation, l'échelle et au retournement), puis estimation robuste (RANSAC) d'une
   transformation de similitude ou affine. Transformation M = [a, b, tx, c, d, ty] : source → référence. */

function triangles(stars, nNear = 6) {
  const out = [], n = stars.length;
  for (let i = 0; i < n; i++) {
    const d = [];
    for (let j = 0; j < n; j++) if (j !== i) d.push([(stars[j].x - stars[i].x) ** 2 + (stars[j].y - stars[i].y) ** 2, j]);
    d.sort((p, q) => p[0] - q[0]);
    const near = d.slice(0, nNear).map(e => e[1]);
    for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
      const ids = [i, near[a], near[b]].sort((p, q) => p - q);
      const key = ids.join(',');
      out.push({ ids, key });
    }
  }
  const seen = new Set(), res = [];
  for (const t of out) {
    if (seen.has(t.key)) continue; seen.add(t.key);
    const [p, q, r] = t.ids.map(k => stars[k]);
    const s = [[Math.hypot(q.x - r.x, q.y - r.y), 0], [Math.hypot(p.x - r.x, p.y - r.y), 1], [Math.hypot(p.x - q.x, p.y - q.y), 2]].sort((u, v) => u[0] - v[0]);
    if (s[2][0] < 4 || s[0][0] < 2) continue;
    // sommets ordonnés : opposé au plus petit, au moyen, au plus grand côté
    const order = [t.ids[s[0][1]], t.ids[s[1][1]], t.ids[s[2][1]]];
    res.push({ v: [s[0][0] / s[2][0], s[1][0] / s[2][0]], order });
  }
  return res;
}

function solveSimilarity(src, dst) {
  // moindres carrés (Umeyama sans réflexion)
  const n = src.length;
  let mx = 0, my = 0, ux = 0, uy = 0;
  for (let i = 0; i < n; i++) { mx += src[i][0]; my += src[i][1]; ux += dst[i][0]; uy += dst[i][1]; }
  mx /= n; my /= n; ux /= n; uy /= n;
  let sxx = 0, sxy = 0, ss = 0;
  for (let i = 0; i < n; i++) {
    const ax = src[i][0] - mx, ay = src[i][1] - my, bx = dst[i][0] - ux, by = dst[i][1] - uy;
    sxx += ax * bx + ay * by; sxy += ax * by - ay * bx; ss += ax * ax + ay * ay;
  }
  if (ss < 1e-12) return null;
  const a = sxx / ss, b = sxy / ss;
  return [a, -b, ux - a * mx + b * my, b, a, uy - b * mx - a * my];
}
function solveAffine(src, dst) {
  const n = src.length; if (n < 3) return null;
  // normales : [x y 1] · [a b tx]ᵀ = X'
  let s = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rx = [0, 0, 0], ry = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = [src[i][0], src[i][1], 1];
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) s[r][c] += v[r] * v[c]; rx[r] += v[r] * dst[i][0]; ry[r] += v[r] * dst[i][1]; }
  }
  const solve3 = (A, b) => {
    const m = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      [m[c], m[p]] = [m[p], m[c]];
      if (Math.abs(m[c][c]) < 1e-12) return null;
      for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
    }
    return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
  };
  const X = solve3(s, rx), Y = solve3(s, ry);
  return X && Y ? [X[0], X[1], X[2], Y[0], Y[1], Y[2]] : null;
}
function apply(M, x, y) { return [M[0] * x + M[1] * y + M[2], M[3] * x + M[4] * y + M[5]]; }

/* src : étoiles de l'image à recaler ; ref : étoiles de la référence → { M, inliers, rms } */
function matchStars(src, ref, { model = 'similitude', tol = 0.012, maxStars = 60, inlierPx = 2.5, allowMirror = true } = {}) {
  const S = src.slice(0, maxStars), R = ref.slice(0, maxStars);
  if (S.length < 4 || R.length < 4) return null;
  const ts = triangles(S), tr = triangles(R);
  // index des triangles de référence par cases de l'espace invariant
  const grid = new Map(), cell = tol;
  const key = (u, v) => Math.floor(u / cell) + ':' + Math.floor(v / cell);
  for (const t of tr) { const k = key(t.v[0], t.v[1]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); }
  const votes = new Map();
  for (const t of ts) {
    const bu = Math.floor(t.v[0] / cell), bv = Math.floor(t.v[1] / cell);
    for (let du = -1; du <= 1; du++) for (let dv = -1; dv <= 1; dv++) {
      const L = grid.get((bu + du) + ':' + (bv + dv)); if (!L) continue;
      for (const r of L) {
        if (Math.abs(r.v[0] - t.v[0]) > tol || Math.abs(r.v[1] - t.v[1]) > tol) continue;
        for (let k = 0; k < 3; k++) { const pk = t.order[k] + '>' + r.order[k]; votes.set(pk, (votes.get(pk) || 0) + 1); }
      }
    }
  }
  const pairs = [...votes.entries()].sort((p, q) => q[1] - p[1]).map(([k, v]) => { const [a, b] = k.split('>').map(Number); return { a, b, v }; });
  // garder pour chaque étoile source le meilleur appariement
  const used = new Set(), usedR = new Set(), cand = [];
  for (const p of pairs) { if (used.has(p.a) || usedR.has(p.b) || p.v < 2) continue; used.add(p.a); usedR.add(p.b); cand.push(p); }
  if (cand.length < 3) return null;
  const P = cand.map(p => [S[p.a].x, S[p.a].y]), Q = cand.map(p => [R[p.b].x, R[p.b].y]);
  // RANSAC sur la similitude (et son miroir)
  let best = null;
  const tries = Math.min(400, cand.length * cand.length);
  for (let it = 0; it < tries; it++) {
    const i = it % cand.length, j = (Math.floor(it / cand.length) + i + 1) % cand.length;
    if (i === j) continue;
    for (const mirror of allowMirror ? [false, true] : [false]) {
      const pp = [P[i], P[j]].map(([x, y]) => [x, mirror ? -y : y]);
      let M = solveSimilarity(pp, [Q[i], Q[j]]); if (!M) continue;
      if (mirror) M = [M[0], -M[1], M[2], M[3], -M[4], M[5]];
      const sc = Math.hypot(M[0], M[3]); if (sc < 0.2 || sc > 5) continue;
      let n = 0;
      for (let k = 0; k < P.length; k++) { const [x, y] = apply(M, P[k][0], P[k][1]); if (Math.hypot(x - Q[k][0], y - Q[k][1]) < inlierPx * 2) n++; }
      if (!best || n > best.n) best = { n, M };
    }
  }
  if (!best || best.n < 3) return null;
  // raffinement sur toutes les étoiles : appariement au plus proche puis moindres carrés (2 passes)
  let M = best.M, inl = [];
  for (let pass = 0; pass < 3; pass++) {
    inl = [];
    const usedQ = new Set();
    for (const s of S) {
      const [x, y] = apply(M, s.x, s.y);
      let bd = Infinity, bj = -1;
      for (let j = 0; j < R.length; j++) { const d = Math.hypot(R[j].x - x, R[j].y - y); if (d < bd) { bd = d; bj = j; } }
      if (bd < inlierPx * (pass ? 1 : 2) && !usedQ.has(bj)) { usedQ.add(bj); inl.push([[s.x, s.y], [R[bj].x, R[bj].y]]); }
    }
    if (inl.length < 3) return null;
    const src2 = inl.map(p => p[0]), dst2 = inl.map(p => p[1]);
    const det = M[0] * M[4] - M[1] * M[3];
    const M2 = (model === 'affine' && inl.length >= 6) ? solveAffine(src2, dst2)
      : det < 0 ? (() => { const m = solveSimilarity(src2.map(([x, y]) => [x, -y]), dst2); return m && [m[0], -m[1], m[2], m[3], -m[4], m[5]]; })()
        : solveSimilarity(src2, dst2);
    if (M2) M = M2;
  }
  let se = 0; for (const [[x, y], [u, v]] of inl) { const [a, b] = apply(M, x, y); se += (a - u) ** 2 + (b - v) ** 2; }
  return { M, inliers: inl.length, rms: Math.sqrt(se / inl.length) };
}

module.exports = { matchStars, solveSimilarity, solveAffine, apply, triangles };
