// Projet complet pour CNC Studio (poste Fraiseuse) : la géométrie des opérations d'usinage et leurs réglages, traduits
// dans les opérations de CNC Studio, pour les modifier là-bas (contours, outil, profondeur, passes, ponts…) au lieu
// d'envoyer un G-code figé. Format « projet » de CNC Studio 2.1.2 :
//   { version, nom, source, geometries: [{ id, nom, contours: [{ pts, ferme, role }] }],
//     operations: [{ nom, geometrie, contours: [indices], params: {paramètres fraiseuse de CNC Studio}, outil, zone }], brut }
// Repère : celui des contours de chaque source (le même que le G-code de FreeCAD Lite) ; Z0 = dessus de la matière.

import { CAM_DEFAULTS } from './cam.js';

const aire = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
function dedans(pt, l) {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const centre = (l) => { const s = l.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]); return [s[0] / l.length, s[1] / l.length]; };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// Rôle de chaque contour fermé : extérieur (profondeur d'imbrication paire) ou trou (impaire), comme la règle pair-impair
// des poches et contournages de FreeCAD Lite.
export function roles(loops) {
  return loops.map((l, i) => {
    const p = centre(l), q = l[0];
    // point de test : sur le contour, légèrement décalé vers son intérieur n'est pas nécessaire pour des contours disjoints
    let n = 0;
    loops.forEach((m, j) => { if (j !== i && Math.abs(aire(m)) > Math.abs(aire(l)) && (dedans(q, m) || dedans(p, m))) n++; });
    return n % 2 ? 'trou' : 'exterieur';
  });
}

// Index du contour qui est le cercle d'un trou à percer (même centre, même diamètre), ou -1.
function contourDuTrou(loops, h) {
  return loops.findIndex((l) => {
    const xs = l.map((p) => p[0]), ys = l.map((p) => p[1]);
    const d = Math.max(...xs) - Math.min(...xs), d2 = Math.max(...ys) - Math.min(...ys), c = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
    return Math.abs(d - h.d) < Math.max(0.02, h.d * 0.02) && Math.abs(d2 - h.d) < Math.max(0.02, h.d * 0.02) && Math.hypot(c[0] - h.c[0], c[1] - h.c[1]) < Math.max(0.02, h.d * 0.02);
  });
}
const cercle = (c, d, n = 36) => Array.from({ length: n }, (_, k) => [r4(c[0] + (d / 2) * Math.cos((2 * Math.PI * k) / n)), r4(c[1] + (d / 2) * Math.sin((2 * Math.PI * k) / n))]);

// ops : [{ nom, props, srcId, src: { loops, holes, bounds }, srcNom, solid }]
export function projetFromOps(ops, { nom = 'FreeCAD Lite' } = {}) {
  if (!ops.length) throw new Error('aucune opération d\'usinage');
  const geos = new Map(), operations = [], notes = [];
  const geoDe = (o) => {
    if (!geos.has(o.srcId)) {
      const loops = (o.src.loops || []).filter((l) => l.length > 2);
      const rl = roles(loops);
      geos.set(o.srcId, { id: 'g' + o.srcId, nom: o.srcNom || 'géométrie', contours: loops.map((l, k) => ({ pts: l.map(([x, y]) => [r4(x), r4(y)]), ferme: true, role: rl[k] })), loops });
    }
    return geos.get(o.srcId);
  };
  for (const o of ops) {
    const P = { ...CAM_DEFAULTS, ...o.props };
    const g = geoDe(o);
    const prof = r4(P.depth - (P.top || 0));
    if (P.top) notes.push(`« ${o.nom} » : départ à Z ${P.top} ramené à la surface (profondeur ${prof} mm sous Z0).`);
    const commun = {
      z_depth: -prof, ap: P.stepDown > 0 ? P.stepDown : prof, tool_dia: P.toolD, rpm: Math.round(P.spindle || 0), use_feed_per_tooth: false,
      feed: P.feed, plunge_feed: P.plunge, z_safe: Math.max(0.5, P.safeZ), stepover: P.stepover,
    };
    const outil = { numero: P.tool || null, nom: P.toolName || '', diametre: P.toolD };
    const ajoute = (suffixe, params, contours, zone = null) => operations.push({ nom: o.nom + suffixe, geometrie: g.id, contours, params: { ...commun, ...params }, outil, zone });
    const ext = [], trous = [];
    g.contours.forEach((c, k) => { if (c.ferme && c.role !== 'percage') (c.role === 'trou' ? trous : ext).push(k); });
    const ponts = P.tabs > 0 ? { tabs: true, tab_count: P.tabs, tab_count_mode: 'fixe', tab_placement: 'auto', tab_width: P.tabW, tab_height: P.tabH } : { tabs: false };
    if (P.kind === 'contour') {
      if (P.side === 'on') ajoute('', { op: 'contour', side: 'exterieur', offset_comp: false }, [...ext, ...trous]);
      else {
        // FreeCAD Lite décale la région entière : extérieur → contours extérieurs dehors et trous dedans (et l'inverse).
        const out = P.side === 'out';
        if (ext.length) ajoute(trous.length ? (out ? ' (extérieur)' : ' (intérieur)') : '', { op: 'contour', side: out ? 'exterieur' : 'interieur', offset_comp: true, ...ponts }, ext);
        if (trous.length) ajoute(out ? ' (trous)' : ' (îlots)', { op: 'contour', side: out ? 'interieur' : 'exterieur', offset_comp: true, tabs: false }, trous);
      }
      if (P.finish > 0) notes.push(`« ${o.nom} » : surépaisseur de ${P.finish} mm non reprise (CNC Studio contourne à la cote).`);
    } else if (P.kind === 'pocket') {
      ajoute('', { op: 'poche', finish_pass: P.finish > 0, finish_offset: P.finish > 0 ? P.finish : 0.15 }, [...ext, ...trous]);
    } else if (P.kind === 'drill') {
      const idx = [];
      for (const h of o.src.holes || []) {
        let k = contourDuTrou(g.loops, h);
        if (k < 0) { g.contours.push({ pts: cercle(h.c, h.d), ferme: true, role: 'percage' }); g.loops.push(g.contours[g.contours.length - 1].pts); k = g.contours.length - 1; }
        if (!idx.includes(k)) idx.push(k);
      }
      if (!idx.length) throw new Error(`« ${o.nom} » : aucun trou à percer`);
      ajoute('', { op: 'percage', peck: P.peck > 0, peck_depth: P.peck > 0 ? P.peck : 3, ap: prof }, idx);
    } else if (P.kind === 'face') {
      const b = o.src.bounds || (() => { const pts = g.loops.flat(); const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] }; })();
      const m = P.toolD / 4;
      ajoute('', { op: 'surfacage' }, [], [b.min[0] - m, b.min[1] - m, b.max[0] + m, b.max[1] + m].map(r4));
    } else throw new Error(`« ${o.nom} » : opération ${P.kind} inconnue`);
  }
  const solide = ops.find((o) => o.solid)?.solid;
  const brut = solide ? { x0: r4(solide.min[0]), y0: r4(solide.min[1]), lx: r4(solide.max[0] - solide.min[0]), ly: r4(solide.max[1] - solide.min[1]), ep: r4(solide.height) } : null;
  return {
    version: 1, nom, source: 'FreeCAD Lite', notes,
    geometries: [...geos.values()].map(({ id, nom: n, contours }) => ({ id, nom: n, contours })),
    operations, brut,
  };
}
