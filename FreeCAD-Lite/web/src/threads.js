// Générateur de filetages métriques ISO (vis, tige filetée, écrou, taraudage).
import * as G from './geom.js';

// Pas gros ISO, clé (sur plats), hauteur de tête, hauteur d'écrou (ISO 4017 / ISO 4032).
export const METRIC = {
  M2: { d: 2, p: 0.4, s: 4, k: 1.4, m: 1.6 },
  'M2.5': { d: 2.5, p: 0.45, s: 5, k: 1.7, m: 2 },
  M3: { d: 3, p: 0.5, s: 5.5, k: 2, m: 2.4 },
  M4: { d: 4, p: 0.7, s: 7, k: 2.8, m: 3.2 },
  M5: { d: 5, p: 0.8, s: 8, k: 3.5, m: 4.7 },
  M6: { d: 6, p: 1, s: 10, k: 4, m: 5.2 },
  M8: { d: 8, p: 1.25, s: 13, k: 5.3, m: 6.8 },
  M10: { d: 10, p: 1.5, s: 16, k: 6.4, m: 8.4 },
  M12: { d: 12, p: 1.75, s: 18, k: 7.5, m: 10.8 },
  M14: { d: 14, p: 2, s: 21, k: 8.8, m: 12.8 },
  M16: { d: 16, p: 2, s: 24, k: 10, m: 14.8 },
  M20: { d: 20, p: 2.5, s: 30, k: 12.5, m: 18 },
  M24: { d: 24, p: 3, s: 36, k: 15, m: 21.5 },
};

// Dimensions de tête et d'écrou pour un diamètre quelconque (interpolées sur la table).
export function hexDims(d) {
  const rows = Object.values(METRIC);
  let best = rows[0];
  for (const r of rows) if (Math.abs(r.d - d) < Math.abs(best.d - d)) best = r;
  const f = d / best.d;
  return { s: best.s * f, k: best.k * f, m: best.m * f };
}

/**
 * Section du filet perpendiculaire à l'axe : le rayon suit le profil ISO (60°) le long d'un tour.
 * Extrudée avec une torsion d'un tour par pas, elle donne une hélice exacte.
 * extra : rayon ajouté partout (jeu d'un taraudage).
 */
function threadSection(R, P, extra = 0, n = 64) {
  const H = 0.8660254 * P;
  const depth = (5 / 8) * H;
  const prof = (t) => { // t en fraction de pas, crête centrée sur 0
    let u = ((t % 1) + 1) % 1;
    if (u > 0.5) u = 1 - u; // symétrie
    const a = 1 / 16, b = 0.5 - 1 / 8;
    if (u <= a) return 0;
    if (u >= b) return depth;
    return ((u - a) / (b - a)) * depth;
  };
  const pts = [];
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    const r = R + extra - prof(i / n);
    pts.push([r * Math.cos(th), r * Math.sin(th)]);
  }
  return { pts, minor: R - depth };
}

/** Corps fileté (externe) de longueur L, axe Z, de z = 0 à z = L, chanfreiné aux deux bouts. */
export function threadedRod(d, P, L, { left = false, extra = 0, chamferStart = true, chamferEnd = true } = {}) {
  const W = G.api();
  const R = d / 2;
  const turns = L / P;
  const { pts, minor } = threadSection(R, P, extra);
  const cs = W.CrossSection.ofPolygons([left ? pts.map(([x, y]) => [x, -y]).reverse() : pts]);
  const div = Math.max(4, Math.ceil(turns * 32));
  let rod = G.track(cs.extrude(L, div, (left ? -1 : 1) * 360 * turns));
  cs.delete();
  // Chanfreins à 45° jusqu'au diamètre du fond de filet.
  const c = R + extra - minor + 0.05 * P;
  const Rc = R + extra + 0.01;
  const prof = [[0, 0], [Rc - (chamferStart ? c : 0), 0], [Rc, chamferStart ? c : 0], [Rc, L - (chamferEnd ? c : 0)], [Rc - (chamferEnd ? c : 0), L], [0, L]];
  const cut = W.CrossSection.ofPolygons([prof]);
  const env = G.track(cut.revolve(96, 360));
  cut.delete();
  rod = G.intersection(rod, env);
  return rod;
}

function hexPrism(s, h, z0 = 0, chamfer = true) {
  const W = G.api();
  const rc = s / Math.sqrt(3);
  const pts = [];
  for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i + Math.PI / 6; pts.push([rc * Math.cos(a), rc * Math.sin(a)]); }
  const cs = W.CrossSection.ofPolygons([pts]);
  let m = G.track(cs.extrude(h));
  cs.delete();
  if (chamfer) {
    // Chanfrein à 30° des arêtes (comme une vraie tête de vis ou un écrou).
    const r0 = s / 2 * 0.95, top = h, cz = (rc - r0) * Math.tan(Math.PI / 6);
    const prof = [[0, 0], [r0, 0], [rc + 0.01, cz], [rc + 0.01, top - cz], [r0, top], [0, top]];
    const cut = W.CrossSection.ofPolygons([prof]);
    const env = G.track(cut.revolve(96, 360));
    cut.delete();
    m = G.intersection(m, env);
  }
  return G.transform(m, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z0, 1]);
}

/**
 * Construit la pièce demandée. kind : 'screw' (vis à tête hexagonale), 'rod' (tige filetée),
 * 'nut' (écrou), 'tap' (outil de taraudage, à soustraire d'une pièce).
 * Renvoie { shape, info }.
 */
export function buildThread({ kind, d, P, L, clearance = 0, left = false, head = 'hex' }) {
  if (!(d > 0) || !(P > 0)) throw new Error('Diamètre et pas doivent être positifs');
  if (P > d / 2) throw new Error('Pas trop grand pour ce diamètre');
  const hx = hexDims(d);
  const info = { minor: d - 1.0825 * P, s: hx.s };
  if (kind === 'rod') return { shape: threadedRod(d, P, L, { left }), info };
  if (kind === 'screw') {
    const rod = threadedRod(d, P, L, { left, chamferStart: false });
    if (head === 'none') return { shape: rod, info };
    const h = hexPrism(hx.s, hx.k, -hx.k);
    // Petit recouvrement pour souder la tige à la tête.
    const neck = G.transform(G.cylinder(d / 2 - 0.62 * P, 0.02 + P * 0.1), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -0.02, 1]);
    return { shape: G.unionAll([rod, h, neck]), info: { ...info, k: hx.k } };
  }
  // Taraudage : filet externe agrandi du jeu, dépassant de part et d'autre.
  const over = P * 2;
  const tapLen = (kind === 'nut' ? hx.m : L) + 2 * over;
  let tap = threadedRod(d, P, tapLen, { left, extra: clearance, chamferStart: false, chamferEnd: false });
  tap = G.transform(tap, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -over, 1]);
  // Fraisure d'entrée pour faciliter le vissage.
  const W = G.api();
  const csk = W.CrossSection.ofPolygons([[[0, -over], [d / 2 + clearance + P * 0.3, -over], [d / 2 + clearance + P * 0.3, 0], [d / 2 - 0.6 * P, P * 0.9], [0, P * 0.9]]]);
  const cone = G.track(csk.revolve(96, 360));
  csk.delete();
  tap = G.union(tap, cone);
  if (kind === 'tap') return { shape: tap, info, tool: true };
  const nut = hexPrism(hx.s, hx.m, 0);
  return { shape: G.difference(nut, tap), info: { ...info, m: hx.m } };
}
