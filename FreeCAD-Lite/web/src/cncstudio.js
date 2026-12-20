// Liaison avec CNC Studio : machines et outils (simulation de l'atelier Usinage). Les envois sont dans cnclink.js.

const AXES = ['X', 'Y', 'Z'];
// Valeurs par défaut de CNC Studio (core/machine.js) quand machines.json n'a pas encore été enregistré.
const AXE_DEF = { travel: 300, max_rate: 3000, accel: 300, enabled: true };
export const CNC_DEFAULTS = {
  fraiseuse: { name: 'Fraiseuse GRBL', kind: 'mill', max_spindle_rpm: 24000, min_spindle_rpm: 5000, axes: { X: { travel: 400 }, Y: { travel: 300 }, Z: { travel: 100, accel: 200 } } },
  laser: { name: 'Graveur laser GRBL', kind: 'laser', laser_mode: true, s_max: 1000, max_spindle_rpm: 1000, axes: { X: { travel: 400, accel: 1000, max_rate: 6000 }, Y: { travel: 400, accel: 1000, max_rate: 6000 }, Z: { enabled: false, travel: 0 } } },
  tour: { name: 'Tour GRBL', kind: 'lathe', max_spindle_rpm: 3000, axes: { X: { travel: 120, accel: 200, max_rate: 2000 }, Z: { travel: 400, accel: 300, max_rate: 3000 }, Y: { enabled: false, travel: 0 } } },
};
// Fraises et forets de la bibliothèque par défaut de CNC Studio (core/ops.js), quand outils.json n'existe pas encore.
export const CNC_DEFAULT_TOOLS = [
  { number: 4, name: 'Foret HSS Ø8', kind: 'drill', diameter: 8, tip_angle: 118, flutes: 2, feed_per_tooth: 0.08, rpm: 1500, feed: 200, plunge_feed: 200, depth_of_cut: 4 },
  { number: 6, name: 'Fraise 2T Ø3', kind: 'endmill', diameter: 3, flutes: 2, feed_per_tooth: 0.015, rpm: 12000, feed: 360, plunge_feed: 110, depth_of_cut: 1, material: 'Aluminium' },
  { number: 7, name: 'Fraise 2T Ø6', kind: 'endmill', diameter: 6, flutes: 2, feed_per_tooth: 0.025, rpm: 9000, feed: 450, plunge_feed: 140, depth_of_cut: 2.4, material: 'Aluminium' },
  { number: 8, name: 'Fraise sphérique Ø3', kind: 'ballnose', diameter: 3, flutes: 2, feed_per_tooth: 0.015, rpm: 12000, feed: 250, plunge_feed: 80, depth_of_cut: 0.8, material: 'Aluminium' },
  { number: 9, name: 'Fraise à graver 60°', kind: 'vbit', diameter: 6, tip_angle: 60, flutes: 1, feed_per_tooth: 0.01, rpm: 18000, feed: 300, depth_of_cut: 0.5, material: 'Bois' },
  { number: 12, name: 'Fraise 2T Ø3 (bois)', kind: 'endmill', diameter: 3, flutes: 2, feed_per_tooth: 0.05, rpm: 18000, feed: 1800, plunge_feed: 500, depth_of_cut: 2.2, material: 'Bois' },
];
const KIND_FR = { mill: 'fraiseuse', laser: 'laser', lathe: 'tour' };

// Machine CNC Studio → résumé utilisé par FreeCAD Lite.
export function normalizeMachine(m, key = '') {
  if (!m || typeof m !== 'object') return null;
  const axes = {};
  for (const a of AXES) {
    const s = { ...AXE_DEF, ...((m.axes || {})[a] || {}) };
    axes[a] = { travel: +s.travel || 0, maxRate: +s.max_rate || 0, accel: +s.accel || 0, enabled: s.enabled !== false && a in (m.axes || {}) };
  }
  const laser = m.kind === 'laser' || !!m.laser_mode;
  return {
    key, name: String(m.name || key || 'Machine'), kind: m.kind || 'mill', poste: KIND_FR[m.kind] || 'fraiseuse', laser,
    axes, spindleMax: laser ? +m.s_max || 1000 : +m.max_spindle_rpm || 0, spindleMin: laser ? 0 : +m.min_spindle_rpm || 0,
    firmware: m.firmware || 'grbl', transport: m.transport || 'serial', notes: String(m.notes || '').slice(0, 300),
  };
}

// Toutes les machines disponibles : les trois postes de CNC Studio puis les profils enregistrés.
export function machinesFrom(d) {
  const out = [];
  const m = d?.machines || {};
  for (const k of ['fraiseuse', 'laser', 'tour']) {
    const n = normalizeMachine(m[k] || CNC_DEFAULTS[k], k);
    if (n) { n.label = `${{ fraiseuse: 'Fraiseuse', laser: 'Laser', tour: 'Tour' }[k]} : ${n.name}${m[k] ? '' : ' (réglages par défaut)'}`; out.push(n); }
  }
  for (const [k, v] of Object.entries(d?.profils || {})) {
    const mm = v && (v.machine || v);
    const n = normalizeMachine(mm, 'profil:' + k);
    if (n && mm.axes) { n.label = `Profil : ${k}`; out.push(n); }
  }
  return out;
}

