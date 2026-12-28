// La zone de dessin : cadre, tissu, rendu du fil, simulation, déplacement et sélection.
import { rgb, hex } from './moteur/profils.js';
import { POINT, SAUT } from './moteur/aiguille.js';

const NUANCES = 5;
export class Vue {
  constructor(cv, h) {
    this.cv = cv; this.x = cv.getContext('2d'); this.h = h; this.k = 3; this.ox = 0; this.oy = 0; this.mode = 'fil'; this.fin = Infinity; this.blocs = []; this.glisse = null; new ResizeObserver(() => this.taille()).observe(cv.parentElement);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });
    cv.addEventListener('pointerdown', (e) => this.bas(e)); cv.addEventListener('pointermove', (e) => this.bouge(e)); cv.addEventListener('pointerup', (e) => this.haut(e)); cv.addEventListener('pointercancel', () => { this.glisse = null; this.dessiner(); }); cv.addEventListener('dblclick', () => this.cadrer());
  }
  taille() { const p = this.cv.parentElement, d = devicePixelRatio || 1, l = p.clientWidth, h = p.clientHeight; if (!l || !h) return; const premier = !this.l; this.l = l; this.hh = h; this.d = d; this.cv.width = l * d; this.cv.height = h * d; if (premier || this.auto) this.cadrer(); else this.dessiner(); }
  cadrer() { const c = this.h.cadre(); if (!this.l) return; this.auto = true; const b = c.forme === 'casquette' ? 1.5 : 1.02; this.k = Math.min(this.l / (c.l * 1.04 + 22), (this.hh - 50) / (c.h * b + 22)); this.ox = this.l / 2; this.oy = (this.hh - 44) / 2 - (c.forme === 'casquette' ? 0.1 * c.h * this.k : 0); this.dessiner(); }
  surDessin() { const b = this.h.resultat()?.boite; if (!b) return this.cadrer(); this.auto = false; this.k = Math.min(this.l / (b.l + 8), this.hh / (b.h + 8), 40); this.ox = this.l / 2 - ((b.x0 + b.x1) / 2) * this.k; this.oy = this.hh / 2 - ((b.y0 + b.y1) / 2) * this.k; this.dessiner(); }
  zoom(f, x = this.l / 2, y = this.hh / 2) { this.auto = false; const k = Math.max(0.4, Math.min(80, this.k * f)); f = k / this.k; this.ox = x - (x - this.ox) * f; this.oy = y - (y - this.oy) * f; this.k = k; this.dessiner(); }
  mm(e) { return [(e.offsetX - this.ox) / this.k, (e.offsetY - this.oy) / this.k]; }
  poignee(b) { return b && [this.ox + b.x1 * this.k + 10, this.oy + b.y1 * this.k + 10]; }
  bas(e) {
    this.cv.setPointerCapture(e.pointerId); const p = this.mm(e), b = this.h.resultat()?.boite, q = this.poignee(b); let t = 'vue';
    if (e.button === 0 && !e.altKey && b) { if (Math.hypot(e.offsetX - q[0], e.offsetY - q[1]) < 14) t = 'echelle'; else if (p[0] > b.x0 && p[0] < b.x1 && p[1] > b.y0 && p[1] < b.y1) t = 'dessin'; } this.glisse = { t, x: e.offsetX, y: e.offsetY, ox: this.ox, oy: this.oy, dx: 0, dy: 0, f: 1, p, bouge: false, multi: e.ctrlKey || e.shiftKey, bouton: e.button };
  }
  bouge(e) {
    const g = this.glisse; if (!g) { const q = this.poignee(this.h.resultat()?.boite); this.cv.style.cursor = q && Math.hypot(e.offsetX - q[0], e.offsetY - q[1]) < 14 ? 'nwse-resize' : ''; return; } const dx = e.offsetX - g.x, dy = e.offsetY - g.y; if (!g.bouge && Math.hypot(dx, dy) < 4) return; g.bouge = true;
    if (g.t === 'vue') { this.auto = false; this.ox = g.ox + dx; this.oy = g.oy + dy; } else if (g.t === 'dessin') { g.dx = dx / this.k; g.dy = dy / this.k; const b = this.h.resultat().boite, s = 6 / this.k; for (const [c, a] of [[(b.x0 + b.x1) / 2, 'dx'], [(b.y0 + b.y1) / 2, 'dy']]) if (Math.abs(c + g[a]) < s) g[a] = -c; } else { const b = this.h.resultat().boite, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, p = this.mm(e); g.f = Math.max(0.05, Math.hypot(p[0] - cx, p[1] - cy) / Math.hypot(g.p[0] - cx, g.p[1] - cy)); } this.dessiner();
  }
  haut(e) { const g = this.glisse; this.glisse = null; if (!g) return; if (!g.bouge) { if (g.bouton === 0) this.h.clic(this.mm(e), g.multi, 5 / this.k); return; } if (g.t === 'dessin') this.h.deplacer(g.dx, g.dy); else if (g.t === 'echelle') this.h.echelle(g.f); else this.dessiner(); }

  /** Prépare les tracés du fil, par bloc et par orientation (reflets). */
  charger(r, couleurs) {
    this.r = r; this.blocs = []; if (!r) return this.dessiner(); const v = r.v;
    for (const b of r.blocs) { let i = b.de * 3, x = null, y = null; for (let j = i - 3; j >= 0; j -= 3) if (v[j + 2] <= SAUT) { x = v[j]; y = v[j + 1]; break; } this.blocs.push({ ...b, ...tracer(v, i, b.a * 3, x, y), c: teintes(couleurs(b.fil)) }); }
    this.dessiner();
  }
  dessiner() { if (this.prevu) return; this.prevu = requestAnimationFrame(() => { this.prevu = 0; this.peindre(); }); }
  peindre(x = this.x, o = {}) {
    if (!this.l && !o.l) return; const d = o.d ?? this.d, k = o.k ?? this.k, ox = o.ox ?? this.ox, oy = o.oy ?? this.oy, c = this.h.cadre(), t = this.h.tissu(), g = this.glisse; x.setTransform(d, 0, 0, d, 0, 0); if (o.l) { x.fillStyle = o.fond || t.fond; x.fillRect(0, 0, o.l, o.h); } else x.clearRect(0, 0, this.l, this.hh); x.setTransform(d * k, 0, 0, d * k, d * ox, d * oy); if (!o.l) dessinerCadre(x, c, t, k);
    const b = this.r?.boite; x.save(); if (g?.bouge && b && !o.l) { if (g.t === 'dessin') x.translate(g.dx, g.dy); if (g.t === 'echelle') { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; x.translate(cx, cy); x.scale(g.f, g.f); x.translate(-cx, -cy); } }
    x.lineCap = 'round'; x.lineJoin = 'round'; const mode = o.l ? 'fil' : this.mode;
    if (mode === 'dessin') this.formes(x); else for (const q of this.blocs) { if (q.de >= this.fin && !o.l) break; if (q.a <= this.fin || o.l) bloc(x, q, mode, k); else this.partiel(x, q, mode, k); }
    if (!o.l) { this.selection(x, k); } x.restore(); if (o.l) return;
    if (b && !(g?.bouge && g.t !== 'vue')) { x.setTransform(d, 0, 0, d, 0, 0); x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 3; const a = [ox + b.x0 * k - 5, oy + b.y0 * k - 5, b.l * k + 10, b.h * k + 10]; x.strokeRect(...a); x.strokeStyle = '#2b3140'; x.lineWidth = 1; x.setLineDash([4, 4]); x.strokeRect(...a); x.setLineDash([]); const p = this.poignee(b); x.fillStyle = '#fff'; x.beginPath(); x.arc(p[0], p[1], 7, 0, 7); x.fill(); x.strokeStyle = '#d9486a'; x.lineWidth = 2.5; x.stroke(); }
    if (this.fin < Infinity && this.r) { const v = this.r.v; let i = Math.min(v.length / 3 - 1, Math.floor(this.fin)); while (i > 0 && v[i * 3 + 2] > SAUT) i--; x.setTransform(d, 0, 0, d, 0, 0); const X = ox + v[i * 3] * k, Y = oy + v[i * 3 + 1] * k; x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath(); x.moveTo(X, Y - 26); x.lineTo(X, Y); x.stroke(); x.strokeStyle = '#d9486a'; x.lineWidth = 2; x.stroke(); }
  }
  partiel(x, q, mode, k) { bloc(x, { ...q, ...tracer(this.r.v, q.de * 3, Math.min(q.a, Math.floor(this.fin)) * 3, null, null) }, mode, k); }
  formes(x) { for (const f of this.h.formes()) { x.beginPath(); trace(x, f); if (f.genre === 'trait') { x.strokeStyle = f.couleur; x.lineWidth = Math.max(0.2, f.larg); x.stroke(); } else { x.fillStyle = f.couleur; x.fill(f.regle === 'nonzero' ? 'nonzero' : 'evenodd'); } } }
  selection(x, k) { for (const f of this.h.formes(true)) { x.beginPath(); trace(x, f); x.strokeStyle = '#fff'; x.lineWidth = 4 / k; x.stroke(); x.strokeStyle = '#d9486a'; x.lineWidth = 2 / k; x.stroke(); } }
  /** Image PNG du dessin brodé, pour la fiche. */
  image(l = 900) { const b = this.r?.boite; if (!b) return null; const m = 6, k = Math.min(l / (b.l + 2 * m), l / (b.h + 2 * m)), L = Math.round((b.l + 2 * m) * k), H = Math.round((b.h + 2 * m) * k), c = document.createElement('canvas'); c.width = L; c.height = H; this.peindre(c.getContext('2d'), { l: L, h: H, d: 1, k, ox: (m - b.x0) * k, oy: (m - b.y0) * k }); return c.toDataURL('image/png'); }
}
const nuance = (dx, dy) => { const a = Math.abs(Math.cos(Math.atan2(dy, dx) + 0.6)); return Math.min(NUANCES - 1, Math.floor(a * NUANCES)); };
function teintes(h) { const [r, g, b] = rgb(h), mel = (f, v) => hex(r + (v - r) * f, g + (v - g) * f, b + (v - b) * f), clair = (r * 0.3 + g * 0.6 + b * 0.1) / 255; return { base: h, ombre: mel(clair > 0.85 ? 0.22 : 0.42, 0), n: Array.from({ length: NUANCES }, (_, i) => (i < 2 ? mel(0.14 - i * 0.07, 0) : mel((i - 2) * (clair < 0.2 ? 0.13 : 0.1), 255))) }; }
/** Tracés par lots successifs de 120 points : les sous-couches restent sous les points du dessus. */
function tracer(v, i, fin, x, y) {
  const lots = [], tout = new Path2D(), sauts = new Path2D(); let lot = null, n = 0;
  for (; i < fin; i += 3) { const c = v[i + 2]; if (c > SAUT) continue; const X = v[i], Y = v[i + 1]; if (x !== null) { if (c === POINT) { if (!lot || n++ > 120 || Math.abs(nuance(X - x, Y - y) - lot.d) > 1) { lot = { t: new Path2D(), n: [], d: nuance(X - x, Y - y) }; lots.push(lot); n = 0; } const p = (lot.n[nuance(X - x, Y - y)] ||= new Path2D()); for (const q of [p, lot.t, tout]) { q.moveTo(x, y); q.lineTo(X, Y); } } else { sauts.moveTo(x, y); sauts.lineTo(X, Y); } } x = X; y = Y; }
  return { lots, tout, sauts };
}
function bloc(x, q, mode, k) {
  if (mode === 'fil') for (const l of q.lots) { x.strokeStyle = q.c.ombre; x.lineWidth = 0.42; x.stroke(l.t); l.n.forEach((p, i) => { x.strokeStyle = q.c.n[i]; x.lineWidth = 0.29; x.stroke(p); }); }
  else { x.strokeStyle = q.c.base; x.lineWidth = Math.max(0.05, 1 / k); x.stroke(q.tout); x.setLineDash([3 / k, 3 / k]); x.strokeStyle = '#17a673'; x.stroke(q.sauts); x.setLineDash([]); }
}
function trace(x, f) { for (const l of f.geo) { l.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); if (f.genre !== 'trait' || f.ferme) x.closePath(); } }
function dessinerCadre(x, c, t, k) {
  const l = c.l, h = c.h, m = c.marge || 0, forme = (e) => { x.beginPath(); if (c.forme === 'rond') x.ellipse(0, 0, l / 2 + e, h / 2 + e, 0, 0, 7); else x.roundRect(-l / 2 - e, -h / 2 - e, l + 2 * e, h + 2 * e, Math.max(2, 12 + e)); };
  if (c.forme === 'casquette') { // visière sous la zone brodée
    x.beginPath(); x.moveTo(-95, h / 2 + 6); x.quadraticCurveTo(0, h / 2 + 62, 95, h / 2 + 6); x.quadraticCurveTo(0, h / 2 + 22, -95, h / 2 + 6); x.fillStyle = 'rgba(120,135,160,.35)'; x.fill(); }
  x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 14; x.shadowOffsetY = 3; forme(7); x.fillStyle = '#c9ced6'; x.fill(); x.shadowColor = 'transparent'; forme(0); x.fillStyle = t.fond; x.fill(); x.lineWidth = 1.2 / k; x.strokeStyle = 'rgba(0,0,0,.35)'; x.stroke();
  const clair = rgb(t.fond).reduce((a, b) => a + b, 0) > 380, enc = clair ? 'rgba(20,28,44,' : 'rgba(255,255,255,'; x.save(); forme(0); x.clip(); x.lineWidth = 1 / k; x.strokeStyle = enc + '.09)'; x.beginPath(); for (let i = -Math.floor(l / 20) * 10; i <= l / 2; i += 10) { x.moveTo(i, -h / 2); x.lineTo(i, h / 2); } for (let i = -Math.floor(h / 20) * 10; i <= h / 2; i += 10) { x.moveTo(-l / 2, i); x.lineTo(l / 2, i); } x.stroke(); x.strokeStyle = enc + '.3)'; x.beginPath(); x.moveTo(-l / 2, 0); x.lineTo(l / 2, 0); x.moveTo(0, -h / 2); x.lineTo(0, h / 2); x.stroke(); x.restore();
  x.setLineDash([6 / k, 5 / k]); x.lineWidth = 1.5 / k; x.strokeStyle = enc + '.55)'; forme(-m); x.stroke(); if (c.conseilL) { x.strokeStyle = '#e8a33d'; x.strokeRect(-c.conseilL / 2, -c.conseilH / 2, c.conseilL, c.conseilH); } x.setLineDash([]);
}
