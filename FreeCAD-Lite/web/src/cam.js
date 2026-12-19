// Atelier Usinage (FAO 2,5 axes) : contournage, poche, perçage, surfaçage, gravure ; G-code.
import { api } from './geom.js';
import { fitCircle } from './draft.js';

export const CAM_KINDS = { contour: 'Contournage', pocket: 'Poche', drill: 'Perçage', face: 'Surfaçage' };
export const CAM_SIDES = { out: 'Extérieur (découpe de la pièce)', in: 'Intérieur (découpe d\'un trou)', on: 'Sur le trait (gravure)' };

export const CAM_DEFAULTS = {
  kind: 'contour', source: null, tool: null, toolName: '', side: 'out', toolD: 6, depth: 5, stepDown: 2, top: 0, safeZ: 5,
  feed: 800, plunge: 250, spindle: 12000, stepover: 0.45, climb: true, tabs: 0, tabW: 6, tabH: 1.5, peck: 0, finish: 0,
};

const area = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function region(loops) { return api().CrossSection.ofPolygons(loops, 'EvenOdd'); }
function offsetLoops(cs, d) {
  const o = d === 0 ? cs : cs.offset(d, 'Round', 2, 48);
  const polys = o.toPolygons().map((l) => l.map((p) => [p[0], p[1]]));
  if (o !== cs) o.delete();
  return polys.filter((l) => l.length >= 3 && Math.abs(area(l)) > 1e-9);
}

// Niveaux de passe : de top-stepDown jusqu'à top-depth.
export function levels(top, depth, stepDown) {
  const out = [];
  const n = Math.max(1, Math.ceil(depth / Math.max(0.01, stepDown) - 1e-9));
  for (let i = 1; i <= n; i++) out.push(top - Math.min(depth, (depth * i) / n));
  return out;
}

// Boucle fermée commençant au sommet le plus proche de p.
function rotateTo(loop, p) {
  let bi = 0, bd = Infinity;
  loop.forEach((q, i) => { const d = dist(q, p); if (d < bd) { bd = d; bi = i; } });
  return loop.slice(bi).concat(loop.slice(0, bi));
}

