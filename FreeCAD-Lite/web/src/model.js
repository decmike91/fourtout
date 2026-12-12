// Document paramétrique : objets, recalcul, annuler/rétablir.
import { Matrix4, Vector3, Euler } from 'three';
import * as G from './geom.js';
import { sketchLoops } from './profile.js';
import { solve } from './solver.js';
import { unpackPart } from './meshio.js';

const DEG = Math.PI / 180;

export const LABELS = {
  'Part::Box': 'Cube', 'Part::Cylinder': 'Cylindre', 'Part::Sphere': 'Sphère', 'Part::Cone': 'Cône', 'Part::Torus': 'Tore',
  'Part::Boolean': 'Booléen', 'Part::Extrusion': 'Extrusion', 'Part::Revolution': 'Révolution', 'Part::Mirror': 'Symétrie',
  'Sketcher::Sketch': 'Esquisse', 'PartDesign::Body': 'Corps', 'PartDesign::Pad': 'Protrusion', 'PartDesign::Pocket': 'Cavité',
  'PartDesign::Revolution': 'Révolution', 'PartDesign::Groove': 'Rainure', 'PartDesign::Additive': 'Primitive additive',
  'PartDesign::Subtractive': 'Primitive soustractive', 'PartDesign::Mirrored': 'Symétrie', 'PartDesign::LinearPattern': 'Répétition linéaire',
  'PartDesign::PolarPattern': 'Répétition circulaire', 'Mesh::Import': 'Maillage importé',
};

export const BOOL_NAMES = { fuse: 'Union', cut: 'Soustraction', common: 'Intersection' };

export function newDocument() {
  return { version: 1, name: 'Sans nom', nextId: 1, objects: [], activeBody: null };
}

export function defaultPlacement() { return { pos: [0, 0, 0], rot: [0, 0, 0] }; }

export function placementMatrix(pl) {
  const m = new Matrix4();
  if (!pl) return m;
  m.makeRotationFromEuler(new Euler(pl.rot[0] * DEG, pl.rot[1] * DEG, pl.rot[2] * DEG, 'ZYX'));
  m.setPosition(pl.pos[0], pl.pos[1], pl.pos[2]);
  return m;
}

