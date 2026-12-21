// Document paramétrique : objets, recalcul, annuler/rétablir.
import { Matrix4, Vector3, Euler, Quaternion } from 'three';
import * as G from './geom.js';
import { sketchLoops } from './profile.js';
import { solve } from './solver.js';
import { profileLoops } from './draft.js';
import { camPath, holesOf, CAM_DEFAULTS, CAM_KINDS, CAM_SIDES } from './cam.js';
import { tenonMortise } from './joints.js';
import { buildThread, METRIC } from './threads.js';
import { unpackPart, packPart, weldMesh, orientMesh, thickenMesh, splitComponents, concatMeshes } from './meshio.js';
import { evaluate } from './expr.js';
import { filletMesh, shellMesh } from './edgeops.js';
import { buildSheet } from './sheet.js';

const DEG = Math.PI / 180;

export const LABELS = {
  'Part::Box': 'Cube', 'Part::Cylinder': 'Cylindre', 'Part::Sphere': 'Sphère', 'Part::Cone': 'Cône', 'Part::Torus': 'Tore',
  'Part::Boolean': 'Booléen', 'Part::Extrusion': 'Extrusion', 'Part::Revolution': 'Révolution', 'Part::Mirror': 'Symétrie',
  'Sketcher::Sketch': 'Esquisse', 'PartDesign::Body': 'Corps', 'PartDesign::Pad': 'Protrusion', 'PartDesign::Pocket': 'Cavité',
  'PartDesign::Revolution': 'Révolution', 'PartDesign::Groove': 'Rainure', 'PartDesign::Additive': 'Primitive additive',
  'PartDesign::Subtractive': 'Primitive soustractive', 'PartDesign::Mirrored': 'Symétrie', 'PartDesign::LinearPattern': 'Répétition linéaire',
  'PartDesign::PolarPattern': 'Répétition circulaire', 'Mesh::Import': 'Maillage importé', 'App::Group': 'Groupe', 'Part::Tenon': 'Tenon', 'Part::Mortise': 'Mortaise', 'Part::Thread': 'Filetage',
  'Draft::Drawing': 'Dessin', 'CAM::Op': 'Opération d\'usinage', 'PartDesign::Hole': 'Perçage',
  'PartDesign::Fillet': 'Congé', 'PartDesign::Chamfer': 'Chanfrein', 'PartDesign::Thickness': 'Coque', 'Sheet::Metal': 'Tôle', 'Part::Step': 'Pièce STEP',
};

export const BOOL_NAMES = { fuse: 'Union', cut: 'Soustraction', common: 'Intersection', xor: 'Différence symétrique' };

export function newDocument() {
  return { version: 1, name: 'Sans nom', nextId: 1, objects: [], activeBody: null };
}

export function defaultPlacement() { return { pos: [0, 0, 0], rot: [0, 0, 0] }; }

export function placementMatrix(pl) {
  const m = new Matrix4();
  if (!pl) return m;
  const q = new Quaternion().setFromEuler(new Euler(pl.rot[0] * DEG, pl.rot[1] * DEG, pl.rot[2] * DEG, 'ZYX'));
  const sc = pl.scale || [1, 1, 1];
  return m.compose(new Vector3(...pl.pos), q, new Vector3(sc[0] || 1, sc[1] || 1, sc[2] || 1));
}

// Placement à partir d'une matrice (position, rotation ZYX en degrés, échelle par axe).
export function matrixToPlacement(m) {
  const p = new Vector3(), q = new Quaternion(), sc = new Vector3();
  m.decompose(p, q, sc);
  const e = new Euler().setFromQuaternion(q, 'ZYX');
  const r = (v, d = 6) => { const x = +v.toFixed(d); return Object.is(x, -0) ? 0 : x; };
  return { pos: p.toArray().map((v) => r(v, 4)), rot: [e.x, e.y, e.z].map((v) => r(v / DEG, 3)), scale: sc.toArray().map((v) => r(v, 5)) };
}

export const boolTools = (p) => (Array.isArray(p.tools) ? p.tools : p.tool != null ? [p.tool] : []);

// Repère d'une esquisse : colonnes = axe x, axe y, normale, origine.
export const is2DType = (t) => t === 'Sketcher::Sketch' || t === 'Draft::Drawing';

export function sketchMatrix(support) {
  const s = support || { mode: 'XY', offset: 0 };
  let x, n, o = new Vector3();
  if (s.mode === 'XZ') { x = new Vector3(1, 0, 0); n = new Vector3(0, -1, 0); }
  else if (s.mode === 'YZ') { x = new Vector3(0, 1, 0); n = new Vector3(1, 0, 0); }
  else if (s.mode === 'face') { x = new Vector3(...s.xdir); n = new Vector3(...s.normal); o = new Vector3(...s.origin); }
  else { x = new Vector3(1, 0, 0); n = new Vector3(0, 0, 1); }
  if (s.reversed) { x.negate(); n.negate(); }
  const y = new Vector3().crossVectors(n, x);
  o.addScaledVector(n, s.offset || 0);
  return new Matrix4().makeBasis(x, y, n).setPosition(o);
}

// Repère d'une face plane : origine = projection de l'origine globale, y « vers le haut » si possible.
export function faceSupport(point, normal) {
  const n = new Vector3(...normal).normalize();
  let x, y;
  const Z = new Vector3(0, 0, 1);
  if (Math.abs(n.z) < 0.9) {
    y = Z.clone().addScaledVector(n, -n.dot(Z)).normalize();
    x = new Vector3().crossVectors(y, n).normalize();
  } else {
    const X = new Vector3(1, 0, 0);
    x = X.clone().addScaledVector(n, -n.dot(X)).normalize();
  }
  const o = n.clone().multiplyScalar(n.dot(new Vector3(...point)));
  const r = (v) => v.toArray().map((a) => Math.abs(a) < 1e-12 ? 0 : +a.toFixed(12));
  return { mode: 'face', offset: 0, origin: r(o), normal: r(n), xdir: r(x) };
}

export function newSketchData() {
  return { points: [{ id: 0, x: 0, y: 0 }], geo: [], constraints: [], nextId: 1 };
}

