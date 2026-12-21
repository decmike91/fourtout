// Extraction des contours fermés d'une esquisse (géométries non « construction »).

const TAU = Math.PI * 2;

export function arcSweep(sk, g) {
  const P = pmap(sk);
  const c = P.get(g.c), s = P.get(g.s), e = P.get(g.e);
  const a0 = Math.atan2(s.y - c.y, s.x - c.x);
  let a1 = Math.atan2(e.y - c.y, e.x - c.x);
  let sw = a1 - a0;
  while (sw <= 1e-12) sw += TAU;
  while (sw > TAU) sw -= TAU;
  return { c, r: Math.hypot(s.x - c.x, s.y - c.y), a0, sweep: sw };
}

function pmap(sk) {
  if (!sk._pm || sk._pmv !== sk.points) { sk._pm = new Map(sk.points.map((p) => [p.id, p])); sk._pmv = sk.points; }
  return sk._pm;
}

export function arcPoints(sk, g, reverse = false) {
  const { c, r, a0, sweep } = arcSweep(sk, g);
  const n = Math.max(4, Math.ceil(sweep / (4 * Math.PI / 180)));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + (sweep * i) / n;
    pts.push([c.x + r * Math.cos(t), c.y + r * Math.sin(t)]);
  }
  return reverse ? pts.reverse() : pts;
}

export function circlePoints(sk, g, n = 96) {
  const c = pmap(sk).get(g.c);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (TAU * i) / n;
    pts.push([c.x + g.r * Math.cos(t), c.y + g.r * Math.sin(t)]);
  }
  return pts;
}

/**
 * Renvoie { loops: [[x,y]...][], open: nombre d'extrémités libres, error }
 */
export function sketchLoops(sk) {
  sk._pm = null;
  const P = pmap(sk);
  const loops = [];
  const segLoops = [];
  const edges = [];
  for (const g of sk.geo) {
    if (g.construction) continue;
    if (g.type === 'circle') { loops.push(circlePoints(sk, g)); const c = P.get(g.c); segLoops.push([{ t: 'circle', c: [c.x, c.y], r: g.r }]); }
    else if (g.type === 'line') edges.push({ g, a: g.p1, b: g.p2 });
    else if (g.type === 'arc') edges.push({ g, a: g.s, b: g.e });
  }
  // Fusion des points confondus (même position) pour tolérer des coïncidences non explicites.
  const canon = new Map();
  const reps = [];
  const key = (id) => {
    if (canon.has(id)) return canon.get(id);
    const p = P.get(id);
    for (const r of reps) {
      const q = P.get(r);
      if (Math.hypot(p.x - q.x, p.y - q.y) < 1e-6) { canon.set(id, r); return r; }
    }
    reps.push(id); canon.set(id, id); return id;
  };
  const adj = new Map();
  edges.forEach((e, i) => {
    e.ka = key(e.a); e.kb = key(e.b);
    for (const k of [e.ka, e.kb]) { if (!adj.has(k)) adj.set(k, []); adj.get(k).push(i); }
  });
  let open = 0;
  let branching = 0;
  for (const [, list] of adj) {
    if (list.length === 1) open++;
    if (list.length > 2) branching++;
  }
  const used = new Array(edges.length).fill(false);
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    const loop = [];
    const segs = [];   // mêmes contours en segments exacts (lignes, arcs) pour le moteur exact
    let cur = i;
    let at = edges[i].ka;
    const start = at;
    let closed = false;
    while (cur !== undefined) {
      used[cur] = true;
      const e = edges[cur];
      const forward = e.ka === at;
      const next = forward ? e.kb : e.ka;
      let pts;
      const pa = P.get(forward ? e.a : e.b), pb = P.get(forward ? e.b : e.a);
      if (e.g.type === 'line') {
        pts = [[pa.x, pa.y]];
        segs.push({ t: 'line', a: [pa.x, pa.y], b: [pb.x, pb.y] });
      } else {
        pts = arcPoints(sk, e.g, !forward);
        pts.pop();
        const { c, r, a0, sweep } = arcSweep(sk, e.g);
        const am = a0 + sweep / 2;
        segs.push({ t: 'arc', a: [pa.x, pa.y], m: [c.x + r * Math.cos(am), c.y + r * Math.sin(am)], b: [pb.x, pb.y] });
      }
      loop.push(...pts);
      at = next;
      if (at === start) { closed = true; break; }
      const cand = (adj.get(at) || []).filter((j) => !used[j]);
      cur = cand[0];
    }
    if (closed && loop.length >= 3) { loops.push(loop); segLoops.push(segs); }
  }
  let error = null;
  if (branching) error = 'Le profil contient des intersections (points partagés par plus de deux arêtes)';
  else if (open) error = `Profil ouvert : ${open} extrémité(s) libre(s)`;
  return { loops, segLoops, open, error };
}
