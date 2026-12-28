// Grilles : masque d'une surface, distance au bord, squelette (ligne médiane) et chemins cachés.

/** Masque pair-impair d'anneaux ; marge d'une cellule au moins autour. */
export function masque(anneaux, b, c) {
  const L = Math.ceil(b.l / c) + 4, H = Math.ceil(b.h / c) + 4, x0 = b.x0 - 2 * c, y0 = b.y0 - 2 * c, m = new Uint8Array(L * H), lignes = Array.from({ length: H }, () => []);
  for (const r of anneaux) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    let [ax, ay] = r[j], [bx, by] = r[i]; if (ay === by) continue; if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
    const k0 = Math.max(0, Math.ceil((ay - y0) / c - 0.5)), k1 = Math.min(H - 1, Math.ceil((by - y0) / c - 0.5) - 1);
    for (let k = k0; k <= k1; k++) lignes[k].push(ax + ((y0 + (k + 0.5) * c - ay) / (by - ay)) * (bx - ax));
  }
  for (let k = 0; k < H; k++) {
    const t = lignes[k].sort((p, q) => p - q);
    for (let i = 0; i + 1 < t.length; i += 2) { const a = Math.max(0, Math.ceil((t[i] - x0) / c - 0.5)), e = Math.min(L - 1, Math.floor((t[i + 1] - x0) / c - 0.5)); if (e >= a) m.fill(1, k * L + a, k * L + e + 1); }
  }
  return { m, L, H, x0, y0, c };
}