// Repère d'une esquisse : colonnes = axe x, axe y, normale, origine.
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
    { k: 'op', label: 'Opération', type: 'select', options: [['fuse', 'Union'], ['cut', 'Soustraction'], ['common', 'Intersection']], def: 'fuse' },
    { k: 'base', label: 'Base', type: 'shape' }, { k: 'tool', label: 'Outil', type: 'shape' },
  ],
  'Part::Extrusion': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, L('length', 'Longueur', 10), { k: 'symmetric', label: 'Symétrique', type: 'bool', def: false }, { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'Part::Revolution': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360)],
  'Part::Mirror': [{ k: 'source', label: 'Objet', type: 'shape' }, { k: 'plane', label: 'Plan', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ']], def: 'YZ' }],
  'Sketcher::Sketch': [
    { k: 'support.mode', label: 'Plan', type: 'select', options: [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ'], ['face', 'Face (figée)']], def: 'XY' },
    { k: 'support.offset', label: 'Décalage', type: 'num', unit: 'mm', def: 0, min: -1e9 },
    { k: 'support.reversed', label: 'Inverser', type: 'bool', def: false },
  ],
  'PartDesign::Body': [],
  'PartDesign::Pad': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'mode', label: 'Type', type: 'select', options: [['length', 'Dimension'], ['symmetric', 'Symétrique au plan'], ['two', 'Deux dimensions']], def: 'length' }, L('length', 'Longueur', 10), L('length2', 'Longueur 2', 0, 0), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Pocket': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'mode', label: 'Type', type: 'select', options: [['length', 'Dimension'], ['through', 'À travers tout'], ['symmetric', 'Symétrique au plan']], def: 'length' }, L('length', 'Longueur', 5), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Revolution': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Groove': [{ k: 'sketch', label: 'Esquisse', type: 'sketch' }, { k: 'axis', label: 'Axe', type: 'select', options: [['V', 'Axe V de l\'esquisse'], ['H', 'Axe H de l\'esquisse']], def: 'V' }, A('angle', 'Angle', 360), { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::Additive': [{ k: 'shape', label: 'Forme', type: 'select', options: [['box', 'Cube'], ['cylinder', 'Cylindre'], ['sphere', 'Sphère'], ['cone', 'Cône'], ['torus', 'Tore']], def: 'box' }, L('a', 'Dimension 1', 10), L('b', 'Dimension 2', 10, 0), L('c', 'Dimension 3', 10, 0), { k: 'placement', type: 'placement' }],
  'PartDesign::Mirrored': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'plane', label: 'Plan', type: 'select', options: [['YZ', 'YZ'], ['XZ', 'XZ'], ['XY', 'XY']], def: 'YZ' }],
  'PartDesign::LinearPattern': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'dir', label: 'Direction', type: 'select', options: [['X', 'X'], ['Y', 'Y'], ['Z', 'Z']], def: 'X' }, L('length', 'Longueur totale', 30), { k: 'count', label: 'Occurrences', type: 'int', def: 3, min: 2 }, { k: 'reversed', label: 'Inversée', type: 'bool', def: false }],
  'PartDesign::PolarPattern': [{ k: 'feature', label: 'Fonction', type: 'feature' }, { k: 'axis', label: 'Axe', type: 'select', options: [['Z', 'Z'], ['X', 'X'], ['Y', 'Y']], def: 'Z' }, A('angle', 'Angle', 360), { k: 'count', label: 'Occurrences', type: 'int', def: 4, min: 2 }],
};
SCHEMAS['PartDesign::Subtractive'] = SCHEMAS['PartDesign::Additive'];
SCHEMAS['Mesh::Import'] = [
  { k: 'up', label: 'Axe vertical du fichier', type: 'select', options: [['Y', 'Y vers le haut (glTF, Blender…)'], ['Z', 'Z vers le haut (FreeCAD, impression 3D)']], def: 'Y' },
  { k: 'scale', label: 'Échelle', type: 'num', unit: '×', def: 1, min: 1e-6 },
  { k: 'origin', label: 'Origine', type: 'select', options: [['file', 'Celle du fichier'], ['center', 'Centrée'], ['floor', 'Centrée, posée sur le plan XY']], def: 'file' },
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
    if (f.type === 'placement') p.placement = defaultPlacement();
    else if (f.def !== undefined && !f.k.includes('.')) p[f.k] = f.def;
  }
  return p;
}

