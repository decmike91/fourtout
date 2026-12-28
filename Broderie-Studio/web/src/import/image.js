// Image (PNG, JPEG) → formes de couleur unie. Travaille sur des pixels RGBA : utilisable hors navigateur.
import { lab, hex } from '../moteur/profils.js';
import { contours } from './trace.js';
import { enRegions, anneauxDe } from '../moteur/geo.js';

/** o : { couleurs, fond: 'auto' | 'garder', details (px²), lissage } */
export function analyserImage({ data, width: L, height: H }, o = {}) {
  const n = L * H, nb = Math.max(1, Math.min(15, o.couleurs || 6)), P = new Float32Array(n * 3), plein = new Uint8Array(n), memo = new Map();
  for (let i = 0; i < n; i++) { const a = data[i * 4 + 3]; if (a < 110) continue; plein[i] = 1; const k = a / 255, r = data[i * 4] * k + 255 * (1 - k), g = data[i * 4 + 1] * k + 255 * (1 - k), b = data[i * 4 + 2] * k + 255 * (1 - k), cle = ((r >> 1) << 16) | ((g >> 1) << 8) | (b >> 1); let l = memo.get(cle); if (!l) memo.set(cle, (l = lab(r, g, b))); P[i * 3] = l[0]; P[i * 3 + 1] = l[1]; P[i * 3 + 2] = l[2]; }
  const transp = plein.reduce((s, v) => s + !v, 0) / n;
  // Pixels stables : loin des transitions, ils décident des couleurs.
  const sur = []; for (let y = 1; y < H - 1; y++) for (let x = 1; x < L - 1; x++) { const i = y * L + x; if (!plein[i]) continue; let m = 0; for (const j of [i - 1, i + 1, i - L, i + L]) { if (!plein[j]) { m = 99; break; } m = Math.max(m, Math.abs(P[i * 3] - P[j * 3]) + Math.abs(P[i * 3 + 1] - P[j * 3 + 1]) + Math.abs(P[i * 3 + 2] - P[j * 3 + 2])); } if (m < 9) sur.push(i); }
  const base = sur.length > n * 0.02 ? sur : [...plein.keys()].filter((i) => plein[i]); if (!base.length) return { formes: [], couleurs: [], fond: null };
  // Regroupement : centres initiaux par histogramme, puis k-moyennes.
  const h = new Map(); for (const i of base) { const c = [Math.round(P[i * 3] / 7), Math.round(P[i * 3 + 1] / 9), Math.round(P[i * 3 + 2] / 9)].join(); const e = h.get(c) || [0, 0, 0, 0]; e[0]++; e[1] += P[i * 3]; e[2] += P[i * 3 + 1]; e[3] += P[i * 3 + 2]; h.set(c, e); }
  const cand = [...h.values()].map((e) => ({ n: e[0], c: [e[1] / e[0], e[2] / e[0], e[3] / e[0]] })).sort((a, b) => b.n - a.n).slice(0, 400), d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2, C = [cand[0].c];
  while (C.length < nb) { let m = 0, k = null; for (const q of cand) { const s = Math.min(...C.map((c) => d2(c, q.c))) * Math.sqrt(q.n); if (s > m && q.n > base.length * 0.0008) { m = s; k = q.c; } } if (!k || Math.min(...C.map((c) => d2(c, k))) < 60) break; C.push(k); }
  const pas = Math.max(1, Math.floor(base.length / 60000)); for (let t = 0; t < 12; t++) { const S = C.map(() => [0, 0, 0, 0]); for (let q = 0; q < base.length; q += pas) { const i = base[q], p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; let m = 1e9, k = 0; for (let j = 0; j < C.length; j++) { const d = d2(p, C[j]); if (d < m) { m = d; k = j; } } const s = S[k]; s[0]++; s[1] += p[0]; s[2] += p[1]; s[3] += p[2]; } S.forEach((s, j) => { if (s[0]) C[j] = [s[1] / s[0], s[2] / s[0], s[3] / s[0]]; }); }
  let carte = new Int16Array(n).fill(-1); for (let i = 0; i < n; i++) if (plein[i]) { const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; let m = 1e9; for (let j = 0; j < C.length; j++) { const d = d2(p, C[j]); if (d < m) { m = d; carte[i] = j; } } }
  // Filtre majoritaire : efface le bruit et les liserés d'anticrénelage.
  for (let t = 0; t < (o.filtre ?? 2); t++) { const s = carte.slice(), cpt = new Int32Array(C.length + 1); for (let y = 1; y < H - 1; y++) for (let x = 1; x < L - 1; x++) { const i = y * L + x; let m = 0, k = 0; cpt.fill(0); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const q = carte[i + v * L + u] + 1; if (++cpt[q] > m) { m = cpt[q]; k = q - 1; } } if (m >= 5) s[i] = k; } carte = s; }
  carte = liseres(carte, L, H, C, o.details ?? Math.max(12, n / 30000));
  // Fond : la couleur qui occupe l'essentiel du bord de l'image.
  let fond = null; if (o.fond !== 'garder' && transp < 0.03) { const c = new Map(); let t = 0; const v = (i) => { t++; c.set(carte[i], (c.get(carte[i]) || 0) + 1); }; for (let x = 0; x < L; x++) { v(x); v((H - 1) * L + x); } for (let y = 0; y < H; y++) { v(y * L); v(y * L + L - 1); } const [k, m] = [...c].sort((a, b) => b[1] - a[1])[0]; if (m / t > 0.5) { fond = k; const f = new Uint8Array(n), pile = []; const e = (i) => { if (carte[i] === k && !f[i]) { f[i] = 1; pile.push(i); } }; for (let x = 0; x < L; x++) { e(x); e((H - 1) * L + x); } for (let y = 0; y < H; y++) { e(y * L); e(y * L + L - 1); } while (pile.length) { const i = pile.pop(), x = i % L; if (x) e(i - 1); if (x < L - 1) e(i + 1); if (i >= L) e(i - L); if (i < n - L) e(i + L); } for (let i = 0; i < n; i++) if (f[i] || (o.fond === 'partout' && carte[i] === k)) carte[i] = -1;
    // Intérieur des petites lettres (o, a, e…) : même couleur que le fond, on l'enlève aussi.
    for (let i = 0; i < n; i++) if (carte[i] === k && !f[i]) { const c = [i]; f[i] = 1; for (let q = 0; q < c.length; q++) { const j = c[q], x = j % L; for (const v of [x ? j - 1 : -1, x < L - 1 ? j + 1 : -1, j - L, j + L < n ? j + L : -1]) if (v >= 0 && carte[v] === k && !f[v]) { f[v] = 1; c.push(v); } } if (c.length < n * 0.002) for (const j of c) carte[j] = -1; } } }
  // Couleur vraie de chaque groupe
  const S = C.map(() => [0, 0, 0, 0]); for (const i of base) { const k = carte[i]; if (k >= 0) { const s = S[k]; s[0]++; for (let q = 0; q < 3; q++) s[q + 1] += data[i * 4 + q]; } } const nbPix = new Int32Array(C.length); for (const k of carte) if (k >= 0) nbPix[k]++;
  const formes = []; C.forEach((_, k) => { if (!nbPix[k]) return; const s = S[k], c = s[0] ? hex(s[1] / s[0], s[2] / s[0], s[3] / s[0]) : '#808080'; for (const r of enRegions(contours(carte, L, H, k, { lissage: o.lissage ?? 2 }))) formes.push({ couleur: c, geo: anneauxDe([r]), genre: 'surface' }); });
  return { formes, couleurs: [...new Set(formes.map((f) => f.couleur))], fond: fond === null ? null : hex(...(S[fond][0] ? [1, 2, 3].map((q) => S[fond][q] / S[fond][0]) : [255, 255, 255])), l: L, h: H };
}