// ---------- Schémas de propriétés (formulaires) ----------
const L = (k, label, def, min = 0.001) => ({ k, label, type: 'num', unit: 'mm', def, min });
const A = (k, label, def) => ({ k, label, type: 'num', unit: '°', def });
export const SCHEMAS = {
  'Part::Box': [L('length', 'Longueur', 10), L('width', 'Largeur', 10), L('height', 'Hauteur', 10), { k: 'placement', type: 'placement' }],
  'Part::Cylinder': [L('radius', 'Rayon', 2), L('height', 'Hauteur', 10), { k: 'placement', type: 'placement' }],
  'Part::Sphere': [L('radius', 'Rayon', 5), { k: 'placement', type: 'placement' }],
  'Part::Cone': [L('radius1', 'Rayon 1', 2, 0), L('radius2', 'Rayon 2', 4, 0), L('height', 'Hauteur', 10), { k: 'placement', type: 'placement' }],
  'Part::Torus': [L('radius1', 'Rayon 1', 10), L('radius2', 'Rayon 2', 2), { k: 'placement', type: 'placement' }],
  'Part::Boolean': [
    { k: 'op', label: 'Opération', type: 'select', options: [['fuse', 'Union (additionner)'], ['cut', 'Soustraction'], ['common', 'Intersection (partie commune)'], ['xor', 'Différence symétrique (non commun)']], def: 'fuse' },
    { k: 'base', label: 'Base', type: 'shape' }, { k: 'tools', label: 'Outils', type: 'shapelist' },
    { k: 'shellThickness', label: 'Épaisseur donnée aux surfaces ouvertes', type: 'num', unit: 'mm', def: 1, min: 0.001 },
    { k: 'placement', type: 'placement' },
  ],
  'Part::Extrusion': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, L('length', 'Longueur', 10), { k: 'symmetric', label: 'Symétrique', type: 'bool', def: false }, { k: 'reversed', label: 'Inversée', type: 'bool', def: false }, { k: 'placement', type: 'placement' }],
  'Part::Revolution': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360), { k: 'placement', type: 'placement' }],
  'Part::Mirror': [{ k: 'source', label: 'Objet', type: 'shape' }, { k: 'plane', label: 'Plan', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ']], def: 'YZ' }, { k: 'placement', type: 'placement' }],
  'Sketcher::Sketch': [
    { k: 'support.mode', label: 'Plan', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ'], ['face', 'Face (figée)']], def: 'XY' },
    { k: 'support.offset', label: 'Décalage', type: 'num', unit: 'mm', def: 0, min: -1e9 },
    { k: 'support.reversed', label: 'Inverser', type: 'bool', def: false },
  ],
  'Draft::Drawing': [
    { k: 'support.mode', label: 'Plan', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ'], ['face', 'Face (figée)']], def: 'XY' },
    { k: 'support.offset', label: 'Décalage', type: 'num', unit: 'mm', def: 0, min: -1e9 },
    { k: 'support.reversed', label: 'Inverser', type: 'bool', def: false },
  ],
  'CAM::Op': [
    { k: 'kind', label: 'Opération', type: 'select', options: Object.entries(CAM_KINDS), def: 'contour' },
    { k: 'source', label: 'Géométrie', type: 'camsrc' },
    { k: 'tool', label: 'Outil (CNC Studio)', type: 'camtool' },
    { k: 'side', label: 'Côté', type: 'select', options: Object.entries(CAM_SIDES), def: 'out' },
    L('toolD', 'Diamètre de fraise', 6), L('depth', 'Profondeur totale', 5), L('stepDown', 'Profondeur de passe', 2),
    { k: 'top', label: 'Haut du brut (décalage)', type: 'num', unit: 'mm', def: 0, min: -1e9 }, L('safeZ', 'Hauteur de dégagement', 5),
    { k: 'stepover', label: 'Recouvrement (part du ⌀)', type: 'num', unit: '×⌀', def: 0.45, min: 0.05 },
    { k: 'finish', label: 'Surépaisseur de finition', type: 'num', unit: 'mm', def: 0, min: 0 },
    { k: 'climb', label: 'En avalant (sinon en opposition)', type: 'bool', def: true },
    { k: 'tabs', label: 'Pattes de maintien', type: 'int', def: 0, min: 0 }, L('tabW', 'Largeur des pattes', 6), L('tabH', 'Hauteur des pattes', 1.5),
    { k: 'peck', label: 'Débourrage (0 = d\'un trait)', type: 'num', unit: 'mm', def: 0, min: 0 },
    { k: 'feed', label: 'Avance', type: 'num', unit: 'mm/min', def: 800, min: 1 }, { k: 'plunge', label: 'Avance en plongée', type: 'num', unit: 'mm/min', def: 250, min: 1 },
    { k: 'spindle', label: 'Vitesse de broche', type: 'num', unit: 'tr/min', def: 12000, min: 0 },
  ],
  'PartDesign::Body': [{ k: 'placement', type: 'placement' }],
  'PartDesign::Pad': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'mode', label: 'Type', type: 'select', options: [['length', 'Dimension'], ['symmetric', 'Symétrique au plan'], ['two', 'Deux dimensions'], ['through', 'À travers tout']], def: 'length' }, L('length', 'Longueur', 10), L('length2', 'Longueur 2', 0, 0), { k: 'reversed', label: 'Inversée', type: 'bool', def: false },
    { k: 'op', label: 'Opération', type: 'select', options: [['join', 'Ajouter au corps'], ['common', 'Garder l\'intersection']], def: 'join' }],
  'PartDesign::Pocket': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'mode', label: 'Type', type: 'select', options: [['length', 'Dimension'], ['through', 'À travers tout'], ['symmetric', 'Symétrique au plan']], def: 'length' }, L('length', 'Longueur', 5), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Revolution': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Groove': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Additive': [{ k: 'shape', label: 'Forme', type: 'select', options: [['box', 'Cube'], ['cylinder', 'Cylindre'], ['sphere', 'Sphère'], ['cone', 'Cône'], ['torus', 'Tore']], def: 'box' }, L('a', 'Dimension 1', 10), L('b', 'Dimension 2', 10, 0), L('c', 'Dimension 3', 10, 0), { k: 'placement', type: 'placement' }],
  'PartDesign::Mirrored': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'plane', label: 'Plan', type: 'select', options: [['YZ', 'YZ'], ['XZ', 'XZ'], ['XY', 'XY']], def: 'YZ' }],
  'PartDesign::LinearPattern': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'dir', label: 'Direction', type: 'select', options: [['X', 'X'], ['Y', 'Y'], ['Z', 'Z']], def: 'X' }, L('length', 'Longueur totale', 30), { k: 'count', label: 'Occurrences', type: 'int', def: 3, min: 2 }, { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::PolarPattern': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'axis', label: 'Axe', type: 'select', options: [['Z', 'Z'], ['X', 'X'], ['Y', 'Y']], def: 'Z' }, A('angle', 'Angle', 360), { k: 'count', label: 'Occurrences', type: 'int', def: 4, min: 2 }],
};
SCHEMAS['PartDesign::Subtractive'] = SCHEMAS['PartDesign::Additive'];
// Perçage : un trou par point et par centre de cercle de l'esquisse des positions, vers l'intérieur de la matière.
SCHEMAS['PartDesign::Hole'] = [
  { k: 'sketch', label: 'Positions (points et centres de cercles d\'une esquisse)', type: 'sketch' },
  { k: 'tap', label: 'Type', type: 'select', options: [['simple', 'Simple'], ['clearance', 'Passage de vis'], ['tapped', 'Taraudé']], def: 'simple' },
  { k: 'size', label: 'Vis', type: 'select', options: Object.keys(METRIC).map((k) => [k, k]), def: 'M6' },
  { k: 'fit', label: 'Ajustement', type: 'select', options: [['close', 'Serré'], ['normal', 'Normal'], ['loose', 'Large']], def: 'normal' },
  L('diameter', 'Diamètre', 6),
  { k: 'head', label: 'Forme', type: 'select', options: [['none', 'Droit'], ['counterbore', 'Lamage (vis CHC ISO 4762)'], ['countersink', 'Fraisure (vis FHC ISO 10642)']], def: 'none' },
  L('cbDiameter', 'Diamètre du lamage', 11), L('cbDepth', 'Profondeur du lamage', 6.5, 0),
  L('csDiameter', 'Diamètre de la fraisure', 13.4), A('csAngle', 'Angle de la fraisure', 90),
  { k: 'extent', label: 'Limite', type: 'select', options: [['depth', 'Profondeur'], ['through', 'À travers tout']], def: 'depth' },
  L('depth', 'Profondeur', 10),
  { k: 'clearance', label: 'Jeu du taraudage (impression 3D)', type: 'num', unit: 'mm', def: 0.1, min: 0 },
  { k: 'left', label: 'Pas à gauche', type: 'bool', def: false },
  { k: 'reversed', label: 'Percer dans l\'autre sens', type: 'bool', def: false },
];
// Trous de passage ISO 273 (serré, normal, large) et têtes de vis pour lamages et fraisures.
export const CLEARANCE = {
  M2: [2.2, 2.4, 2.6], 'M2.5': [2.7, 2.9, 3.1], M3: [3.2, 3.4, 3.6], M4: [4.3, 4.5, 4.8], M5: [5.3, 5.5, 5.8], M6: [6.4, 6.6, 7],
  M8: [8.4, 9, 10], M10: [10.5, 11, 12], M12: [13, 13.5, 14.5], M14: [15, 15.5, 16.5], M16: [17, 17.5, 18.5], M20: [21, 22, 24], M24: [25, 26, 28],
};
const CBORE = { M2: [4.4, 2.2], 'M2.5': [5.5, 2.7], M3: [6.5, 3.3], M4: [8, 4.4], M5: [10, 5.4], M6: [11, 6.4], M8: [15, 8.6], M10: [18, 10.6], M12: [20, 12.6], M14: [24, 14.6], M16: [26, 16.6], M20: [33, 20.6], M24: [40, 24.8] };
const CSINK = { M2: 4.4, 'M2.5': 5.5, M3: 6.7, M4: 9, M5: 11.2, M6: 13.4, M8: 17.9, M10: 22.4, M12: 26.9, M14: 30.8, M16: 33.6, M20: 40.3, M24: 48 };
// Congés, chanfreins, coques : arêtes (ou faces) désignées par des points du repère du corps.
SCHEMAS['PartDesign::Fillet'] = [{ k: 'edges', label: 'Arêtes', type: 'edges' }, L('radius', 'Rayon', 2)];
SCHEMAS['PartDesign::Chamfer'] = [{ k: 'edges', label: 'Arêtes', type: 'edges' }, L('size', 'Distance', 1)];
SCHEMAS['PartDesign::Thickness'] = [{ k: 'faces', label: 'Faces ouvertes', type: 'faces' }, L('thickness', 'Épaisseur', 2)];
// Tôle : plaque de base (profil d'une esquisse) + bords tombés sur ses arêtes droites, et sa mise à plat.
SCHEMAS['Sheet::Metal'] = [
  { k: 'sketch', label: 'Profil de la plaque', type: 'sketch' },
  L('thickness', 'Épaisseur de tôle', 2), L('radius', 'Rayon intérieur de pliage', 2, 0),
  { k: 'k', label: 'Coefficient K (fibre neutre)', type: 'num', unit: '', def: 0.44, min: 0 },
  { k: 'flanges', label: 'Bords tombés', type: 'flanges' },
  { k: 'placement', type: 'placement' },
];
export const EDGE_OPS = new Set(['PartDesign::Fillet', 'PartDesign::Chamfer', 'PartDesign::Thickness']);
export function applyHolePreset(o) {
  const p = o.props;
  const c = CLEARANCE[p.size];
  if (p.tap === 'clearance' && c) p.diameter = c[{ close: 0, normal: 1, loose: 2 }[p.fit] ?? 1];
  if (p.tap === 'tapped' && METRIC[p.size]) p.diameter = METRIC[p.size].d;
  if (p.tap !== 'simple' && CBORE[p.size]) { p.cbDiameter = CBORE[p.size][0]; p.cbDepth = CBORE[p.size][1]; p.csDiameter = CSINK[p.size]; p.csAngle = 90; }
}
SCHEMAS['App::Group'] = [];
SCHEMAS['Part::Tenon'] = [
  { k: 'piece', label: 'Pièce à tenon', type: 'shape' }, { k: 'other', label: 'Pièce à mortaise', type: 'shape' },
  { k: 'thickness', label: 'Épaisseur du tenon (0 = 1/3 de la pièce)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'width', label: 'Largeur du tenon (0 = 2/3 de la pièce)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'length', label: 'Longueur du tenon (0 = 2/3 de la profondeur)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'through', label: 'Tenon traversant', type: 'bool', def: false },
  { k: 'clearance', label: 'Jeu (par côté)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'extraDepth', label: 'Profondeur supplémentaire de la mortaise', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'offsetV', label: 'Décalage en largeur', type: 'num', unit: 'mm', def: 0, min: -1e9 },
  { k: 'offsetW', label: 'Décalage en épaisseur', type: 'num', unit: 'mm', def: 0, min: -1e9 },
  { k: 'peg', label: 'Cheville : diamètre (0 = sans)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'placement', type: 'placement' },
];
SCHEMAS['Part::Mortise'] = [{ k: 'placement', type: 'placement' }];
SCHEMAS['Part::Thread'] = [
  { k: 'kind', label: 'Pièce', type: 'select', options: [['screw', 'Vis à tête hexagonale'], ['rod', 'Tige filetée'], ['nut', 'Écrou'], ['tap', 'Taraudage (trou fileté)']], def: 'screw' },
  { k: 'size', label: 'Dimension', type: 'select', options: [...Object.keys(METRIC).map((k) => [k, `${k} (pas ${METRIC[k].p} mm)`]), ['custom', 'Personnalisée']], def: 'M6' },
  { k: 'diameter', label: 'Diamètre nominal', type: 'num', unit: 'mm', def: 6, min: 0.5 },
  { k: 'pitch', label: 'Pas', type: 'num', unit: 'mm', def: 1, min: 0.1 },
  { k: 'length', label: 'Longueur filetée', type: 'num', unit: 'mm', def: 20, min: 0.5 },
  { k: 'head', label: 'Tête', type: 'select', options: [['hex', 'Hexagonale'], ['none', 'Sans tête']], def: 'hex' },
  { k: 'clearance', label: 'Jeu du taraudage (impression 3D : 0,1 à 0,2)', type: 'num', unit: 'mm', def: 0.15, min: 0 },
  { k: 'left', label: 'Pas à gauche', type: 'bool', def: false },
  { k: 'target', label: 'Pièce à tarauder (sinon : outil seul)', type: 'shape' },
  { k: 'placement', type: 'placement' },
];

// Diamètre et pas standard quand on choisit une dimension M.
export function applyThreadSize(o) {
  const m = METRIC[o.props.size];
  if (m) { o.props.diameter = m.d; o.props.pitch = m.p; }
}
SCHEMAS['Mesh::Import'] = [
  { k: 'up', label: 'Axe vertical du fichier', type: 'select', options: [['Y', 'Y vers le haut (glTF, Blender…)'], ['Z', 'Z vers le haut (FreeCAD, impression 3D)']], def: 'Y' },
  { k: 'scale', label: 'Échelle', type: 'num', unit: '×', def: 1, min: 1e-6 },
  { k: 'origin', label: 'Origine', type: 'select', options: [['file', 'Celle du fichier'], ['center', 'Centrée'], ['floor', 'Centrée, posée sur le plan XY']], def: 'file' },
  { k: 'weld', label: 'Souder les sommets proches (réparation)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'thickness', label: 'Épaisseur si surface ouverte (→ solide)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'simplify', label: 'Simplification (tolérance)', type: 'num', unit: 'mm', def: 0, min: 0 },
  { k: 'placement', type: 'placement' },
];

export const PRIM_DIMS = {
  box: ['Longueur', 'Largeur', 'Hauteur'], cylinder: ['Rayon', 'Hauteur', null], sphere: ['Rayon', null, null],
  cone: ['Rayon 1', 'Rayon 2', 'Hauteur'], torus: ['Rayon 1', 'Rayon 2', null],
};

export function getProp(o, path) { return path.split('.').reduce((a, k) => (a == null ? a : a[k]), o.props); }
export function setProp(o, path, v) {
  const ks = path.split('.');
  let t = o.props;
  for (let i = 0; i < ks.length - 1; i++) { if (t[ks[i]] == null) t[ks[i]] = {}; t = t[ks[i]]; }
  t[ks[ks.length - 1]] = v;
}

export function defaultProps(type) {
  const p = {};
  for (const f of SCHEMAS[type] || []) {
    if (f.type === 'edges' || f.type === 'faces' || f.type === 'flanges') p[f.k] = [];
    if (f.type === 'placement') p.placement = defaultPlacement();
    else if (f.def !== undefined && !f.k.includes('.')) p[f.k] = f.def;
  }
  return p;
}

export const ADDITIVE = new Set(['PartDesign::Pad', 'PartDesign::Revolution', 'PartDesign::Additive']);
export const SUBTRACTIVE = new Set(['PartDesign::Pocket', 'PartDesign::Groove', 'PartDesign::Subtractive', 'PartDesign::Hole']);
export const TRANSFORMED = new Set(['PartDesign::Mirrored', 'PartDesign::LinearPattern', 'PartDesign::PolarPattern']);

// ---------- Document ----------
export class Doc {
  constructor(data) {
    this.data = data || newDocument();
    this.cache = new Map(); // id -> {shape, tool, additive, error, mesh}
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = [];
    this.blobs = {}; // maillages importés (hors historique d'annulation) : clé -> base64
    this.meshCache = new Map(); // clé -> { raw, base, error }
    this.occ = null; // moteur exact (Windows) : voir occ.js
    this.occCache = new Map();
  }
  setOcc(engine) { this.occ = engine; this.occCache = new Map(); }
  get objects() { return this.data.objects; }
  get(id) { return this.data.objects.find((o) => o.id === id); }
  on(fn) { this.listeners.push(fn); }
  emit(what) { for (const f of this.listeners) f(what); }

  // Les clés « _… » sont transitoires ; une liste de paramètres vide n'est pas écrite (document inchangé).
  snapshot() { return JSON.stringify(this.data, (k, v) => (k.startsWith('_') || (k === 'params' && Array.isArray(v) && !v.length) ? undefined : v)); }
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this.data = JSON.parse(this.undoStack.pop());
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this.data = JSON.parse(this.redoStack.pop());
    return true;
  }
  // Document complet pour un fichier : données + maillages utilisés.
  serialize(pretty = false) {
    const data = JSON.parse(this.snapshot());
    const used = new Set(this.objects.map((o) => o.props.blob).filter(Boolean));
    data.blobs = {};
    for (const k of used) if (this.blobs[k]) data.blobs[k] = this.blobs[k];
    return JSON.stringify(data, null, pretty ? 1 : 0);
  }
  addBlob(key, b64) { this.blobs[key] = b64; }
  load(json) {
    const d = typeof json === 'string' ? JSON.parse(json) : json;
    if (!d || !Array.isArray(d.objects)) throw new Error('Fichier non reconnu');
    if (d.blobs) { Object.assign(this.blobs, d.blobs); delete d.blobs; }
    this.data = d;
    this.undoStack = []; this.redoStack = [];
  }

  uniqueName(base) {
    const names = new Set(this.objects.map((o) => o.name));
    if (!names.has(base)) return base;
    for (let i = 1; ; i++) { const n = base + String(i).padStart(3, '0'); if (!names.has(n)) return n; }
  }

  add(type, props = {}, name) {
    const o = { id: this.data.nextId++, type, name: this.uniqueName(name || (LABELS[type] || type).replace(/\s+/g, '')), visible: true, props: { ...defaultProps(type), ...props } };
    this.data.objects.push(o);
    return o;
  }

  remove(id) {
    const o = this.get(id);
    if (!o) return;
    const kids = this.childrenOf(o);
    this.data.objects = this.data.objects.filter((x) => x.id !== id);
    for (const b of this.objects.filter((x) => x.type === 'PartDesign::Body')) {
      const i = b.props.features.indexOf(id);
      if (i >= 0) {
        b.props.features.splice(i, 1);
        if (b.props.tip === id) b.props.tip = b.props.features.filter((f) => this.get(f)?.type !== 'Sketcher::Sketch').pop() ?? null;
      }
    }
    if (o.type === 'PartDesign::Body') {
      for (const f of o.props.features) this.data.objects = this.data.objects.filter((x) => x.id !== f);
      if (this.data.activeBody === id) this.data.activeBody = null;
    }
    // Retrait des groupes qui le contenaient.
    for (const g of this.objects) if (g.type === 'App::Group') g.props.items = g.props.items.filter((x) => x !== id);
    // Les objets consommés redeviennent visibles (pas ceux d'un groupe, qui gardent leur état).
    if (o.type !== 'App::Group') for (const k of kids) { const c = this.get(k); if (c) c.visible = true; }
  }

  // Objets qui dépendent (directement ou non) d'un objet.
  dependents(id) {
    const out = new Set();
    const visit = (x) => {
      for (const o of this.objects) {
        if (out.has(o.id) || o.id === id || o.type === 'App::Group') continue;
        if (o.type === 'PartDesign::Body') continue;
        if (this.deps(o).includes(x)) { out.add(o.id); visit(o.id); }
      }
    };
    visit(id);
    return [...out];
  }

  removeMany(ids, withDependents = false) {
    const all = new Set(ids);
    if (withDependents) for (const id of ids) for (const d of this.dependents(id)) all.add(d);
    for (const id of all) this.remove(id);
    return [...all];
  }

  groupOf(id) { return this.objects.find((g) => g.type === 'App::Group' && g.props.items.includes(id)); }

  // Ajoute un objet au groupe d'un autre objet (s'il en a un).
  joinGroupOf(refId, id) {
    const g = this.groupOf(refId);
    if (g && !g.props.items.includes(id)) g.props.items.push(id);
  }

  // Placement du corps contenant un objet (identité sinon) : les fonctions d'un corps sont en coordonnées du corps.
  bodyMatrix(id) {
    const b = this.bodyOf(id);
    return placementMatrix(b && b.props.placement);
  }

  bodyOf(id) { return this.objects.find((b) => b.type === 'PartDesign::Body' && b.props.features.includes(id)); }

  // Enfants dans l'arborescence.
  childrenOf(o) {
    const p = o.props;
    switch (o.type) {
      case 'PartDesign::Body': return p.features.filter((f) => !this.objects.some((x) => p.features.includes(x.id) && x.props.sketch === f));
      case 'Part::Boolean': return [p.base, ...boolTools(p)].filter((x) => x != null);
      case 'Part::Mirror': return p.source != null ? [p.source] : [];
      case 'Part::Tenon': case 'Part::Mortise': return p.piece != null ? [p.piece] : [];
      case 'Part::Thread': return p.target != null ? [p.target] : [];
      case 'App::Group': return p.items.filter((id) => this.get(id) && !this.consumed(id));
      default: return p.sketch != null ? [p.sketch] : [];
    }
  }

  roots() {
    const child = new Set();
    for (const o of this.objects) for (const c of this.childrenOf(o)) child.add(c);
    return this.objects.filter((o) => !child.has(o.id));
  }

  // Objets dont on affiche le solide (non consommés par un autre objet).
  consumed(id) {
    for (const o of this.objects) {
      if (o.id === id || o.type === 'App::Group' || this.off?.has(o.id)) continue;
      if (o.type === 'PartDesign::Body' && o.props.features.includes(id)) return true;
      if (this.childrenOf(o).includes(id) && !is2DType(this.get(id)?.type)) return true;
    }
    return false;
  }

  // ---------- Historique (barre chronologique de l'atelier Conception) ----------
  // Étapes dans l'ordre de création : tout sauf les corps et les groupes (simples conteneurs).
  historyItems() { return this.objects.filter((o) => o.type !== 'App::Group' && o.type !== 'PartDesign::Body'); }
  // Étapes désactivées : supprimées (o.suppressed) ou situées après le marqueur de retour arrière.
  offIds() {
    const off = new Set();
    const items = this.historyItems();
    const rb = this.data.rollback;
    let after = rb === 0;
    for (const o of items) {
      if (after || o.suppressed) off.add(o.id);
      if (rb != null && o.id === rb) after = true;
    }
    if (rb != null && rb !== 0 && !items.some((o) => o.id === rb)) return new Set(items.filter((o) => o.suppressed).map((o) => o.id));
    return off;
  }
  isOff(id) { return !!this.off?.has(id); }

  // ---------- Paramètres et expressions ----------
  // doc.data.params : [{ name, expr, comment }] ; o.exprs : { chemin de propriété: expression } ;
  // contraintes d'esquisse : c.expr. Les valeurs sont recalculées avant chaque reconstruction.
  get params() { if (!Array.isArray(this.data.params)) this.data.params = []; return this.data.params; }
  objectByName(n) { return this.objects.find((o) => o.name === n); }
  // « Objet.propriété » (ex. Extrusion1.length, Esquisse.support.offset).
  refValue(name) {
    const i = name.indexOf('.');
    if (i < 0) return undefined;
    const o = this.objectByName(name.slice(0, i));
    if (!o) return undefined;
    const v = getProp(o, name.slice(i + 1));
    return typeof v === 'number' ? v : undefined;
  }
  resolver() {
    const ps = new Map(this.params.map((p) => [p.name, p]));
    const vals = new Map();
    const busy = new Set();
    const get = (name) => {
      if (vals.has(name)) return vals.get(name);
      const p = ps.get(name);
      if (!p) return this.refValue(name);
      if (busy.has(name)) throw new Error(`Référence circulaire : ${name}`);
      busy.add(name);
      try { const v = evaluate(p.expr, get); vals.set(name, v); return v; } finally { busy.delete(name); }
    };
    return get;
  }
  evalExpr(expr) { return evaluate(expr, this.resolver()); }
  applyParams() {
    const get = this.resolver();
    this.paramVals = new Map();
    this.paramErrs = new Map();
    for (const p of this.params) {
      try { this.paramVals.set(p.name, get(p.name)); } catch (e) { this.paramErrs.set(p.name, e.message); }
    }
    this.exprErrs = new Map();
    const err = (o, k, m) => { if (!this.exprErrs.has(o.id)) this.exprErrs.set(o.id, {}); this.exprErrs.get(o.id)[k] = m; };
    for (const o of this.objects) {
      if (o.exprs) {
        for (const [k, ex] of Object.entries(o.exprs)) {
          try {
            let v = evaluate(ex, get);
            const f = (SCHEMAS[o.type] || []).find((x) => x.k === k);
            if (f?.type === 'int') v = Math.round(v);
            if (f && f.min !== undefined && v < f.min) { err(o, k, `Valeur ${+v.toFixed(4)} inférieure au minimum ${f.min}`); v = f.min; }
            setProp(o, k, v);
          } catch (e) { err(o, k, e.message); }
        }
      }
      if (o.type === 'Sketcher::Sketch') {
        for (const c of o.props.constraints || []) {
          if (!c.expr) continue;
          try {
            const v = evaluate(c.expr, get);
            const signed = ['distanceX', 'distanceY', 'angle'].includes(c.type);
            if (!signed && v <= 0) throw new Error('La cote doit être positive');
            c.value = signed && c.value < 0 ? -Math.abs(v) : signed ? v : v;
          } catch (e) { err(o, 'c' + c.id, e.message); }
        }
      }
    }
  }
  // Objets dont une expression utilise ce nom (paramètre ou Objet.propriété).
  usersOf(name, refs) {
    const out = [];
    for (const p of this.params) if (p.name !== name && refs(p.expr).includes(name)) out.push(`paramètre ${p.name}`);
    for (const o of this.objects) {
      if (o.exprs && Object.values(o.exprs).some((ex) => refs(ex).includes(name))) out.push(o.name);
      else if (o.type === 'Sketcher::Sketch' && (o.props.constraints || []).some((c) => c.expr && refs(c.expr).includes(name))) out.push(o.name);
    }
    return out;
  }

  // ---------- Recalcul ----------
  recompute() {
    const old = G.beginRecompute();
    this.cache = new Map();
    try { this.applyParams(); } catch (e) { /* expressions illisibles : valeurs conservées */ }
    this.off = this.offIds();
    const order = this.topoOrder();
    for (const o of order) {
      const entry = { shape: null, error: null };
      if (this.off.has(o.id)) { entry.off = true; entry.inactive = true; this.cache.set(o.id, entry); continue; }
      try { this.build(o, entry); } catch (e) { entry.error = e.message || String(e); entry.shape = null; }
      this.cache.set(o.id, entry);
    }
    G.freeAll(old);
  }

  deps(o) {
    const p = o.props;
    const d = [];
    if (p.sketch != null) d.push(p.sketch);
    if (p.base != null) d.push(p.base);
    if (o.type === 'Part::Boolean') d.push(...boolTools(p));
    if (p.source != null) d.push(p.source);
    for (const k of ['piece', 'other', 'joint', 'target']) if (p[k] != null) d.push(p[k]);
    if (o.type === 'PartDesign::Body') d.push(...p.features);
    return d;
  }

  topoOrder() {
    const out = [];
    const state = new Map();
    const visit = (o) => {
      if (!o) return;
      const s = state.get(o.id);
      if (s === 2) return;
      if (s === 1) throw new Error('Dépendance circulaire');
      state.set(o.id, 1);
      // Les fonctions d'un corps sont calculées par le corps lui-même.
      if (o.type !== 'PartDesign::Body') for (const d of this.deps(o)) { const od = this.get(d); if (od && !this.bodyOf(d)) visit(od); else if (od?.type === 'Sketcher::Sketch') visit(od); }
      else for (const f of o.props.features) { const of = this.get(f); if (of?.type === 'Sketcher::Sketch') visit(of); }
      state.set(o.id, 2);
      out.push(o);
    };
    for (const o of this.objects) if (!this.bodyOf(o.id) || o.type === 'Sketcher::Sketch') visit(o);
    return out;
  }

  // Booléen entre solides, surfaces ouvertes (épaissies pour le calcul) ou esquisses 2D coplanaires.
  buildBoolean(o, entry) {
    const p = o.props;
    const tools = boolTools(p).filter((t) => t !== p.base && !this.off?.has(t));
    if (p.base != null && this.off?.has(p.base)) throw new Error('La base est désactivée dans l\'historique');
    if (p.base == null || !tools.length) throw new Error('Choisir la base et au moins un outil');
    const ids = [p.base, ...tools];
    const is2D = (id) => { const x = this.get(id); return is2DType(x?.type) || (x?.type === 'Part::Boolean' && this.cache.get(id)?.profile); };
    const flat = ids.filter(is2D);
    if (flat.length) {
      if (flat.length !== ids.length) throw new Error('Impossible de combiner une esquisse (2D) avec un volume : extrudez-la d\'abord, ou combinez seulement des esquisses entre elles');
      const prof = ids.map((id) => this.sketchProfile(id));
      const M0 = prof[0].matrix, inv = M0.clone().invert();
      const local = prof.map((pr, k) => {
        if (k === 0) return pr.loops;
        const T = inv.clone().multiply(pr.matrix).elements;
        if (Math.abs(T[2]) > 1e-6 || Math.abs(T[6]) > 1e-6 || Math.abs(T[14]) > 1e-4) throw new Error(`« ${pr.sketch.name} » n'est pas dans le même plan que « ${prof[0].sketch.name} »`);
        return pr.loops.map((l) => l.map(([x, y]) => [T[0] * x + T[4] * y + T[12], T[1] * x + T[5] * y + T[13]]));
      });
      const r = G.profileBoolean(p.op, local[0], local.slice(1));
      if (!r.loops.length || r.area < 1e-9) throw new Error('Résultat vide');
      entry.profile = { loops: r.loops, matrix: placementMatrix(p.placement).multiply(M0) };
      entry.area = r.area;
      return;
    }
    const t = p.shellThickness > 0 ? p.shellThickness : 1;
    const surfaces = [];
    const solidOf = (id) => {
      const e = this.cache.get(id);
      if (!e) throw new Error('Référence absente');
      if (e.error) throw new Error(`« ${this.get(id)?.name} » est en erreur`);
      if (e.shape) return e.shape;
      if (!e.mesh) throw new Error(`« ${this.get(id)?.name} » n'a pas de forme`);
      surfaces.push(this.get(id)?.name);
      const P = stripProps(e.mesh.pos, e.mesh.numProp);
      const th = thickenMesh(P, e.mesh.tri, t);
      let r = G.fromMesh(th.pos, th.idx);
      if (!r.shape) r = G.shellFromSoup(P, e.mesh.tri, t);
      if (!r.shape) throw new Error(`« ${this.get(id)?.name} » : ${r.error}`);
      return G.track(r.shape);
    };
    const base = solidOf(p.base);
    const others = tools.map(solidOf);
    if (p.op === 'cut') entry.shape = G.difference(base, G.unionAll(others));
    else if (p.op === 'common') { let r = base; for (const x of others) r = G.intersection(r, x); entry.shape = r; }
    else if (p.op === 'xor') { let r = base; for (const x of others) r = G.symDifference(r, x); entry.shape = r; }
    else entry.shape = G.unionAll([base, ...others]);
    if (p.placement) entry.shape = G.transform(entry.shape, placementMatrix(p.placement).elements);
    if (surfaces.length) entry.note = `Surface(s) ouverte(s) traitée(s) avec ${t} mm d'épaisseur : ${surfaces.join(', ')}`;
  }

  // Maillage affichable d'un résultat (solide ou maillage ouvert).
  entryMesh(id) {
    const e = this.cache.get(id);
    if (!e) return null;
    if (e.mesh) return e.mesh;
    if (e.shape) return G.meshOf(e.shape);
    return null;
  }

  shapeOf(id, allowMesh = false) {
    const e = this.cache.get(id);
    if (!e) throw new Error('Référence absente');
    if (e.error) throw new Error(`« ${this.get(id)?.name} » est en erreur`);
    if (e.mesh) { if (allowMesh) return null; throw new Error(`« ${this.get(id)?.name} » est un maillage non fermé : il ne peut pas servir aux opérations booléennes`); }
    if (!e.shape) throw new Error(`« ${this.get(id)?.name} » n'a pas de solide`);
    return e.shape;
  }

  // Opération d'usinage : la source est une forme 2D (repère de son plan) ou un solide (repère global, Z depuis le dessus).
  // Géométrie d'une opération d'usinage : contours 2D (repère de la source), trous, emprise ; aussi pour l'envoi
  // du projet complet à CNC Studio.
  camSource(p) {
    if (p.source == null) throw new Error('Choisir la géométrie à usiner (esquisse, dessin, forme 2D ou solide)');
    const s = this.get(p.source);
    if (!s) throw new Error('Source absente');
    const e = this.cache.get(p.source);
    if (e?.error) throw new Error(`« ${s.name} » en erreur`);
    if (is2DType(s.type) || e?.profile) {
      const pr = this.sketchProfile(p.source);
      return { src: { loops: pr.loops, holes: holesOf(pr.loops) }, matrix: this.bodyMatrix(p.source).multiply(pr.matrix), top: p.top, solid: null, nom: s.name };
    }
    const shape = this.shapeOf(p.source);
    const bb = shape.boundingBox();
    const proj = shape.project();
    const loops = proj.toPolygons().map((l) => l.map((q) => [q[0], q[1]]));
    proj.delete();
    const near = G.slice(shape, bb.max[2] - Math.max(0.01, (bb.max[2] - bb.min[2]) * 1e-3)).map((l) => l.map((q) => [q[0], q[1]]));
    const src = { loops, holes: holesOf(near), bounds: { min: [bb.min[0], bb.min[1]], max: [bb.max[0], bb.max[1]] } };
    return { src, matrix: new Matrix4(), top: bb.max[2] + (p.top || 0), solid: { height: bb.max[2] - bb.min[2], min: [bb.min[0], bb.min[1]], max: [bb.max[0], bb.max[1]] }, nom: s.name };
  }

  buildCam(o, entry) {
    const p = { ...CAM_DEFAULTS, ...o.props };
    const { src, matrix, top, solid } = this.camSource(p);
    if (solid) entry.solidHeight = solid.height;
    const r = camPath({ ...p, top }, src);
    entry.path = r.moves;
    entry.stats = r.stats;
    entry.matrix = matrix;
    entry.holes = src.holes.length;
  }

  sketchProfile(id) {
    const s = this.get(id);
    const e2 = this.cache.get(id);
    const polySegs = (loops) => loops.map((l) => l.map((a, i) => ({ t: 'line', a, b: l[(i + 1) % l.length] })));
    if (s && (s.type === 'Part::Boolean' || s.type === 'Draft::Drawing') && e2?.profile) return { loops: e2.profile.loops, segLoops: polySegs(e2.profile.loops), matrix: e2.profile.matrix, sketch: s };
    if (s && s.type === 'Draft::Drawing') throw new Error(`${s.name} : ${e2?.error || 'aucun contour fermé (calques de géométrie en trait continu)'}`);
    if (s && s.type === 'Part::Boolean') throw new Error(`« ${s.name} » n'est pas une forme 2D${e2?.error ? ' : ' + e2.error : ''}`);
    if (!s || s.type !== 'Sketcher::Sketch') throw new Error('Esquisse manquante');
    const { loops, segLoops, error } = sketchLoops(s.props);
    if (error) throw new Error(`${s.name} : ${error}`);
    if (!loops.length) throw new Error(`${s.name} : aucun contour fermé`);
    return { loops, segLoops, matrix: sketchMatrix(s.props.support), sketch: s };
  }

  build(o, entry) {
    const p = o.props;
    const place = (m) => G.transform(m, placementMatrix(p.placement).elements);
    switch (o.type) {
      case 'Part::Box': entry.shape = place(G.box(p.length, p.width, p.height)); break;
      case 'Part::Cylinder': entry.shape = place(G.cylinder(p.radius, p.height)); break;
      case 'Part::Sphere': entry.shape = place(G.sphere(p.radius)); break;
      case 'Part::Cone': entry.shape = place(G.cone(p.radius1, p.radius2, p.height)); break;
      case 'Part::Torus': entry.shape = place(G.torus(p.radius1, p.radius2)); break;
      case 'Part::Boolean': this.buildBoolean(o, entry); break;
      case 'Part::Mirror': {
        const n = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[p.plane] || [1, 0, 0];
        entry.shape = place(G.mirror(this.shapeOf(p.source), n));
        break;
      }
      case 'Part::Extrusion': entry.shape = place(this.extrudeTool(p.sketch, p.length, p.symmetric ? 'symmetric' : 'length', p.reversed)); break;
      case 'Part::Revolution': entry.shape = place(this.revolveTool(p.sketch, p.axis, p.angle, false)); break;
      case 'Sketcher::Sketch': {
        const r = solve(p);
        entry.dof = r.dof; entry.solved = r.ok;
        if (!r.ok) entry.error = 'Contraintes en conflit ou impossibles';
        break;
      }
      case 'PartDesign::Body': this.buildBody(o, entry); if (entry.shape && p.placement) entry.shape = place(entry.shape); break;
      case 'Mesh::Import': this.buildMesh(o, entry); break;
      case 'App::Group': break;
      case 'Draft::Drawing': {
        const dd = p.data || {};
        const sc = dd.dim?.scale || 1;
        const r = profileLoops(dd.entities || [], dd.layers || []);
        entry.count = (dd.entities || []).length;
        entry.openChains = r.open;
        if (r.loops.length) entry.profile = { loops: r.loops.map((l) => l.map(([x, y]) => [x / sc, y / sc])), matrix: sketchMatrix(p.support) };
        break;
      }
      case 'CAM::Op': this.buildCam(o, entry); break;
      case 'Sheet::Metal': {
        const pr = this.sketchProfile(p.sketch);
        const r = buildSheet(pr, p);
        entry.shape = place(r.shape);
        entry.flat = r.flat;
        entry.edges = r.edges;
        break;
      }
      case 'Part::Tenon': {
        if (p.piece == null || p.other == null || p.piece === p.other) throw new Error('Choisir la pièce à tenon et la pièce à mortaise');
        const r = tenonMortise(this.shapeOf(p.piece), this.shapeOf(p.other), this.entryMesh(p.piece), this.entryMesh(p.other), p);
        entry.shape = place(r.tenonPiece);
        entry.mortise = r.mortisePiece;
        entry.dims = r.dims;
        break;
      }
      case 'Part::Mortise': {
        const j = this.cache.get(p.joint);
        if (!j) throw new Error('Tenon associé introuvable');
        if (j.error || !j.mortise) throw new Error(`Tenon « ${this.get(p.joint)?.name} » en erreur`);
        entry.shape = place(j.mortise);
        break;
      }
      case 'Part::Thread': {
        const r = buildThread({ kind: p.kind, d: p.diameter, P: p.pitch, L: p.length, clearance: p.clearance, left: p.left, head: p.head });
        // Phase du filet selon la position le long de l'axe : deux pièces coaxiales s'emboîtent toujours.
        const pm = placementMatrix(p.placement);
        const ax = new Vector3(0, 0, 1).transformDirection(pm);
        const along = new Vector3().setFromMatrixPosition(pm).dot(ax);
        const turn = ((along / p.pitch) % 1) * 2 * Math.PI * (p.left ? -1 : 1);
        let shape = Math.abs(turn) > 1e-9 ? G.transform(r.shape, new Matrix4().makeRotationZ(turn).elements) : r.shape;
        if (p.kind === 'tap' && p.target != null) shape = G.difference(this.shapeOf(p.target), place(shape));
        else shape = place(shape);
        entry.shape = shape;
        entry.info = r.info;
        break;
      }
      default: throw new Error('Type inconnu : ' + o.type);
    }
    if (entry.shape && G.isEmpty(entry.shape)) { entry.shape = null; entry.error = entry.error || 'Résultat vide'; }
    if (o.type === 'Part::Boolean' && !entry.shape && !entry.profile && !entry.error) entry.error = 'Résultat vide';
  }

  meshData(key, weld = 0, thick = 0) {
    const ck = key + '|' + weld + '|' + thick;
    let c = this.meshCache.get(ck);
    if (!c) {
      if (!this.blobs[key]) throw new Error('Données du maillage absentes du document');
      let raw = unpackPart(this.blobs[key]);
      if (weld > 0) raw = weldMesh(raw.pos, raw.idx, weld);
      let r = G.fromMesh(raw.pos, raw.idx);
      if (!r.shape) {
        // Réparation automatique : sommets confondus fusionnés et faces réorientées.
        const w = weldMesh(raw.pos, raw.idx, 0);
        const r2 = G.fromMesh(w.pos, orientMesh(w.idx));
        if (r2.shape) { r = r2; raw = { pos: w.pos, idx: w.idx }; }
      }
      if (!r.shape && thick > 0) {
        const th = thickenMesh(raw.pos, raw.idx, thick);
        const r3 = G.fromMesh(th.pos, th.idx);
        if (r3.shape) { r = r3; raw = th; } else r.error = 'Épaississement impossible (surface trop irrégulière)';
      }
      c = { raw, base: r.shape || null, error: r.error || null };
      this.meshCache.set(ck, c);
    }
    return c;
  }

  buildMesh(o, entry) {
    const p = o.props;
    const s0 = p.scale > 0 ? p.scale : 1;
    const c = this.meshData(p.blob, p.weld > 0 ? p.weld / s0 : 0, p.thickness > 0 ? p.thickness / s0 : 0);
    const pre = new Matrix4();
    if (p.up === 'Y') pre.makeRotationX(Math.PI / 2);
    const s = p.scale > 0 ? p.scale : 1;
    pre.premultiply(new Matrix4().makeScale(s, s, s));
    if (p.origin === 'center' || p.origin === 'floor') {
      const e = pre.elements, P = c.raw.pos;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2];
        const w = [e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z];
        for (let k = 0; k < 3; k++) { if (w[k] < mn[k]) mn[k] = w[k]; if (w[k] > mx[k]) mx[k] = w[k]; }
      }
      const t = [-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, p.origin === 'floor' ? -mn[2] : -(mn[2] + mx[2]) / 2];
      pre.premultiply(new Matrix4().makeTranslation(...t));
    }
    const M = placementMatrix(p.placement).multiply(pre);
    entry.triangles = c.raw.idx.length / 3;
    if (c.base) {
      let m = G.transform(c.base, M.elements);
      if (p.simplify > 0) m = G.simplify(m, p.simplify);
      entry.shape = m;
      return;
    }
    // Maillage ouvert : affichage et export seulement.
    const P = c.raw.pos, out = new Float32Array(P.length), e = M.elements;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    entry.mesh = { pos: out, numProp: 3, tri: c.raw.idx };
    entry.warning = c.error + ' : déplacement, étirement, union et export possibles ; pour soustraire, donnez-lui une épaisseur dans les propriétés.';
  }

  extrudeTool(sketchId, length, mode, reversed, length2 = 0) {
    const { loops, matrix } = this.sketchProfile(sketchId);
    let m, z0;
    if (mode === 'symmetric') { m = G.extrude(loops, length); z0 = -length / 2; }
    else if (mode === 'two') { m = G.extrude(loops, length + length2); z0 = reversed ? -length : -length2; }
    else { m = G.extrude(loops, length); z0 = reversed ? -length : 0; }
    const t = new Matrix4().makeTranslation(0, 0, z0);
    return G.transform(m, matrix.clone().multiply(t).elements);
  }

  revolveTool(sketchId, axis, angle, reversed) {
    const { loops, matrix } = this.sketchProfile(sketchId);
    // Pour l'axe H on fait tourner le profil de -90° (l'axe H devient l'axe Y).
    const src = axis === 'H' ? loops.map((l) => l.map(([x, y]) => [y, -x])) : loops;
    const { shape, mirrored } = G.revolve(src, angle);
    // Repère Manifold (X, Y, Z=axe) -> repère du profil (X, axe, -Y).
    const back = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
    const M = matrix.clone();
    if (axis === 'H') M.multiply(new Matrix4().makeRotationZ(Math.PI / 2));
    if (mirrored) M.multiply(new Matrix4().makeScale(-1, 1, 1));
    M.multiply(back);
    if (reversed) M.multiply(new Matrix4().makeScale(1, 1, -1));
    let out = G.transform(shape, M.elements);
    return out;
  }

  primitiveTool(p) {
    const mk = { box: () => G.box(p.a, p.b || p.a, p.c || p.a), cylinder: () => G.cylinder(p.a, p.b || p.a), sphere: () => G.sphere(p.a),
      cone: () => G.cone(p.a, p.b, p.c || 10), torus: () => G.torus(p.a, p.b || 1) }[p.shape];
    if (!mk) throw new Error('Forme inconnue');
    return G.transform(mk(), placementMatrix(p.placement).elements);
  }

  // ---------- Congés, chanfreins, coques ----------
  edgeOp(f, cur, ox) {
    const p = f.props;
    const kind = f.type === 'PartDesign::Fillet' ? 'fillet' : f.type === 'PartDesign::Chamfer' ? 'chamfer' : 'shell';
    if (kind !== 'shell' && !(p.edges || []).length) throw new Error('Choisir les arêtes (clic sur les arêtes de la pièce)');
    if (kind === 'shell' && !(p.faces || []).length) throw new Error('Choisir la ou les faces à ouvrir');
    if (ox?.on && ox.shape) {
      try {
        ox.key += '|' + f.type + JSON.stringify(p);
        const c = this.occEdge(f, ox, true);
        const w = weldMesh(c.mesh.pos, c.mesh.idx, 1e-5);
        const r = G.fromMesh(w.pos, w.idx);
        if (!r.shape) throw new Error(r.error || 'maillage du moteur exact invalide');
        let out = G.track(r.shape);
        if (ox.threads.length) out = G.difference(out, G.unionAll(ox.threads));
        this.cache.get(f.id).exact = true;
        return out;
      } catch (e) {
        ox.on = false; ox.err = e.message;
        this.cache.get(f.id).note = `Moteur exact : ${e.message} — calcul maillé utilisé`;
      }
    } else if (ox && !ox.on && ox.err) this.cache.get(f.id).note = `Moteur exact interrompu plus haut (${ox.err}) : calcul maillé`;
    if (kind === 'shell') return shellMesh(cur, p.faces, Math.abs(p.thickness));
    return filletMesh(cur, p.edges, kind === 'fillet' ? p.radius : p.size, kind);
  }

  // Congé, chanfrein ou coque dans le moteur exact (résultat mis en cache avec son maillage).
  occEdge(f, ox, withMesh) {
    const p = f.props;
    let c = this.occCache.get(ox.key);
    if (!c) {
      const o = this.occ;
      const shape = f.type === 'PartDesign::Fillet' ? o.fillet(ox.shape, p.edges, p.radius) : f.type === 'PartDesign::Chamfer' ? o.chamfer(ox.shape, p.edges, p.size) : o.shell(ox.shape, p.faces, Math.abs(p.thickness));
      c = { shape };
      this.occPut(ox.key, c);
    }
    if (withMesh && !c.mesh) {
      const b = c.shape.boundingBox.bounds;
      c.mesh = this.occ.mesh(c.shape, Math.max(0.005, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) * 4e-4));
    }
    ox.shape = c.shape;
    return c;
  }

  // Forme exacte d'un objet affiché, pour l'export STEP (corps et primitives ; pas les maillages).
  occShapeOf(id) {
    const o = this.get(id), O = this.occ;
    if (!O) throw new Error('moteur exact indisponible');
    const pl = (sh) => (o.props.placement ? O.transform(sh, placementMatrix(o.props.placement).elements) : sh);
    const prim = { 'Part::Box': ['box', 'length', 'width', 'height'], 'Part::Cylinder': ['cylinder', 'radius', 'height'], 'Part::Sphere': ['sphere', 'radius'], 'Part::Cone': ['cone', 'radius1', 'radius2', 'height'], 'Part::Torus': ['torus', 'radius1', 'radius2'] }[o?.type];
    if (prim) return pl(O.primitive(prim[0], ...prim.slice(1).map((k) => o.props[k])));
    if (o?.type !== 'PartDesign::Body') throw new Error(`« ${o?.name} » n'est pas exportable en STEP (seuls les corps et les primitives le sont)`);
    const ox = { on: true, shape: null, tools: new Map(), threads: [], key: 'x' };
    const sh = this.cache.get(id)?.shape;
    const bb = sh ? sh.boundingBox() : { min: [0, 0, 0], max: [100, 100, 100] };
    const diag = Math.hypot(...bb.max.map((v, i) => v - bb.min[i])) * 2 + Math.hypot(...bb.max) + Math.hypot(...bb.min) + 10;
    for (const fid of o.props.features) {
      const f = this.get(fid);
      if (!f || f.type === 'Sketcher::Sketch' || this.off?.has(fid)) continue;
      if (EDGE_OPS.has(f.type)) { ox.key += '|' + f.type + JSON.stringify(f.props); this.occEdge(f, ox, false); }
      else { this.cache.set(fid, this.cache.get(fid) || {}); this.occStep(f, ox, () => diag); }
      if (!ox.on) throw new Error(`${f.name} : ${ox.err}`);
      if (fid === o.props.tip) break;
    }
    if (!ox.shape) throw new Error(`« ${o.name} » est vide`);
    return pl(ox.shape);
  }

  occPut(key, val) {
    if (!this.occCache) this.occCache = new Map();
    this.occCache.set(key, val);
    if (this.occCache.size > 120) {
      const k = this.occCache.keys().next().value;
      const v = this.occCache.get(k);
      this.occCache.delete(k);
      if (![...this.occCache.values()].some((x) => x.shape === v.shape)) this.occ?.free(v.shape);
      if (v.tool && ![...this.occCache.values()].some((x) => x.tool === v.tool)) this.occ?.free(v.tool);
    }
  }

  // Même fonction dans le moteur exact (outil + état du corps), mise en cache selon ses entrées.
  occStep(f, ox, bbDiag) {
    const p = f.props;
    try {
      const sk = p.sketch != null ? this.get(p.sketch) : null;
      ox.key += '|' + f.type + JSON.stringify(p) + (sk ? JSON.stringify(sk.props) : '') + (f.type.includes('Pattern') || f.type === 'PartDesign::Mirrored' ? '' : '');
      if (p.mode === 'through' || p.extent === 'through') ox.key += '@' + bbDiag().toFixed(3);
      let c = this.occCache?.get(ox.key);
      if (!c) {
        const o = this.occ;
        let tool, additive = ADDITIVE.has(f.type), common = false;
        const M = () => this.sketchProfile(p.sketch);
        switch (f.type) {
          case 'PartDesign::Pad': case 'PartDesign::Pocket': {
            const pr = M();
            const prof = o.profile(pr.segLoops, pr.loops);
            let len = p.length, z0 = 0;
            if (f.type === 'PartDesign::Pad') {
              if (p.mode === 'through') { len = bbDiag(); z0 = -len / 2; }
              else if (p.mode === 'symmetric') z0 = -len / 2;
              else if (p.mode === 'two') { len = p.length + p.length2; z0 = p.reversed ? -p.length : -p.length2; }
              else z0 = p.reversed ? -len : 0;
              common = p.op === 'common'; additive = !common;
            } else {
              if (p.mode === 'through') len = bbDiag();
              if (p.mode === 'symmetric') z0 = -len / 2; else z0 = !p.reversed ? -len : 0;
              additive = false;
            }
            tool = o.extrude(prof, pr.matrix.elements, z0, len);
            o.free(prof);
            break;
          }
          case 'PartDesign::Revolution': case 'PartDesign::Groove': {
            const pr = M();
            const prof = o.profile(pr.segLoops, pr.loops);
            tool = o.revolve(prof, pr.matrix.elements, p.axis, p.angle, p.reversed);
            o.free(prof);
            additive = f.type === 'PartDesign::Revolution';
            break;
          }
          case 'PartDesign::Hole': {
            const { centers, matrix } = this.holeCenters(p.sketch);
            const tapped = p.tap === 'tapped';
            const th = METRIC[p.size];
            const d = tapped ? (th ? th.d - 1.0825 * th.p : p.diameter * 0.85) : p.diameter;
            const depth = p.extent === 'through' ? bbDiag() : p.depth;
            const r = d / 2;
            let half = [[0, -depth], [r, -depth], [r, 0.5], [0, 0.5]];
            if (p.head === 'counterbore' && p.cbDiameter > d && p.cbDepth > 0) half = [[0, -depth], [r, -depth], [r, -p.cbDepth], [p.cbDiameter / 2, -p.cbDepth], [p.cbDiameter / 2, 0.5], [0, 0.5]];
            if (p.head === 'countersink' && p.csDiameter > d) {
              const a = Math.min(170, Math.max(10, p.csAngle || 90)) * DEG / 2;
              const h = (p.csDiameter - d) / 2 / Math.tan(a);
              half = [[0, -depth], [r, -depth], [r, -h], [p.csDiameter / 2, 0], [p.csDiameter / 2, 0.5], [0, 0.5]];
            }
            let t = o.holeTool(half, centers);
            if (p.reversed) { const t2 = o.transform(t, new Matrix4().makeRotationX(Math.PI).elements); o.free(t); t = t2; }
            tool = o.transform(t, matrix.elements);
            o.free(t);
            additive = false;
            break;
          }
          case 'PartDesign::Additive': case 'PartDesign::Subtractive': {
            const dims = { box: [p.a, p.b || p.a, p.c || p.a], cylinder: [p.a, p.b || p.a], sphere: [p.a], cone: [p.a, p.b, p.c || 10], torus: [p.a, p.b || 1] }[p.shape];
            const t = o.primitive(p.shape, ...dims);
            tool = o.transform(t, placementMatrix(p.placement).elements);
            o.free(t);
            break;
          }
          case 'PartDesign::Mirrored': case 'PartDesign::LinearPattern': case 'PartDesign::PolarPattern': {
            const src = ox.tools.get(p.feature);
            if (!src) throw new Error('fonction source non reproduite');
            additive = src.additive;
            const copies = [];
            if (f.type === 'PartDesign::Mirrored') copies.push(o.mirror(src.tool, { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[p.plane]));
            else if (f.type === 'PartDesign::LinearPattern') {
              const n = Math.max(2, Math.round(p.count));
              const dv = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[p.dir];
              const st = (p.reversed ? -1 : 1) * p.length / (n - 1);
              for (let i = 1; i < n; i++) copies.push(o.translate(src.tool, dv.map((v) => v * st * i)));
            } else {
              const n = Math.max(2, Math.round(p.count));
              const full = Math.abs(Math.abs(p.angle) - 360) < 1e-9;
              const step = p.angle / (full ? n : n - 1);
              const ax = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[p.axis];
              for (let i = 1; i < n; i++) copies.push(o.rotate(src.tool, step * i, ax));
            }
            tool = copies.reduce((a, b) => { const u = o.union(a, b); o.free(a); o.free(b); return u; });
            break;
          }
          default: throw new Error('fonction non reprise par le moteur exact');
        }
        let shape;
        if (!ox.shape) { if (!additive) throw new Error('pas de solide de départ'); shape = o.clone(tool); }
        else shape = common ? o.common(ox.shape, tool) : additive ? o.union(ox.shape, tool) : o.cut(ox.shape, tool);
        c = { shape, tool, additive };
        this.occPut(ox.key, c);
      }
      ox.shape = c.shape;
      ox.tools.set(f.id, { tool: c.tool, additive: c.additive });
      // Filets (moteur maillé seulement) : perçage taraudé et ses copies, soustraits après chaque passage exact.
      ox.threaded = ox.threaded || new Set();
      if ((f.type === 'PartDesign::Hole' && p.tap === 'tapped') || (p.feature != null && ox.threaded.has(p.feature))) {
        ox.threaded.add(f.id);
        const mt = this.cache.get(f.id).tool;
        if (mt && !ox.threads.includes(mt)) ox.threads.push(mt);
      }
    } catch (e) {
      ox.on = false;
      ox.err = e.message;
    }
  }

  // Positions d'un perçage : points isolés et centres des cercles de l'esquisse (repère de l'esquisse).
  holeCenters(sketchId) {
    const s = this.get(sketchId);
    if (!s || s.type !== 'Sketcher::Sketch') throw new Error('Choisir l\'esquisse des positions (points ou cercles)');
    const pm = new Map(s.props.points.map((q) => [q.id, q]));
    const out = [];
    for (const g of s.props.geo) {
      const q = g.type === 'point' ? pm.get(g.p) : g.type === 'circle' ? pm.get(g.c) : null;
      if (q && !out.some((o) => Math.hypot(o[0] - q.x, o[1] - q.y) < 1e-6)) out.push([q.x, q.y]);
    }
    if (!out.length) throw new Error(`${s.name} : aucun point ni cercle où percer`);
    return { centers: out, matrix: sketchMatrix(s.props.support) };
  }

  holeTool(p, diag) {
    const { centers, matrix } = this.holeCenters(p.sketch);
    const d = p.tap === 'tapped' ? (METRIC[p.size]?.d || p.diameter) : p.diameter;
    if (!(d > 0)) throw new Error('Diamètre invalide');
    const depth = p.extent === 'through' ? diag : p.depth;
    if (!(depth > 0)) throw new Error('Profondeur invalide');
    const T = (m, x, y, z) => G.transform(m, new Matrix4().makeTranslation(x, y, z).elements);
    const flip = new Matrix4().makeRotationX(Math.PI).elements;
    const parts = [];
    let base;
    if (p.tap === 'tapped') {
      const th = METRIC[p.size] || { d, p: 1 };
      base = G.transform(buildThread({ kind: 'tap', d: th.d, P: th.p, L: depth, clearance: p.clearance || 0, left: !!p.left }).shape, flip);
    } else base = T(G.cylinder(d / 2, depth + 0.5), 0, 0, -depth);
    parts.push(base);
    if (p.head === 'counterbore' && p.cbDiameter > d && p.cbDepth > 0) parts.push(T(G.cylinder(p.cbDiameter / 2, p.cbDepth + 0.5), 0, 0, -p.cbDepth));
    if (p.head === 'countersink' && p.csDiameter > d) {
      const a = Math.min(170, Math.max(10, p.csAngle || 90)) * DEG / 2;
      const h = (p.csDiameter - d) / 2 / Math.tan(a);
      parts.push(T(G.cone(d / 2, p.csDiameter / 2, h), 0, 0, -h), G.cylinder(p.csDiameter / 2, 0.5));
    }
    const one = parts.length > 1 ? G.unionAll(parts) : parts[0];
    let tool = G.unionAll(centers.map(([x, y]) => T(one, x, y, 0)));
    if (p.reversed) tool = G.transform(tool, flip);
    return G.transform(tool, matrix.elements);
  }

  buildBody(body, entry) {
    let cur = null;
    const tip = body.props.tip;
    const bbDiag = () => {
      if (!cur) return 1000;
      const b = G.bbox(cur);
      return Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 2 + Math.hypot(...b.max) + Math.hypot(...b.min) + 10;
    };
    let reachedTip = tip == null;
    let active = 0;
    // Moteur exact (Windows) : le corps est reconstruit en parallèle dans OpenCascade dès qu'il contient un congé,
    // un chanfrein ou une coque ; ces fonctions prennent alors le résultat exact, sinon une méthode maillée.
    const ox = this.occ && body.props.features.some((id) => EDGE_OPS.has(this.get(id)?.type) && !this.off?.has(id)) ? { on: true, shape: null, tools: new Map(), threads: [], key: 'b' } : null;
    for (const fid of body.props.features) {
      const f = this.get(fid);
      if (!f || f.type === 'Sketcher::Sketch') continue;
      const fe = { shape: null, error: null };
      this.cache.set(fid, fe);
      if (reachedTip) { fe.error = null; fe.inactive = true; continue; }
      if (this.off?.has(fid)) { fe.inactive = true; fe.off = true; if (fid === tip) reachedTip = true; continue; }
      active++;
      const p = f.props;
      try {
        if (EDGE_OPS.has(f.type)) {
          if (!cur) throw new Error('Aucun solide à modifier : placer cette fonction après une extrusion');
          cur = this.edgeOp(f, cur, ox);
          if (G.isEmpty(cur)) throw new Error('Le corps devient vide');
          fe.shape = cur; fe.modifier = true;
          if (fid === tip) reachedTip = true;
          continue;
        }
        let tool, additive;
        switch (f.type) {
          case 'PartDesign::Pad':
            tool = p.mode === 'through' ? this.extrudeTool(p.sketch, bbDiag(), 'symmetric', false) : this.extrudeTool(p.sketch, p.length, p.mode, p.reversed, p.length2);
            additive = p.op !== 'common';
            if (p.op === 'common') fe.common = true;
            break;
          case 'PartDesign::Hole': tool = this.holeTool(p, bbDiag()); additive = false; break;
          case 'PartDesign::Pocket': {
            const len = p.mode === 'through' ? bbDiag() : p.length;
            tool = this.extrudeTool(p.sketch, len, p.mode === 'symmetric' ? 'symmetric' : 'length', !p.reversed);
            additive = false; break;
          }
          case 'PartDesign::Revolution': tool = this.revolveTool(p.sketch, p.axis, p.angle, p.reversed); additive = true; break;
          case 'PartDesign::Groove': tool = this.revolveTool(p.sketch, p.axis, p.angle, p.reversed); additive = false; break;
          case 'PartDesign::Additive': tool = this.primitiveTool(p); additive = true; break;
          case 'PartDesign::Subtractive': tool = this.primitiveTool(p); additive = false; break;
          case 'PartDesign::Mirrored': case 'PartDesign::LinearPattern': case 'PartDesign::PolarPattern': {
            const src = this.cache.get(p.feature);
            if (!src || !src.tool) throw new Error('Choisir une fonction à reproduire (située avant)');
            additive = src.additive;
            const copies = [];
            if (f.type === 'PartDesign::Mirrored') {
              const n = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[p.plane];
              copies.push(G.mirror(src.tool, n));
            } else if (f.type === 'PartDesign::LinearPattern') {
              const n = Math.max(2, Math.round(p.count));
              const d = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[p.dir];
              const s = (p.reversed ? -1 : 1) * p.length / (n - 1);
              for (let i = 1; i < n; i++) copies.push(G.transform(src.tool, new Matrix4().makeTranslation(d[0] * s * i, d[1] * s * i, d[2] * s * i).elements));
            } else {
              const n = Math.max(2, Math.round(p.count));
              const full = Math.abs(Math.abs(p.angle) - 360) < 1e-9;
              const step = (p.angle * DEG) / (full ? n : n - 1);
              const ax = { X: new Vector3(1, 0, 0), Y: new Vector3(0, 1, 0), Z: new Vector3(0, 0, 1) }[p.axis];
              for (let i = 1; i < n; i++) copies.push(G.transform(src.tool, new Matrix4().makeRotationAxis(ax, step * i).elements));
            }
            tool = G.unionAll(copies);
            break;
          }
          default: throw new Error('Fonction inconnue');
        }
        fe.tool = tool; fe.additive = additive;
        if (ox?.on) this.occStep(f, ox, bbDiag);
        if (fe.common) {
          if (!cur) throw new Error('Aucun solide à intersecter : commencer par une fonction additive');
          cur = G.intersection(cur, tool);
        } else if (additive) cur = cur ? G.union(cur, tool) : tool;
        else {
          if (!cur) throw new Error('Aucun solide à enlever : commencer par une fonction additive');
          cur = G.difference(cur, tool);
        }
        if (G.isEmpty(cur)) throw new Error('Le corps devient vide');
        fe.shape = cur;
      } catch (e) {
        fe.error = e.message || String(e);
      }
      if (fid === tip) reachedTip = true;
    }
    entry.shape = cur;
    if (!cur && active) entry.error = 'Corps sans solide';
    if (!cur && !active) entry.empty = true;
  }

  // Découpe un objet affiché en pièces séparées (composantes connexes). Renvoie les nouveaux objets.
  decompose(id) {
    const o = this.get(id);
    const e = this.cache.get(id);
    if (!o || !e || (!e.shape && !e.mesh)) throw new Error('Rien à décomposer');
    let pieces;
    if (e.shape) {
      const list = e.shape.decompose();
      pieces = list.map((m) => { const me = G.meshOf(m); m.delete(); return { pos: stripProps(me.pos, me.numProp), idx: me.tri }; });
    } else pieces = splitComponents(e.mesh.pos, e.mesh.tri);
    if (pieces.length < 2) return [];
    pieces.sort((a, b) => b.idx.length - a.idx.length);
    const created = [];
    pieces.forEach((pc, k) => {
      // Coordonnées relatives au centre de la pièce : la poignée de manipulation y sera placée.
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pc.pos.length; i += 3) for (let j = 0; j < 3; j++) { mn[j] = Math.min(mn[j], pc.pos[i + j]); mx[j] = Math.max(mx[j], pc.pos[i + j]); }
      const c = mn.map((v, j) => +((v + mx[j]) / 2).toFixed(4));
      const rel = new Float32Array(pc.pos.length);
      for (let i = 0; i < pc.pos.length; i += 3) for (let j = 0; j < 3; j++) rel[i + j] = pc.pos[i + j] - c[j];
      const { key, b64 } = packPart({ pos: rel, idx: pc.idx });
      this.addBlob(key, b64);
      const n = this.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', weld: 0, simplify: 0, placement: { pos: c, rot: [0, 0, 0], scale: [1, 1, 1] }, color: o.props.color }, `${o.name}_${String(k + 1).padStart(2, '0')}`);
      this.joinGroupOf(id, n.id);
      created.push(n);
    });
    if (o.type === 'Mesh::Import' && !this.objects.some((x) => x.id !== id && this.deps(x).includes(id))) this.remove(id);
    else o.visible = false;
    return created;
  }

  // Copie d'un objet simple (primitive ou maillage).
  duplicate(id) {
    const o = this.get(id);
    if (!o || !(o.type.startsWith('Part::') && o.props.placement) && o.type !== 'Mesh::Import') throw new Error('Seuls les primitives et les maillages se dupliquent');
    const props = JSON.parse(JSON.stringify(o.props));
    const c = this.add(o.type, props, o.name);
    this.joinGroupOf(id, c.id);
    return c;
  }

  // Solides à afficher : [{id, shape}]
  displayShapes() {
    const out = [];
    for (const o of this.objects) {
      if (!o.visible || o.type === 'Sketcher::Sketch' || this.off?.has(o.id)) continue;
      if (this.consumed(o.id)) continue;
      const e = this.cache.get(o.id);
      if (e && (e.shape || e.mesh)) out.push({ id: o.id, shape: e.shape, mesh: e.mesh, name: o.name });
    }
    return out;
  }
}

function stripProps(pos, np) {
  if (np === 3) return pos;
  const n = pos.length / np, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { out[i * 3] = pos[i * np]; out[i * 3 + 1] = pos[i * np + 1]; out[i * 3 + 2] = pos[i * np + 2]; }
  return out;
}
