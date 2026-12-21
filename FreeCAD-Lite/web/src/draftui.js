// Éditeur de l'atelier Dessin : dessin industriel 2D à la manière d'AutoCAD (ligne de commande, accrochages, calques).
import * as D from './draft.js';
import { icon } from './icons.js';

const CANCEL = Symbol('annulé');
const DEG = Math.PI / 180;
const { add, sub, mul, dist, lerp, angOf, polar, norm, dot } = D;
const fmt = (v, d = 3) => D.fmtNum(v, d);
const clone = (o) => JSON.parse(JSON.stringify(o));

const SNAP_NAMES = { end: 'Extrémité', mid: 'Milieu', center: 'Centre', quad: 'Quadrant', int: 'Intersection', perp: 'Perpendiculaire', node: 'Nœud', insert: 'Insertion', near: 'Proche', grid: 'Grille' };

// Commandes : nom français, alias AutoCAD (anglais) et alias courts.
const ALIASES = {
  LIGNE: ['L', 'LINE', 'LI'], POLYLIGNE: ['PL', 'PLINE', 'POLY'], RECTANGLE: ['REC', 'RECTANG', 'RECT'], CERCLE: ['C', 'CIRCLE', 'CE'], ARC: ['A'],
  POLYGONE: ['POL', 'POLYGON'], TEXTE: ['T', 'TX', 'DT', 'TEXT', 'MTEXT'], POINT: ['PO'], HACHURES: ['H', 'HATCH', 'BH'],
  COTLIN: ['DLI', 'DIMLINEAR', 'COT'], COTALI: ['DAL', 'DIMALIGNED'], COTRAY: ['DRA', 'DIMRADIUS'], COTDIA: ['DDI', 'DIMDIAMETER'],
  DEPLACER: ['M', 'MOVE', 'DEP'], COPIER: ['CO', 'CP', 'COPY'], ROTATION: ['RO', 'ROTATE'], ECHELLE: ['SC', 'SCALE', 'ECH'], MIROIR: ['MI', 'MIRROR'],
  DECALER: ['O', 'OFFSET', 'DEC'], AJUSTER: ['TR', 'TRIM', 'AJ'], PROLONGER: ['EX', 'EXTEND', 'PR'], RACCORD: ['F', 'FILLET', 'RAC'], CHANFREIN: ['CHA', 'CHAMFER'],
  RESEAU: ['AR', 'ARRAY', 'RES'], DECOMPOSER: ['X', 'EXPLODE', 'DECOMP'], JOINDRE: ['J', 'JOIN'], EFFACER: ['E', 'ERASE', 'EFF', 'DEL'],
  PROPRIETES: ['PROPS', 'PROP', 'CH'], CALQUE: ['LA', 'LAYER', 'CAL'], ZOOM: ['Z'], MESURER: ['DI', 'DIST', 'MES'], ANNULER: ['U', 'UNDO'], RETABLIR: ['REDO'],
  DXFOUT: ['EXPORTDXF'], SVGOUT: ['EXPORTSVG'], DXFIN: ['IMPORTDXF'], CARTOUCHE: ['CART', 'TITLE'], FERMER: ['QUIT', 'CLOSE'], AIDE: ['?', 'HELP'],
};
const ALIAS_MAP = new Map();
for (const [k, list] of Object.entries(ALIASES)) { ALIAS_MAP.set(k, k); for (const a of list) ALIAS_MAP.set(a, k); }
// Commandes en anglais complètes et sans accents.
for (const [a, k] of [['DÉPLACER', 'DEPLACER'], ['ÉCHELLE', 'ECHELLE'], ['DÉCALER', 'DECALER'], ['RÉSEAU', 'RESEAU'], ['DÉCOMPOSER', 'DECOMPOSER'], ['PROPRIÉTÉS', 'PROPRIETES'], ['RÉTABLIR', 'RETABLIR']]) ALIAS_MAP.set(a, k);

export class DraftUI {
  constructor(app) {
    this.app = app; // { doc, el, openDialog, closeDialog, toast, showContextMenu, saveFile, pickDXF, onClose, onChange, hand() }
    this.id = null;
    this.sel = new Set();
    this.view = { cx: 0, cy: 0, zoom: 2 };
    this.osnap = true; this.ortho = false; this.grid = true; this.gridSnap = false; this.nearSnap = false;
    this.snapKinds = new Set(['end', 'mid', 'center', 'quad', 'int', 'perp', 'node', 'insert']);
    this.cur = null; // position du curseur (monde)
    this.snap = null;
    this.waiting = null;
    this.cmd = null;
    this.lastCmd = null;
    this.preview = [];
    this.opts = { filletR: 2, chamfer: 2, offset: 5, textH: 3.5, hatch: { pattern: 'lines', spacing: 3, angle: 45 }, polySides: 6 };
    this.build();
  }

  get doc() { return this.app.doc; }
  get obj() { return this.doc.get(this.id); }
  get data() { return this.obj?.props.data; }