const USINAGE = ['endmill', 'ballnose', 'vbit', 'drill'];
export function toolsFrom(d) {
  const list = Array.isArray(d?.outils) ? d.outils : CNC_DEFAULT_TOOLS;   // CNC Studio < 2.1.1 n'écrivait outils.json qu'après modification
  return list.filter((t) => t && USINAGE.includes(t.kind) && +t.diameter > 0).map((t) => {
    const flutes = +t.flutes || 2, rpm = +t.rpm || 0, fz = +t.feed_per_tooth || 0;
    // avance absente : avance par dent × dents × vitesse (comme CNC Studio)
    const feed = +t.feed || (rpm > 0 && fz > 0 ? Math.round(rpm * flutes * fz) : 0);
    return {
      number: +t.number || 0, name: String(t.name || 'Outil'), kind: t.kind, diameter: +t.diameter, flutes,
      rpm, feed, plunge: +t.plunge_feed || (feed > 0 ? Math.round(feed / 3) : 0), doc: +t.depth_of_cut || 0, material: t.material || '', tipAngle: +t.tip_angle || 0,
    };
  });
}
export const toolLabel = (t) => `T${t.number} ${t.name} (⌀${t.diameter}${t.kind === 'vbit' ? `, ${t.tipAngle}°` : ''})`;

// Paramètres d'une opération depuis un outil de la bibliothèque CNC Studio.
export function paramsFromTool(t, kind) {
  const p = { tool: t.number, toolName: t.name, toolD: t.diameter };
  if (t.rpm > 0) p.spindle = t.rpm;
  if (t.feed > 0) p.feed = t.feed;
  if (t.plunge > 0) p.plunge = t.plunge;
  if (t.doc > 0 && kind !== 'drill') p.stepDown = t.doc;
  if (t.doc > 0 && kind === 'drill') p.peck = t.doc;
  return p;
}

// Étendue d'un parcours (repère de l'opération) et contrôles par rapport à la machine.
export function extents(moves) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const m of moves) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], m.p[i]); mx[i] = Math.max(mx[i], m.p[i]); }
  return { min: mn, max: mx, size: mx.map((v, i) => v - mn[i]) };
}

export function checkOps(ops, machine) {
  const w = [];
  if (!machine) return w;
  const all = ops.flatMap((o) => o.moves);
  if (!all.length) return w;
  const ex = extents(all);
  AXES.forEach((a, i) => {
    const ax = machine.axes[a];
    if (!ax || !ax.enabled || !(ax.travel > 0)) return;
    if (ex.size[i] > ax.travel + 1e-6) w.push(`Le programme couvre ${ex.size[i].toFixed(1)} mm en ${a} : plus que la course de la machine (${ax.travel} mm).`);
  });
  const xyMax = Math.min(...['X', 'Y'].map((a) => machine.axes[a]?.maxRate).filter((v) => v > 0));
  for (const o of ops) {
    const p = o.params;
    if (Number.isFinite(xyMax) && p.feed > xyMax) w.push(`« ${o.name} » : avance ${p.feed} mm/min supérieure à la vitesse max X/Y (${xyMax}) : la machine la limitera.`);
    const zMax = machine.axes.Z?.maxRate;
    if (zMax > 0 && p.plunge > zMax) w.push(`« ${o.name} » : plongée ${p.plunge} mm/min supérieure à la vitesse max Z (${zMax}).`);
    if (machine.spindleMax > 0 && p.spindle > machine.spindleMax) w.push(`« ${o.name} » : broche ${p.spindle} tr/min au-delà du maximum (${machine.spindleMax}) : S sera limité.`);
    if (!machine.laser && machine.spindleMin > 0 && p.spindle > 0 && p.spindle < machine.spindleMin) w.push(`« ${o.name} » : broche ${p.spindle} tr/min sous le minimum (${machine.spindleMin}).`);
  }
  if (machine.kind === 'lathe') w.push('La machine choisie est un tour : les opérations de l\'atelier Usinage sont prévues pour une fraiseuse.');
  if (machine.laser) w.push('Machine laser : la profondeur et les passes en Z n\'ont pas de sens ; préférez envoyer le dessin au poste Laser de CNC Studio.');
  return w;
}

// Durée d'un mouvement en ligne droite avec accélération (profil trapézoïdal, départ et arrivée à l'arrêt).
function segTime(d, v, a) {
  if (!(d > 0)) return 0;
  if (!(a > 0)) return d / v;
  const dAcc = (v * v) / a; // accélération + freinage
  if (d >= dAcc) return d / v + v / a;
  return 2 * Math.sqrt(d / a);
}

// Chronologie d'un parcours : temps cumulé (min) à chaque point, avec les limites de la machine.
export function timeline(moves, params, machine = null) {
  const t = [0];
  let tot = 0;
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1].p, b = moves[i].p;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const L = Math.hypot(...d);
    if (L < 1e-12) { t.push(tot); continue; }
    let v = moves[i].g === 0 ? 3000 : moves[i].f || params.feed || 800; // mm/min
    let acc = 0;
    if (machine) {
      // Chaque axe limite la vitesse et l'accélération en proportion de sa part du déplacement.
      let vmax = Infinity, amax = Infinity;
      AXES.forEach((ax, k) => {
        const m = machine.axes[ax];
        const part = Math.abs(d[k]) / L;
        if (part < 1e-9 || !m) return;
        if (m.maxRate > 0) vmax = Math.min(vmax, m.maxRate / part);
        if (m.accel > 0) amax = Math.min(amax, m.accel / part);
      });
      if (moves[i].g === 0) v = Number.isFinite(vmax) ? vmax : v;
      else v = Math.min(v, vmax);
      acc = Number.isFinite(amax) ? amax * 3600 : 0; // mm/s² → mm/min²
    }
    tot += segTime(L, v, acc);
    t.push(tot);
  }
  return t;
}
