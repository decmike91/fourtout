// Vectorisation : contours lisses d'un masque de pixels.
import { simplifier, aire } from '../moteur/geo.js';

/** Contours d'une étiquette dans une carte L×H. Coordonnées en pixels. */
export function contours(carte, L, H, etiquette, { lissage = 2, aireMini = 6 } = {}) {
  const est = (x, y) => x >= 0 && y >= 0 && x < L && y < H && carte[y * L + x] === etiquette, vu = new Set(), out = [], W = L + 1;
  // Arêtes orientées, région à droite : 0 → est, 1 → sud, 2 → ouest, 3 → nord. Sommets sur la grille (L+1)×(H+1).
  const arete = (x, y, d) => (d === 0 ? est(x, y) && !est(x, y - 1) : d === 1 ? est(x - 1, y) && !est(x, y) : d === 2 ? est(x - 1, y - 1) && !est(x - 1, y) : est(x, y - 1) && !est(x - 1, y - 1)), DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  for (let y = 0; y < H; y++) for (let x = 0; x < L; x++) {
    if (!est(x, y) || est(x, y - 1) || vu.has((y * W + x) * 4)) continue; let X = x, Y = y, d = 0; const m = [];
    do { vu.add((Y * W + X) * 4 + d); m.push([X + DX[d] / 2, Y + DY[d] / 2]); X += DX[d]; Y += DY[d]; const g = (d + 3) % 4, r = (d + 1) % 4; if (arete(X, Y, r)) d = r; else if (!arete(X, Y, d)) d = g; } while (!(X === x && Y === y && d === 0) && m.length < 4e6);
    if (Math.abs(aire(m)) < aireMini) continue; out.push(lisser(m, lissage));
  }
  return out;
}

/** Lissage qui garde les coins : un sommet dont l'angle à distance est vif reste en place. */
function lisser(m, force) {
  const n = m.length; if (n < 8 || !force) return simplifier(m, 0.35, true); const k = Math.min(5, Math.max(2, n >> 4)), coin = new Uint8Array(n), ang = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = m[(i - k + n) % n], b = m[i], c = m[(i + k) % n]; ang[i] = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); }
  for (let i = 0; i < n; i++) if (ang[i] > 1.15) { let maxi = true; for (let j = -k; j <= k; j++) if (ang[(i + j + n) % n] > ang[i]) maxi = false; if (maxi) coin[i] = 1; }
  let p = m; for (let t = 0; t < force * 3; t++) { const mu = t % 2 ? -0.34 : 0.33; p = p.map((q, i) => { if (coin[i]) return q; const a = p[(i - 1 + n) % n], b = p[(i + 1) % n]; return [q[0] + mu * ((a[0] + b[0]) / 2 - q[0]) * 1.5, q[1] + mu * ((a[1] + b[1]) / 2 - q[1]) * 1.5]; }); }
  if (force >= 2) p = p.map((q, i) => { if (coin[i]) return q; const a = p[(i - 1 + n) % n], b = p[(i + 1) % n]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4]; });
  return simplifier(p, 0.22, true);
}