  // ---------- Interface ----------
  build() {
    const { el } = this.app;
    const tb = (ic, label, fn, extra = {}) => el('button', { class: 'tool', title: label, onclick: fn, ...extra }, el('span', { class: 'ico', html: icon(ic) }), el('span', { class: 'lab' }, label));
    this.root = el('div', { id: 'draftUI', class: 'draft', hidden: true });
    this.titleEl = el('b', {}, '');
    this.layerSel = el('select', { title: 'Calque courant (et calque de la sélection)', onchange: () => this.setLayer(this.layerSel.value) });
    this.tgl = {};
    const toggle = (k, ic, label, key) => { const b = tb(ic, label + (key ? ` (${key})` : ''), () => this.toggle(k)); b.classList.add('small'); this.tgl[k] = b; return b; };
    const top = el('div', { class: 'draft-top' },
      tb('close', 'Fermer', () => this.close(), { class: 'tool primary' }),
      el('div', { class: 'draft-title' }, el('span', { class: 'ico', html: icon('drawing') }), this.titleEl),
      tb('undo', 'Annuler', () => this.undo()), tb('redo', 'Rétablir', () => this.redo()),
      el('label', { class: 'draft-layer' }, el('span', { class: 'ico', html: icon('layers') }), this.layerSel),
      tb('layers', 'Calques…', () => this.run('CALQUE')),
      toggle('osnap', 'snap', 'Accrochage', 'F3'), toggle('ortho', 'ortho', 'Ortho', 'F8'), toggle('grid', 'grid', 'Grille', 'F7'),
      tb('fit', 'Tout voir', () => this.fit()),
      tb('menu', 'Fichier…', (e) => this.fileMenu(e)));
    const G = (title, items) => el('div', { class: 'draft-group' }, el('span', { class: 'draft-gt' }, title), ...items.map(([ic, label, c]) => tb(ic, label, () => this.run(c))));
    this.tools = el('div', { class: 'draft-tools' },
      tb('select', 'Sélection', () => this.cancel(true)),
      G('Dessiner', [['line', 'Ligne', 'LIGNE'], ['polyline', 'Polyligne', 'POLYLIGNE'], ['rect', 'Rectangle', 'RECTANGLE'], ['circle', 'Cercle', 'CERCLE'], ['arc', 'Arc', 'ARC'], ['polygon', 'Polygone', 'POLYGONE'], ['point', 'Point', 'POINT'], ['hatch', 'Hachures', 'HACHURES']]),
      G('Annoter', [['text', 'Texte', 'TEXTE'], ['dimlin', 'Cote', 'COTLIN'], ['dimali', 'Cote alignée', 'COTALI'], ['radius', 'Rayon', 'COTRAY'], ['diameter', 'Diamètre', 'COTDIA'], ['measure', 'Mesurer', 'MESURER']]),
      G('Modifier', [['move', 'Déplacer', 'DEPLACER'], ['copy', 'Copier', 'COPIER'], ['rotate', 'Rotation', 'ROTATION'], ['scale', 'Échelle', 'ECHELLE'], ['mirror', 'Miroir', 'MIROIR'], ['offset', 'Décaler', 'DECALER'],
        ['trim', 'Ajuster', 'AJUSTER'], ['extend', 'Prolonger', 'PROLONGER'], ['fillet', 'Raccord', 'RACCORD'], ['chamfer', 'Chanfrein', 'CHANFREIN'], ['array', 'Réseau', 'RESEAU'],
        ['decompose', 'Décomposer', 'DECOMPOSER'], ['join', 'Joindre', 'JOINDRE'], ['info', 'Propriétés', 'PROPRIETES'], ['trash', 'Effacer', 'EFFACER']]),
      G('Feuille', [['frame', 'Cartouche', 'CARTOUCHE'], ['dxfin', 'Importer DXF', 'DXFIN'], ['dxfout', 'Exporter DXF', 'DXFOUT']]));
    this.canvas = el('canvas', { class: 'draft-canvas', tabindex: '0' });
    this.status = el('div', { class: 'draft-status' });
    this.hist = el('div', { class: 'draft-hist' });
    this.promptEl = el('span', { class: 'draft-prompt' }, 'Commande :');
    this.kwEl = el('span', { class: 'draft-kw' });
    this.input = el('input', { type: 'text', class: 'draft-input', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'commande, x,y, @dx,dy, @d<a…' });
    this.input.addEventListener('keydown', (e) => this.onInputKey(e));
    const cmdline = el('div', { class: 'draft-cmd' }, this.hist,
      el('div', { class: 'draft-line' }, this.promptEl, this.kwEl, this.input,
        el('button', { class: 'btn small', title: 'Valider (Entrée)', onclick: () => this.submit(this.input.value) }, '↵'),
        el('button', { class: 'btn small', title: 'Annuler la commande (Échap)', onclick: () => this.cancel(true) }, 'Échap')));
    this.root.append(top, this.tools, el('div', { class: 'draft-main' }, this.canvas, this.status), cmdline);
    document.body.append(this.root);
    this.ctx = this.canvas.getContext('2d');
    this.installInput();
    window.addEventListener('resize', () => { if (this.id != null) this.resize(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (this.id != null) this.resize(); }).observe(this.canvas.parentElement);
  }

  open(id) {
    const o = this.doc.get(id);
    if (!o || o.type !== 'Draft::Drawing') return;
    this.id = id;
    this.sel.clear();
    this.preview = [];
    this.migrate();
    this.root.hidden = false;
    document.body.classList.add('drafting');
    this.titleEl.textContent = o.name;
    this.refreshLayers();
    this.updateToggles();
    this.resize();
    if (!this.data.entities.length) { this.view = { cx: 100, cy: 70, zoom: 2 }; this.fitRect({ min: [0, 0], max: [210, 148] }); } else this.fit();
    this.log(`Dessin « ${o.name} » : ${this.data.entities.length} élément(s). Tapez une commande (L, C, REC, M, TR…) ou choisissez un outil.`);
    this.prompt('Commande :');
    if (matchMedia('(pointer: fine)').matches) this.input.focus();
  }

  migrate() {
    const d = this.data;
    const def = D.newDrawingData();
    for (const k of Object.keys(def)) if (d[k] === undefined) d[k] = def[k];
    for (const l of def.layers) if (!d.layers.some((x) => x.name === l.name)) d.layers.push(l);
    d.dim = { ...def.dim, ...d.dim };
    let id = d.nextId || 1;
    for (const e of d.entities) { if (e.id == null) e.id = id++; if (!e.layer) e.layer = '0'; }
    d.nextId = Math.max(id, ...d.entities.map((e) => e.id + 1), 1);
  }

  close() {
    if (this.id == null) return;
    this.cancel(false);
    this.root.hidden = true;
    document.body.classList.remove('drafting');
    const id = this.id;
    this.id = null;
    this.app.onClose(id);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (this.W && Math.abs(r.width - this.W) < 0.5 && Math.abs(r.height - this.H) < 0.5 && this.canvas.width) { this.render(); return; }
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.dpr = dpr; this.W = r.width; this.H = r.height;
    this.render();
  }

  refreshLayers() {
    const { el } = this.app;
    this.layerSel.innerHTML = '';
    for (const l of this.data.layers) this.layerSel.append(el('option', { value: l.name }, (l.visible === false ? '◌ ' : '● ') + l.name));
    if (!this.data.layers.some((l) => l.name === this.data.current)) this.data.current = this.data.layers[0]?.name || '0';
    this.layerSel.value = this.data.current;
    this.layerSel.style.color = this.layerOf(this.data.current)?.color || '';
  }

  updateToggles() {
    for (const [k, b] of Object.entries(this.tgl)) b.classList.toggle('on', !!this[k]);
  }

  toggle(k) {
    this[k] = !this[k];
    this.updateToggles();
    this.log(`${{ osnap: 'Accrochage aux objets', ortho: 'Mode orthogonal', grid: 'Grille' }[k]} : ${this[k] ? 'activé' : 'désactivé'}`);
    this.render();
  }

  log(msg) {
    const { el } = this.app;
    this.hist.append(el('div', {}, msg));
    while (this.hist.childElementCount > 60) this.hist.firstChild.remove();
    this.hist.scrollTop = this.hist.scrollHeight;
  }

  prompt(text, keywords = []) {
    const { el } = this.app;
    this.promptEl.textContent = text;
    this.kwEl.innerHTML = '';
    for (const k of keywords) this.kwEl.append(el('button', { class: 'kw', onclick: () => this.submit(k.key) }, k.label));
  }

  // ---------- Coordonnées ----------
  toScreen(p) { return [(p[0] - this.view.cx) * this.view.zoom + this.W / 2, this.H / 2 - (p[1] - this.view.cy) * this.view.zoom]; }
  toWorld(sx, sy) { return [(sx - this.W / 2) / this.view.zoom + this.view.cx, (this.H / 2 - sy) / this.view.zoom + this.view.cy]; }
  evPos(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  fit() {
    const bb = D.bbox(this.visibleEntities());
    if (!bb) { this.fitRect({ min: [0, 0], max: [210, 148] }); return; }
    this.fitRect(bb);
  }

  fitRect(bb) {
    const w = Math.max(1e-6, bb.max[0] - bb.min[0]), h = Math.max(1e-6, bb.max[1] - bb.min[1]);
    this.view.cx = (bb.min[0] + bb.max[0]) / 2; this.view.cy = (bb.min[1] + bb.max[1]) / 2;
    this.view.zoom = Math.max(1e-4, Math.min((this.W || 400) / (w * 1.1), (this.H || 300) / (h * 1.1)));
    this.render();
  }

  zoomAt(sx, sy, k) {
    const before = this.toWorld(sx, sy);
    this.view.zoom = Math.max(1e-5, Math.min(1e5, this.view.zoom * k));
    const after = this.toWorld(sx, sy);
    this.view.cx += before[0] - after[0]; this.view.cy += before[1] - after[1];
    this.render();
  }

  // ---------- Données ----------
  layerOf(name) { return this.data.layers.find((l) => l.name === name); }
  visibleEntities() { return this.data.entities.filter((e) => this.layerOf(e.layer)?.visible !== false); }
  editable(e) { const l = this.layerOf(e.layer); return l?.visible !== false && !l?.locked; }
  selected() { return this.data.entities.filter((e) => this.sel.has(e.id)); }

  commit(label, fn) {
    this.doc.checkpoint();
    fn(this.data);
    this.app.onChange?.();
    this.render();
  }

  addEntities(list, { select = false } = {}) {
    const d = this.data;
    const out = [];
    for (const e0 of list) {
      const e = { ...e0, id: d.nextId++ };
      if (!e.layer) e.layer = d.current;
      d.entities.push(e);
      out.push(e);
    }
    if (select) { this.sel = new Set(out.map((e) => e.id)); }
    return out;
  }

  setLayer(name) {
    const sel = this.selected();
    this.data.current = name;
    if (sel.length) {
      this.commit('calque', () => { for (const e of sel) e.layer = name; });
      this.log(`${sel.length} élément(s) placés sur le calque « ${name} ».`);
    }
    this.refreshLayers();
    this.render();
  }

  undo() { this.cancel(false); if (this.doc.undo()) this.afterHistory(); }
  redo() { this.cancel(false); if (this.doc.redo()) this.afterHistory(); }
  afterHistory() {
    if (!this.obj) { this.close(); return; }
    this.migrate();
    this.sel = new Set([...this.sel].filter((id) => this.data.entities.some((e) => e.id === id)));
    this.refreshLayers();
    this.app.onChange?.(true);
    this.render();
  }

  // ---------- Accrochages ----------
  pickTol() { return (this.coarse ? 22 : 12) / this.view.zoom; }

  computeSnap(p) {
    const tol = this.pickTol();
    const base = this.waiting?.opts?.base;
    if (this.osnap) {
      const near = this.visibleEntities().filter((e) => e.type !== 'hatch' && D.entityDist(e, p) < tol * 3);
      let best = null, bd = tol;
      const consider = (q, kind) => { if (!this.snapKinds.has(kind) && kind !== 'near') return; const d = dist(q, p); if (d < bd) { bd = d; best = { p: q, kind }; } };
      for (const e of near) for (const s of D.snapPoints(e)) consider(s.p, s.kind);
      if (!best || best.kind === 'mid') {
        const geo = near.filter((e) => ['line', 'arc', 'circle', 'poly'].includes(e.type)).slice(0, 24);
        for (let i = 0; i < geo.length; i++) for (let j = i + 1; j < geo.length; j++) for (const x of D.intersectEntities(geo[i], geo[j])) consider(x, 'int');
      }
      if (!best && base) for (const e of near) { const f = D.perpendicularFoot(e, base, p); if (f) consider(f, 'perp'); }
      if (!best && this.nearSnap) for (const e of near) { const f = D.nearestOn(e, p); if (f) consider(f, 'near'); }
      if (best) return best;
    }
    if (this.gridSnap) { const g = this.gridStep(); return { p: [Math.round(p[0] / g) * g, Math.round(p[1] / g) * g], kind: 'grid' }; }
    return null;
  }

  gridStep() {
    let g = Math.pow(10, Math.ceil(Math.log10(12 / this.view.zoom)));
    if (g * this.view.zoom > 60) g /= 2;
    return g;
  }

  // Point effectif sous le curseur : accrochage, puis mode orthogonal depuis le point de base.
  effective(p) {
    const base = this.waiting?.opts?.base;
    const s = this.computeSnap(p);
    this.snap = s;
    if (s) return s.p;
    if (this.ortho && base) { const d = sub(p, base); return Math.abs(d[0]) >= Math.abs(d[1]) ? [p[0], base[1]] : [base[0], p[1]]; }
    return p;
  }

  // ---------- Saisie ----------
  installInput() {
    const c = this.canvas;
    const pts = new Map();
    let gesture = null, longT = 0;
    this.coarse = matchMedia('(pointer: coarse)').matches;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = this.evPos(e); this.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    const primaryBtn = () => (this.app.hand() === 'left' ? 2 : 0);
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const s = this.evPos(e);
      pts.set(e.pointerId, s);
      this.coarse = e.pointerType !== 'mouse';
      clearTimeout(longT);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        gesture = { kind: 'pinch', d: dist(a, b), m: lerp(a, b, 0.5), view: { ...this.view } };
        return;
      }
      if (e.pointerType === 'mouse') {
        // bouton secondaire : clic = menu, glisser = cadre de sélection (réglage « Déplacer la vue » : ancien comportement)
        if (e.button === 2 - primaryBtn() && this.app.boxSel?.() !== false && (!this.waiting || this.waiting.kind === 'select')) { gesture = { kind: 'rbox', start: s, last: s, moved: false }; return; }
        if (e.button === 1 || e.button === 2 - primaryBtn()) { gesture = { kind: 'mpan', start: s, last: s, ctx: e.button !== 1, moved: false }; return; }
        if (e.button !== primaryBtn()) return;
        const w = this.toWorld(...s);
        if (!this.waiting && this.tryGrip(w)) { gesture = null; return; }
        gesture = { kind: 'press', start: s, last: s, moved: false, mouse: true };
        return;
      }
      // Toucher : appui pour viser, relâcher pour valider ; glisser sans commande = déplacer la vue.
      gesture = { kind: 'press', start: s, last: s, moved: false, mouse: false };
      this.cur = this.effective(this.toWorld(...s));
      this.render();
      longT = setTimeout(() => { if (gesture && !gesture.moved && gesture.kind === 'press') { gesture = null; this.contextMenu(e.clientX, e.clientY); } }, 600);
    });
    c.addEventListener('pointermove', (e) => {
      const s = this.evPos(e);
      if (pts.has(e.pointerId)) pts.set(e.pointerId, s);
      if (gesture?.kind === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const k = dist(a, b) / (gesture.d || 1);
        this.view = { ...gesture.view };
        this.zoomAt(gesture.m[0], gesture.m[1], k);
        const m = lerp(a, b, 0.5);
        this.view.cx -= (m[0] - gesture.m[0]) / this.view.zoom; this.view.cy += (m[1] - gesture.m[1]) / this.view.zoom;
        this.render();
        return;
      }
      if (gesture?.kind === 'rbox') {
        if (dist(s, gesture.start) > 5) gesture.moved = true;
        this.box = gesture.moved ? [gesture.start, s] : null;
        gesture.last = s; this.render(); return;
      }
      if (gesture?.kind === 'mpan') {
        if (dist(s, gesture.start) > 4) gesture.moved = true;
        this.view.cx -= (s[0] - gesture.last[0]) / this.view.zoom; this.view.cy += (s[1] - gesture.last[1]) / this.view.zoom;
        gesture.last = s; this.render(); return;
      }
      if (gesture?.kind === 'press') {
        if (dist(s, gesture.start) > (gesture.mouse ? 5 : 10)) { gesture.moved = true; clearTimeout(longT); }
        if (!gesture.mouse && !this.waiting && gesture.moved) {
          this.view.cx -= (s[0] - gesture.last[0]) / this.view.zoom; this.view.cy += (s[1] - gesture.last[1]) / this.view.zoom;
          gesture.last = s; this.render(); return;
        }
        if (gesture.mouse && gesture.moved && (!this.waiting || this.waiting.kind === 'select')) { this.box = [gesture.start, s]; }
        gesture.last = s;
      }
      if (e.pointerType === 'mouse' || gesture) {
        this.mouse = s;
        this.cur = this.effective(this.toWorld(...s));
        this.updateStatus();
        this.render();
      }
    });
    const end = (e) => {
      clearTimeout(longT);
      const s = this.evPos(e);
      pts.delete(e.pointerId);
      const g = gesture;
      if (g?.kind === 'pinch') { if (pts.size === 0) gesture = null; return; }
      gesture = null;
      if (!g || e.type === 'pointercancel') { this.box = null; return; }
      if (g.kind === 'mpan') { if (g.ctx && !g.moved) this.contextMenu(e.clientX, e.clientY); return; }
      if (g.kind === 'rbox') {
        const b = this.box; this.box = null;
        if (!g.moved || !b) { this.render(); this.contextMenu(e.clientX, e.clientY); return; }
        if (!(e.shiftKey || e.ctrlKey || e.metaKey) && !this.waiting) this.sel.clear();
        this.boxSelect(this.toWorld(...b[0]), this.toWorld(...b[1]), b[1][0] < b[0][0]);
        return;
      }
      if (g.kind !== 'press') return;
      if (this.box) { const b = this.box; this.box = null; this.boxSelect(this.toWorld(...b[0]), this.toWorld(...b[1]), b[1][0] < b[0][0]); return; }
      if (!g.mouse && g.moved && !this.waiting) return;
      const w = this.toWorld(...s);
      this.click(this.effective(w), w, e);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => { if (!gesture) { this.mouse = null; this.render(); } });
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  onKey(e) {
    if (this.id == null || this.root.hidden) return;
    if (document.querySelector('.dialog-back:not([hidden])') || document.querySelector('#dialog:not([hidden])')) return;
    const inInput = e.target === this.input;
    if (e.key === 'Escape') { e.preventDefault(); this.cancel(true); return; }
    if (e.key === 'F3') { e.preventDefault(); this.toggle('osnap'); return; }
    if (e.key === 'F8') { e.preventDefault(); this.toggle('ortho'); return; }
    if (e.key === 'F7') { e.preventDefault(); this.toggle('grid'); return; }
    if (e.key === 'F9') { e.preventDefault(); this.gridSnap = !this.gridSnap; this.log('Accrochage à la grille : ' + (this.gridSnap ? 'activé' : 'désactivé')); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); this.redo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput) { e.preventDefault(); this.sel = new Set(this.visibleEntities().map((x) => x.id)); this.render(); return; }
    if (inInput) return;
    if (e.key === 'Delete' && !this.waiting) { e.preventDefault(); this.run('EFFACER'); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.submit(''); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { this.input.focus(); }
  }