/** Distance euclidienne au bord, en mm (Felzenszwalb). */
export function distances(g) {
  const { m, L, H, c } = g, INF = 1e12, f = new Float64Array(L * H); for (let i = 0; i < f.length; i++) f[i] = m[i] ? INF : 0;
  const n = Math.max(L, H), v = new Int32Array(n), z = new Float64Array(n + 1), t = new Float64Array(n), d = new Float64Array(n);
  const une = (N) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < N; q++) {
      let s = (t[q] + q * q - t[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (t[q] + q * q - t[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0; for (let q = 0; q < N; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + t[v[k]]; }
  };
  for (let x = 0; x < L; x++) { for (let y = 0; y < H; y++) t[y] = f[y * L + x]; une(H); for (let y = 0; y < H; y++) f[y * L + x] = d[y]; }
  const o = new Float32Array(L * H); let max = 0;
  for (let y = 0; y < H; y++) { for (let x = 0; x < L; x++) t[x] = f[y * L + x]; une(L); for (let x = 0; x < L; x++) { const r = Math.max(0, Math.sqrt(d[x]) - 0.5) * c; o[y * L + x] = r; if (r > max) max = r; } }
  return { d: o, max };
}

/** Amincissement de Zhang-Suen, limité aux cellules encore actives. */
export function squelette(g) {
  const { L } = g, m = g.m.slice(); let actifs = []; for (let i = 0; i < m.length; i++) if (m[i]) actifs.push(i);
  const V = [-L, -L + 1, 1, L + 1, L, L - 1, -1, -L - 1]; let change = true;
  while (change) {
    change = false;
    for (let pas = 0; pas < 2; pas++) {
      const ote = [];
      for (const i of actifs) {
        if (!m[i]) continue; let b = 0, a = 0, prec = m[i + V[7]];
        for (let k = 0; k < 8; k++) { const q = m[i + V[k]]; b += q; if (!prec && q) a++; prec = q; }
        if (b < 2 || b > 6 || a !== 1) continue; const h = m[i - L], e = m[i + 1], s = m[i + L], o = m[i - 1];
        if (pas ? h * e * o || h * s * o : h * e * s || e * s * o) continue; ote.push(i);
      }
      for (const i of ote) m[i] = 0; if (ote.length) change = true;
    }
    if (change) actifs = actifs.filter((i) => m[i]);
  }
  // Escaliers : une cellule d'angle dont les deux voisines se touchent déjà en diagonale est inutile.
  for (const i of actifs) {
    if (!m[i]) continue; const h = m[i - L], e = m[i + 1], s = m[i + L], o = m[i - 1];
    if ((h && e && !m[i + L - 1] && !s && !o) || (e && s && !m[i - L - 1] && !h && !o) || (s && o && !m[i - L + 1] && !h && !e) || (o && h && !m[i + L + 1] && !e && !s)) m[i] = 0;
  }
  return m;
}

/** Branches du squelette : { pts (cellules), a, b (nœuds ou null), ferme }. */
export function branches(g, sk) {
  const { L } = g, V = [-L, 1, L, -1, -L + 1, L + 1, L - 1, -L - 1], idx = []; for (let i = 0; i < sk.length; i++) if (sk[i]) idx.push(i);
  const vois = (i) => {
    const r = []; for (const v of V) if (sk[i + v]) r.push(i + v);
    // Une diagonale doublée par un voisin direct n'est pas un vrai embranchement.
    return r.filter((j) => { const d = j - i; if (Math.abs(d) === 1 || Math.abs(d) === L) return true; const dx = d === -L + 1 || d === L + 1 ? 1 : -1, dy = d > 1 ? L : -L; return !sk[i + dx] && !sk[i + dy]; });
  };
  const deg = new Map(); for (const i of idx) deg.set(i, vois(i));
  const noeudDe = new Map(), noeuds = [];
  for (const i of idx) if (deg.get(i).length > 2 && !noeudDe.has(i)) { // regroupe les cellules d'embranchement voisines
    const n = { id: noeuds.length, cells: [] }, pile = [i]; noeudDe.set(i, n);
    while (pile.length) { const j = pile.pop(); n.cells.push(j); for (const k of deg.get(j)) if (deg.get(k).length > 2 && !noeudDe.has(k)) { noeudDe.set(k, n); pile.push(k); } }
    noeuds.push(n);
  }
  const vu = new Set(), out = [];
  const suivre = (dep, i, nA) => { const pts = dep === null ? [] : [dep]; let prec = dep, cur = i; for (;;) { const n = noeudDe.get(cur); pts.push(cur); if (n) return { pts, a: nA, b: n }; vu.add(cur); const s = deg.get(cur).filter((k) => k !== prec && !(vu.has(k) && !noeudDe.has(k)) && !(pts.length < 3 && nA && noeudDe.get(k) === nA)); if (!s.length) return { pts, a: nA, b: null }; prec = cur; cur = s[0]; } };
  for (const n of noeuds) for (const c of n.cells) for (const k of deg.get(c)) if (!noeudDe.has(k) && !vu.has(k)) out.push(suivre(c, k, n));
  for (const i of idx) if (!vu.has(i) && !noeudDe.has(i) && deg.get(i).length <= 1) out.push(suivre(null, i, null));
  for (const i of idx) if (!vu.has(i) && !noeudDe.has(i)) { const b = suivre(null, i, null); b.ferme = b.pts.length > 6; out.push(b); }
  return { liste: out, noeuds };
}

export const centre = (g, i) => [g.x0 + ((i % g.L) + 0.5) * g.c, g.y0 + (Math.floor(i / g.L) + 0.5) * g.c];

/** Chemins à l'intérieur d'une surface, qui passent de préférence là où rien n'est encore brodé. */
export class Trajets {
  constructor(anneaux, b, c = 0.6) {
    c = Math.max(c, Math.sqrt((b.l * b.h) / 250000)); this.g = masque(anneaux, b, c); const n = this.g.m.length; this.cousu = new Uint8Array(n); this.co = new Float32Array(n); this.de = new Int32Array(n); this.tour = new Int32Array(n); this.t = 0;
    this.bord = distances(this.g).d;
  }
  cell(p) {
    const g = this.g, x = Math.floor((p[0] - g.x0) / g.c), y = Math.floor((p[1] - g.y0) / g.c); let best = -1, bd = 1e9;
    for (let r = 0; r <= 4 && best < 0; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= g.L || Y >= g.H || !g.m[Y * g.L + X]) continue; const d = i * i + j * j; if (d < bd) { bd = d; best = Y * g.L + X; } }
    return best;
  }
  marquer(a, b) { const g = this.g, n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / g.c) + 1; for (let i = 0; i <= n; i++) { const x = Math.floor((a[0] + ((b[0] - a[0]) * i) / n - g.x0) / g.c), y = Math.floor((a[1] + ((b[1] - a[1]) * i) / n - g.y0) / g.c); if (x >= 0 && y >= 0 && x < g.L && y < g.H) this.cousu[y * g.L + x] = 1; } }
  /** Longueur du chemin qui passerait par-dessus ce qui est déjà brodé (donc visible). */
  visible(l) { const g = this.g; let s = 0; for (let i = 1; i < l.length; i++) { const x = Math.floor(((l[i][0] + l[i - 1][0]) / 2 - g.x0) / g.c), y = Math.floor(((l[i][1] + l[i - 1][1]) / 2 - g.y0) / g.c); if (this.cousu[y * g.L + x]) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); } return s; }
  /** Renvoie la liste des points du chemin, ou null si les deux points ne sont pas reliés. */
  aller(p, q) {
    const g = this.g, A = this.cell(p), B = this.cell(q); if (A < 0 || B < 0) return null; if (A === B) return [p, q];
    const { L, m, c } = g, V = [[1, 1], [-1, 1], [L, 1], [-L, 1], [L + 1, 1.414], [L - 1, 1.414], [-L + 1, 1.414], [-L - 1, 1.414]]; this.t++; const T = this.t, bx = B % L, by = Math.floor(B / L);
    const h = (i) => Math.hypot((i % L) - bx, Math.floor(i / L) - by), tas = [[h(A), A]]; this.co[A] = 0; this.tour[A] = T; this.de[A] = -1; let n = 0;
    const pousser = (e) => { let i = tas.push(e) - 1; while (i) { const j = (i - 1) >> 1; if (tas[j][0] <= tas[i][0]) break; [tas[i], tas[j]] = [tas[j], tas[i]]; i = j; } };
    const tirer = () => { const r = tas[0], f = tas.pop(); if (tas.length) { tas[0] = f; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= tas.length) break; if (k + 1 < tas.length && tas[k + 1][0] < tas[k][0]) k++; if (tas[i][0] <= tas[k][0]) break; [tas[i], tas[k]] = [tas[k], tas[i]]; i = k; } } return r; };
    while (tas.length) {
      const [, i] = tirer(); if (i === B) break; if (n++ > 400000) return null;
      for (const [v, w] of V) { const j = i + v; if (!m[j]) continue; const pen = 1 + (this.cousu[j] ? 6 : 0) + (this.bord[j] < c ? 1.2 : 0), k = this.co[i] + w * pen; if (this.tour[j] !== T || k < this.co[j] - 1e-4) { this.tour[j] = T; this.co[j] = k; this.de[j] = i; pousser([k + h(j), j]); } }
    }
    if (this.tour[B] !== T) return null; const r = [q]; for (let i = this.de[B]; i > 0 && i !== A; i = this.de[i]) r.push(centre(g, i)); r.push(p); return r.reverse();
  }
}
