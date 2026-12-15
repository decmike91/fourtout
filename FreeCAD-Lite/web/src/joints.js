// Assemblage tenon-mortaise entre deux pièces solides quelconques (primitives, maillages, booléens…).
import { Matrix4, Vector3 } from 'three';
import * as G from './geom.js';

// Repère principal d'une pièce (analyse en composantes principales pondérée par l'aire des triangles).
export function principalFrame(mesh) {
  const { pos: P, numProp: np, tri: T } = mesh;
  // Moments exacts de la surface : ∫ x xᵀ dA = A/12 (Σ vᵢ vᵢᵀ + s sᵀ), s = Σ vᵢ.
  let A = 0;
  const c = [0, 0, 0];
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < T.length; t += 3) {
    const vs = [T[t], T[t + 1], T[t + 2]].map((i) => [P[i * np], P[i * np + 1], P[i * np + 2]]);
    const [a, b, d] = vs;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const sum = [0, 1, 2].map((k) => a[k] + b[k] + d[k]);
    A += area;
    for (let k = 0; k < 3; k++) c[k] += (area * sum[k]) / 3;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      M[i][j] += (area / 12) * (a[i] * a[j] + b[i] * b[j] + d[i] * d[j] + sum[i] * sum[j]);
    }
  }
  for (let k = 0; k < 3; k++) c[k] /= A || 1;
  const C = M.map((row, i) => row.map((v, j) => v - A * c[i] * c[j]));
  const axes = jacobiEigenvectors(C);
  return { center: c, axes };
}

// Vecteurs propres d'une matrice symétrique 3×3 (méthode de Jacobi).
function jacobiEigenvectors(M) {
  const a = M.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-12 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-30)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = cs * akp - sn * akq; a[k][q] = sn * akp + cs * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = cs * apk - sn * aqk; a[q][k] = sn * apk + cs * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = cs * vkp - sn * vkq; v[k][q] = sn * vkp + cs * vkq; }
    }
  }
  // Axes presque alignés sur le repère global : on les y aligne exactement (pièces droites).
  return [0, 1, 2].map((j) => {
    const e = new Vector3(v[0][j], v[1][j], v[2][j]).normalize();
    for (const w of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      const d = e.dot(new Vector3(...w));
      if (Math.abs(Math.abs(d) - 1) < 1e-6) return new Vector3(...w).multiplyScalar(Math.sign(d));
    }
    return e;
  });
}

function project(mesh, u) {
  const { pos: P, numProp: np } = mesh;
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < P.length; i += np) { const d = P[i] * u.x + P[i + 1] * u.y + P[i + 2] * u.z; if (d < mn) mn = d; if (d > mx) mx = d; }
  return [mn, mx];
}

// Boîte dans le repère (u, v, w) : de u0 à u1, centrée en (cv, cw), de taille V × W.
function frameBox(origin, u, v, w, u0, u1, cv, cw, V, W) {
  const m = new Matrix4().makeBasis(u, v, w);
  m.setPosition(origin.clone().addScaledVector(u, u0).addScaledVector(v, cv - V / 2).addScaledVector(w, cw - W / 2));
  return G.transform(G.box(u1 - u0, V, W), m.elements);
}

/**
 * Calcule le tenon (sur la pièce A) et la mortaise (dans la pièce B).
 * A doit toucher B ou y pénétrer. Les cotes à 0 sont calculées automatiquement.
 * Renvoie { tenonPiece, mortisePiece, dims }.
 */