  onInputKey(e) {
    if (e.key === 'Enter' || (e.key === ' ' && !(this.waiting?.kind === 'text'))) { e.preventDefault(); this.submit(this.input.value); return; }
    if (e.key === 'Escape') { e.preventDefault(); this.cancel(true); return; }
    if (e.key === 'ArrowUp' && this.lastInputs?.length) { e.preventDefault(); this.input.value = this.lastInputs[this.lastInputs.length - 1]; }
  }

  submit(text) {
    const t = String(text ?? '').trim();
    this.input.value = '';
    if (t) { this.lastInputs = (this.lastInputs || []).concat(t).slice(-20); }
    const w = this.waiting;
    if (!w) {
      if (!t) { if (this.lastCmd) this.run(this.lastCmd); return; }
      const k = ALIAS_MAP.get(t.toUpperCase());
      if (k) this.run(k); else this.log(`Commande inconnue : « ${t} ». Tapez AIDE pour la liste.`);
      return;
    }
    this.log(`${this.promptEl.textContent} ${t}`);
    if (!t) { w.resolve({ enter: true }); return; }
    const kw = (w.opts.keywords || []).find((k) => k.key.toUpperCase() === t.toUpperCase() || k.label.toUpperCase() === t.toUpperCase() || (k.alias || []).includes(t.toUpperCase()));
    if (kw) { w.resolve({ kw: kw.key }); return; }
    if (w.kind === 'text') { w.resolve({ text: t }); return; }
    if (w.kind === 'number' || (w.kind === 'point' && w.opts.number)) {
      const v = parseFloat(t);
      if (/^-?\d*\.?\d+$/.test(t) && Number.isFinite(v)) {
        // Saisie directe : distance dans la direction du curseur depuis le point de base.
        if (w.kind === 'point' && w.opts.base && w.opts.directDistance !== false && !w.opts.numberOnly) {
          const dir = this.cur ? norm(sub(this.cur, w.opts.base)) : [1, 0];
          w.resolve({ p: add(w.opts.base, mul(dir[0] || dir[1] ? dir : [1, 0], v)), typed: true });
        } else w.resolve({ num: v });
        return;
      }
    }
    if (w.kind === 'point') {
      const p = this.parsePoint(t, w.opts.base);
      if (p) { w.resolve({ p, typed: true }); return; }
    }
    this.log('Saisie non reconnue.');
  }

  // x,y — @dx,dy — @d<a — d<a (polaire absolu) ; séparateur décimal point ou virgule avec « ; ».
  parsePoint(t, base) {
    let s = t.replace(/\s+/g, '');
    const rel = s.startsWith('@');
    if (rel) s = s.slice(1);
    const num = (x) => parseFloat(x.replace(',', '.'));
    let m = /^(-?[\d.,]+)<(-?[\d.,]+)$/.exec(s);
    if (m) { const d = num(m[1]), a = num(m[2]) * DEG; const o = rel ? base || [0, 0] : [0, 0]; return [o[0] + d * Math.cos(a), o[1] + d * Math.sin(a)]; }
    m = /^(-?[\d.]+)[,;](-?[\d.]+)$/.exec(s) || /^(-?[\d,]+);(-?[\d,]+)$/.exec(s);
    if (m) { const x = num(m[1]), y = num(m[2]); if (rel) { const o = base || [0, 0]; return [o[0] + x, o[1] + y]; } return [x, y]; }
    return null;
  }

  wait(kind, prompt, opts = {}) {
    this.prompt(prompt, opts.keywords || []);
    return new Promise((resolve, reject) => {
      this.waiting = { kind, opts, resolve: (v) => { this.waiting = null; resolve(v); }, reject: (e) => { this.waiting = null; reject(e); } };
      this.render();
    });
  }
  getPoint(prompt, opts = {}) { return this.wait('point', prompt, { number: true, ...opts }); }
  getNumber(prompt, opts = {}) { return this.wait('number', prompt, opts); }
  getText(prompt, opts = {}) { return this.wait('text', prompt, opts); }
  getEntity(prompt, opts = {}) { return this.wait('entity', prompt, opts); }

  async getSelection(prompt = 'Choisissez les objets puis Entrée') {
    if (this.sel.size) return this.selected().filter((e) => this.editable(e));
    for (;;) {
      const r = await this.wait('select', `${prompt} (${this.sel.size} choisi(s)) :`);
      if (r.enter) break;
    }
    const s = this.selected().filter((e) => this.editable(e));
    if (!s.length) throw CANCEL;
    return s;
  }

  click(p, raw, e) {
    const w = this.waiting;
    if (w?.kind === 'point') { this.log(`${this.promptEl.textContent} ${fmt(p[0])}, ${fmt(p[1])}${this.snap ? ' (' + SNAP_NAMES[this.snap.kind] + ')' : ''}`); w.resolve({ p }); return; }
    const hit = this.hitTest(raw, w?.kind === 'entity' ? w.opts.filter : null);
    if (w?.kind === 'entity') { if (hit && (!w.opts.filter || w.opts.filter(hit))) w.resolve({ e: hit, p: raw }); else this.log('Aucun objet valable à cet endroit.'); return; }
    if (w?.kind === 'select' || !w) {
      const additive = e?.shiftKey || e?.ctrlKey || w?.kind === 'select' || this.coarse;
      if (hit) {
        if (this.sel.has(hit.id) && (additive || e?.shiftKey)) this.sel.delete(hit.id);
        else { if (!additive) this.sel.clear(); this.sel.add(hit.id); }
      } else if (!additive) this.sel.clear();
      if (w?.kind === 'select') this.prompt(this.promptEl.textContent.replace(/\(\d+ choisi\(s\)\)/, `(${this.sel.size} choisi(s))`));
      this.updateStatus();
      this.render();
    }
  }

  hitTest(p, filter = null) {
    const tol = this.pickTol();
    let best = null, bd = tol, hatch = null;
    for (const e of this.visibleEntities()) {
      if (filter && !filter(e)) continue;
      const d = D.entityDist(e, p);
      if (e.type === 'hatch') { if (d === 0) hatch = e; continue; }
      if (d < bd) { bd = d; best = e; }
    }
    return best || hatch;
  }