// Pattes de maintien : relève le parcours sur les zones de pattes lors des dernières passes.
function withTabs(loop, z, P) {
  const tabZ = P.top - P.depth + P.tabH;
  const pts = loop.concat([loop[0]]).map((p) => [p[0], p[1]]);
  if (!P.tabs || z >= tabZ) return pts.map((p) => [p[0], p[1], z]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const L = cum[cum.length - 1];
  const half = (P.tabW + P.toolD) / 2;
  const tabs = [];
  for (let k = 0; k < P.tabs; k++) { const c = ((k + 0.5) * L) / P.tabs; tabs.push([c - half, c + half]); }
  const inTab = (s) => tabs.some(([a, b]) => s > a && s < b);
  const at = (s) => { let i = 1; while (i < cum.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
  const marks = [...cum.map((s) => ({ s })), ...tabs.flatMap(([a, b]) => [{ s: a, edge: true }, { s: b, edge: true }])].filter((m) => m.s >= 0 && m.s <= L).sort((a, b) => a.s - b.s);
  const out = [];
  for (const m of marks) {
    const p = at(m.s);
    if (m.edge) { const before = inTab(m.s - 1e-6); const after = inTab(m.s + 1e-6); out.push([p[0], p[1], before ? tabZ : z], [p[0], p[1], after ? tabZ : z]); }
    else out.push([p[0], p[1], inTab(m.s) ? tabZ : z]);
  }
  return out;
}

// Parcours : liste de mouvements { g: 0 | 1, p: [x, y, z], f }.
export function camPath(P0, src) {
  const P = { ...CAM_DEFAULTS, ...P0 };
  const r = P.toolD / 2;
  if (!(P.toolD > 0)) throw new Error('Diamètre d\'outil invalide');
  if (!(P.depth > 0)) throw new Error('Profondeur invalide');
  const safe = P.top + Math.max(0.5, P.safeZ);
  const moves = [];
  let cur = null;
  const rapid = (p) => { moves.push({ g: 0, p }); cur = p; };
  const feed = (p, f = P.feed) => { moves.push({ g: 1, p, f }); cur = p; };
  const retract = () => { if (cur && cur[2] < safe) rapid([cur[0], cur[1], safe]); };
  const goTo = (xy) => { retract(); rapid([xy[0], xy[1], safe]); rapid([xy[0], xy[1], P.top + 0.5]); };
  const plungeTo = (z) => feed([cur[0], cur[1], z], P.plunge);
  const Z = levels(P.top, P.depth, P.stepDown);
  rapid([0, 0, safe]);
  const loops = src.loops || [];
  if (P.kind === 'drill') {
    const holes = src.holes || [];
    if (!holes.length) throw new Error('Aucun cercle à percer dans la source');
    const peck = P.peck > 0 ? P.peck : P.depth;
    for (const h of holes) {
      goTo(h.c);
      let z = P.top;
      while (z > P.top - P.depth + 1e-9) {
        z = Math.max(P.top - P.depth, z - peck);
        plungeTo(z);
        if (z > P.top - P.depth + 1e-9) { rapid([h.c[0], h.c[1], P.top + 0.5]); rapid([h.c[0], h.c[1], z + 0.3]); cur = [h.c[0], h.c[1], z + 0.3]; }
      }
      rapid([h.c[0], h.c[1], safe]);
    }
  } else if (P.kind === 'face') {
    if (!loops.length && !src.bounds) throw new Error('Source sans contour');
    const b = src.bounds || bounds(loops);
    const step = Math.max(0.05, P.stepover) * P.toolD;
    const x0 = b.min[0] - r * 0.5, x1 = b.max[0] + r * 0.5, y0 = b.min[1] - r * 0.5, y1 = b.max[1] + r * 0.5;
    for (const z of Z) {
      goTo([x0 - r, y0]); plungeTo(z);
      let dir = 1;
      for (let y = y0; y <= y1 + step * 0.5; y += step) {
        const yy = Math.min(y, y1);
        feed([dir > 0 ? x0 - r : x1 + r, yy, z]);
        feed([dir > 0 ? x1 + r : x0 - r, yy, z]);
        dir = -dir;
      }
    }
  } else {
    if (!loops.length) throw new Error('Aucun contour fermé dans la source');
    const cs = region(loops);
    try {
      let rings;
      if (P.kind === 'contour') {
        const d = P.side === 'out' ? r + P.finish : P.side === 'in' ? -(r + P.finish) : 0;
        rings = [offsetLoops(cs, d)];
        if (P.side === 'on') rings = [loops.map((l) => (area(l) >= 0 ? l : l.slice().reverse()))];
        if (!rings[0].length) throw new Error('Outil trop gros pour ce contour');
      } else {
        // Poche : anneaux concentriques de l'intérieur vers l'extérieur.
        rings = [];
        let d = -(r + P.finish);
        const step = Math.max(0.05, Math.min(0.95, P.stepover)) * P.toolD;
        for (let k = 0; k < 2000; k++) { const ring = offsetLoops(cs, d); if (!ring.length) break; rings.push(ring); d -= step; }
        if (!rings.length) throw new Error('Outil trop gros pour cette poche');
        rings.reverse();
      }
      // Sens : en avalant, la matière reste à droite de l'outil (broche horaire).
      const reverse = P.kind === 'contour' && P.side === 'out' ? P.climb : !P.climb;
      const ordered = rings.map((ring) => ring.map((l) => (reverse ? l.slice().reverse() : l)));
      const linkMax = P.kind === 'pocket' ? Math.max(0.05, P.stepover) * P.toolD * 1.6 : 0;
      for (const z of Z) {
        let first = true;
        for (const ring of ordered) for (const l0 of ring) {
          const l = cur && !first ? rotateTo(l0, cur) : l0;
          const pts = P.kind === 'contour' ? withTabs(l, z, P) : l.concat([l[0]]).map((p) => [p[0], p[1], z]);
          if (!first && cur && Math.abs(cur[2] - z) < 1e-9 && dist(cur, pts[0]) <= linkMax) feed(pts[0]);
          else { goTo(pts[0]); plungeTo(pts[0][2]); }
          for (let i = 1; i < pts.length; i++) feed(pts[i]);
          first = false;
        }
      }
    } finally { cs.delete(); }
  }
  retract();
  return { moves, stats: stats(moves, P) };
}

function bounds(loops) {
  const mn = [Infinity, Infinity], mx = [-Infinity, -Infinity];
  for (const l of loops) for (const p of l) { mn[0] = Math.min(mn[0], p[0]); mn[1] = Math.min(mn[1], p[1]); mx[0] = Math.max(mx[0], p[0]); mx[1] = Math.max(mx[1], p[1]); }
  return { min: mn, max: mx };
}

export function stats(moves, P) {
  let cut = 0, fast = 0, t = 0;
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1].p, b = moves[i].p;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (moves[i].g === 0) { fast += d; t += d / 3000; } else { cut += d; t += d / (moves[i].f || P.feed); }
  }
  return { cut, fast, minutes: t, moves: moves.length };
}

// Trous (cercles) d'une liste de contours : centres et diamètres.
export function holesOf(loops) {
  const out = [];
  for (const l of loops) {
    const c = fitCircle(l, true);
    if (c) out.push({ c: c.c, d: 2 * c.r });
  }
  return out;
}

const fmt = (v) => { const r = Math.round(v * 1000) / 1000; return (Object.is(r, -0) ? 0 : r).toFixed(3).replace(/\.?0+$/, '') || '0'; };

// ops : [{ name, params, moves }] dans l'ordre d'usinage.
export function toGcode(ops, { name = 'FreeCAD Lite', post = 'generic', machine = null } = {}) {
  const L = [];
  L.push(`(${name})`, `(Généré par FreeCAD Lite le ${new Date().toLocaleString('fr-FR')})`, '(Unités : mm, coordonnées absolues)');
  if (machine) L.push(`(Machine : ${String(machine.name).replace(/[()]/g, '')}${machine.spindleMax ? `, broche ${machine.spindleMin || 0} à ${machine.spindleMax} tr/min` : ''})`);
  const sClamp = (v) => (machine?.spindleMax > 0 ? Math.min(v, machine.spindleMax) : v);
  const outil = (P) => (P.toolName ? `T${P.tool || ''} ${String(P.toolName).replace(/[()]/g, '')}, ` : '') + `fraise ⌀${fmt(P.toolD)}`;
  L.push('G21 G90 G17' + (post === 'grbl' ? '' : ' G40 G49 G80'), 'G94');
  let toolD = null, spindle = null;
  let last = { x: null, y: null, z: null, f: null, g: null };
  for (const op of ops) {
    const P = { ...CAM_DEFAULTS, ...op.params };
    L.push('', `(Opération : ${op.name} — ${CAM_KINDS[P.kind] || P.kind}, ${outil(P)}, profondeur ${fmt(P.depth)})`);
    const cle = `${P.tool ?? ''}|${P.toolD}`;
    if (toolD !== null && toolD !== cle) {
      L.push('G0 Z' + fmt((op.moves[0]?.p[2]) ?? 10), 'M5', `(Changer d'outil : ${outil(P)}, puis reprendre)`, 'M0');
      spindle = null;
      last = { x: null, y: null, z: null, f: null, g: null };
    }
    toolD = cle;
    if (spindle !== P.spindle) { L.push(`M3 S${Math.round(sClamp(P.spindle))}`, 'G4 P2'); spindle = P.spindle; }
    for (const m of op.moves) {
      const [x, y, z] = m.p;
      const w = [];
      if (m.g !== last.g) w.push('G' + m.g);
      if (last.x === null || fmt(x) !== fmt(last.x)) w.push('X' + fmt(x));
      if (last.y === null || fmt(y) !== fmt(last.y)) w.push('Y' + fmt(y));
      if (last.z === null || fmt(z) !== fmt(last.z)) w.push('Z' + fmt(z));
      if (m.g === 1 && m.f !== last.f) { w.push('F' + Math.round(m.f)); last.f = m.f; }
      if (w.length && !(w.length === 1 && w[0].startsWith('G'))) { L.push(w.join(' ')); last = { ...last, x, y, z, g: m.g }; }
    }
  }
  L.push('', 'M5', 'M30', '');
  return L.join('\n');
}