export const ADDITIVE = new Set(['PartDesign::Pad', 'PartDesign::Revolution', 'PartDesign::Additive']);
export const SUBTRACTIVE = new Set(['PartDesign::Pocket', 'PartDesign::Groove', 'PartDesign::Subtractive']);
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
  }
  get objects() { return this.data.objects; }
  get(id) { return this.data.objects.find((o) => o.id === id); }
  on(fn) { this.listeners.push(fn); }
  emit(what) { for (const f of this.listeners) f(what); }

  snapshot() { return JSON.stringify(this.data, (k, v) => (k.startsWith('_') ? undefined : v)); }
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
    // Les objets consommés redeviennent visibles.
    for (const k of kids) { const c = this.get(k); if (c) c.visible = true; }
  }

  bodyOf(id) { return this.objects.find((b) => b.type === 'PartDesign::Body' && b.props.features.includes(id)); }

  // Enfants dans l'arborescence.
  childrenOf(o) {
    const p = o.props;
    switch (o.type) {
      case 'PartDesign::Body': return p.features.filter((f) => !this.objects.some((x) => p.features.includes(x.id) && x.props.sketch === f));
      case 'Part::Boolean': return [p.base, p.tool].filter((x) => x != null);
      case 'Part::Mirror': return p.source != null ? [p.source] : [];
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
      if (o.id === id) continue;
      if (o.type === 'PartDesign::Body' && o.props.features.includes(id)) return true;
      if (this.childrenOf(o).includes(id) && this.get(id)?.type !== 'Sketcher::Sketch') return true;
    }
    return false;
  }

  // ---------- Recalcul ----------
  recompute() {
    const old = G.beginRecompute();
    this.cache = new Map();
    const order = this.topoOrder();
    for (const o of order) {
      const entry = { shape: null, error: null };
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
    if (p.tool != null) d.push(p.tool);
    if (p.source != null) d.push(p.source);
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

  shapeOf(id) {
    const e = this.cache.get(id);
    if (!e) throw new Error('Référence absente');
    if (e.error) throw new Error(`« ${this.get(id)?.name} » est en erreur`);
    if (e.mesh) throw new Error(`« ${this.get(id)?.name} » est un maillage non fermé : il ne peut pas servir aux opérations booléennes`);
    if (!e.shape) throw new Error(`« ${this.get(id)?.name} » n'a pas de solide`);
    return e.shape;
  }

  sketchProfile(id) {
    const s = this.get(id);
    if (!s || s.type !== 'Sketcher::Sketch') throw new Error('Esquisse manquante');
    const { loops, error } = sketchLoops(s.props);
    if (error) throw new Error(`${s.name} : ${error}`);
    if (!loops.length) throw new Error(`${s.name} : aucun contour fermé`);
    return { loops, matrix: sketchMatrix(s.props.support), sketch: s };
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
      case 'Part::Boolean': {
        if (p.base == null || p.tool == null) throw new Error('Choisir la base et l\'outil');
        const a = this.shapeOf(p.base), b = this.shapeOf(p.tool);
        entry.shape = p.op === 'cut' ? G.difference(a, b) : p.op === 'common' ? G.intersection(a, b) : G.union(a, b);
        break;
      }
      case 'Part::Mirror': {
        const n = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[p.plane] || [1, 0, 0];
        entry.shape = G.mirror(this.shapeOf(p.source), n);
        break;
      }
      case 'Part::Extrusion': entry.shape = this.extrudeTool(p.sketch, p.length, p.symmetric ? 'symmetric' : 'length', p.reversed); break;
      case 'Part::Revolution': entry.shape = this.revolveTool(p.sketch, p.axis, p.angle, false); break;
      case 'Sketcher::Sketch': {
        const r = solve(p);
        entry.dof = r.dof; entry.solved = r.ok;
        if (!r.ok) entry.error = 'Contraintes en conflit ou impossibles';
        break;
      }
      case 'PartDesign::Body': this.buildBody(o, entry); break;
      case 'Mesh::Import': this.buildMesh(o, entry); break;
      default: throw new Error('Type inconnu : ' + o.type);
    }
    if (entry.shape && G.isEmpty(entry.shape)) { entry.shape = null; entry.error = entry.error || 'Résultat vide'; }
  }

  meshData(key) {
    let c = this.meshCache.get(key);
    if (!c) {
      if (!this.blobs[key]) throw new Error('Données du maillage absentes du document');
      const raw = unpackPart(this.blobs[key]);
      const r = G.fromMesh(raw.pos, raw.idx);
      c = { raw, base: r.shape || null, error: r.error || null };
      this.meshCache.set(key, c);
    }
    return c;
  }

  buildMesh(o, entry) {
    const p = o.props;
    const c = this.meshData(p.blob);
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
    entry.warning = c.error + ' : affichage, déplacement et export possibles, mais pas les opérations booléennes.';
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

  buildBody(body, entry) {
    let cur = null;
    const tip = body.props.tip;
    const bbDiag = () => {
      if (!cur) return 1000;
      const b = G.bbox(cur);
      return Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 2 + Math.hypot(...b.max) + Math.hypot(...b.min) + 10;
    };
    let reachedTip = tip == null;
    for (const fid of body.props.features) {
      const f = this.get(fid);
      if (!f || f.type === 'Sketcher::Sketch') continue;
      const fe = { shape: null, error: null };
      this.cache.set(fid, fe);
      if (reachedTip) { fe.error = null; fe.inactive = true; continue; }
      const p = f.props;
      try {
        let tool, additive;
        switch (f.type) {
          case 'PartDesign::Pad': tool = this.extrudeTool(p.sketch, p.length, p.mode, p.reversed, p.length2); additive = true; break;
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
        if (additive) cur = cur ? G.union(cur, tool) : tool;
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
    if (!cur && body.props.features.some((f) => this.get(f) && this.get(f).type !== 'Sketcher::Sketch')) entry.error = 'Corps sans solide';
  }

  // Solides à afficher : [{id, shape}]
  displayShapes() {
    const out = [];
    for (const o of this.objects) {
      if (!o.visible || o.type === 'Sketcher::Sketch') continue;
      if (this.consumed(o.id)) continue;
      const e = this.cache.get(o.id);
      if (e && (e.shape || e.mesh)) out.push({ id: o.id, shape: e.shape, mesh: e.mesh, name: o.name });
    }
    return out;
  }
}