  boxSelect(a, b, crossing) {
    const mn = [Math.min(a[0], b[0]), Math.min(a[1], b[1])], mx = [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    const inside = (p) => p[0] >= mn[0] && p[0] <= mx[0] && p[1] >= mn[1] && p[1] <= mx[1];
    const segHits = (p, q) => {
      if (inside(p) || inside(q)) return true;
      const edges = [[mn, [mx[0], mn[1]]], [[mx[0], mn[1]], mx], [mx, [mn[0], mx[1]]], [[mn[0], mx[1]], mn]];
      return edges.some(([u, v]) => D.intersectPrims({ t: 'L', a: p, b: q }, { t: 'L', a: u, b: v }).length);
    };
    let n = 0;
    for (const e of this.visibleEntities()) {
      const bb = D.bbox([e]);
      if (!bb) continue;
      let ok;
      if (!crossing) ok = inside(bb.min) && inside(bb.max);
      else {
        const pls = D.tessellate(e);
        ok = pls.length ? pls.some((pl) => pl.some((pt, i) => i > 0 && segHits(pl[i - 1], pt))) : !(bb.max[0] < mn[0] || bb.min[0] > mx[0] || bb.max[1] < mn[1] || bb.min[1] > mx[1]);
      }
      if (ok) { this.sel.add(e.id); n++; }
    }
    if (this.waiting?.kind === 'select') this.prompt(this.promptEl.textContent.replace(/\(\d+ choisi\(s\)\)/, `(${this.sel.size} choisi(s))`));
    this.updateStatus();
    this.render();
    return n;
  }

  // Poignées : un clic sur une poignée d'un objet sélectionné étire ce point.
  gripsOf(e) {
    const G = [];
    const P = (p, set) => G.push({ p, set });
    switch (e.type) {
      case 'line': P(e.a, (x, q) => { x.a = q; }); P(e.b, (x, q) => { x.b = q; }); P(lerp(e.a, e.b, 0.5), (x, q) => { const d = sub(q, lerp(x.a, x.b, 0.5)); x.a = add(x.a, d); x.b = add(x.b, d); }); break;
      case 'circle': P(e.c, (x, q) => { x.c = q; }); for (let k = 0; k < 4; k++) P(polar(e.c, e.r, (k * Math.PI) / 2), (x, q) => { x.r = Math.max(1e-6, dist(x.c, q)); }); break;
      case 'arc': P(e.c, (x, q) => { x.c = q; }); P(polar(e.c, e.r, e.a0 * DEG), (x, q) => { x.a0 = angOf(sub(q, x.c)) / DEG; x.r = dist(q, x.c); }); P(polar(e.c, e.r, e.a1 * DEG), (x, q) => { x.a1 = angOf(sub(q, x.c)) / DEG; x.r = dist(q, x.c); }); break;
      case 'poly': e.pts.forEach((pt, i) => P([pt[0], pt[1]], (x, q) => { x.pts[i] = pt.length > 2 ? [q[0], q[1], x.pts[i][2]] : q; })); break;
      case 'text': case 'point': P(e.p, (x, q) => { x.p = q; }); break;
      case 'dim': for (const k of ['a', 'b', 'o', 'c']) if (e[k]) P(e[k], (x, q) => { x[k] = q; }); break;
      default: break;
    }
    return G;
  }

  tryGrip(w) {
    const tol = this.pickTol() * 0.8;
    for (const e of this.selected()) {
      if (!this.editable(e)) continue;
      for (const g of this.gripsOf(e)) if (dist(g.p, w) < tol) { this.runFn('ETIRER', async () => this.stretchGrip(e, g)); return true; }
    }
    return false;
  }

  async stretchGrip(e, g) {
    const r = await this.getPoint('Nouveau point (poignée) :', { base: g.p, preview: (q) => { const c = clone(e); g.set(c, q); return [c]; } });
    if (!r.p) return;
    this.commit('poignée', () => g.set(e, r.p));
  }

  // ---------- Commandes ----------
  cancel(logIt) {
    if (this.waiting) { const w = this.waiting; this.waiting = null; w.reject(CANCEL); if (logIt) this.log('*Annulé*'); }
    else if (logIt && this.sel.size) { this.sel.clear(); }
    this.preview = []; this.box = null;
    this.prompt('Commande :');
    this.render();
  }

  run(name) {
    const fn = this['cmd_' + name];
    if (!fn) { this.log(`Commande inconnue : ${name}`); return; }
    return this.runFn(name, () => fn.call(this));
  }

  async runFn(name, fn) {
    if (this.cmd) this.cancel(false);
    await Promise.resolve();
    const token = {};
    this.cmd = token;
    if (!['ANNULER', 'RETABLIR', 'ZOOM', 'ETIRER'].includes(name)) this.lastCmd = name;
    this.log(`Commande : ${name}`);
    try { await fn(); } catch (e) {
      if (e !== CANCEL) { this.log('Erreur : ' + (e.message || e)); console.warn(e); }
    } finally {
      if (this.cmd === token) { this.cmd = null; this.waiting = null; this.preview = []; this.prompt('Commande :'); this.render(); }
    }
  }

  newEnt(e) { return { layer: this.data.current, ...e }; }

  async cmd_LIGNE() {
    let r = await this.getPoint('Premier point :');
    const first = r.p; let last = first;
    const made = [];
    for (;;) {
      const kws = [made.length ? { key: 'U', label: 'annUler' } : null, made.length >= 2 ? { key: 'C', label: 'Clore' } : null].filter(Boolean);
      r = await this.getPoint('Point suivant ou [Entrée pour finir] :', { base: last, keywords: kws, preview: (q) => [this.newEnt({ type: 'line', a: last, b: q })] });
      if (r.enter) break;
      if (r.kw === 'U') { const e = made.pop(); this.commit('ligne', (d) => { d.entities = d.entities.filter((x) => x.id !== e.id); }); last = e.a; continue; }
      if (r.kw === 'C') { this.commit('ligne', () => this.addEntities([this.newEnt({ type: 'line', a: last, b: first })])); break; }
      if (dist(r.p, last) < 1e-9) continue;
      const a = last;
      this.commit('ligne', () => { made.push(...this.addEntities([this.newEnt({ type: 'line', a, b: r.p })])); });
      last = r.p;
    }
  }

  async cmd_POLYLIGNE() {
    let r = await this.getPoint('Point de départ :');
    const pts = [[...r.p]];
    let arc = false;
    const tangent = () => {
      if (pts.length < 2) return [1, 0];
      const a = pts[pts.length - 2], b = pts[pts.length - 1];
      const bl = a[2] || 0;
      const ch = norm(sub(b, a));
      if (!bl) return ch;
      const th = 4 * Math.atan(bl); // tangente en fin d'arc : corde tournée de θ/2
      return [ch[0] * Math.cos(th / 2) - ch[1] * Math.sin(th / 2), ch[0] * Math.sin(th / 2) + ch[1] * Math.cos(th / 2)];
    };
    const bulgeTo = (q) => {
      const p = pts[pts.length - 1];
      const t = tangent(), c = sub(q, p);
      const half = Math.atan2(t[0] * c[1] - t[1] * c[0], dot(t, c));
      return Math.tan(half / 2);
    };
    const poly = (q, closed = false) => {
      const P = pts.map((x) => [...x]);
      if (q) { if (arc) P[P.length - 1][2] = bulgeTo(q); P.push([q[0], q[1]]); }
      return this.newEnt({ type: 'poly', pts: P, closed });
    };
    for (;;) {
      const kws = [{ key: arc ? 'L' : 'A', label: arc ? 'Ligne' : 'Arc' }, pts.length > 1 ? { key: 'U', label: 'annUler' } : null, pts.length > 2 ? { key: 'C', label: 'Clore' } : null].filter(Boolean);
      r = await this.getPoint(`${arc ? 'Fin de l\'arc' : 'Point suivant'} ou [Entrée pour finir] :`, { base: pts[pts.length - 1], keywords: kws, preview: (q) => [poly(q)] });
      if (r.enter) break;
      if (r.kw === 'A') { arc = true; continue; }
      if (r.kw === 'L') { arc = false; continue; }
      if (r.kw === 'U') { pts.pop(); if (pts.length) pts[pts.length - 1].length = 2; continue; }
      if (r.kw === 'C') { if (arc) pts[pts.length - 1][2] = bulgeTo(pts[0]); const e = this.newEnt({ type: 'poly', pts: pts.map((x) => [...x]), closed: true }); this.commit('polyligne', () => this.addEntities([e])); return; }
      if (dist(r.p, pts[pts.length - 1]) < 1e-9) continue;
      if (arc) pts[pts.length - 1][2] = bulgeTo(r.p);
      pts.push([r.p[0], r.p[1]]);
    }
    if (pts.length >= 2) { const e = this.newEnt({ type: 'poly', pts: pts.map((x) => (x.length > 2 && !x[2] ? [x[0], x[1]] : x)), closed: false }); this.commit('polyligne', () => this.addEntities([e])); }
  }

  async cmd_RECTANGLE() {
    const r1 = await this.getPoint('Premier coin :');
    const a = r1.p;
    const rect = (b) => this.newEnt({ type: 'poly', pts: [a, [b[0], a[1]], b, [a[0], b[1]]], closed: true });
    const r2 = await this.getPoint('Coin opposé (ou @largeur,hauteur) :', { base: a, preview: (b) => [rect(b)], directDistance: false, numberOnly: true });
    if (!r2.p) return;
    this.commit('rectangle', () => this.addEntities([rect(r2.p)]));
  }

  async cmd_CERCLE() {
    let r = await this.getPoint('Centre ou [2P/3P] :', { keywords: [{ key: '2P', label: '2P' }, { key: '3P', label: '3P' }] });
    if (r.kw === '2P') {
      const a = (await this.getPoint('Première extrémité du diamètre :')).p;
      const b = (await this.getPoint('Seconde extrémité :', { base: a, preview: (q) => [this.newEnt({ type: 'circle', c: lerp(a, q, 0.5), r: dist(a, q) / 2 })] })).p;
      this.commit('cercle', () => this.addEntities([this.newEnt({ type: 'circle', c: lerp(a, b, 0.5), r: dist(a, b) / 2 })]));
      return;
    }
    if (r.kw === '3P') {
      const a = (await this.getPoint('Premier point :')).p;
      const b = (await this.getPoint('Deuxième point :', { base: a })).p;
      const c3 = (q) => circ3(a, b, q);
      const c = (await this.getPoint('Troisième point :', { base: b, preview: (q) => { const k = c3(q); return k ? [this.newEnt({ type: 'circle', ...k })] : []; } })).p;
      const k = c3(c);
      if (!k) throw new Error('Points alignés');
      this.commit('cercle', () => this.addEntities([this.newEnt({ type: 'circle', ...k })]));
      return;
    }
    const c = r.p;
    let diam = false;
    for (;;) {
      r = await this.getPoint(diam ? 'Diamètre :' : 'Rayon ou [Diamètre] :', { base: c, numberOnly: true, keywords: diam ? [] : [{ key: 'D', label: 'Diamètre' }], preview: (q) => [this.newEnt({ type: 'circle', c, r: dist(c, q) / (diam ? 2 : 1) })] });
      if (r.kw === 'D') { diam = true; continue; }
      break;
    }
    const rad = r.num !== undefined ? r.num / (diam ? 2 : 1) : dist(c, r.p) / (diam ? 2 : 1);
    if (!(rad > 0)) throw new Error('Rayon nul');
    this.commit('cercle', () => this.addEntities([this.newEnt({ type: 'circle', c, r: rad })]));
  }

  async cmd_ARC() {
    let r = await this.getPoint('Point de départ ou [Centre] :', { keywords: [{ key: 'C', label: 'Centre' }] });
    if (r.kw === 'C') {
      const c = (await this.getPoint('Centre :')).p;
      const s = (await this.getPoint('Point de départ :', { base: c })).p;
      const mk = (q) => this.newEnt({ type: 'arc', c, r: dist(c, s), a0: angOf(sub(s, c)) / DEG, a1: angOf(sub(q, c)) / DEG });
      const e = (await this.getPoint('Point final (sens trigonométrique) :', { base: c, preview: (q) => [mk(q)], directDistance: false })).p;
      this.commit('arc', () => this.addEntities([mk(e)]));
      return;
    }
    const a = r.p;
    const b = (await this.getPoint('Deuxième point :', { base: a })).p;
    const mk = (q) => { const k = circ3(a, b, q); if (!k) return null; const ang = (p) => angOf(sub(p, k.c)); const ccw = D.cross(sub(b, a), sub(q, b)) > 0; return this.newEnt({ type: 'arc', c: k.c, r: k.r, a0: (ccw ? ang(a) : ang(q)) / DEG, a1: (ccw ? ang(q) : ang(a)) / DEG }); };
    const e = (await this.getPoint('Point final :', { base: b, preview: (q) => [mk(q)].filter(Boolean), directDistance: false })).p;
    const arc = mk(e);
    if (!arc) throw new Error('Points alignés');
    this.commit('arc', () => this.addEntities([arc]));
  }

  async cmd_POLYGONE() {
    const rn = await this.getNumber(`Nombre de côtés <${this.opts.polySides}> :`);
    const n = Math.max(3, Math.min(1024, Math.round(rn.num ?? this.opts.polySides)));
    this.opts.polySides = n;
    const c = (await this.getPoint('Centre :')).p;
    let inscribed = true;
    const k = await this.getText('Inscrit dans le cercle ou Circonscrit [I/C] <I> :', { keywords: [{ key: 'I', label: 'Inscrit' }, { key: 'C', label: 'Circonscrit' }] });
    if (k.kw === 'C') inscribed = false;
    const mk = (q) => {
      const R = dist(c, q), a0 = angOf(sub(q, c));
      const rr = inscribed ? R : R / Math.cos(Math.PI / n);
      const off = inscribed ? 0 : Math.PI / n;
      return this.newEnt({ type: 'poly', closed: true, pts: Array.from({ length: n }, (_, i) => polar(c, rr, a0 + off + (i * 2 * Math.PI) / n)) });
    };
    const r = await this.getPoint('Rayon :', { base: c, preview: (q) => [mk(q)], numberOnly: true });
    const q = r.num !== undefined ? add(c, [r.num, 0]) : r.p;
    this.commit('polygone', () => this.addEntities([mk(q)]));
  }

  async cmd_POINT() {
    for (;;) {
      const r = await this.getPoint('Point (Entrée pour finir) :');
      if (r.enter) return;
      this.commit('point', () => this.addEntities([this.newEnt({ type: 'point', p: r.p })]));
    }
  }

  async cmd_TEXTE() {
    const p = (await this.getPoint('Point d\'insertion :')).p;
    const rh = await this.getNumber(`Hauteur <${fmt(this.opts.textH)}> :`);
    if (rh.num > 0) this.opts.textH = rh.num;
    const ra = await this.getPoint('Angle de rotation <0> :', { base: p, numberOnly: true, directDistance: false });
    const rot = ra.num !== undefined ? ra.num : ra.p ? angOf(sub(ra.p, p)) / DEG : 0;
    const rt = await this.getText('Texte :');
    if (!rt.text) return;
    this.commit('texte', () => this.addEntities([this.newEnt({ type: 'text', p, h: this.opts.textH, rot, text: rt.text, layer: this.layerOf('Textes') && this.data.current === 'Contours' ? 'Textes' : this.data.current })]));
  }

  dimLayer() { return this.layerOf('Cotes') ? 'Cotes' : this.data.current; }

  async cmd_COTLIN() { return this.linearDim(false); }
  async cmd_COTALI() { return this.linearDim(true); }

  async linearDim(aligned) {
    let r = await this.getPoint('Origine de la première ligne d\'attache ou [Entrée pour choisir un objet] :');
    let a, b;
    if (r.enter) {
      const s = await this.getEntity('Objet à coter :', { filter: (e) => e.type === 'line' || e.type === 'poly' });
      if (s.e.type === 'line') { a = s.e.a; b = s.e.b; } else { const pr = D.prims(s.e).filter((q) => q.t === 'L').sort((m, n) => D.segDist(s.p, m.a, m.b) - D.segDist(s.p, n.a, n.b))[0]; if (!pr) throw new Error('Segment introuvable'); a = pr.a; b = pr.b; }
    } else {
      a = r.p;
      b = (await this.getPoint('Origine de la seconde ligne d\'attache :', { base: a })).p;
    }
    const kindFor = (o) => {
      if (aligned) return 'aligned';
      const mx = Math.min(a[0], b[0]), Mx = Math.max(a[0], b[0]), my = Math.min(a[1], b[1]), My = Math.max(a[1], b[1]);
      if (o[1] > My || o[1] < my) return o[0] > mx && o[0] < Mx ? 'horizontal' : (Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 'horizontal' : 'vertical');
      if (o[0] > Mx || o[0] < mx) return 'vertical';
      return Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 'horizontal' : 'vertical';
    };
    const mk = (o) => this.newEnt({ type: 'dim', kind: kindFor(o), a, b, o, layer: this.dimLayer() });
    r = await this.getPoint('Position de la ligne de cote ou [Texte] :', { base: b, preview: (o) => [mk(o)], directDistance: false, keywords: [{ key: 'T', label: 'Texte' }] });
    let text = '';
    if (r.kw === 'T') { text = (await this.getText('Texte de cote (<> = valeur mesurée) :')).text || ''; r = await this.getPoint('Position de la ligne de cote :', { base: b, preview: (o) => [{ ...mk(o), text }], directDistance: false }); }
    const e = mk(r.p);
    if (text) { const g = D.dimGeometry({ ...e, text: '' }, this.data.dim); e.text = text.replace('<>', g.text); }
    this.commit('cote', () => this.addEntities([e]));
    this.log(`Cote : ${D.dimGeometry(e, this.data.dim).text}`);
  }

  async cmd_COTRAY() { return this.radialDim('radius'); }
  async cmd_COTDIA() { return this.radialDim('diameter'); }
  async radialDim(kind) {
    const s = await this.getEntity('Cercle ou arc à coter :', { filter: (e) => e.type === 'circle' || e.type === 'arc' });
    const mk = (o) => this.newEnt({ type: 'dim', kind, c: s.e.c, r: s.e.r, o, layer: this.dimLayer() });
    const r = await this.getPoint('Position du texte :', { base: s.e.c, preview: (o) => [mk(o)], directDistance: false });
    this.commit('cote', () => this.addEntities([mk(r.p)]));
  }

  async cmd_MESURER() {
    const a = (await this.getPoint('Premier point :')).p;
    const b = (await this.getPoint('Second point :', { base: a, preview: (q) => [{ type: 'line', a, b: q, layer: this.data.current, temp: true }] })).p;
    const d = sub(b, a);
    this.log(`Distance = ${fmt(dist(a, b))} · angle = ${fmt(angOf(d) / DEG, 2)}° · ΔX = ${fmt(d[0])} · ΔY = ${fmt(d[1])}`);
  }

  async cmd_HACHURES() {
    const o = this.opts.hatch;
    for (;;) {
      const r = await this.getPoint(`Point intérieur à une zone fermée ou [Motif/Espacement/Angle] (${{ lines: 'lignes', cross: 'quadrillé', solid: 'plein' }[o.pattern]}, ${fmt(o.spacing)} mm, ${fmt(o.angle)}°) :`, {
        keywords: [{ key: 'M', label: 'Motif' }, { key: 'E', label: 'Espacement' }, { key: 'A', label: 'Angle' }], number: false,
      });
      if (r.enter) return;
      if (r.kw === 'M') { const k = await this.getText('Motif [Lignes/Quadrillé/Plein] :', { keywords: [{ key: 'L', label: 'Lignes' }, { key: 'Q', label: 'Quadrillé' }, { key: 'P', label: 'Plein' }] }); o.pattern = { L: 'lines', Q: 'cross', P: 'solid' }[k.kw] || o.pattern; continue; }
      if (r.kw === 'E') { const n = await this.getNumber('Espacement (mm) :'); if (n.num > 0) o.spacing = n.num; continue; }
      if (r.kw === 'A') { const n = await this.getNumber('Angle (°) :'); if (Number.isFinite(n.num)) o.angle = n.num; continue; }
      const loops = D.loopsAround(this.visibleEntities(), this.data.layers, r.p);
      if (!loops) { this.log('Aucune zone fermée autour de ce point (les contours doivent se toucher bout à bout).'); continue; }
      this.commit('hachures', () => this.addEntities([{ type: 'hatch', loops, pattern: o.pattern, spacing: o.spacing, angle: o.angle, layer: this.layerOf('Hachures') ? 'Hachures' : this.data.current }]));
    }
  }

  // ---------- Modifications ----------
  async cmd_EFFACER() {
    const s = await this.getSelection('Objets à effacer');
    const ids = new Set(s.map((e) => e.id));
    this.commit('effacer', (d) => { d.entities = d.entities.filter((e) => !ids.has(e.id)); });
    this.sel.clear();
    this.log(`${ids.size} élément(s) effacé(s).`);
  }

  async transformCmd(name, copyMode) {
    const s = await this.getSelection();
    const base = (await this.getPoint('Point de base :')).p;
    const prev = (q) => s.map((e) => D.transformEntity(e, D.moveFn(sub(q, base))));
    for (;;) {
      const r = await this.getPoint('Deuxième point (ou déplacement @dx,dy) :', { base, preview: prev });
      if (r.enter) return;
      const out = s.map((e) => D.transformEntity(e, D.moveFn(sub(r.p, base))));
      this.commit(name, (d) => {
        if (copyMode) this.addEntities(out.map(({ id, ...x }) => x));
        else for (const n of out) { const i = d.entities.findIndex((x) => x.id === n.id); if (i >= 0) d.entities[i] = n; }
      });
      if (!copyMode) { this.sel = new Set(out.map((e) => e.id)); return; }
    }
  }
  async cmd_DEPLACER() { return this.transformCmd('déplacer', false); }
  async cmd_COPIER() { return this.transformCmd('copier', true); }

  async cmd_ROTATION() {
    const s = await this.getSelection();
    const c = (await this.getPoint('Centre de rotation :')).p;
    let copy = false;
    for (;;) {
      const r = await this.getPoint('Angle de rotation (°) ou [Copie] :', { base: c, numberOnly: true, directDistance: false, keywords: [{ key: 'C', label: 'Copie' }], preview: (q) => s.map((e) => D.transformEntity(e, D.rotateFn(c, angOf(sub(q, c))), { rotate: angOf(sub(q, c)) })) });
      if (r.kw === 'C') { copy = !copy; this.log(copy ? 'Mode copie.' : 'Mode déplacement.'); continue; }
      const a = r.num !== undefined ? r.num * DEG : angOf(sub(r.p, c));
      const out = s.map((e) => D.transformEntity(e, D.rotateFn(c, a), { rotate: a }));
      this.apply(out, copy);
      return;
    }
  }

  apply(out, copy) {
    this.commit('modification', (d) => {
      if (copy) this.addEntities(out.map(({ id, ...x }) => x));
      else for (const n of out) { const i = d.entities.findIndex((x) => x.id === n.id); if (i >= 0) d.entities[i] = n; }
    });
  }

  async cmd_ECHELLE() {
    const s = await this.getSelection();
    const c = (await this.getPoint('Point de base :')).p;
    const r = await this.getPoint('Facteur d\'échelle (nombre, ou point) :', { base: c, numberOnly: true, directDistance: false, preview: (q) => { const k = dist(c, q) / 10; return k > 0 ? s.map((e) => D.transformEntity(e, D.scaleFn(c, k), { scale: k })) : []; } });
    const k = r.num !== undefined ? r.num : dist(c, r.p) / 10;
    if (!(k > 0)) throw new Error('Facteur invalide');
    this.apply(s.map((e) => D.transformEntity(e, D.scaleFn(c, k), { scale: k })), false);
  }

  async cmd_MIROIR() {
    const s = await this.getSelection();
    const a = (await this.getPoint('Premier point de l\'axe de symétrie :')).p;
    const b = (await this.getPoint('Second point de l\'axe :', { base: a, preview: (q) => (dist(a, q) > 1e-9 ? s.map((e) => D.transformEntity(e, D.mirrorFn(a, q), { mirror: true })) : []) })).p;
    if (dist(a, b) < 1e-9) throw new Error('Axe nul');
    const k = await this.getText('Effacer les objets source ? [Oui/Non] <Non> :', { keywords: [{ key: 'O', label: 'Oui' }, { key: 'N', label: 'Non' }] });
    const out = s.map((e) => D.transformEntity(e, D.mirrorFn(a, b), { mirror: true }));
    this.apply(out, k.kw !== 'O');
  }

  async cmd_DECALER() {
    const r = await this.getPoint(`Distance de décalage <${fmt(this.opts.offset)}> :`, { numberOnly: true, directDistance: false });
    if (r.num > 0) this.opts.offset = r.num;
    else if (r.p) { const b = (await this.getPoint('Second point :', { base: r.p })).p; this.opts.offset = dist(r.p, b); }
    const dd = this.opts.offset;
    for (;;) {
      this.sel.clear();
      const s = await this.getEntity('Objet à décaler (Entrée pour finir) :', { filter: (e) => ['line', 'circle', 'arc', 'poly'].includes(e.type) });
      if (s.enter) return;
      const side = await this.getPoint('Côté du décalage :', { preview: (q) => { const o = D.offsetEntity(s.e, dd, q); return o ? [o] : []; }, number: false });
      if (side.enter) return;
      const o = D.offsetEntity(s.e, dd, side.p);
      if (!o) { this.log('Décalage impossible pour cet objet (polyligne avec arcs : décomposez-la).'); continue; }
      const { id, ...x } = o;
      this.commit('décaler', () => this.addEntities([x]));
    }
  }

  async cmd_AJUSTER() {
    this.sel.clear();
    for (;;) {
      const s = await this.getEntity('Partie à supprimer (les autres objets servent d\'arêtes de coupe ; Entrée pour finir) :');
      if (s.enter) return;
      if (s.e.type === 'poly') { this.log('Décomposez d\'abord la polyligne (commande X).'); continue; }
      const others = this.visibleEntities().filter((e) => ['line', 'circle', 'arc', 'poly'].includes(e.type) && e.id !== s.e.id);
      const res = D.trimEntity(s.e, others, s.p);
      if (res === null) { this.log('Rien à ajuster à cet endroit.'); continue; }
      this.commit('ajuster', (d) => {
        const i = d.entities.findIndex((x) => x.id === s.e.id);
        d.entities.splice(i, 1);
        this.addEntities(res.map(({ id, ...x }) => x));
      });
    }
  }

  async cmd_PROLONGER() {
    this.sel.clear();
    for (;;) {
      const s = await this.getEntity('Extrémité de ligne à prolonger (Entrée pour finir) :', { filter: (e) => e.type === 'line' });
      if (s.enter) return;
      const n = D.extendLine(s.e, this.visibleEntities().filter((e) => ['line', 'circle', 'arc', 'poly'].includes(e.type)), s.p);
      if (!n) { this.log('Aucune limite dans cette direction.'); continue; }
      this.commit('prolonger', (d) => { const i = d.entities.findIndex((x) => x.id === s.e.id); d.entities[i] = n; });
    }
  }

  async cornerCmd(chamfer) {
    const key = chamfer ? 'chamfer' : 'filletR';
    for (;;) {
      const s1 = await this.getEntity(`Première ligne ou [${chamfer ? 'Distance' : 'Rayon'}] (${fmt(this.opts[key])} mm) :`, { filter: (e) => e.type === 'line', keywords: [{ key: 'R', label: chamfer ? 'Distance' : 'Rayon' }] });
      if (s1.kw === 'R') { const n = await this.getNumber(chamfer ? 'Distance du chanfrein :' : 'Rayon du raccord :'); if (n.num >= 0) this.opts[key] = n.num; continue; }
      if (s1.enter) return;
      const s2 = await this.getEntity('Seconde ligne :', { filter: (e) => e.type === 'line' && e.id !== s1.e.id });
      const r = D.filletLines(s1.e, s1.p, s2.e, s2.p, this.opts[key], chamfer);
      this.commit(chamfer ? 'chanfrein' : 'raccord', (d) => {
        d.entities = d.entities.map((x) => (x.id === s1.e.id ? r.l1 : x.id === s2.e.id ? r.l2 : x));
        if (r.extra) this.addEntities([{ ...r.extra, layer: s1.e.layer }]);
      });
      return;
    }
  }
  async cmd_RACCORD() { return this.cornerCmd(false); }
  async cmd_CHANFREIN() { return this.cornerCmd(true); }

  async cmd_RESEAU() {
    const s = await this.getSelection();
    const k = await this.getText('Type de réseau [Rectangulaire/Polaire] <R> :', { keywords: [{ key: 'R', label: 'Rectangulaire' }, { key: 'P', label: 'Polaire' }] });
    const out = [];
    if (k.kw === 'P') {
      const c = (await this.getPoint('Centre du réseau :')).p;
      const n = Math.max(2, Math.round((await this.getNumber('Nombre d\'éléments <6> :')).num || 6));
      const a = (await this.getNumber('Angle à remplir (°) <360> :')).num || 360;
      const step = (Math.abs(a - 360) < 1e-9 ? a / n : a / (n - 1)) * DEG;
      for (let i = 1; i < n; i++) for (const e of s) out.push(D.transformEntity(e, D.rotateFn(c, step * i), { rotate: step * i }));
    } else {
      const rows = Math.max(1, Math.round((await this.getNumber('Nombre de rangées <2> :')).num || 2));
      const cols = Math.max(1, Math.round((await this.getNumber('Nombre de colonnes <3> :')).num || 3));
      const bb = D.bbox(s);
      const dy = rows > 1 ? (await this.getNumber(`Distance entre rangées <${fmt((bb.max[1] - bb.min[1]) * 1.5 || 10)}> :`)).num ?? (bb.max[1] - bb.min[1]) * 1.5 : 0;
      const dx = cols > 1 ? (await this.getNumber(`Distance entre colonnes <${fmt((bb.max[0] - bb.min[0]) * 1.5 || 10)}> :`)).num ?? (bb.max[0] - bb.min[0]) * 1.5 : 0;
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { if (!i && !j) continue; for (const e of s) out.push(D.transformEntity(e, D.moveFn([j * (dx || 10), i * (dy || 10)]))); }
    }
    this.commit('réseau', () => this.addEntities(out.map(({ id, ...x }) => x)));
    this.log(`${out.length} élément(s) créés.`);
  }

  async cmd_DECOMPOSER() {
    const s = await this.getSelection('Polylignes à décomposer');
    let n = 0;
    this.commit('décomposer', (d) => {
      for (const e of s) {
        if (e.type === 'poly') { d.entities = d.entities.filter((x) => x.id !== e.id); this.addEntities(D.explode(e).map((x) => ({ ...x, layer: e.layer }))); n++; }
        else if (e.type === 'dim') { d.entities = d.entities.filter((x) => x.id !== e.id); const g = D.dimGeometry(e, d.dim); this.addEntities([...g.lines.map(([a, b]) => ({ type: 'line', a, b, layer: e.layer })), { type: 'text', p: g.textPos, h: g.th, text: g.text, rot: g.rot / DEG, layer: e.layer }]); n++; }
        else if (e.type === 'hatch') { d.entities = d.entities.filter((x) => x.id !== e.id); this.addEntities(D.hatchSegments(e).map(([a, b]) => ({ type: 'line', a, b, layer: e.layer }))); n++; }
      }
    });
    this.sel.clear();
    this.log(`${n} objet(s) décomposé(s).`);
  }

  async cmd_JOINDRE() {
    const s = await this.getSelection('Lignes à joindre');
    const { chains, rest } = D.joinEntities(s.filter((e) => e.type === 'line' || e.type === 'poly'));
    const used = new Set(s.filter((e) => !rest.includes(e) && (e.type === 'line' || e.type === 'poly')).map((e) => e.id));
    const layer = s[0].layer;
    this.commit('joindre', (d) => {
      d.entities = d.entities.filter((e) => !used.has(e.id));
      this.sel = new Set(this.addEntities(chains.map((c) => ({ ...c, layer }))).map((e) => e.id));
    });
    this.log(`${used.size} objet(s) joints en ${chains.length} polyligne(s)${chains.filter((c) => c.closed).length ? ` dont ${chains.filter((c) => c.closed).length} fermée(s)` : ''}.`);
  }

  async cmd_PROPRIETES() {
    const s = await this.getSelection('Objets à modifier');
    const { el, openDialog, closeDialog } = this.app;
    const lay = el('select', {}, el('option', { value: '' }, '— inchangé —'), ...this.data.layers.map((l) => el('option', { value: l.name }, l.name)));
    if (s.every((e) => e.layer === s[0].layer)) lay.value = s[0].layer;
    const col = el('select', {}, ...[['', '— inchangé —'], ['bylayer', 'Du calque'], ['#ffffff', 'Blanc / noir'], ['#ff5a5a', 'Rouge'], ['#ffd23c', 'Jaune'], ['#4ade80', 'Vert'], ['#5fd3f3', 'Cyan'], ['#6b8cff', 'Bleu'], ['#f472b6', 'Magenta'], ['#9ca3af', 'Gris']].map(([v, t]) => el('option', { value: v }, t)));
    const lt = el('select', {}, el('option', { value: '' }, '— inchangé —'), el('option', { value: 'bylayer' }, 'Du calque'), ...Object.entries(D.LINETYPES).map(([k, t]) => el('option', { value: k }, t)));
    const fields = [el('label', { class: 'field' }, el('span', {}, 'Calque'), lay), el('label', { class: 'field' }, el('span', {}, 'Couleur'), col), el('label', { class: 'field' }, el('span', {}, 'Type de ligne'), lt)];
    const one = s.length === 1 ? s[0] : null;
    const num = (label, v) => { const i = el('input', { type: 'number', step: 'any', value: +(+v).toFixed(6) }); fields.push(el('label', { class: 'field' }, el('span', {}, label), i)); return i; };
    let ex = {};
    if (one?.type === 'text') { ex.text = el('input', { type: 'text', value: one.text }); fields.push(el('label', { class: 'field' }, el('span', {}, 'Texte'), ex.text)); ex.h = num('Hauteur', one.h); ex.rot = num('Rotation (°)', one.rot || 0); }
    if (one?.type === 'circle' || one?.type === 'arc') { ex.cx = num('Centre X', one.c[0]); ex.cy = num('Centre Y', one.c[1]); ex.r = num('Rayon', one.r); }
    if (one?.type === 'line') { ex.ax = num('Début X', one.a[0]); ex.ay = num('Début Y', one.a[1]); ex.bx = num('Fin X', one.b[0]); ex.by = num('Fin Y', one.b[1]); fields.push(el('p', { class: 'hint' }, `Longueur ${fmt(dist(one.a, one.b))} · angle ${fmt(angOf(sub(one.b, one.a)) / DEG, 2)}°`)); }
    if (one?.type === 'dim') { ex.dtext = el('input', { type: 'text', value: one.text || '', placeholder: D.dimGeometry({ ...one, text: '' }, this.data.dim).text }); fields.push(el('label', { class: 'field' }, el('span', {}, 'Texte imposé'), ex.dtext)); }
    if (one?.type === 'hatch') { ex.sp = num('Espacement', one.spacing || 3); ex.an = num('Angle (°)', one.angle ?? 45); }
    const v = (i) => parseFloat(String(i.value).replace(',', '.'));
    openDialog({
      title: s.length === 1 ? `Propriétés (${{ line: 'ligne', circle: 'cercle', arc: 'arc', poly: 'polyligne', text: 'texte', dim: 'cote', hatch: 'hachures', point: 'point' }[one.type] || one.type})` : `Propriétés de ${s.length} objets`,
      body: el('div', {}, ...fields),
      buttons: [{ label: 'Annuler', action: closeDialog }, {
        label: 'Appliquer', primary: true, action: () => {
          closeDialog();
          this.commit('propriétés', () => {
            for (const e of s) {
              if (lay.value) e.layer = lay.value;
              if (col.value) { if (col.value === 'bylayer') delete e.color; else e.color = col.value; }
              if (lt.value) { if (lt.value === 'bylayer') delete e.lt; else e.lt = lt.value; }
            }
            if (ex.text) { one.text = ex.text.value; if (v(ex.h) > 0) one.h = v(ex.h); one.rot = v(ex.rot) || 0; }
            if (ex.r && v(ex.r) > 0) { one.c = [v(ex.cx), v(ex.cy)]; one.r = v(ex.r); }
            if (ex.ax) { one.a = [v(ex.ax), v(ex.ay)]; one.b = [v(ex.bx), v(ex.by)]; }
            if (ex.dtext) { if (ex.dtext.value.trim()) one.text = ex.dtext.value; else delete one.text; }
            if (ex.sp && v(ex.sp) > 0) { one.spacing = v(ex.sp); one.angle = v(ex.an) || 0; }
          });
        },
      }],
    });
  }

  async cmd_CALQUE() {
    const { el, openDialog, closeDialog } = this.app;
    const d = this.data;
    const work = clone(d.layers);
    const list = el('div', { class: 'layer-list' });
    const draw = () => {
      list.innerHTML = '';
      list.append(el('div', { class: 'layer-row head' }, el('span', {}, 'Courant'), el('span', {}, 'Nom'), el('span', {}, 'Vis.'), el('span', {}, 'Verr.'), el('span', {}, 'Couleur'), el('span', {}, 'Type de ligne'), el('span', {}, 'Ép.'), el('span', {})));
      for (const l of work) {
        const cur = el('input', { type: 'radio', name: 'curlayer' }); cur.checked = d.current === l.name; cur.onchange = () => { d.current = l.name; };
        const name = el('input', { type: 'text', value: l.name }); name.onchange = () => { const n = name.value.trim(); if (!n || work.some((x) => x !== l && x.name === n)) { name.value = l.name; return; } l.oldName = l.oldName || l.name; if (d.current === l.name) d.current = n; l.name = n; };
        const vis = el('input', { type: 'checkbox' }); vis.checked = l.visible !== false; vis.onchange = () => { l.visible = vis.checked; };
        const lock = el('input', { type: 'checkbox' }); lock.checked = !!l.locked; lock.onchange = () => { l.locked = lock.checked; };
        const color = el('input', { type: 'color', value: l.color || '#ffffff' }); color.onchange = () => { l.color = color.value; };
        const lt = el('select', {}, ...Object.entries(D.LINETYPES).map(([k, t]) => el('option', { value: k }, t))); lt.value = l.lt || 'continuous'; lt.onchange = () => { l.lt = lt.value; };
        const lw = el('select', {}, ...[0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1].map((w) => el('option', { value: w }, w))); lw.value = String(l.lw || 0.25); lw.onchange = () => { l.lw = +lw.value; };
        const used = d.entities.filter((e) => e.layer === (l.oldName || l.name)).length;
        const del = el('button', { class: 'btn small', title: used ? `${used} objet(s) sur ce calque` : 'Supprimer le calque', disabled: !!used || work.length <= 1 || l.name === '0', onclick: () => { work.splice(work.indexOf(l), 1); draw(); } }, '✕');
        list.append(el('div', { class: 'layer-row' }, cur, name, vis, lock, color, lt, lw, del));
      }
    };
    draw();
    const addBtn = el('button', { class: 'btn', onclick: () => { let i = 1; while (work.some((l) => l.name === 'Calque' + i)) i++; work.push({ name: 'Calque' + i, color: '#ffffff', lt: 'continuous', lw: 0.25, visible: true, locked: false }); draw(); } }, '+ Nouveau calque');
    await new Promise((resolve) => openDialog({
      title: 'Calques',
      wide: true,
      body: el('div', {}, list, addBtn, el('p', { class: 'hint' }, 'Les objets sans couleur propre prennent celle de leur calque. Un calque verrouillé reste visible mais ne peut plus être modifié. Les contours servant aux extrusions et à l\'usinage doivent être en trait continu, hors calques Cotes, Textes, Hachures et Cartouche.')),
      buttons: [{ label: 'Annuler', action: () => { closeDialog(); resolve(); } }, {
        label: 'Appliquer', primary: true, action: () => {
          closeDialog();
          this.commit('calques', (dd) => {
            for (const l of work) if (l.oldName && l.oldName !== l.name) for (const e of dd.entities) if (e.layer === l.oldName) e.layer = l.name;
            dd.layers = work.map(({ oldName, ...l }) => l);
          });
          this.refreshLayers();
          resolve();
        },
      }],
      onClose: resolve,
    }));
  }

  async cmd_CARTOUCHE() {
    const { el, openDialog, closeDialog } = this.app;
    const f = el('select', {}, ...Object.keys(D.SHEETS).map((k) => el('option', { value: k }, k + ' paysage')));
    f.value = 'A3';
    const inp = (v) => el('input', { type: 'text', value: v || '' });
    const titre = inp(this.obj.name), auteur = inp(this.app.author?.() || ''), mat = inp(''), ech = inp(D.scaleLabel(this.data.dim.scale || 1));
    const F = (l, i) => el('label', { class: 'field' }, el('span', {}, l), i);
    await new Promise((resolve) => openDialog({
      title: 'Cadre et cartouche',
      body: el('div', {}, F('Format', f), F('Titre', titre), F('Dessiné par', auteur), F('Matière', mat), F('Échelle', ech), el('p', { class: 'hint' }, 'Le cadre est placé à l\'origine (0, 0) sur le calque Cartouche. Les dimensions sont en millimètres papier.')),
      buttons: [{ label: 'Annuler', action: () => { closeDialog(); resolve(); } }, {
        label: 'Insérer', primary: true, action: () => {
          closeDialog();
          this.commit('cartouche', (d) => {
            d.entities = d.entities.filter((e) => e.layer !== 'Cartouche');
            this.addEntities(D.titleBlock(f.value, { titre: titre.value, auteur: auteur.value, matiere: mat.value, echelle: ech.value }));
          });
          this.fit();
          resolve();
        },
      }],
      onClose: resolve,
    }));
  }

  async cmd_ZOOM() { this.fit(); }
  async cmd_ANNULER() { this.undo(); }
  async cmd_RETABLIR() { this.redo(); }
  async cmd_FERMER() { this.close(); }
  async cmd_DXFOUT() { this.app.saveFile(this.fileBase() + '.dxf', 'application/dxf', D.toDXF(this.data)); }
  async cmd_SVGOUT() { this.app.saveFile(this.fileBase() + '.svg', 'image/svg+xml', D.toSVG(this.data)); }
  async cmd_DXFIN() { this.app.pickDXF(this.id); }
  fileBase() { return (this.obj?.name || 'dessin').replace(/[^\p{L}\p{N} _.-]+/gu, '_'); }

  async cmd_AIDE() {
    this.log('Dessin : L ligne, PL polyligne, REC rectangle, C cercle, A arc, POL polygone, PO point, T texte, H hachures.');
    this.log('Cotes : DLI linéaire, DAL alignée, DRA rayon, DDI diamètre ; DI mesurer.');
    this.log('Modifier : M déplacer, CO copier, RO rotation, SC échelle, MI miroir, O décaler, TR ajuster, EX prolonger, F raccord, CHA chanfrein, AR réseau, X décomposer, J joindre, E effacer, PROPS propriétés.');
    this.log('Coordonnées : x,y absolu · @dx,dy relatif · @d<angle polaire · un nombre seul = distance dans la direction du curseur. Entrée répète la dernière commande. F3 accrochage, F8 ortho, F7 grille, F9 grille magnétique.');
  }

  importDXF(text) {
    const { data, unsupported } = D.fromDXF(text);
    if (!data.entities.length) throw new Error('Aucune entité lisible dans ce DXF');
    this.commit('import DXF', (d) => {
      for (const l of data.layers) if (!d.layers.some((x) => x.name === l.name)) d.layers.push(l);
      this.sel = new Set(this.addEntities(data.entities.map(({ id, ...e }) => e)).map((e) => e.id));
    });
    this.refreshLayers();
    this.fit();
    this.log(`DXF importé : ${data.entities.length} élément(s)${unsupported.length ? ` (ignorés : ${unsupported.map(([t, n]) => `${n} ${t}`).join(', ')})` : ''}.`);
  }

  fileMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    this.app.showContextMenu(r.left, r.bottom + 4, 'Fichier', [
      [{ ic: 'dxfin', label: 'Importer un DXF…', action: () => this.run('DXFIN') }, { ic: 'dxfout', label: 'Exporter en DXF (AutoCAD)', action: () => this.run('DXFOUT') }, { ic: 'dxfout', label: 'Exporter en SVG (impression)', action: () => this.run('SVGOUT') }],
      [{ ic: 'frame', label: 'Cadre et cartouche…', action: () => this.run('CARTOUCHE') }, { ic: 'snap', label: 'Accrochages…', action: () => this.snapDialog() }, { ic: 'dimlin', label: 'Style de cote…', action: () => this.dimDialog() }],
      [{ ic: 'info', label: 'Liste des commandes', action: () => this.run('AIDE') }],
    ]);
  }