export function tenonMortise(A, B, meshA, meshB, p) {
  const { center: ca, axes } = principalFrame(meshA);
  const cb = principalFrame(meshB).center;
  const toB = new Vector3(cb[0] - ca[0], cb[1] - ca[1], cb[2] - ca[2]);
  if (toB.length() < 1e-9) throw new Error('Les deux pièces ont le même centre');
  // Axe du tenon : axe principal de A le plus orienté vers B.
  let ui = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(axes[i].dot(toB)) > Math.abs(axes[ui].dot(toB))) ui = i;
  const u = axes[ui].clone().multiplyScalar(Math.sign(axes[ui].dot(toB)) || 1);
  const others = [0, 1, 2].filter((i) => i !== ui).map((i) => axes[i].clone());
  const ext = others.map((e) => project(meshA, e));
  // w = direction de l'épaisseur (la plus petite dimension de la section de A).
  let [v, w] = others, [ev, ew] = ext;
  if (ev[1] - ev[0] < ew[1] - ew[0]) { [v, w] = [w, v]; [ev, ew] = [ew, ev]; }
  if (new Vector3().crossVectors(u, v).dot(w) < 0) { w.negate(); ew = [-ew[1], -ew[0]]; }
  const secV = ev[1] - ev[0], secW = ew[1] - ew[0];
  const origin = new Vector3(0, 0, 0);
  // Épaulement : là où A entre dans B (ou bout de A si elles se touchent seulement).
  const [, aEnd] = project(meshA, u);
  const [bMin, bMax] = project(meshB, u);
  const overlap = G.intersection(A, B);
  let shoulder = aEnd;
  if (!overlap.isEmpty()) shoulder = project(G.meshOf(overlap), u)[0];
  else if (bMin - aEnd > 0.01 * Math.max(secV, secW) + 1e-6) throw new Error(`Les pièces ne se touchent pas (écart ${(bMin - aEnd).toFixed(2)} mm) : rapprochez-les ou faites pénétrer la première dans la seconde`);
  const depthB = bMax - shoulder;
  if (depthB <= 0) throw new Error('La seconde pièce n\'est pas devant le bout de la première');
  // Cotes : règle du tiers pour l'épaisseur, épaulements d'un sixième, longueur aux deux tiers.
  const th = p.thickness > 0 ? p.thickness : secW / 3;
  const wd = p.width > 0 ? p.width : secV * 2 / 3;
  let L = p.through ? depthB : p.length > 0 ? p.length : depthB * 2 / 3;
  if (L > depthB + 1e-9 && !p.through) L = depthB;
  if (th >= secW || wd > secV + 1e-9) throw new Error(`Tenon plus large que la pièce (section ${secV.toFixed(1)} × ${secW.toFixed(1)} mm)`);
  const cv = (ev[0] + ev[1]) / 2 + (p.offsetV || 0), cw = (ew[0] + ew[1]) / 2 + (p.offsetW || 0);
  const root = Math.min(1, secW / 10); // recouvrement pour souder le tenon à la pièce
  const tenon = frameBox(origin, u, v, w, shoulder - root, shoulder + L, cv, cw, wd, th);
  const c = p.clearance || 0;
  const extra = p.through ? Math.max(1, depthB * 0.05) : (p.extraDepth || 0);
  const hole = frameBox(origin, u, v, w, shoulder - root, shoulder + L + extra + (p.through ? 0 : c), cv, cw, wd + 2 * c, th + 2 * c);
  let tenonPiece = G.union(G.difference(A, B), tenon);
  let mortisePiece = G.difference(B, hole);
  // Cheville traversante perpendiculaire aux joues du tenon.
  if (p.peg > 0) {
    const ew2 = project(meshB, w);
    const span = (ew2[1] - ew2[0]) + 2 * secW + 10;
    const mpeg = new Matrix4().makeBasis(u, v, w);
    const at = origin.clone().addScaledVector(u, shoulder + Math.min(L, depthB) / 2).addScaledVector(v, cv).addScaledVector(w, cw - span / 2);
    mpeg.setPosition(at);
    const peg = G.transform(G.cylinder(p.peg / 2, span), mpeg.elements);
    tenonPiece = G.difference(tenonPiece, peg);
    mortisePiece = G.difference(mortisePiece, peg);
  }
  return { tenonPiece, mortisePiece, dims: { thickness: th, width: wd, length: L, section: [secV, secW], depth: depthB } };
}
