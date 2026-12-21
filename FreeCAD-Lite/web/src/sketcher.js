// Éditeur d'esquisse 2D (atelier Sketcher) : dessin tactile, accrochage, contraintes.
import { solve, measure, ROOT, HAXIS, VAXIS, geoById } from './solver.js';
import { arcSweep } from './profile.js';
import { trimAt } from './sketchtools.js';

const COLORS = {
  geo: '#ffffff', full: '#79f279', constr: '#6f9bff', sel: '#ffb000', point: '#ffffff', cons: '#ff5a5a',
  draft: '#3fd0ff', axisH: '#ff5050', axisV: '#45c845', grid: 'rgba(255,255,255,0.07)', grid2: 'rgba(255,255,255,0.16)',
};
const AUTO_HV = 2.5 * Math.PI / 180;

export const fmt = (v, d = 2) => {
  const r = Math.round(v * 10 ** d) / 10 ** d;
  return (Object.is(r, -0) ? 0 : r).toLocaleString('fr-FR', { maximumFractionDigits: d });
};

export class SketchEditor {
  constructor(canvas, host) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.host = host;
    this.tool = 'select';
    this.construction = false;
    this.snapGrid = true;
    this.sel = new Set();
    this.view = { scale: 4, ox: 0, oy: 0 };
    this.draft = null;
    this.cursor = null;
    this.pointers = new Map();
    this.gesture = null;
    this.labels = [];
    this.underlay = [];
    this.info = { dof: 0, ok: true };
    this.installEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement);
  }

  get obj() { return this.host.getSketch(); }
  get sk() { return this.obj.props; }

  open(underlay) {
    this.underlay = underlay || [];
    this.sel.clear(); this.draft = null; this.cursor = null; this.tool = 'select';
    this.resize();
    this.fit();
    this.resolve();
  }

  resize() {
    const el = this.canvas.parentElement;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    if (this.w && (this.w !== w || this.h !== h)) { this.view.ox += (w - this.w) / 2; this.view.oy += (h - this.h) / 2; }
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.render();
  }

  // ---------- Coordonnées ----------
  toScreen(x, y) { return [x * this.view.scale + this.view.ox, -y * this.view.scale + this.view.oy]; }
  toWorld(sx, sy) { return [(sx - this.view.ox) / this.view.scale, -(sy - this.view.oy) / this.view.scale]; }
  local(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  pt(id) { return this.sk.points.find((p) => p.id === id); }
  newId() {
    const sk = this.sk;
    let m = sk.nextId || 1;
    for (const p of sk.points) m = Math.max(m, p.id + 1);
    for (const g of sk.geo) m = Math.max(m, g.id + 1);
    for (const c of sk.constraints) if (c.id) m = Math.max(m, c.id + 1);
    sk.nextId = m + 1;
    return m;
  }
  addPoint(x, y) { const id = this.newId(); this.sk.points.push({ id, x, y }); return id; }
  addGeo(g) { g.id = this.newId(); if (this.construction) g.construction = true; this.sk.geo.push(g); return g.id; }
  addCons(c) { c.id = this.newId(); this.sk.constraints.push(c); return c.id; }

  gridStep() {
    const target = 14 / this.view.scale; // ~14 px
    const p = Math.pow(10, Math.floor(Math.log10(target)));
    for (const m of [1, 2, 5, 10]) if (p * m >= target) return p * m;
    return p * 10;
  }

  fit() {
    const sk = this.sk;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    for (const p of sk.points) add(p.x, p.y);
    for (const g of sk.geo) if (g.type === 'circle') { const c = this.pt(g.c); add(c.x - g.r, c.y - g.r); add(c.x + g.r, c.y + g.r); }
    for (const poly of this.underlay) for (const [x, y] of poly) add(x, y);
    if (x1 - x0 < 1e-6 && y1 - y0 < 1e-6) { x0 -= 50; x1 += 50; y0 -= 50; y1 += 50; }
    const w = this.w || 300, h = this.h || 300;
    const s = Math.min(w / ((x1 - x0) * 1.3 || 1), h / ((y1 - y0) * 1.3 || 1));
    this.view.scale = Math.max(0.01, Math.min(2000, s));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    this.view.ox = w / 2 - cx * this.view.scale;
    this.view.oy = h / 2 + cy * this.view.scale;
    this.render();
  }

  // ---------- Accrochage ----------
  snap(sx, sy, exclude) {
    const R = 18;
    const hit = this.pickPoint(sx, sy, R, exclude);
    if (hit !== null) { const p = this.pt(hit); return { x: p.x, y: p.y, pid: hit }; }
    let [x, y] = this.toWorld(sx, sy);
    let axis = null;
    const [osx, osy] = this.toScreen(0, 0);
    if (Math.abs(sy - osy) < 10) { y = 0; axis = HAXIS; }
    else if (Math.abs(sx - osx) < 10) { x = 0; axis = VAXIS; }
    if (this.snapGrid) {
      const g = this.gridStep();
      if (axis !== VAXIS) x = Math.round(x / g) * g;
      if (axis !== HAXIS) y = Math.round(y / g) * g;
    }
    return { x, y, axis };
  }

  usedPoints() {
    const s = new Set([ROOT]);
    for (const g of this.sk.geo) for (const k of ['p1', 'p2', 'c', 's', 'e', 'p']) if (g[k] !== undefined) s.add(g[k]);
    return s;
  }

  pickPoint(sx, sy, R = 16, exclude) {
    let best = null, bd = R;
    const used = this.usedPoints();
    for (const p of this.sk.points) {
      if (!used.has(p.id) || p.id === exclude) continue;
      const [px, py] = this.toScreen(p.x, p.y);
      const d = Math.hypot(px - sx, py - sy);
      if (d < bd) { bd = d; best = p.id; }
    }
    return best;
  }

  pickGeo(sx, sy, R = 14) {
    let best = null, bd = R;
    const [wx, wy] = this.toWorld(sx, sy);
    const s = this.view.scale;
    for (const g of this.sk.geo) {
      let d = Infinity;
      if (g.type === 'line') {
        const a = this.pt(g.p1), b = this.pt(g.p2);
        const [ax, ay] = this.toScreen(a.x, a.y), [bx, by] = this.toScreen(b.x, b.y);
        d = segDist(sx, sy, ax, ay, bx, by);
      } else if (g.type === 'circle') {
        const c = this.pt(g.c);
        d = Math.abs(Math.hypot(wx - c.x, wy - c.y) - g.r) * s;
      } else if (g.type === 'arc') {
        const { c, r, a0, sweep } = arcSweep(this.sk, g);
        let a = Math.atan2(wy - c.y, wx - c.x) - a0;
        while (a < 0) a += Math.PI * 2;
        if (a <= sweep) d = Math.abs(Math.hypot(wx - c.x, wy - c.y) - r) * s;
      }
      if (d < bd) { bd = d; best = g.id; }
    }
    if (best === null) {
      const [ox, oy] = this.toScreen(0, 0);
      if (Math.abs(sy - oy) < 10) best = HAXIS;
      else if (Math.abs(sx - ox) < 10) best = VAXIS;
    }
    return best;
  }

  pickLabel(sx, sy) {
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i];
      if (sx >= l.x - 6 && sx <= l.x + l.w + 6 && sy >= l.y - 6 && sy <= l.y + l.h + 6) return l;
    }
    return null;
  }

  // ---------- Événements ----------
  installEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); this.gesture = null; this.render(); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    let lp = 0;
    c.addEventListener('pointerdown', (e) => { clearTimeout(lp); if (e.pointerType !== 'mouse' && this.tool === 'select') { const x = e.clientX, y = e.clientY; lp = setTimeout(() => { if (this.gesture && !this.gesture.moved && this.gesture.type !== 'drag') { this.gesture = null; this.host.contextMenu?.(x, y); } }, 600); } });
    c.addEventListener('pointerup', () => clearTimeout(lp));
    c.addEventListener('pointermove', () => { if (this.gesture?.moved) clearTimeout(lp); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [sx, sy] = this.local(e);
      this.zoomAt(sx, sy, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
  }

  zoomAt(sx, sy, f) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.view.scale = Math.max(0.01, Math.min(5000, this.view.scale * f));
    this.view.ox = sx - wx * this.view.scale;
    this.view.oy = sy + wy * this.view.scale;
    this.render();
  }

  onDown(e) {
    this.canvas.setPointerCapture?.(e.pointerId);
    const p = this.local(e);
    // Souris : bouton secondaire = menu (sans déplacement) ou cadre de sélection (glissé ; réglage « Déplacer la vue »
    // pour l'ancien comportement) ; bouton du milieu = déplacement.
    if (e.pointerType === 'mouse' && e.button !== (this.hand === 'left' ? 2 : 0)) {
      this.pointers.set(e.pointerId, p);
      const box = e.button !== 1 && this.boxSel !== false;
      this.gesture = { type: box ? 'box' : 'mpan', start: p, last: p, button: e.button, moved: false, cx: e.clientX, cy: e.clientY };
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.gesture = { type: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, c0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], view: { ...this.view } };
      this.cursor = null;
      this.render();
      return;
    }
    if (this.pointers.size > 2) return;
    const g = { start: p, last: p, t: performance.now(), moved: false };
    if (this.tool === 'select') {
      const lab = this.pickLabel(p[0], p[1]);
      const pid = lab ? null : this.pickPoint(p[0], p[1], 18);
      if (pid !== null && pid !== ROOT) { g.type = 'drag'; g.pid = pid; }
      // Atelier Conception : bouton gauche glissé dans le vide = cadre de sélection.
      else if (this.leftBox && e.pointerType === 'mouse') Object.assign(g, { type: 'box', primary: true, button: e.button, cx: e.clientX, cy: e.clientY });
      else g.type = 'tap';
    } else {
      g.type = 'draw';
      this.updateCursor(p);
    }
    this.gesture = g;
    this.render();
  }

  onMove(e) {
    const p = this.local(e);
    if (!this.pointers.has(e.pointerId)) {
      if (this.tool !== 'select' && e.pointerType === 'mouse') { this.updateCursor(p); this.render(); }
      return;
    }
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'box') {
      if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) > 6) g.moved = true;
      this.selBox = g.moved ? [g.start, p] : null; g.last = p;
      this.render();
      return;
    }
    if (g.type === 'mpan') {
      if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) > 5) g.moved = true;
      this.view.ox += p[0] - g.last[0]; this.view.oy += p[1] - g.last[1]; g.last = p;
      this.render();
      return;
    }
    if (g.type === 'pinch') {
      if (this.pointers.size < 2) return;
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const s = Math.max(0.01, Math.min(5000, g.view.scale * d / g.d0));
      const wx = (g.c0[0] - g.view.ox) / g.view.scale, wy = -(g.c0[1] - g.view.oy) / g.view.scale;
      this.view.scale = s;
      this.view.ox = c[0] - wx * s;
      this.view.oy = c[1] + wy * s;
      this.render();
      return;
    }
    const dist = Math.hypot(p[0] - g.start[0], p[1] - g.start[1]);
    if (dist > 8) g.moved = true;
    if (g.type === 'drag' && g.moved) {
      if (!g.began) { this.host.checkpoint(); g.began = true; g.backup = this.copyState(); }
      const [wx, wy] = this.toWorld(p[0], p[1]);
      const pt = this.pt(g.pid);
      const prev = this.copyState();
      pt.x = wx; pt.y = wy;
      const r = solve(this.sk, { fixed: [g.pid] });
      if (!r.ok) this.restoreState(prev);
      this.render();
    } else if (g.type === 'tap' && g.moved) {
      this.view.ox += p[0] - g.last[0];
      this.view.oy += p[1] - g.last[1];
      this.render();
    } else if (g.type === 'draw') {
      this.updateCursor(p);
      this.render();
    }
    g.last = p;
  }

  onUp(e) {
    const p = this.local(e);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch') { if (this.pointers.size === 0) this.gesture = null; return; }
    this.gesture = null;
    if (g.type === 'mpan') { if (!g.moved && g.button !== 1) this.host.contextMenu?.(g.cx, g.cy); return; }
    if (g.type === 'box') {
      this.selBox = null;
      if (!g.moved && g.primary) { this.tapSelect(p); this.render(); return; }
      if (!g.moved) { this.render(); this.host.contextMenu?.(g.cx, g.cy); return; }
      this.boxSelect(g.start, p, p[0] < g.start[0], e.shiftKey || e.ctrlKey || e.metaKey);
      return;
    }
    if (g.type === 'drag') {
      if (g.began) { this.resolve(); this.host.changed(); }
      else this.tapSelect(p);
    } else if (g.type === 'tap') {
      if (!g.moved) this.tapSelect(p);
    } else if (g.type === 'draw') {
      this.updateCursor(p);
      this.commit();
    }
    this.render();
  }

  updateCursor(p) {
    const exclude = this.draft?.dragPid;
    this.cursor = this.snap(p[0], p[1], exclude);
    this.cursor.sx = p[0]; this.cursor.sy = p[1];
    const d = this.draft;
    if (d && this.tool === 'arc' && d.stage === 2) {
      const c = this.pt(d.c);
      const a = Math.atan2(this.cursor.y - c.y, this.cursor.x - c.x);
      if (d.lastA !== undefined) {
        let da = a - d.lastA;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        d.acc += da;
      }
      d.lastA = a;
    }
  }

  // ---------- Sélection ----------
  // Cadre (coordonnées écran) : vers la droite = éléments entièrement dedans, vers la gauche = éléments touchés.
  // add (Maj / Ctrl) : ajoute à la sélection, sinon la remplace.
  boxSelect(a, b, crossing, add = false) {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const inside = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const scr = (q) => this.toScreen(q.x, q.y);
    const cut = (p, q) => {   // segment écran traversant le cadre
      if (inside(p) || inside(q)) return true;
      const E = [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]];
      const cr = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
      return E.some(([u, v]) => cr(p, q, u) * cr(p, q, v) < 0 && cr(u, v, p) * cr(u, v, q) < 0);
    };
    const poly = (g) => {
      if (g.type === 'line') return [scr(this.pt(g.p1)), scr(this.pt(g.p2))];
      if (g.type === 'circle') { const c = this.pt(g.c); return Array.from({ length: 33 }, (_, k) => this.toScreen(c.x + g.r * Math.cos(k * Math.PI / 16), c.y + g.r * Math.sin(k * Math.PI / 16))); }
      if (g.type === 'arc') { const { c, r, a0, sweep } = arcSweep(this.sk, g); return Array.from({ length: 17 }, (_, k) => this.toScreen(c.x + r * Math.cos(a0 + sweep * k / 16), c.y + r * Math.sin(a0 + sweep * k / 16))); }
      return [];
    };
    if (!add) this.sel.clear();
    let n = 0;
    for (const q of this.sk.points) if (q.id !== ROOT && inside(scr(q))) { this.sel.add('p:' + q.id); n++; }
    for (const g of this.sk.geo) {
      const pl = poly(g);
      if (!pl.length) continue;
      const ok = crossing ? pl.some((q, i) => (i ? cut(pl[i - 1], q) : inside(q))) : pl.every(inside);
      if (ok) { this.sel.add('g:' + g.id); n++; }
    }
    this.render(); this.host.selectionChanged?.();
    this.host.message?.(n ? `${this.sel.size} élément(s) sélectionné(s)` : 'Aucun élément dans le cadre');
    return n;
  }

  tapSelect(p) {
    const lab = this.pickLabel(p[0], p[1]);
    if (lab) {
      const key = 'c:' + lab.cid;
      const c = this.sk.constraints.find((x) => x.id === lab.cid);
      if (this.sel.has(key) && c && c.value !== undefined && c.type !== 'lock') { this.editDimension(c); return; }
      this.sel.has(key) ? this.sel.delete(key) : this.sel.add(key);
      this.render(); this.host.selectionChanged?.();
      return;
    }
    const pid = this.pickPoint(p[0], p[1], 16);
    let key = null;
    if (pid !== null) key = 'p:' + pid;
    else { const gid = this.pickGeo(p[0], p[1]); if (gid !== null) key = 'g:' + gid; }
    if (key) { this.sel.has(key) ? this.sel.delete(key) : this.sel.add(key); }
    else this.sel.clear();
    this.render(); this.host.selectionChanged?.();
  }

  selected() {
    const pts = [], geos = [], cons = [];
    for (const k of this.sel) {
      const [t, v] = k.split(':');
      const id = Number(v);
      if (t === 'p') pts.push(id); else if (t === 'g') geos.push(id); else cons.push(id);
    }
    return { pts, geos, cons };
  }

  // ---------- Outils de dessin ----------
  setTool(t) {
    this.finishDraft();
    this.tool = t;
    this.cursor = null;
    if (t !== 'select') this.sel.clear();
    this.render();
  }

  finishDraft() {
    if (this.draft) { this.draft = null; this.cleanup(); this.resolve(); this.host.changed(); }
  }

  pointFromSnap(s) {
    if (s.pid !== undefined && s.pid !== null) return s.pid;
    const id = this.addPoint(s.x, s.y);
    if (s.axis) this.addCons({ type: 'pointOnObject', a: id, g: s.axis });
    return id;
  }

  commit() {
    const s = this.cursor;
    if (!s) return;
    const d = this.draft;
    switch (this.tool) {
      case 'trim': {
        const [x, y] = this.toWorld(s.sx, s.sy);
        trimAt(this, x, y);
        break;
      }
      case 'point': {
        this.host.checkpoint();
        const id = this.pointFromSnap(s);
        this.addGeo({ type: 'point', p: id });
        this.resolve(); this.host.changed();
        break;
      }
      case 'line': {
        if (!d) {
          this.host.checkpoint();
          const id = this.pointFromSnap(s);
          this.draft = { start: id, last: id };
          this.host.message('Touchez le point suivant. Touchez à nouveau le dernier point pour terminer.');
        } else {
          if (s.pid === d.last) { this.finishDraft(); this.host.message(''); return; }
          const a = this.pt(d.last);
          if (Math.hypot(s.x - a.x, s.y - a.y) < 1e-9) return;
          this.host.checkpoint();
          const id = this.pointFromSnap(s);
          const lid = this.addGeo({ type: 'line', p1: d.last, p2: id });
          const b = this.pt(id);
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const sin = Math.abs(Math.sin(ang)), cos = Math.abs(Math.cos(ang));
          if (sin < Math.sin(AUTO_HV)) this.addCons({ type: 'horizontal', g: lid });
          else if (cos < Math.sin(AUTO_HV)) this.addCons({ type: 'vertical', g: lid });
          if (!this.resolve()) { this.sk.constraints = this.sk.constraints.filter((c) => c.g !== lid || (c.type !== 'horizontal' && c.type !== 'vertical')); this.resolve(); }
          if (id === d.start) { this.draft = null; this.host.message('Contour fermé.'); }
          else d.last = id;
          this.host.changed();
        }
        break;
      }
      case 'rect': {
        if (!d) { this.draft = { a: { ...s } }; this.host.message('Touchez le coin opposé.'); }
        else {
          const A = d.a;
          if (Math.abs(s.x - A.x) < 1e-9 || Math.abs(s.y - A.y) < 1e-9) return;
          this.host.checkpoint();
          const p1 = this.pointFromSnap(A);
          const p3 = this.pointFromSnap(s);
          const P1 = this.pt(p1), P3 = this.pt(p3);
          const p2 = this.addPoint(P3.x, P1.y), p4 = this.addPoint(P1.x, P3.y);
          const l = [[p1, p2], [p2, p3], [p3, p4], [p4, p1]].map(([a, b]) => this.addGeo({ type: 'line', p1: a, p2: b }));
          this.addCons({ type: 'horizontal', g: l[0] }); this.addCons({ type: 'vertical', g: l[1] });
          this.addCons({ type: 'horizontal', g: l[2] }); this.addCons({ type: 'vertical', g: l[3] });
          this.draft = null;
          this.resolve(); this.host.changed(); this.host.message('');
        }
        break;
      }
      case 'circle': {
        if (!d) { this.draft = { c: { ...s } }; this.host.message('Touchez un point du cercle.'); }
        else {
          const C = d.c;
          const r = Math.hypot(s.x - C.x, s.y - C.y);
          if (r < 1e-9) return;
          this.host.checkpoint();
          const c = this.pointFromSnap(C);
          this.addGeo({ type: 'circle', c, r });
          this.draft = null;
          this.resolve(); this.host.changed(); this.host.message('');
        }
        break;
      }
      case 'arc': {
        if (!d) { this.draft = { stage: 1, C: { ...s } }; this.host.message("Touchez le point de départ de l'arc."); }
        else if (d.stage === 1) {
          if (Math.hypot(s.x - d.C.x, s.y - d.C.y) < 1e-9) return;
          this.host.checkpoint();
          d.c = this.pointFromSnap(d.C);
          d.s = this.pointFromSnap(s);
          d.stage = 2; d.acc = 0; d.lastA = undefined;
          this.host.message("Glissez dans le sens voulu puis relâchez sur l'extrémité.");
        } else {
          const C = this.pt(d.c), S = this.pt(d.s);
          const r = Math.hypot(S.x - C.x, S.y - C.y);
          const a = Math.atan2(s.y - C.y, s.x - C.x);
          let e;
          if (s.pid !== undefined && s.pid !== null && s.pid !== d.s && s.pid !== d.c) e = s.pid;
          else e = this.addPoint(C.x + r * Math.cos(a), C.y + r * Math.sin(a));
          const ccw = (d.acc || 0) >= 0;
          this.addGeo(ccw ? { type: 'arc', c: d.c, s: d.s, e } : { type: 'arc', c: d.c, s: e, e: d.s });
          this.draft = null;
          this.resolve(); this.host.changed(); this.host.message('');
        }
        break;
      }
      default: break;
    }
  }

  // ---------- Contraintes ----------
  copyState() { return JSON.stringify({ p: this.sk.points, g: this.sk.geo, c: this.sk.constraints }); }
  restoreState(s) { const o = JSON.parse(s); this.sk.points = o.p; this.sk.geo = o.g; this.sk.constraints = o.c; }

  resolve() {
    const r = solve(this.sk);
    this.info = r;
    this.host.status?.(r);
    return r.ok;
  }

  async applyConstraint(type) {
    const { pts, geos } = this.selected();
    const G = (id) => geoById(this.sk, id);
    const lines = geos.filter((id) => G(id)?.type === 'line');
    const curves = geos.filter((id) => ['circle', 'arc'].includes(G(id)?.type));
    const cons = [];
    const need = (ok, msg) => { if (!ok) throw new Error(msg); };
    try {
      switch (type) {
        case 'coincident': {
          need(pts.length >= 2, 'Sélectionnez au moins deux points.');
          return this.mergePoints(pts);
        }
        case 'pointOnObject':
          need(pts.length >= 1 && geos.length === 1, 'Sélectionnez un ou des points et une courbe (ou un axe).');
          for (const a of pts) cons.push({ type: 'pointOnObject', a, g: geos[0] });
          break;
        case 'horizontal': case 'vertical':
          if (lines.length) lines.filter((l) => l >= 0).forEach((g) => cons.push({ type, g }));
          else { need(pts.length === 2, 'Sélectionnez des lignes ou deux points.'); cons.push({ type, a: pts[0], b: pts[1] }); }
          need(cons.length, 'Sélectionnez des lignes ou deux points.');
          break;
        case 'parallel': case 'perpendicular':
          need(lines.length === 2, 'Sélectionnez deux lignes.');
          cons.push({ type, g1: lines[0], g2: lines[1] });
          break;
        case 'equal':
          need(lines.length >= 2 || curves.length >= 2, 'Sélectionnez deux lignes ou deux cercles/arcs.');
          { const list = lines.length >= 2 ? lines : curves; for (let i = 1; i < list.length; i++) cons.push({ type, g1: list[0], g2: list[i] }); }
          break;
        case 'tangent': {
          need(geos.length === 2 && curves.length >= 1, 'Sélectionnez une ligne et un cercle/arc, ou deux cercles/arcs.');
          const c = { type, g1: geos[0], g2: geos[1] };
          if (curves.length === 2) {
            const r1 = this.radiusOf(G(geos[0])), r2 = this.radiusOf(G(geos[1]));
            const c1 = this.pt(G(geos[0]).c), c2 = this.pt(G(geos[1]).c);
            const dd = Math.hypot(c1.x - c2.x, c1.y - c2.y);
            if (Math.abs(dd - Math.abs(r1 - r2)) < Math.abs(dd - r1 - r2)) c.inner = true;
          }
          cons.push(c);
          break;
        }
        case 'symmetric':
          need(pts.length === 2 && lines.length === 1, 'Sélectionnez deux points et une ligne.');
          cons.push({ type, a: pts[0], b: pts[1], g: lines[0] });
          break;
        case 'lock':
          need(pts.length >= 1, 'Sélectionnez un ou des points.');
          for (const a of pts) { if (a === ROOT) continue; const p = this.pt(a); cons.push({ type, a, x: p.x, y: p.y }); }
          break;
        case 'distance': case 'distanceX': case 'distanceY': {
          let c;
          const realLines = lines.filter((l) => l >= 0);
          if (realLines.length === 1 && pts.length === 0) c = { type, g: realLines[0] };
          else if (pts.length === 2) c = { type, a: pts[0], b: pts[1] };
          else if (pts.length === 1 && lines.length === 1 && type === 'distance') c = { type, a: pts[0], g: lines[0] };
          else if (pts.length === 1 && !geos.length) c = { type, a: ROOT, b: pts[0] };
          else if (type === 'distance' && curves.length === 1 && !pts.length) { c = { type: 'radius', g: curves[0] }; }
          need(c, 'Sélectionnez une ligne, deux points, ou un point (et une ligne).');
          cons.push(c);
          break;
        }
        case 'radius': case 'diameter':
          need(curves.length >= 1, 'Sélectionnez un cercle ou un arc.');
          curves.forEach((g) => cons.push({ type, g }));
          break;
        case 'angle':
          if (lines.length === 2) cons.push({ type, g1: lines[0], g2: lines[1] });
          else { need(lines.length === 1, 'Sélectionnez une ou deux lignes.'); cons.push({ type, g: lines[0] }); }
          break;
        default: return;
      }
    } catch (err) { this.host.message(err.message, true); return; }

    // Valeurs des contraintes dimensionnelles.
    const dimensional = ['distance', 'distanceX', 'distanceY', 'radius', 'diameter', 'angle'];
    for (const c of cons) {
      if (!dimensional.includes(c.type)) continue;
      const cur = measure(this.sk, c);
      const unit = c.type === 'angle' ? '°' : 'mm';
      const label = { distance: 'Distance', distanceX: 'Distance horizontale', distanceY: 'Distance verticale', radius: 'Rayon', diameter: 'Diamètre', angle: 'Angle' }[c.type];
      const v = await this.host.askNumber(label, Math.abs(+cur.toFixed(4)), unit);
      if (v === null || v === undefined || Number.isNaN(v)) return;
      const ex = this.host.takeExpr?.();
      if (ex) c.expr = ex;
      c.value = (c.type === 'distanceX' || c.type === 'distanceY' || c.type === 'angle') && cur < 0 ? -Math.abs(v) : v;
      if ((c.type === 'distance' || c.type === 'radius' || c.type === 'diameter') && v <= 0) { this.host.message('La valeur doit être positive.', true); return; }
    }
    this.host.checkpoint();
    const backup = this.copyState();
    for (const c of cons) this.addCons(c);
    if (!this.resolve()) {
      this.restoreState(backup); this.resolve(); this.host.cancelCheckpoint();
      this.host.message('Contrainte refusée : elle est redondante ou en conflit avec les autres.', true);
      return;
    }
    this.sel.clear();
    this.host.changed();
    this.render();
  }

  radiusOf(g) {
    if (g.type === 'circle') return g.r;
    const c = this.pt(g.c), s = this.pt(g.s);
    return Math.hypot(s.x - c.x, s.y - c.y);
  }

  mergePoints(pts) {
    this.host.checkpoint();
    const backup = this.copyState();
    const keep = pts.includes(ROOT) ? ROOT : pts[0];
    const others = pts.filter((p) => p !== keep);
    const rep = (v) => (others.includes(v) ? keep : v);
    for (const g of this.sk.geo) for (const k of ['p1', 'p2', 'c', 's', 'e', 'p']) if (g[k] !== undefined) g[k] = rep(g[k]);
    for (const c of this.sk.constraints) for (const k of ['a', 'b']) if (c[k] !== undefined) c[k] = rep(c[k]);
    this.sk.geo = this.sk.geo.filter((g) => !(g.type === 'line' && g.p1 === g.p2) && !(g.type === 'arc' && (g.c === g.s || g.c === g.e)));
    this.cleanup();
    const ok = this.resolve();
    if (!ok) {
      this.restoreState(backup); this.resolve(); this.host.cancelCheckpoint();
      this.host.message('Coïncidence impossible avec les contraintes existantes.', true);
      return;
    }
    this.sel.clear();
    this.host.changed();
    this.render();
  }

  cleanup() {
    const sk = this.sk;
    const gids = new Set(sk.geo.map((g) => g.id));
    gids.add(HAXIS); gids.add(VAXIS);
    const used = this.usedPoints();
    // Points sans géométrie : supprimés.
    sk.points = sk.points.filter((p) => used.has(p.id));
    const pids = new Set(sk.points.map((p) => p.id));
    sk.constraints = sk.constraints.filter((c) => {
      for (const k of ['g', 'g1', 'g2']) if (c[k] !== undefined && !gids.has(c[k])) return false;
      for (const k of ['a', 'b']) if (c[k] !== undefined && !pids.has(c[k])) return false;
      if (c.a !== undefined && c.a === c.b) return false;
      if (c.g1 !== undefined && c.g1 === c.g2) return false;
      return true;
    });
  }

  deleteSelection() {
    const { pts, geos, cons } = this.selected();
    if (!pts.length && !geos.length && !cons.length) { this.host.message('Rien de sélectionné.', true); return; }
    this.host.checkpoint();
    const sk = this.sk;
    const delG = new Set(geos.filter((g) => g >= 0));
    for (const g of sk.geo) for (const k of ['p1', 'p2', 'c', 's', 'e', 'p']) if (g[k] !== undefined && pts.includes(g[k]) && g[k] !== ROOT) delG.add(g.id);
    sk.geo = sk.geo.filter((g) => !delG.has(g.id));
    sk.constraints = sk.constraints.filter((c) => !cons.includes(c.id) && !(pts.includes(c.a) && c.type === 'lock'));
    this.cleanup();
    this.sel.clear();
    this.resolve();
    this.host.changed();
    this.render();
  }

  toggleConstruction() {
    const { geos } = this.selected();
    const real = geos.filter((g) => g >= 0);
    if (real.length) {
      this.host.checkpoint();
      for (const id of real) { const g = geoById(this.sk, id); g.construction = !g.construction; }
      this.host.changed(); this.render();
      return this.construction;
    }
    this.construction = !this.construction;
    this.host.message(this.construction ? 'Mode construction : les nouvelles géométries ne forment pas le profil.' : 'Mode normal.');
    return this.construction;
  }

  async editDimension(c) {
    const unit = c.type === 'angle' ? '°' : 'mm';
    const v = await this.host.askNumber('Modifier la cote', c.expr || Math.abs(+c.value.toFixed(4)), unit);
    if (v === null || v === undefined || Number.isNaN(v)) return;
    const ex = this.host.takeExpr?.();
    if (v <= 0 && !['distanceX', 'distanceY', 'angle'].includes(c.type)) { this.host.message('La valeur doit être positive.', true); return; }
    this.host.checkpoint();
    const backup = this.copyState();
    const cc = this.sk.constraints.find((x) => x.id === c.id);
    if (ex) cc.expr = ex; else delete cc.expr;
    cc.value = c.value < 0 && ['distanceX', 'distanceY', 'angle'].includes(c.type) ? -Math.abs(v) : v;
    if (!this.resolve()) {
      this.restoreState(backup); this.resolve(); this.host.cancelCheckpoint();
      this.host.message('Valeur impossible avec les autres contraintes.', true);
    } else this.host.changed();
    this.render();
  }

  // ---------- Rendu ----------
  render() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; try { this.draw(); } catch (e) { console.error(e); } });
  }

  draw() {
    const ctx = this.ctx, dpr = this.dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.host.getSketch()) return;
    const sk = this.sk;
    this.drawGrid(ctx);
    if (this.selBox) {   // cadre de sélection
      const [[ax, ay], [bx, by]] = this.selBox, cross = bx < ax;
      ctx.save();
      ctx.fillStyle = cross ? 'rgba(95,211,138,.12)' : 'rgba(74,163,255,.12)';
      ctx.strokeStyle = cross ? '#5fd38a' : '#4aa3ff';
      ctx.setLineDash(cross ? [6, 4] : []);
      ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      ctx.strokeRect(Math.min(ax, bx) + 0.5, Math.min(ay, by) + 0.5, Math.abs(bx - ax), Math.abs(by - ay));
      ctx.restore();
    }
    // Silhouette de la pièce dans le plan d'esquisse.
    if (this.underlay.length) {
      ctx.beginPath();
      for (const poly of this.underlay) poly.forEach(([x, y], i) => { const [sx, sy] = this.toScreen(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }), ctx.closePath();
      ctx.fillStyle = 'rgba(190,200,215,0.13)'; ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(220,230,240,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    }
    const full = this.info.ok && this.info.dof === 0 && sk.geo.length > 0;
    const isSel = (k) => this.sel.has(k);
    // Géométries
    for (const g of sk.geo) {
      ctx.save();
      ctx.lineWidth = isSel('g:' + g.id) ? 3.5 : 2;
      ctx.strokeStyle = isSel('g:' + g.id) ? COLORS.sel : g.construction ? COLORS.constr : full ? COLORS.full : COLORS.geo;
      if (g.construction) ctx.setLineDash([7, 5]);
      ctx.beginPath();
      if (g.type === 'line') {
        const a = this.pt(g.p1), b = this.pt(g.p2);
        ctx.moveTo(...this.toScreen(a.x, a.y)); ctx.lineTo(...this.toScreen(b.x, b.y));
      } else if (g.type === 'circle') {
        const c = this.pt(g.c); const [x, y] = this.toScreen(c.x, c.y);
        ctx.arc(x, y, g.r * this.view.scale, 0, Math.PI * 2);
      } else if (g.type === 'arc') {
        const { c, r, a0, sweep } = arcSweep(sk, g); const [x, y] = this.toScreen(c.x, c.y);
        ctx.arc(x, y, r * this.view.scale, -a0, -(a0 + sweep), true);
      }
      ctx.stroke();
      ctx.restore();
    }
    // Points
    const used = this.usedPoints();
    for (const p of sk.points) {
      if (!used.has(p.id)) continue;
      const [x, y] = this.toScreen(p.x, p.y);
      const s = isSel('p:' + p.id);
      ctx.fillStyle = s ? COLORS.sel : p.id === ROOT ? '#ff8080' : full ? COLORS.full : COLORS.point;
      ctx.beginPath(); ctx.arc(x, y, s ? 6 : 4, 0, Math.PI * 2); ctx.fill();
      if (sk.geo.some((g) => g.type === 'arc' || g.type === 'circle') && sk.geo.some((g) => g.c === p.id)) {
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y); ctx.moveTo(x, y - 7); ctx.lineTo(x, y + 7); ctx.stroke();
      }
    }
    this.drawConstraints(ctx);
    this.drawDraft(ctx);
  }

  drawGrid(ctx) {
    const step = this.gridStep();
    const [x0, y1] = this.toWorld(0, 0), [x1, y0] = this.toWorld(this.w, this.h);
    ctx.lineWidth = 1;
    const major = step * 5;
    for (const [st, col] of [[step, COLORS.grid], [major, COLORS.grid2]]) {
      ctx.strokeStyle = col; ctx.beginPath();
      for (let x = Math.ceil(x0 / st) * st; x <= x1; x += st) { const sx = Math.round(this.toScreen(x, 0)[0]) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, this.h); }
      for (let y = Math.ceil(y0 / st) * st; y <= y1; y += st) { const sy = Math.round(this.toScreen(0, y)[1]) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(this.w, sy); }
      ctx.stroke();
    }
    const [ox, oy] = this.toScreen(0, 0);
    ctx.lineWidth = this.sel.has('g:' + HAXIS) ? 3 : 1.2;
    ctx.strokeStyle = this.sel.has('g:' + HAXIS) ? COLORS.sel : COLORS.axisH;
    ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(this.w, oy); ctx.stroke();
    ctx.lineWidth = this.sel.has('g:' + VAXIS) ? 3 : 1.2;
    ctx.strokeStyle = this.sel.has('g:' + VAXIS) ? COLORS.sel : COLORS.axisV;
    ctx.beginPath(); ctx.moveTo(ox, 0); ctx.lineTo(ox, this.h); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = '11px sans-serif';
    ctx.fillText(`grille ${fmt(step, 3)} mm`, 8, this.h - 8);
  }

  geoAnchor(g) { // [x,y écran, nx, ny] milieu et normale
    if (g.id === HAXIS) { const [ox, oy] = this.toScreen(0, 0); return [Math.min(this.w - 40, Math.max(40, ox + 60)), oy, 0, -1]; }
    if (g.id === VAXIS) { const [ox, oy] = this.toScreen(0, 0); return [ox, Math.min(this.h - 40, Math.max(40, oy - 60)), 1, 0]; }
    if (g.type === 'line') {
      const a = this.toScreen(this.pt(g.p1).x, this.pt(g.p1).y), b = this.toScreen(this.pt(g.p2).x, this.pt(g.p2).y);
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      let nx = -dy / l, ny = dx / l;
      if (ny > 0 || (Math.abs(ny) < 1e-6 && nx < 0)) { nx = -nx; ny = -ny; }
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, nx, ny];
    }
    if (g.type === 'circle') { const c = this.pt(g.c); const [x, y] = this.toScreen(c.x, c.y + g.r); return [x, y, 0, -1]; }
    if (g.type === 'arc') {
      const { c, r, a0, sweep } = arcSweep(this.sk, g); const a = a0 + sweep / 2;
      const [x, y] = this.toScreen(c.x + r * Math.cos(a), c.y + r * Math.sin(a)); return [x, y, Math.cos(a), -Math.sin(a)];
    }
    const p = this.pt(g.p); const [x, y] = this.toScreen(p.x, p.y); return [x, y, 0.7, -0.7];
  }

  drawConstraints(ctx) {
    this.labels = [];
    const sk = this.sk;
    const stack = new Map();
    const slot = (key) => { const n = stack.get(key) || 0; stack.set(key, n + 1); return n; };
    const badge = (c, text, x, y) => {
      ctx.font = 'bold 12px sans-serif';
      const w = Math.max(16, ctx.measureText(text).width + 8), h = 17;
      const sel = this.sel.has('c:' + c.id);
      ctx.fillStyle = sel ? COLORS.sel : 'rgba(150,25,25,0.92)';
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 4); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      this.labels.push({ cid: c.id, x: x - w / 2, y: y - h / 2, w, h });
    };
    const dimLabel = (c, text, x, y) => {
      ctx.font = 'bold 13px sans-serif';
      const w = ctx.measureText(text).width + 10, h = 19;
      const sel = this.sel.has('c:' + c.id);
      ctx.fillStyle = sel ? COLORS.sel : 'rgba(25,30,40,0.85)';
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 4); ctx.fill();
      ctx.strokeStyle = sel ? COLORS.sel : COLORS.cons; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = sel ? '#111' : '#ff8a8a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      this.labels.push({ cid: c.id, x: x - w / 2, y: y - h / 2, w, h });
    };
    const S = (id) => { const p = this.pt(id); return this.toScreen(p.x, p.y); };
    const sym = { horizontal: 'H', vertical: 'V', parallel: '∥', perpendicular: '⊥', equal: '=', tangent: 'T', pointOnObject: '•', symmetric: '⋈', lock: '⚓', coincident: '◎', midpoint: 'M' };
    for (const c of sk.constraints) {
      try {
        if (c.value !== undefined && c.type !== 'lock') {
          let x, y, text = (c.expr ? 'ƒx: ' : '') + fmt(Math.abs(c.value)) + (c.type === 'angle' ? '°' : '');
          ctx.strokeStyle = 'rgba(255,90,90,0.7)'; ctx.lineWidth = 1;
          if (c.type === 'radius' || c.type === 'diameter') {
            const g = geoById(sk, c.g);
            const [ax, ay, nx, ny] = this.geoAnchor(g);
            const cc = S(g.c);
            const r = this.radiusOf(g) * this.view.scale;
            const ux = g.type === 'circle' ? Math.SQRT1_2 : nx, uy = g.type === 'circle' ? -Math.SQRT1_2 : ny;
            x = cc[0] + ux * (r + 22); y = cc[1] + uy * (r + 22);
            ctx.beginPath(); ctx.moveTo(cc[0], cc[1]); ctx.lineTo(cc[0] + ux * r, cc[1] + uy * r); ctx.stroke();
            text = (c.type === 'radius' ? 'R' : '⌀') + text;
            void ax; void ay;
          } else if (c.type === 'angle') {
            const g = geoById(sk, c.g2 !== undefined ? c.g2 : c.g);
            const [ax, ay, nx, ny] = this.geoAnchor(g);
            x = ax + nx * 26; y = ay + ny * 26;
          } else {
            let a, b;
            if (c.g !== undefined && c.a === undefined) { const g = geoById(sk, c.g); a = S(g.p1); b = S(g.p2); }
            else if (c.g !== undefined) { // point-droite
              const g = geoById(sk, c.g); const p = this.pt(c.a), A = this.pt(g.p1), B = this.pt(g.p2);
              const dx = B.x - A.x, dy = B.y - A.y, t = ((p.x - A.x) * dx + (p.y - A.y) * dy) / (dx * dx + dy * dy || 1);
              a = S(c.a); b = this.toScreen(A.x + t * dx, A.y + t * dy);
            } else { a = S(c.a); b = S(c.b); }
            if (c.type === 'distanceX') {
              const yy = Math.min(a[1], b[1]) - 18 - slot('dx' + Math.round(Math.min(a[1], b[1]))) * 24;
              ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0], yy); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0], yy); ctx.moveTo(a[0], yy); ctx.lineTo(b[0], yy); ctx.stroke();
              x = (a[0] + b[0]) / 2; y = yy;
            } else if (c.type === 'distanceY') {
              const xx = Math.max(a[0], b[0]) + 18 + slot('dy' + Math.round(Math.max(a[0], b[0]))) * 30;
              ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(xx, a[1]); ctx.moveTo(b[0], b[1]); ctx.lineTo(xx, b[1]); ctx.moveTo(xx, a[1]); ctx.lineTo(xx, b[1]); ctx.stroke();
              x = xx + 4; y = (a[1] + b[1]) / 2;
            } else {
              const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
              let nx = -dy / l, ny = dx / l; if (ny > 0) { nx = -nx; ny = -ny; }
              const off = 22;
              ctx.beginPath(); ctx.moveTo(a[0] + nx * off, a[1] + ny * off); ctx.lineTo(b[0] + nx * off, b[1] + ny * off); ctx.stroke();
              x = (a[0] + b[0]) / 2 + nx * off; y = (a[1] + b[1]) / 2 + ny * off;
            }
          }
          dimLabel(c, text, x, y);
          continue;
        }
        const t = sym[c.type] || '?';
        const geos = [c.g, c.g1, c.g2].filter((v) => v !== undefined);
        if (geos.length && !(c.type === 'pointOnObject' || c.type === 'symmetric')) {
          for (const gid of geos) {
            const g = geoById(sk, gid);
            const [ax, ay, nx, ny] = this.geoAnchor(g);
            const k = slot('g' + gid);
            badge(c, t, ax + nx * (14 + k * 19), ay + ny * (14 + k * 19));
          }
        } else if (c.a !== undefined) {
          const [x, y] = S(c.a);
          const k = slot('p' + c.a);
          badge(c, t, x + 14 + k * 19, y + 14);
        }
      } catch (e) { /* contrainte orpheline */ }
    }
  }

  drawDraft(ctx) {
    const s = this.cursor;
    if (!s || this.tool === 'select') return;
    const [cx, cy] = this.toScreen(s.x, s.y);
    const d = this.draft;
    ctx.save();
    ctx.strokeStyle = COLORS.draft; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.beginPath();
    const W = (p) => this.toScreen(p.x, p.y);
    if (this.tool === 'line' && d) { const a = W(this.pt(d.last)); ctx.moveTo(a[0], a[1]); ctx.lineTo(cx, cy); }
    if (this.tool === 'rect' && d) { const a = W(d.a); ctx.rect(Math.min(a[0], cx), Math.min(a[1], cy), Math.abs(cx - a[0]), Math.abs(cy - a[1])); }
    if (this.tool === 'circle' && d) { const a = W(d.c); ctx.arc(a[0], a[1], Math.hypot(cx - a[0], cy - a[1]), 0, Math.PI * 2); }
    if (this.tool === 'arc' && d) {
      if (d.stage === 1) { const a = W(d.C); ctx.moveTo(a[0], a[1]); ctx.lineTo(cx, cy); ctx.stroke(); ctx.beginPath(); ctx.arc(a[0], a[1], Math.hypot(cx - a[0], cy - a[1]), 0, Math.PI * 2); ctx.globalAlpha = 0.35; }
      else {
        const C = this.pt(d.c), S0 = this.pt(d.s); const c = W(C);
        const r = Math.hypot(S0.x - C.x, S0.y - C.y) * this.view.scale;
        const a0 = Math.atan2(S0.y - C.y, S0.x - C.x);
        const a1 = Math.atan2(s.y - C.y, s.x - C.x);
        const ccw = (d.acc || 0) >= 0;
        ctx.arc(c[0], c[1], r, -a0, -a1, ccw);
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    // Curseur
    ctx.strokeStyle = s.pid !== undefined && s.pid !== null ? '#ffd400' : COLORS.draft;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, s.pid != null ? 10 : 6, 0, Math.PI * 2);
    ctx.moveTo(cx - 16, cy); ctx.lineTo(cx - 8, cy); ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 16, cy);
    ctx.moveTo(cx, cy - 16); ctx.lineTo(cx, cy - 8); ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, cy + 16);
    ctx.stroke();
    let txt = `${fmt(s.x)} ; ${fmt(s.y)}`;
    if (d && this.tool === 'line') { const a = this.pt(d.last); txt += `   L ${fmt(Math.hypot(s.x - a.x, s.y - a.y))}`; }
    if (d && this.tool === 'circle') txt += `   R ${fmt(Math.hypot(s.x - d.c.x, s.y - d.c.y))}`;
    ctx.font = 'bold 12px sans-serif';
    const tw = ctx.measureText(txt).width + 10;
    const ty = cy - 58 < 4 ? cy + 30 : cy - 58;
    ctx.fillStyle = 'rgba(0,0,0,0.65)'; roundRect(ctx, cx - tw / 2, ty, tw, 20, 5); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, cx, ty + 14); ctx.textAlign = 'left';
    ctx.restore();
  }
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