/** Fond les petites taches et les liserés d'un pixel dans la couleur voisine. */
function liseres(carte, L, H, C, mini) {
  const n = L * H;
  for (let t = 0; t < 3; t++) {
    const num = new Int32Array(n).fill(-1), comps = []; for (let i = 0; i < n; i++) if (num[i] < 0) { const k = carte[i], c = [i]; num[i] = comps.length; let per = 0; const vois = new Map(); for (let q = 0; q < c.length; q++) { const j = c[q], x = j % L; for (const [v, ok] of [[j - 1, x > 0], [j + 1, x < L - 1], [j - L, j >= L], [j + L, j < n - L]]) if (ok) { if (carte[v] === k) { if (num[v] < 0) { num[v] = comps.length; c.push(v); } } else { per++; vois.set(carte[v], (vois.get(carte[v]) || 0) + 1); } } } comps.push({ k, c, per, vois }); }
    let change = 0; for (const { k, c, per, vois } of comps) { const petit = c.length < mini, fin = (2 * c.length) / (per || 1) < 1.15; if (!vois.size || !(petit || (fin && entreDeux(k, vois, C)))) continue; const [q] = [...vois].sort((a, b) => b[1] - a[1])[0]; for (const i of c) carte[i] = q; change++; } if (!change) break;
  }
  return carte;
}
/** Vrai si la couleur k est un mélange de ses deux principales voisines : c'est un liseré d'anticrénelage. */
function entreDeux(k, vois, C) { if (k < 0) return false; const v = [...vois].sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => (e[0] < 0 ? [100, 0, 0] : C[e[0]])); if (v.length < 2) return false; const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); return d(v[0], C[k]) + d(C[k], v[1]) < d(v[0], v[1]) * 1.25; }