  snapDialog() {
    const { el, openDialog, closeDialog } = this.app;
    const boxes = Object.entries(SNAP_NAMES).filter(([k]) => !['grid'].includes(k)).map(([k, t]) => {
      const cb = el('input', { type: 'checkbox' });
      cb.checked = k === 'near' ? this.nearSnap : this.snapKinds.has(k);
      cb.onchange = () => { if (k === 'near') this.nearSnap = cb.checked; else if (cb.checked) this.snapKinds.add(k); else this.snapKinds.delete(k); };
      return el('label', { class: 'field check' }, cb, el('span', {}, t));
    });
    const gs = el('input', { type: 'checkbox' }); gs.checked = this.gridSnap; gs.onchange = () => { this.gridSnap = gs.checked; };
    openDialog({ title: 'Accrochage aux objets (F3)', body: el('div', {}, ...boxes, el('label', { class: 'field check' }, gs, el('span', {}, 'Grille magnétique (F9)'))), buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] });
  }

  dimDialog() {
    const { el, openDialog, closeDialog } = this.app;
    const d = this.data.dim;
    const n = (label, k, step = 'any') => { const i = el('input', { type: 'number', step, value: d[k] }); i.onchange = () => { const v = parseFloat(i.value); if (v >= 0) d[k] = v; this.render(); }; return el('label', { class: 'field' }, el('span', {}, label), i); };
    openDialog({ title: 'Style de cote', body: el('div', {}, n('Hauteur du texte', 'text'), n('Longueur des flèches', 'arrow'), n('Dépassement des lignes d\'attache', 'ext'), n('Écart', 'gap'), n('Décimales', 'decimals', '1'), n('Échelle du dessin (valeur affichée = mesure ÷ échelle)', 'scale')), buttons: [{ label: 'Fermer', primary: true, action: () => { closeDialog(); this.app.onChange?.(); this.render(); } }] });
  }

  contextMenu(x, y) {
    const w = this.waiting;
    if (w) {
      const items = [{ ic: 'check', label: 'Entrée', key: '↵', action: () => this.submit('') }, { ic: 'close', label: 'Annuler la commande', key: 'Échap', action: () => this.cancel(true) }];
      const kws = (w.opts.keywords || []).map((k) => ({ ic: 'info', label: k.label, action: () => this.submit(k.key) }));
      this.app.showContextMenu(x, y, this.promptEl.textContent, [items, kws, [{ ic: 'ortho', label: (this.ortho ? '✓ ' : '') + 'Ortho', key: 'F8', action: () => this.toggle('ortho') }, { ic: 'snap', label: (this.osnap ? '✓ ' : '') + 'Accrochage', key: 'F3', action: () => this.toggle('osnap') }]]);
      return;
    }
    const r = this.canvas.getBoundingClientRect();
    if (!this.sel.size) { const h = this.hitTest(this.toWorld(x - r.left, y - r.top)); if (h) { this.sel.add(h.id); this.render(); } }
    const n = this.sel.size;
    const C = (ic, label, c) => ({ ic, label, action: () => this.run(c) });
    this.app.showContextMenu(x, y, n ? `${n} objet(s) sélectionné(s)` : this.obj.name, [
      this.lastCmd ? [{ ic: 'redo', label: `Répéter ${this.lastCmd}`, key: '↵', action: () => this.run(this.lastCmd) }] : null,
      n ? [C('move', 'Déplacer', 'DEPLACER'), C('copy', 'Copier', 'COPIER'), C('rotate', 'Rotation', 'ROTATION'), C('scale', 'Échelle', 'ECHELLE'), C('mirror', 'Miroir', 'MIROIR'), C('array', 'Réseau', 'RESEAU')] : null,
      n ? [C('info', 'Propriétés…', 'PROPRIETES'), C('decompose', 'Décomposer', 'DECOMPOSER'), C('join', 'Joindre', 'JOINDRE'), { ic: 'select', label: 'Désélectionner', action: () => { this.sel.clear(); this.render(); } }] : null,
      n ? [{ ic: 'trash', label: 'Effacer', key: 'Suppr', danger: true, action: () => this.run('EFFACER') }] : null,
      !n ? [C('line', 'Ligne', 'LIGNE'), C('circle', 'Cercle', 'CERCLE'), C('rect', 'Rectangle', 'RECTANGLE'), C('dimlin', 'Cote', 'COTLIN'), C('text', 'Texte', 'TEXTE')] : null,
      [{ ic: 'fit', label: 'Tout voir', action: () => this.fit() }, { ic: 'undo', label: 'Annuler', key: 'Ctrl+Z', action: () => this.undo() }, { ic: 'select', label: 'Tout sélectionner', key: 'Ctrl+A', action: () => { this.sel = new Set(this.visibleEntities().map((e) => e.id)); this.render(); } }],
    ]);
  }

  updateStatus() {
    const c = this.cur;
    const base = this.waiting?.opts?.base;
    let s = c ? `X ${fmt(c[0], 2)}  Y ${fmt(c[1], 2)}` : '';
    if (c && base) s += `  ·  L ${fmt(dist(base, c), 2)}  ∠ ${fmt(angOf(sub(c, base)) / DEG, 1)}°`;
    if (this.snap) s += `  ·  ${SNAP_NAMES[this.snap.kind]}`;
    if (this.sel.size) s += `  ·  ${this.sel.size} sélectionné(s)`;
    this.status.textContent = s;
  }

  // ---------- Rendu ----------
  render() {
    if (this.id == null || this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; try { this.draw(); } catch (e) { console.warn(e); } });
  }

  draw() {
    const ctx = this.ctx, dpr = this.dpr || 1;
    if (!this.data) return;
    this.updateStatus();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1b1f27';
    ctx.fillRect(0, 0, this.W, this.H);
    const z = this.view.zoom;
    if (this.grid) {
      const g = this.gridStep();
      const a = this.toWorld(0, this.H), b = this.toWorld(this.W, 0);
      const draw = (step, color) => {
        ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
        for (let x = Math.ceil(a[0] / step) * step; x <= b[0]; x += step) { const sx = Math.round(this.toScreen([x, 0])[0]) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, this.H); }
        for (let y = Math.ceil(a[1] / step) * step; y <= b[1]; y += step) { const sy = Math.round(this.toScreen([0, y])[1]) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(this.W, sy); }
        ctx.stroke();
      };
      if ((b[0] - a[0]) / g < 400) draw(g, '#232a35');
      if ((b[0] - a[0]) / (g * 10) < 400) draw(g * 10, '#2c3542');
      const o = this.toScreen([0, 0]);
      ctx.strokeStyle = '#3d4a5c'; ctx.beginPath(); ctx.moveTo(o[0], 0); ctx.lineTo(o[0], this.H); ctx.moveTo(0, o[1]); ctx.lineTo(this.W, o[1]); ctx.stroke();
    }
    const lay = new Map(this.data.layers.map((l) => [l.name, l]));
    const hover = !this.coarse && this.mouse && (!this.waiting || this.waiting.kind !== 'point') ? this.hitTest(this.toWorld(...this.mouse)) : null;
    for (const e of this.data.entities) {
      const L = lay.get(e.layer);
      if (L?.visible === false) continue;
      this.drawEntity(e, L, this.sel.has(e.id) ? 'sel' : hover === e ? 'hover' : null);
    }
    for (const e of this.previewEntities()) this.drawEntity(e, lay.get(e.layer), 'preview');
    // Poignées
    if (!this.waiting) {
      ctx.fillStyle = '#3b82f6'; ctx.strokeStyle = '#dbeafe';
      const sel = this.selected();
      if (sel.length <= 200) for (const e of sel) for (const g of this.gripsOf(e)) { const s = this.toScreen(g.p); ctx.fillRect(s[0] - 4, s[1] - 4, 8, 8); ctx.strokeRect(s[0] - 4, s[1] - 4, 8, 8); }
    }
    if (this.box) {
      const [a, b] = this.box;
      const crossing = b[0] < a[0];
      ctx.fillStyle = crossing ? 'rgba(74,222,128,.12)' : 'rgba(59,130,246,.14)';
      ctx.strokeStyle = crossing ? '#4ade80' : '#3b82f6';
      ctx.setLineDash(crossing ? [5, 4] : []);
      ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
      ctx.setLineDash([]);
    }
    // Marqueur d'accrochage
    if (this.snap && this.cur && (this.waiting?.kind === 'point' || this.coarse)) {
      const [x, y] = this.toScreen(this.snap.p);
      ctx.strokeStyle = '#ffd23c'; ctx.lineWidth = 2; ctx.beginPath();
      const k = this.snap.kind, r = 7;
      if (k === 'end' || k === 'grid') ctx.rect(x - r, y - r, 2 * r, 2 * r);
      else if (k === 'mid') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
      else if (k === 'center') ctx.arc(x, y, r, 0, Math.PI * 2);
      else if (k === 'quad') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else if (k === 'int') { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); }
      else if (k === 'perp') { ctx.moveTo(x - r, y - r); ctx.lineTo(x - r, y + r); ctx.lineTo(x + r, y + r); ctx.moveTo(x - r, y); ctx.lineTo(x, y); ctx.lineTo(x, y + r); }
      else { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
      ctx.stroke();
      ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#ffd23c'; ctx.fillText(SNAP_NAMES[k], x + 10, y - 10);
      ctx.lineWidth = 1;
    }
    // Réticule (souris)
    if (this.mouse && !this.coarse) {
      const p = this.cur ? this.toScreen(this.cur) : this.mouse;
      ctx.strokeStyle = 'rgba(230,235,245,.55)'; ctx.lineWidth = 1; ctx.beginPath();
      const big = this.waiting?.kind === 'point' ? 9999 : 12;
      ctx.moveTo(p[0] - big, p[1] + 0.5); ctx.lineTo(p[0] + big, p[1] + 0.5); ctx.moveTo(p[0] + 0.5, p[1] - big); ctx.lineTo(p[0] + 0.5, p[1] + big);
      ctx.stroke();
      if (!this.waiting || this.waiting.kind !== 'point') ctx.strokeRect(p[0] - 5, p[1] - 5, 10, 10);
    } else if (this.coarse && this.cur && this.waiting?.kind === 'point') {
      const p = this.toScreen(this.cur);
      ctx.strokeStyle = '#ffd23c'; ctx.beginPath(); ctx.moveTo(p[0] - 14, p[1]); ctx.lineTo(p[0] + 14, p[1]); ctx.moveTo(p[0], p[1] - 14); ctx.lineTo(p[0], p[1] + 14); ctx.stroke();
    }
    void z;
  }

  previewEntities() {
    const w = this.waiting;
    if (!w?.opts?.preview || !this.cur) return [];
    try { return (w.opts.preview(this.cur) || []).filter(Boolean); } catch (e) { return []; }
  }

  drawEntity(e, L, mode) {
    const ctx = this.ctx, z = this.view.zoom;
    let color = e.color && e.color !== 'bylayer' ? e.color : L?.color || '#ffffff';
    const lt = e.lt && e.lt !== 'bylayer' ? e.lt : L?.lt || 'continuous';
    const lw = e.lw || L?.lw || 0.25;
    if (mode === 'sel') color = '#60a5fa';
    else if (mode === 'preview') color = '#cfd8e3';
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.lineWidth = (lw >= 0.5 ? 2 : 1) + (mode === 'hover' ? 1.5 : 0);
    const pat = D.LT_PATTERN[lt];
    const dash = pat ? pat.map((v) => Math.max(1.5, Math.abs(v) * z * (L?.ltscale || 1))) : [];
    ctx.setLineDash(mode === 'sel' ? [6, 3] : mode === 'preview' && !pat ? [] : dash);
    const S = (p) => this.toScreen(p);
    const path = (pts, closed) => { ctx.beginPath(); pts.forEach((p, i) => { const s = S(p); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }); if (closed) ctx.closePath(); ctx.stroke(); };
    switch (e.type) {
      case 'line': path([e.a, e.b]); break;
      case 'circle': { const c = S(e.c); ctx.beginPath(); ctx.arc(c[0], c[1], Math.max(0.5, e.r * z), 0, Math.PI * 2); ctx.stroke(); break; }
      case 'arc': { const c = S(e.c); ctx.beginPath(); ctx.arc(c[0], c[1], Math.max(0.5, e.r * z), -e.a0 * DEG, -e.a1 * DEG, true); ctx.stroke(); break; }
      case 'poly': for (const pl of D.tessellate(e)) path(pl, e.closed); break;
      case 'point': { const s = S(e.p); ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(s[0] - 3, s[1]); ctx.lineTo(s[0] + 3, s[1]); ctx.moveTo(s[0], s[1] - 3); ctx.lineTo(s[0], s[1] + 3); ctx.stroke(); ctx.fillRect(s[0] - 1, s[1] - 1, 2, 2); break; }
      case 'text': this.drawText(e.text, e.p, e.h, (e.rot || 0) * DEG, 'left'); break;
      case 'dim': {
        ctx.setLineDash(mode === 'sel' ? [6, 3] : []);
        const g = D.dimGeometry(e, this.data.dim);
        for (const l of g.lines) path(l);
        for (const a of g.arrows) {
          const n = [-a.d[1], a.d[0]], b = add(a.p, mul(a.d, g.arrow));
          const p1 = S(a.p), p2 = S(add(b, mul(n, g.arrow / 6))), p3 = S(sub(b, mul(n, g.arrow / 6)));
          ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath(); ctx.fill();
        }
        this.drawText(g.text, g.textPos, g.th, g.rot, 'center');
        break;
      }
      case 'hatch': {
        ctx.setLineDash([]);
        if (e.pattern === 'solid') {
          ctx.globalAlpha = mode === 'sel' ? 0.5 : 0.35; ctx.beginPath();
          for (const l of e.loops) l.forEach((p, i) => { const s = S(p); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
          ctx.fill('evenodd'); ctx.globalAlpha = 1;
        } else {
          const segs = e._segs && e._key === `${e.spacing}|${e.angle}|${e.pattern}` ? e._segs : D.hatchSegments(e);
          Object.defineProperty(e, '_segs', { value: segs, enumerable: false, configurable: true, writable: true });
          Object.defineProperty(e, '_key', { value: `${e.spacing}|${e.angle}|${e.pattern}`, enumerable: false, configurable: true, writable: true });
          ctx.lineWidth = mode === 'sel' ? 1.5 : 1; ctx.beginPath();
          for (const [a, b] of segs) { const p = S(a), q = S(b); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
          ctx.stroke();
        }
        break;
      }
      default: break;
    }
    ctx.setLineDash([]);
  }

  drawText(text, p, h, rot, align) {
    const ctx = this.ctx, z = this.view.zoom;
    const px = h * z;
    const s = this.toScreen(p);
    if (px < 3) { ctx.save(); ctx.translate(s[0], s[1]); ctx.rotate(-rot); ctx.fillRect(align === 'center' ? -px * 0.3 * text.length : 0, -px * 0.5, Math.max(1, px * 0.6 * text.length), Math.max(1, px * 0.5)); ctx.restore(); return; }
    ctx.save();
    ctx.translate(s[0], s[1]); ctx.rotate(-rot);
    ctx.font = `${px}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
}

// Cercle passant par trois points.
function circ3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const C = [(s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d, (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d];
  return { c: C, r: dist(a, C) };
}
