// Moteur exact (B-rep OpenCascade, via replicad) : congés, chanfreins et coques sur n'importe quelle arête ou face,
// import / export STEP. Chargé seulement dans la version Windows (fichier occ/occ-engine.js + .wasm à côté de
// l'application) ; ailleurs le moteur maillé et ses méthodes de repli sont utilisés.
// Toutes les fonctions laissent intactes les formes reçues (copies), pour permettre la mise en cache.
import * as R from 'replicad';

export function createOccEngine(oc) {
  R.setOC(oc);
  const C = (s) => s.clone();
  const errText = (e) => {
    if (e && typeof e === 'object' && !(e instanceof Error)) { try { return oc.getExceptionMessage?.(e)?.join?.(' ') || 'erreur du moteur exact'; } catch (x) { return 'erreur du moteur exact'; } }
    return e?.message || String(e);
  };
  const guard = (fn, what) => (...a) => { try { return fn(...a); } catch (e) { throw new Error(`${what} : ${errText(e)}`); } };
  // Repère (matrice 4×4 en colonnes, comme three.js) -> plan replicad.
  const planeOf = (m, z0 = 0) => {
    const x = [m[0], m[1], m[2]], n = [m[8], m[9], m[10]];
    const o = [m[12] + n[0] * z0, m[13] + n[1] * z0, m[14] + n[2] * z0];
    return new R.Plane(o, x, n);
  };
  const area = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const inside = (pt, l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const [xi, yi] = l[i], [xj, yj] = l[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const close = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7;
  function loopDrawing(segs) {
    if (segs.length === 1 && segs[0].t === 'circle') return R.drawCircle(segs[0].r).translate(segs[0].c[0], segs[0].c[1]);
    let pen = R.draw(segs[0].a);
    segs.forEach((s, i) => {
      const last = i === segs.length - 1;
      if (last && close(s.b, segs[0].a) && s.t === 'line') return;
      if (s.t === 'line') pen = pen.lineTo(s.b);
      else pen = pen.threePointsArcTo(s.b, s.m);
    });
    return pen.close();
  }
  // Profil : contours en segments exacts + polylignes (pour l'imbrication) -> dessin 2D (règle pair-impair).
  const profile = guard((segLoops, polyLoops) => {
    const items = segLoops.map((segs, i) => {
      const poly = polyLoops[i];
      const depth = polyLoops.filter((q, j) => j !== i && Math.abs(area(q)) > Math.abs(area(poly)) && inside(poly[0], q)).length;
      return { d: loopDrawing(segs), depth };
    }).sort((a, b) => a.depth - b.depth);
    let res = null;
    for (const it of items) {
      if (!res) { res = it.d; continue; }
      res = it.depth % 2 ? res.cut(it.d) : res.fuse(it.d);
    }
    if (!res) throw new Error('profil vide');
    return res;
  }, 'Profil');
  const extrude = guard((drawing, m, z0, len) => drawing.clone().sketchOnPlane(planeOf(m, z0)).extrude(len), 'Extrusion');
  const facesOf = (sk) => (sk.sketches ? sk.sketches.map((s) => s.face()) : [sk.face()]);
  // Révolution autour de l'axe vertical (V) ou horizontal (H) de l'esquisse, par son origine.
  const revolve = guard((drawing, m, axis, angle, reversed) => {
    const sk = drawing.clone().sketchOnPlane(planeOf(m));
    const dir = axis === 'H' ? [m[0], m[1], m[2]] : [m[4], m[5], m[6]];
    const o = [m[12], m[13], m[14]];
    const sgn = axis === 'H' ? -1 : 1;
    const parts = facesOf(sk).map((f) => R.revolution(f, o, dir.map((v) => v * sgn), Math.min(360, Math.abs(angle))));
    const out = parts.reduce((a, b) => a.fuse(b));
    // « Inversée » (comme le moteur maillé) : symétrie par le plan perpendiculaire à l'axe passant par l'origine de l'esquisse.
    return reversed ? out.mirror(dir, o) : out;
  }, 'Révolution');
  const transform = guard((shape, m) => {
    const t = new oc.gp_Trsf();
    t.SetValues(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]);
    const b = new oc.BRepBuilderAPI_Transform(shape.wrapped, t, true);
    const out = R.cast(b.Shape());
    b.delete(); t.delete();
    return out;
  }, 'Placement');
  const mirror = guard((shape, normal, origin = [0, 0, 0]) => C(shape).mirror(normal, origin), 'Symétrie');
  const translate = guard((shape, v) => C(shape).translate(v), 'Translation');
  const rotate = guard((shape, deg, axis) => C(shape).rotate(deg, [0, 0, 0], axis), 'Rotation');
  const union = guard((a, b) => C(a).fuse(C(b)), 'Union');
  const cut = guard((a, b) => C(a).cut(C(b)), 'Soustraction');
  const common = guard((a, b) => C(a).intersect(C(b)), 'Intersection');
  // Solide de révolution autour de Z d'un demi-profil (r, z) : trous, cônes.
  const revolveZ = (pts) => {
    const d = pts.slice(1).reduce((p, q) => p.lineTo(q), R.draw(pts[0])).close();
    return R.revolution(d.sketchOnPlane(new R.Plane([0, 0, 0], [1, 0, 0], [0, -1, 0])).face(), [0, 0, 0], [0, 0, 1], 360);
  };
  const primitive = guard((kind, a, b, c) => {
    if (kind === 'box') return R.makeBox([0, 0, 0], [a, b, c]);
    if (kind === 'cylinder') return R.makeCylinder(a, b, [0, 0, 0], [0, 0, 1]);
    if (kind === 'sphere') return R.makeSphere(a);
    if (kind === 'cone') return revolveZ([[0, 0], [a, 0], [b, c], [0, c]]);
    if (kind === 'torus') return R.revolution(R.drawCircle(b).translate(a, 0).sketchOnPlane(new R.Plane([0, 0, 0], [1, 0, 0], [0, -1, 0])).face(), [0, 0, 0], [0, 0, 1], 360);
    throw new Error('forme inconnue');
  }, 'Primitive');
  // Outil de perçage : demi-profil (r, z) tourné autour de Z, copié à chaque centre.
  const holeTool = guard((halfProfile, centers) => {
    const one = revolveZ(halfProfile);
    let out = null;
    for (const [x, y] of centers) { const t = C(one).translate([x, y, 0]); out = out ? out.fuse(t) : t; }
    one.delete();
    return out;
  }, 'Perçage');

  const P = (v) => (v.toTuple ? v.toTuple() : [v.x, v.y, v.z]);
  const edgeDist = (e, p) => {
    let m = Infinity;
    for (let i = 0; i <= 48; i++) { const q = P(e.pointAt(i / 48)); const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (d < m) m = d; }
    return m;
  };
  // Arêtes désignées par des points : l'arête la plus proche de chaque point.
  function pickEdges(shape, points, tol) {
    const edges = shape.edges;
    const out = [];
    for (const p of points) {
      let best = null, bd = Infinity;
      for (const e of edges) { const d = edgeDist(e, p); if (d < bd) { bd = d; best = e; } }
      if (!best || bd > tol) throw new Error(`aucune arête près du point (${p.map((v) => +v.toFixed(2)).join(' ; ')})`);
      if (!out.includes(best)) out.push(best);
    }
    return out;
  }
  function pickFaces(shape, faces, tol) {
    const out = [];
    for (const f of faces) {
      let best = null, bd = Infinity;
      for (const fc of shape.faces) {
        const v = R.makeVertex(f.p);
        const d = R.measureDistanceBetween(fc, v);
        v.delete();
        if (d < bd - 1e-9) {
          let ok = true;
          try { const n = P(fc.normalAt()); if (fc.geomType === 'PLANE' && n[0] * f.n[0] + n[1] * f.n[1] + n[2] * f.n[2] < 0.5) ok = false; } catch (e) { /* */ }
          if (ok || bd === Infinity) { bd = d; best = fc; }
        }
      }
      if (!best || bd > tol) throw new Error('face à ouvrir introuvable');
      if (!out.includes(best)) out.push(best);
    }
    return out;
  }
  const diagOf = (s) => { const b = s.boundingBox.bounds; return Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]); };
  const fillet = guard((shape, points, r) => { const s = C(shape); const E = pickEdges(s, points, Math.max(0.05, diagOf(s) * 0.01)); return s.fillet(r, (f) => f.inList(E)); }, 'Congé');
  const chamfer = guard((shape, points, d) => { const s = C(shape); const E = pickEdges(s, points, Math.max(0.05, diagOf(s) * 0.01)); return s.chamfer(d, (f) => f.inList(E)); }, 'Chanfrein');
  const shell = guard((shape, faces, t) => {
    const s = C(shape);
    const F = pickFaces(s, faces, Math.max(0.05, diagOf(s) * 0.01));
    if (!F.length) throw new Error('choisir au moins une face à ouvrir');
    return s.shell(t, (f) => f.inList(F));
  }, 'Coque');
  const mesh = guard((shape, tol = 0.02) => {
    const m = shape.mesh({ tolerance: tol, angularTolerance: 0.15 });
    return { pos: Float32Array.from(m.vertices), idx: Uint32Array.from(m.triangles) };
  }, 'Maillage');
  const volume = (shape) => R.measureVolume(shape);
  async function toSTEP(list) {
    const blob = R.exportSTEP(list.map(({ shape, name }) => ({ shape: C(shape), name })));
    return new Uint8Array(await blob.arrayBuffer());
  }
  async function fromSTEP(bytes) {
    const shape = await R.importSTEP(new Blob([bytes]));
    return shape;
  }
  const free = (s) => { try { s?.delete?.(); } catch (e) { /* */ } };
  return { profile, extrude, revolve, transform, mirror, translate, rotate, union, cut, common, primitive, holeTool, fillet, chamfer, shell, mesh, volume, toSTEP, fromSTEP, free, clone: C, version: 'OpenCascade (replicad)' };
}
