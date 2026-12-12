/* SVG Studio — éditeur SVG dans l'esprit d'Inkscape : cœur de l'application */
'use strict';
const VERSION = '@@VERSION@@';
const SVGNS = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const INK = 'http://www.inkscape.org/namespaces/inkscape';
const SODI = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const { M } = Geom;
const fmt = Geom.fmt;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- utilitaires DOM
function mk(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  if (attrs) for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const ICONS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  panels: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  select: '<path d="M6 3l12 9-5.5 1 3 6-2.4 1.2-3-6L6 18z" fill="currentColor" fill-opacity=".15"/>',
  node: '<path d="M4 18C7 5 15 19 20 6"/><rect x="2.5" y="16.5" width="3" height="3" fill="currentColor"/><rect x="18.5" y="4.5" width="3" height="3" fill="currentColor"/><path d="M12 12.5 16 9" stroke-dasharray="1.5 1.5"/><circle cx="16" cy="9" r="1.3"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="6.5"/>',
  star: '<path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/>',
  spiral: '<path d="M12 12a1.5 1.5 0 0 1 3 0 3 3 0 0 1-6 0 4.5 4.5 0 0 1 9 0 6 6 0 0 1-12 0 7.5 7.5 0 0 1 15 0"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="m14 7 3 3"/>',
  pen: '<path d="M4 20c5-1 7-4 8-7"/><path d="m12 13 1.5-6.5L19 4l1 1-2.5 5.5z"/><circle cx="4" cy="20" r="1.3" fill="currentColor"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  dropper: '<path d="m14 4 6 6"/><path d="M17 7 8 16H6v-2l9-9"/><path d="M6 16l-2 4 4-2"/>',
  measure: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M8 10.5h5M10.5 8v5"/>',
  zoomout: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M8 10.5h5"/>',
  group: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="2.5 2"/><rect x="6" y="6" width="7" height="6"/><circle cx="15" cy="15" r="3.5"/>',
  ungroup: '<rect x="3" y="3" width="8" height="7"/><circle cx="16" cy="16" r="4"/><path d="M14 4h6v6" stroke-dasharray="2 2"/>',
  top: '<path d="M5 4h14M12 20V8M7 13l5-5 5 5"/>',
  raise: '<path d="M12 19V6M7 11l5-5 5 5"/>',
  lower: '<path d="M12 5v13M7 13l5 5 5-5"/>',
  bottom: '<path d="M5 20h14M12 4v12M7 11l5 5 5-5"/>',
  rotcw: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  rotccw: '<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 4v7h7"/>',
  fliph: '<path d="M12 3v18"/><path d="M9 7 4 17h5zM15 7l5 10h-5z"/>',
  flipv: '<path d="M3 12h18"/><path d="M7 9 17 4v5zM7 15l10 5v-5z"/>',
  del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  ratio: '<rect x="4" y="7" width="16" height="10" rx="1"/><path d="M8 12h8"/><path d="m14 10 2 2-2 2M10 10l-2 2 2 2"/>',
  multi: '<rect x="3" y="3" width="10" height="10" rx="1"/><rect x="11" y="11" width="10" height="10" rx="1"/><path d="M16 14v4M14 16h4"/>',
  snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 4h3v7M15 4h3"/><path d="M15 11V4"/>',
  grid: '<path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><rect x="3" y="3" width="18" height="18" rx="1"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
  layer: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  xml: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  fill: '<path d="M5 12 12 5l7 7-7 7z" fill="currentColor" fill-opacity=".35"/><path d="M19 15s2 2.4 2 3.5a2 2 0 0 1-4 0c0-1.1 2-3.5 2-3.5z"/>',
  align: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>',
  transform: '<rect x="4" y="4" width="10" height="10" stroke-dasharray="2 2"/><path d="M9 20h11V9"/><path d="m14 14 6 6"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  export: '<path d="M12 4v11M7 9l5-5 5 5"/><path d="M5 15v5h14v-5"/>',
  open: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2"/><path d="M3 9h18l-2 10H5z"/>',
};
function ic(name) {
  const t = document.createElementNS(SVGNS, 'svg');
  t.setAttribute('viewBox', '0 0 24 24'); t.setAttribute('class', 'ic');
  t.innerHTML = ICONS[name] || '';
  return t;
}
function ib(icon, title, onclick, extra) {
  const b = h('button', Object.assign({ class: 'ib', title, 'aria-label': title, onclick }, extra || {}));
  b.append(ic(icon));
  return b;
}
function tb(label, onclick, cls, title) { return h('button', { class: 'tb ' + (cls || ''), onclick, title: title || null }, label); }

let toastTimer = 0;
function toast(msg, ms) {
  const t = $('ss-toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2200);
}

// ---------------------------------------------------------------- état
const S = {
  doc: null, name: 'dessin.svg', sel: [], ctx: null, tool: null, toolName: 'select',
  zoom: 1, panX: 0, panY: 0, V: M.id(),
  vb: { x: 0, y: 0, w: 100, h: 100 }, wPx: 100, hPx: 100, upp: 1, unit: 'px',
  style: { fill: '#3d8bfd', stroke: '#000000', sw: null },
  palTarget: 'fill', grid: false, gridSize: null, snap: true, snapGrid: true, snapObj: true, snapNodes: true, snapPage: true, snapAngle: true,
  keepRatio: false, multi: false, handleMode: 'scale', rotCenter: null, optimize: true, outline: false, dirty: false,
  rectRx: 0, star: { poly: false, corners: 5, ratio: 0.5, round: 0 }, spiral: { turns: 3, div: 1, inner: 0 },
  pencil: { smooth: 8, mode: 'bezier' }, pen: { mode: 'bezier' },
  text: { family: 'sans-serif', size: null, bold: false, italic: false, align: 'start', lh: 1.25 },
  dropper: 'fill', clip: null, snapMark: null, scaleStroke: true,
};

// ---------------------------------------------------------------- document
function newDocText(w, hgt, unit) {
  w = w || 210; hgt = hgt || 297; unit = unit || 'mm';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="${INK}" xmlns:sodipodi="${SODI}" width="${w}${unit}" height="${hgt}${unit}" viewBox="0 0 ${w} ${hgt}" version="1.1" id="svg1"><sodipodi:namedview id="namedview1" pagecolor="#ffffff" bordercolor="#000000" borderopacity="0.25" inkscape:document-units="${unit}"/><defs id="defs1"/><g inkscape:label="Calque 1" inkscape:groupmode="layer" id="layer1"/></svg>`;
}
function sanitize(root) {
  // Les scripts et gestionnaires d'événements d'un fichier ne doivent pas s'exécuter dans l'éditeur.
  let removed = 0;
  root.querySelectorAll('script').forEach((s) => { s.remove(); removed++; });
  const all = [root, ...root.querySelectorAll('*')];
  for (const e of all) {
    for (const a of [...e.attributes]) {
      if (/^on/i.test(a.localName)) { e.removeAttributeNode(a); removed++; }
      else if ((a.localName === 'href') && /^\s*javascript:/i.test(a.value)) { e.removeAttributeNode(a); removed++; }
    }
  }
  return removed;
}
function parseSVG(text) {
  const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = dom.documentElement;
  if (!root || root.localName !== 'svg' || root.namespaceURI !== SVGNS || dom.getElementsByTagName('parsererror').length) {
    throw new Error('Ce fichier n\'est pas un SVG valide');
  }
  return root;
}
function loadSVGText(text, name, keepHistory) {
  const root = parseSVG(text);
  const removed = sanitize(root);
  const el = document.importNode(root, true);
  S.gridSize = null; S.style.sw = null; S.text.size = null;
  setDoc(el);
  if (name) S.name = name;
  if (!keepHistory) resetHistory();
  S.dirty = false;
  updateTitle();
  if (S.tool && S.tool.reset) S.tool.reset();
  fitPage();
  onSelChange();
  if (removed) toast('Scripts retirés du fichier pour la sécurité');
}
function setDoc(el) {
  const vp = $('ss-viewport');
  if (S.doc && S.doc.parentNode) S.doc.remove();
  vp.appendChild(el);
  S.doc = el;
  refreshDocInfo();
  const ls = layers();
  let cur = null;
  const nv = namedview();
  const cl = nv && nv.getAttributeNS(INK, 'current-layer');
  if (cl) cur = getById(cl);
  S.ctx = cur && isLayer(cur) ? cur : (ls.length ? ls[ls.length - 1] : S.doc);
  S.sel = [];
}
function refreshDocInfo() {
  const d = S.doc;
  let vb = null;
  const vbA = d.getAttribute('viewBox');
  if (vbA) {
    const v = vbA.trim().split(/[\s,]+/).map(Number);
    if (v.length === 4 && v[2] > 0 && v[3] > 0) vb = { x: v[0], y: v[1], w: v[2], h: v[3] };
  }
  const wA = d.getAttribute('width'), hA = d.getAttribute('height');
  let w = Geom.toPx(wA), hh = Geom.toPx(hA);
  if (w === null && vb) w = (hh !== null) ? hh * vb.w / vb.h : vb.w;
  if (hh === null && vb) hh = w * vb.h / vb.w;
  if (w === null || hh === null || !(w > 0) || !(hh > 0)) {
    let bb = null;
    try { bb = d.getBBox(); } catch (e) { /* vide */ }
    w = w > 0 ? w : (bb && bb.width ? Math.ceil(bb.x + bb.width) : 800);
    hh = hh > 0 ? hh : (bb && bb.height ? Math.ceil(bb.y + bb.height) : 600);
  }
  if (!wA || /%/.test(wA)) d.setAttribute('width', fmt(w));
  if (!hA || /%/.test(hA)) d.setAttribute('height', fmt(hh));
  if (!vb) vb = { x: 0, y: 0, w, h: hh };
  S.vb = vb; S.wPx = w; S.hPx = hh; S.upp = vb.w / w;
  const lu = Geom.parseLength(d.getAttribute('width'));
  S.unit = lu && Geom.UNITS[lu.unit] ? lu.unit : 'px';
  if (S.gridSize === null) S.gridSize = niceGrid();
  const page = $('ss-page'), sh = $('ss-page-shadow');
  for (const r of [page, sh]) { r.setAttribute('width', w); r.setAttribute('height', hh); }
  const nv = namedview();
  let pc = (nv && nv.getAttribute('pagecolor')) || '#ffffff';
  const checker = nv && nv.getAttributeNS(INK, 'pagecheckerboard');
  page.setAttribute('fill', checker === 'true' || checker === '1' ? 'url(#ss-checker)' : pc);
}
function niceGrid() {
  // ~ 5 mm ou 10 px exprimés en unités utilisateur, arrondis
  const target = (S.unit === 'mm' || S.unit === 'cm') ? Geom.UNITS.mm * 5 : (S.unit === 'in' ? 24 : 10);
  const u = target * S.upp;
  const p = Math.pow(10, Math.floor(Math.log10(u)));
  const n = u / p;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
}
const u2d = (v) => v / S.upp / Geom.UNITS[S.unit];
const d2u = (v) => v * Geom.UNITS[S.unit] * S.upp;
const defaultSW = () => (S.style.sw !== null && S.style.sw !== undefined ? S.style.sw : +fmt(S.upp, 6));

function namedview() { for (const c of S.doc.children) if (c.localName === 'namedview') return c; return null; }
function ensureNamedview() {
  let nv = namedview();
  if (!nv) { nv = document.createElementNS(SODI, 'sodipodi:namedview'); nv.setAttribute('id', newId('namedview')); nv.setAttribute('pagecolor', '#ffffff'); S.doc.insertBefore(nv, S.doc.firstChild); }
  return nv;
}
function defs() {
  for (const c of S.doc.children) if (c.localName === 'defs') return c;
  const d = mk('defs', { id: newId('defs') });
  const nv = namedview();
  S.doc.insertBefore(d, nv ? nv.nextSibling : S.doc.firstChild);
  return d;
}
const isLayer = (e) => !!e && e.nodeType === 1 && e.localName === 'g' && e.getAttributeNS(INK, 'groupmode') === 'layer';
function layers(parent) { return [...(parent || S.doc).children].filter(isLayer); }
function layerOf(e) { while (e && e !== S.doc) { if (isLayer(e)) return e; e = e.parentNode; } return S.doc; }
function labelOf(e) {
  if (!e) return '';
  if (e === S.doc) return 'Racine';
  return e.getAttributeNS(INK, 'label') || e.getAttribute('id') || e.localName;
}
function getById(id) {
  if (!id || !S.doc) return null;
  for (const e of S.doc.querySelectorAll('[id]')) if (e.getAttribute('id') === id) return e;
  return null;
}
function allIds() { const s = new Set(); if (S.doc) for (const e of S.doc.querySelectorAll('[id]')) s.add(e.getAttribute('id')); return s; }
let idCache = null;
function newId(prefix) {
  const ids = idCache || allIds();
  let n = 1;
  while (ids.has(prefix + n)) n++;
  ids.add(prefix + n);
  return prefix + n;
}
function withIdCache(fn) { idCache = allIds(); try { return fn(); } finally { idCache = null; } }
const RENDERABLE = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'use', 'image', 'g', 'svg', 'a', 'switch', 'foreignObject']);
const isRenderable = (e) => e && e.nodeType === 1 && e.namespaceURI === SVGNS && RENDERABLE.has(e.localName);
function isHidden(e) {
  for (let x = e; x && x !== S.doc; x = x.parentNode) {
    if (x.getAttribute && (x.getAttribute('display') === 'none' || /display\s*:\s*none/.test(x.getAttribute('style') || ''))) return true;
  }
  return false;
}
function isLocked(e) {
  for (let x = e; x && x !== S.doc; x = x.parentNode) {
    if (x.getAttributeNS && x.getAttributeNS(SODI, 'insensitive') === 'true') return true;
  }
  return false;
}
function sortDoc(els) {
  return [...els].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}
function pathOf(e) {
  const p = [];
  while (e && e !== S.doc && e.parentNode) { p.unshift([...e.parentNode.children].indexOf(e)); e = e.parentNode; }
  return e === S.doc ? p : null;
}
function byPath(p) {
  if (!p) return null;
  let e = S.doc;
  for (const i of p) { e = e && e.children[i]; if (!e) return null; }
  return e;
}

// ---------------------------------------------------------------- matrices & boîtes
function localM(el) { return M.parse(el.getAttribute && el.getAttribute('transform')); }
function setLocalM(el, m) { const s = M.toString(m); if (s) el.setAttribute('transform', s); else el.removeAttribute('transform'); }
function ctmDoc(el) {
  if (!el || el === S.doc) return M.id();
  const a = el.getScreenCTM && el.getScreenCTM(), d = S.doc.getScreenCTM();
  if (a && d && !isHidden(el)) return M.mul(M.inv(M.from(d)), M.from(a));
  let m = M.id();
  for (let e = el; e && e !== S.doc; e = e.parentNode) m = M.mul(localM(e), m);
  return m;
}
function xformRect(b, m) {
  const pts = [M.apply(m, { x: b.x, y: b.y }), M.apply(m, { x: b.x + b.width, y: b.y }), M.apply(m, { x: b.x, y: b.y + b.height }), M.apply(m, { x: b.x + b.width, y: b.y + b.height })];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
function unionRect(rs) {
  rs = rs.filter(Boolean);
  if (!rs.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rs) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
function bboxDoc(el) {
  let b;
  try { b = el.getBBox(); } catch (e) { return null; }
  if (!b) return null;
  let r = xformRect(b, ctmDoc(el));
  return r;
}
function visualBBox(el) {
  const r = bboxDoc(el);
  if (!r) return null;
  let sw = 0;
  try {
    const cs = getComputedStyle(el);
    if (cs.stroke && cs.stroke !== 'none') sw = parseFloat(cs.strokeWidth) || 0;
  } catch (e) { /* */ }
  if (!sw || el.localName === 'g') return r;
  const m = ctmDoc(el), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * sw / 2;
  return { x: r.x - k, y: r.y - k, width: r.width + 2 * k, height: r.height + 2 * k };
}
function selBBox(els) { return unionRect((els || S.sel).map(bboxDoc)); }
function drawingBBox() {
  const els = [];
  const walk = (p) => { for (const c of p.children) { if (isLayer(c)) { if (!isHidden(c)) walk(c); } else if (isRenderable(c) && !isHidden(c)) els.push(c); } };
  walk(S.doc);
  return selBBox(els);
}
const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

// ---------------------------------------------------------------- styles
function getSt(el, prop) {
  const st = Geom.parseStyle(el.getAttribute('style'));
  if (st[prop] !== undefined) return st[prop];
  const a = el.getAttribute(prop);
  return a === null ? null : a;
}
function setSt(el, prop, val) {
  const st = Geom.parseStyle(el.getAttribute('style'));
  if (val === null || val === undefined || val === '') delete st[prop]; else st[prop] = String(val);
  const s = Geom.styleToString(st);
  if (s) el.setAttribute('style', s); else el.removeAttribute('style');
  if (el.hasAttribute(prop)) el.removeAttribute(prop);
}
function compSt(el, prop) { try { return getComputedStyle(el).getPropertyValue(prop).trim(); } catch (e) { return ''; } }
const PAINT_PROPS = new Set(['fill', 'stroke', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'marker-start', 'marker-mid', 'marker-end']);
function setStDeep(el, prop, val) {
  setSt(el, prop, val);
  const inheritable = PAINT_PROPS.has(prop);
  if (inheritable && (el.localName === 'g' || el.localName === 'text' || el.localName === 'a' || el.localName === 'switch')) {
    for (const c of el.querySelectorAll('*')) { if (getSt(c, prop) !== null) setSt(c, prop, null); }
  }
}
/** Valeur affichable d'une peinture : '#rrggbb', 'none', 'url(#id)' ou null */
function paintOf(el, which) {
  let v = compSt(el, which);
  if (!v) return null;
  if (v === 'none') return 'none';
  const m = /url\(["']?#([^"')]+)["']?\)/.exec(v);
  if (m) return 'url(#' + m[1] + ')';
  const c = Geom.parseColor(v);
  return c ? Geom.toHex(c) : v;
}
function newShapeStyle() {
  return `fill:${S.style.fill};stroke:${S.style.stroke};stroke-width:${fmt(defaultSW(), 6)}`;
}
function newLineStyle() {
  const st = S.style.stroke === 'none' ? '#000000' : S.style.stroke;
  return `fill:none;stroke:${st};stroke-width:${fmt(defaultSW(), 6)};stroke-linecap:round;stroke-linejoin:round`;
}

// ---------------------------------------------------------------- vue (zoom, défilement)
function stageRect() { return $('ss-stage').getBoundingClientRect(); }
function applyView() {
  $('ss-viewport').setAttribute('transform', `translate(${S.panX},${S.panY}) scale(${S.zoom})`);
  $('ss-zoomlbl').textContent = Math.round(S.zoom * 100) + ' %';
  drawOverlay();
}
function zoomAt(f, sx, sy) {
  const r = stageRect();
  if (sx === undefined) { sx = r.width / 2; sy = r.height / 2; }
  const nz = Math.min(256, Math.max(0.02, S.zoom * f));
  S.panX = sx - (sx - S.panX) * nz / S.zoom;
  S.panY = sy - (sy - S.panY) * nz / S.zoom;
  S.zoom = nz;
  applyView();
}
/** Cadre une boîte exprimée en unités utilisateur du document */
function fitDocRect(r, margin) {
  if (!r || !(r.width > 0 || r.height > 0)) return;
  const sr = stageRect();
  const k = 1 / S.upp; // unités utilisateur → px de page
  const x = (r.x - S.vb.x) * k, y = (r.y - S.vb.y) * k, w = Math.max(r.width * k, 1), hh = Math.max(r.height * k, 1);
  const m = margin === undefined ? 0.9 : margin;
  S.zoom = Math.min(256, Math.max(0.02, Math.min(sr.width / w, sr.height / hh) * m));
  S.panX = sr.width / 2 - (x + w / 2) * S.zoom;
  S.panY = sr.height / 2 - (y + hh / 2) * S.zoom;
  applyView();
}
function fitPage() { fitDocRect({ x: S.vb.x, y: S.vb.y, width: S.vb.w, height: S.vb.h }); }
function fitDrawing() { const b = drawingBBox(); if (b) fitDocRect(b); else fitPage(); }
function fitSelection() { const b = selBBox(); if (b) fitDocRect(b, 0.7); else fitDrawing(); }
function zoom11() {
  const sr = stageRect();
  const cx = (sr.width / 2 - S.panX) / S.zoom, cy = (sr.height / 2 - S.panY) / S.zoom;
  S.zoom = 1; S.panX = sr.width / 2 - cx; S.panY = sr.height / 2 - cy; applyView();
}
/** Point écran (client) → document */
function toDoc(cx, cy) {
  const m = S.doc.getScreenCTM();
  return M.apply(M.inv(M.from(m)), { x: cx, y: cy });
}
function updateV() {
  const st = $('ss-stage').getScreenCTM(), dm = S.doc.getScreenCTM();
  if (st && dm) S.V = M.mul(M.inv(M.from(st)), M.from(dm));
  return S.V;
}
const scr = (p) => M.apply(S.V, p);
const scrScale = () => Math.hypot(S.V.a, S.V.b) || 1;
function viewCenterDoc() { const r = stageRect(); return toDoc(r.left + r.width / 2, r.top + r.height / 2); }

// ---------------------------------------------------------------- sélection
function setSel(arr, silent) {
  S.sel = arr.filter((e) => e && S.doc.contains(e) && e !== S.doc);
  S.rotCenter = null;
  if (!silent) onSelChange();
}
function onSelChange() {
  if (S.tool && S.tool.onSel) S.tool.onSel();
  scheduleOverlay();
  updateStyleInd();
  updateStatus();
  refreshCtl();
  if (typeof refreshPanel === 'function') refreshPanel();
}
function setCtx(e) {
  if (!e) e = S.doc;
  S.ctx = e;
  if (isLayer(e)) {
    const nv = namedview();
    if (nv && e.id) nv.setAttributeNS(INK, 'inkscape:current-layer', e.id);
  }
  updateStatus();
}
function objFromTarget(t) {
  if (!t || !S.doc || !S.doc.contains(t) || t === S.doc) return null;
  for (let x = t; x && x !== S.doc; x = x.parentNode) {
    const tag = x.localName;
    if (tag === 'defs' || tag === 'clipPath' || tag === 'mask' || tag === 'marker' || tag === 'pattern' || tag === 'symbol' || tag === 'metadata') return null;
  }
  if (isLocked(t)) return null;
  // Objet de premier niveau dans le contexte courant
  for (let x = t; x && x !== S.doc; x = x.parentNode) if (x.parentNode === S.ctx && !isLayer(x)) return x;
  // Sinon : objet de premier niveau de son calque (on change de calque, comme Inkscape)
  for (let x = t; x && x !== S.doc; x = x.parentNode) {
    const p = x.parentNode;
    if ((isLayer(p) || p === S.doc) && !isLayer(x)) { setCtx(p); return x; }
  }
  return null;
}
function hitAt(cx, cy, raw) {
  const pick = (x, y) => { const t = document.elementFromPoint(x, y); return raw ? (S.doc.contains(t) && t !== S.doc && !isLocked(t) ? t : null) : objFromTarget(t); };
  let o = pick(cx, cy);
  if (o) return o;
  for (const r of [7, 14]) for (let a = 0; a < 8; a++) {
    o = pick(cx + r * Math.cos(a * Math.PI / 4), cy + r * Math.sin(a * Math.PI / 4));
    if (o) return o;
  }
  return null;
}
function selectAll(allLayers) {
  const out = [];
  const take = (p) => { for (const c of p.children) { if (isLayer(c)) { if (allLayers && !isHidden(c) && !isLocked(c)) take(c); } else if (isRenderable(c) && !isHidden(c) && !isLocked(c)) out.push(c); } };
  if (allLayers) take(S.doc); else take(S.ctx);
  setSel(out);
}
function invertSel() {
  const cur = new Set(S.sel), out = [];
  for (const c of S.ctx.children) if (!isLayer(c) && isRenderable(c) && !cur.has(c) && !isHidden(c) && !isLocked(c)) out.push(c);
  setSel(out);
}
function describe(el) {
  const names = { path: 'Chemin', rect: 'Rectangle', circle: 'Cercle', ellipse: 'Ellipse', line: 'Ligne', polyline: 'Polyligne', polygon: 'Polygone', text: 'Texte', use: 'Clone', image: 'Image', g: 'Groupe', svg: 'SVG', a: 'Lien' };
  let s = names[el.localName] || el.localName;
  if (el.localName === 'g') s += ' de ' + el.children.length + ' objet' + (el.children.length > 1 ? 's' : '');
  if (el.localName === 'path') { const n = (el.getAttribute('d') || '').match(/[MLCSQTAHVZmlcsqtahvz]/g); if (n) s += ' (' + Geom.parsePath(el.getAttribute('d')).filter((x) => x.c !== 'Z').length + ' nœuds)'; }
  return s;
}

// ---------------------------------------------------------------- historique
const H = { stack: [], idx: -1 };
function snapshot() { return new XMLSerializer().serializeToString(S.doc); }
function resetHistory() { H.stack = [{ svg: snapshot(), sel: [], ctx: pathOf(S.ctx) }]; H.idx = 0; updateUndoButtons(); }
function commit() {
  H.stack.length = H.idx + 1;
  H.stack.push({ svg: snapshot(), sel: S.sel.map(pathOf), ctx: pathOf(S.ctx) });
  if (H.stack.length > 80) H.stack.shift();
  H.idx = H.stack.length - 1;
  S.dirty = true;
  updateTitle(); updateUndoButtons(); scheduleAutosave();
  onSelChange();
}
function restoreState(st) {
  const root = document.importNode(parseSVG(st.svg), true);
  const keepView = { z: S.zoom, x: S.panX, y: S.panY };
  setDoc(root);
  S.zoom = keepView.z; S.panX = keepView.x; S.panY = keepView.y;
  const c = byPath(st.ctx);
  S.ctx = c && (isLayer(c) || c === S.doc || c.localName === 'g') ? c : S.ctx;
  S.sel = (st.sel || []).map(byPath).filter(Boolean);
  if (S.tool && S.tool.reset) S.tool.reset();
  applyView(); onSelChange(); updateUndoButtons(); scheduleAutosave();
}
function undo() {
  if (S.tool && S.tool.busy && S.tool.busy()) { S.tool.cancel(); drawOverlay(); return; }
  if (H.idx <= 0) { toast('Rien à annuler'); return; }
  H.idx--; restoreState(H.stack[H.idx]); S.dirty = true; updateTitle();
}
function redo() {
  if (H.idx >= H.stack.length - 1) { toast('Rien à rétablir'); return; }
  H.idx++; restoreState(H.stack[H.idx]); S.dirty = true; updateTitle();
}
function updateUndoButtons() { $('ss-btn-undo').disabled = H.idx <= 0; $('ss-btn-redo').disabled = H.idx >= H.stack.length - 1; }
let autosaveTimer = 0;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    try { localStorage.setItem('ss-autosave', JSON.stringify({ name: S.name, svg: snapshot(), dirty: S.dirty })); } catch (e) { /* stockage plein */ }
  }, 1200);
}

// ---------------------------------------------------------------- transformations
function startsFor(els) { return els.map((el) => ({ el, P: ctmDoc(el.parentNode), L0: localM(el) })); }
function applyT(starts, T) {
  for (const st of starts) setLocalM(st.el, M.mul(M.mul(M.mul(M.inv(st.P), T), st.P), st.L0));
}
function transformSel(T, noCommit) {
  if (!S.sel.length) return;
  applyT(startsFor(S.sel), T);
  bakeAll(S.sel);
  if (!noCommit) commit();
}
function usesUrl(el) {
  for (const p of ['fill', 'stroke', 'filter', 'clip-path', 'mask']) { const v = getSt(el, p); if (v && /url\(/.test(v)) return true; }
  return false;
}
function scaleStrokeOf(el, k) {
  if (!S.scaleStroke || Math.abs(k - 1) < 1e-9) return;
  const cs = compSt(el, 'stroke');
  if (!cs || cs === 'none') return;
  const sw = parseFloat(compSt(el, 'stroke-width'));
  if (sw > 0) setSt(el, 'stroke-width', fmt(sw * k, 6));
}
/** Intègre la transformation dans la géométrie quand c'est possible (« transformations optimisées »). */
function bake(el) {
  if (!S.optimize || !el.hasAttribute('transform') || usesUrl(el)) return;
  const m = localM(el), tag = el.localName;
  const noRot = Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9;
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  const n = (a) => parseFloat(el.getAttribute(a)) || 0;
  if (tag === 'path') {
    const segs = Geom.parsePath(el.getAttribute('d'));
    el.setAttribute('d', Geom.serializePath(Geom.transformSegs(segs, m)));
    el.removeAttribute('transform'); scaleStrokeOf(el, k);
  } else if (tag === 'polyline' || tag === 'polygon' || tag === 'line') {
    if (tag === 'line') {
      const a = M.apply(m, { x: n('x1'), y: n('y1') }), b = M.apply(m, { x: n('x2'), y: n('y2') });
      el.setAttribute('x1', fmt(a.x)); el.setAttribute('y1', fmt(a.y)); el.setAttribute('x2', fmt(b.x)); el.setAttribute('y2', fmt(b.y));
    } else {
      const v = (el.getAttribute('points') || '').match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
      const out = [];
      for (let i = 0; i + 1 < v.length; i += 2) { const p = M.apply(m, { x: +v[i], y: +v[i + 1] }); out.push(fmt(p.x) + ',' + fmt(p.y)); }
      el.setAttribute('points', out.join(' '));
    }
    el.removeAttribute('transform'); scaleStrokeOf(el, k);
  } else if ((tag === 'rect' || tag === 'image') && noRot) {
    const x = m.a * n('x') + m.e, y = m.d * n('y') + m.f, w = m.a * n('width'), hh = m.d * n('height');
    el.setAttribute('x', fmt(Math.min(x, x + w))); el.setAttribute('y', fmt(Math.min(y, y + hh)));
    el.setAttribute('width', fmt(Math.abs(w))); el.setAttribute('height', fmt(Math.abs(hh)));
    if (tag === 'image' && (m.a < 0 || m.d < 0)) { setLocalM(el, M.around(M.scale(Math.sign(m.a), Math.sign(m.d)), Math.min(x, x + w) + Math.abs(w) / 2, Math.min(y, y + hh) + Math.abs(hh) / 2)); return; }
    if (tag === 'rect') {
      if (el.hasAttribute('rx')) el.setAttribute('rx', fmt(n('rx') * Math.abs(m.a)));
      if (el.hasAttribute('ry')) el.setAttribute('ry', fmt(n('ry') * Math.abs(m.d)));
      scaleStrokeOf(el, k);
    }
    el.removeAttribute('transform');
  } else if ((tag === 'circle' || tag === 'ellipse') && noRot) {
    const c = M.apply(m, { x: n('cx'), y: n('cy') });
    if (tag === 'circle' && Math.abs(Math.abs(m.a) - Math.abs(m.d)) > 1e-6) return;
    el.setAttribute('cx', fmt(c.x)); el.setAttribute('cy', fmt(c.y));
    if (tag === 'circle') el.setAttribute('r', fmt(n('r') * Math.abs(m.a)));
    else { el.setAttribute('rx', fmt(n('rx') * Math.abs(m.a))); el.setAttribute('ry', fmt(n('ry') * Math.abs(m.d))); }
    el.removeAttribute('transform'); scaleStrokeOf(el, k);
  } else if (tag === 'text' && M.isTranslate(m)) {
    const all = [el, ...el.querySelectorAll('tspan')];
    for (const t of all) {
      for (const [a, d] of [['x', m.e], ['y', m.f]]) {
        const v = t.getAttribute(a);
        if (v !== null && !/[\s,]/.test(v.trim())) t.setAttribute(a, fmt(parseFloat(v) + d));
      }
    }
    el.removeAttribute('transform');
  }
}
function bakeAll(els) { for (const e of els) bake(e); }

// ---------------------------------------------------------------- géométrie des éléments
function elSegs(el) {
  const tag = el.localName;
  if (tag === 'g' || tag === 'a') {
    let out = [];
    for (const c of el.children) {
      if (!isRenderable(c) || isHidden(c)) continue;
      const s = elSegs(c);
      if (s) out = out.concat(Geom.transformSegs(s, localM(c)));
    }
    return out;
  }
  return Geom.shapeSegs(tag, (k) => el.getAttribute(k));
}
const GEOM_ATTRS = { rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
function toPathEl(el) {
  const tag = el.localName;
  if (tag === 'path') return el;
  if (tag === 'use') { const u = unlinkClone(el); return u ? toPathEl(u) : null; }
  if (tag === 'g') { for (const c of [...el.children]) if (isRenderable(c)) toPathEl(c); return el; }
  if (!GEOM_ATTRS[tag]) return null;
  const segs = Geom.shapeSegs(tag, (k) => el.getAttribute(k));
  const p = mk('path');
  for (const a of [...el.attributes]) if (!GEOM_ATTRS[tag].includes(a.name)) p.setAttributeNS(a.namespaceURI, a.name, a.value);
  p.setAttribute('d', Geom.serializePath(segs));
  for (const c of [...el.childNodes]) p.appendChild(c);
  el.replaceWith(p);
  return p;
}
function objectToPath() {
  if (!S.sel.length) return toast('Sélectionnez au moins un objet');
  let skipped = 0;
  const out = S.sel.map((e) => { const r = toPathEl(e); if (!r) skipped++; return r || e; });
  setSel(out, true);
  commit();
  if (skipped) toast('Le texte et les images ne peuvent pas être convertis en chemin ici');
}

// ---------------------------------------------------------------- opérations d'édition
function requireSel(n) {
  if (S.sel.length < (n || 1)) { toast(n > 1 ? `Sélectionnez au moins ${n} objets` : 'Sélectionnez au moins un objet'); return false; }
  return true;
}
function deleteSel() {
  if (!requireSel()) return;
  for (const e of S.sel) e.remove();
  setSel([], true); commit();
}
function remapIds(root) {
  // Rend uniques les id d'un sous-arbre copié et met à jour les références internes.
  const ids = idCache || allIds();
  const map = {};
  for (const e of [root, ...root.querySelectorAll('[id]')]) {
    const id = e.getAttribute && e.getAttribute('id');
    if (!id) continue;
    if (ids.has(id)) {
      const base = id.replace(/[-_]?\d+$/, '') || e.localName;
      let n = 1; while (ids.has(base + n)) n++;
      map[id] = base + n; ids.add(base + n); e.setAttribute('id', base + n);
    } else ids.add(id);
  }
  if (!Object.keys(map).length) return;
  for (const e of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...e.attributes]) {
      let v = a.value, changed = false;
      v = v.replace(/url\(\s*["']?#([^"')]+)["']?\s*\)/g, (m0, id) => (map[id] ? (changed = true, 'url(#' + map[id] + ')') : m0));
      if (a.localName === 'href' && v[0] === '#' && map[v.slice(1)]) { v = '#' + map[v.slice(1)]; changed = true; }
      if (changed) a.value = v;
    }
  }
}
function duplicateSel() {
  if (!requireSel()) return;
  withIdCache(() => {
    const out = [];
    for (const e of sortDoc(S.sel)) {
      const c = e.cloneNode(true);
      remapIds(c);
      e.parentNode.insertBefore(c, e.nextSibling);
      out.push(c);
    }
    setSel(out, true);
  });
  commit();
}
function refsOf(root) {
  // id des éléments <defs> référencés (url(#…) et href), récursivement
  const found = new Set();
  const scan = (node) => {
    for (const e of [node, ...node.querySelectorAll('*')]) {
      for (const a of e.attributes) {
        let m; const re = /url\(\s*["']?#([^"')]+)["']?\s*\)/g;
        while ((m = re.exec(a.value))) add(m[1]);
        if (a.localName === 'href' && a.value[0] === '#') add(a.value.slice(1));
      }
    }
  };
  const add = (id) => { if (found.has(id)) return; const t = getById(id); if (!t) return; found.add(id); scan(t); };
  scan(root);
  return [...found].map(getById).filter((t) => t && !root.contains(t));
}
function copySel(cut) {
  if (!requireSel()) return;
  const ser = new XMLSerializer();
  const items = [], defsOut = new Set();
  for (const e of sortDoc(S.sel)) {
    const c = e.cloneNode(true);
    setLocalM(c, ctmDoc(e));
    items.push(ser.serializeToString(c));
    for (const d of refsOf(e)) defsOut.add(ser.serializeToString(d));
  }
  S.clip = { items, defs: [...defsOut], bbox: selBBox() };
  try {
    const txt = `<svg xmlns="${SVGNS}" xmlns:xlink="${XLINK}"><defs>${S.clip.defs.join('')}</defs>${items.join('')}</svg>`;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).catch(() => {});
  } catch (e) { /* */ }
  if (cut) deleteSel(); else toast(S.sel.length + ' objet(s) copié(s)');
}
async function paste(inPlace) {
  if (!S.clip) {
    try {
      const t = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText() : '';
      if (/^\s*(<\?xml|<svg)/.test(t)) { importSVGText(t); return; }
    } catch (e) { /* */ }
    return toast('Presse-papiers vide');
  }
  if (isLocked(S.ctx) || isHidden(S.ctx)) return toast('Le calque courant est verrouillé ou masqué');
  const wrap = parseSVG(`<svg xmlns="${SVGNS}" xmlns:xlink="${XLINK}" xmlns:inkscape="${INK}" xmlns:sodipodi="${SODI}">${S.clip.defs.join('')}<g>${S.clip.items.join('')}</g></svg>`);
  const imported = document.importNode(wrap, true);
  const out = [];
  withIdCache(() => {
    const ids = idCache;
    const g = imported.lastElementChild;
    for (const d of [...imported.children].slice(0, -1)) {
      const id = d.getAttribute('id');
      if (id && ids.has(id)) continue; // déjà dans ce document
      defs().appendChild(d);
      if (id) ids.add(id);
    }
    const Pinv = M.inv(ctmDoc(S.ctx));
    for (const c of [...g.children]) {
      remapIds(c);
      setLocalM(c, M.mul(Pinv, localM(c)));
      S.ctx.appendChild(c);
      out.push(c);
    }
  });
  setSel(out, true);
  if (!inPlace) {
    const b = selBBox(), vc = viewCenterDoc();
    if (b) transformSel(M.translate(vc.x - (b.x + b.width / 2), vc.y - (b.y + b.height / 2)), true);
  } else bakeAll(out);
  commit();
}
function pasteStyle() {
  if (!S.clip || !S.clip.items.length) return toast('Copiez d\'abord un objet');
  if (!requireSel()) return;
  const src = parseSVG(`<svg xmlns="${SVGNS}">${S.clip.items[0]}</svg>`).firstElementChild;
  const style = src.getAttribute('style') || '';
  for (const e of S.sel) {
    if (style) e.setAttribute('style', style); else e.removeAttribute('style');
    for (const p of PAINT_PROPS) { const v = src.getAttribute(p); if (v !== null) e.setAttribute(p, v); }
  }
  commit();
}
function groupSel() {
  if (!requireSel()) return;
  const els = sortDoc(S.sel);
  const last = els[els.length - 1], parent = last.parentNode;
  const Pp = ctmDoc(parent);
  const mats = els.map((e) => M.mul(M.inv(Pp), ctmDoc(e)));
  const g = withIdCache(() => mk('g', { id: newId('g') }));
  parent.insertBefore(g, last.nextSibling);
  els.forEach((e, i) => { g.appendChild(e); setLocalM(e, mats[i]); });
  setSel([g], true); commit();
}
function ungroupSel() {
  const groups = S.sel.filter((e) => e.localName === 'g' && !isLayer(e));
  if (!groups.length) return toast('Aucun groupe sélectionné');
  const out = S.sel.filter((e) => !groups.includes(e));
  for (const g of groups) {
    if (getSt(g, 'clip-path') || getSt(g, 'mask') || getSt(g, 'filter')) { toast('Retirez d\'abord la découpe, le masque ou le flou du groupe'); out.push(g); continue; }
    const G = localM(g);
    const gst = Geom.parseStyle(g.getAttribute('style'));
    for (const p of PAINT_PROPS) { const v = g.getAttribute(p); if (v !== null && gst[p] === undefined) gst[p] = v; }
    const gop = parseFloat(gst.opacity !== undefined ? gst.opacity : (g.getAttribute('opacity') || 1));
    delete gst.opacity;
    for (const c of [...g.childNodes]) {
      g.parentNode.insertBefore(c, g);
      if (c.nodeType !== 1) continue;
      setLocalM(c, M.mul(G, localM(c)));
      for (const k in gst) if (getSt(c, k) === null) setSt(c, k, gst[k]);
      if (gop !== 1) { const co = parseFloat(getSt(c, 'opacity') || 1); setSt(c, 'opacity', fmt(co * gop, 4)); }
      if (isRenderable(c)) { bake(c); out.push(c); }
    }
    g.remove();
  }
  setSel(out, true); commit();
}
function firstRenderable(p) { for (const c of p.children) if (isRenderable(c)) return c; return null; }
function zorder(kind) {
  if (!requireSel()) return;
  const els = sortDoc(S.sel);
  if (kind === 'top') for (const e of els) e.parentNode.appendChild(e);
  else if (kind === 'bottom') for (const e of els.reverse()) { const f = firstRenderable(e.parentNode); if (f !== e) e.parentNode.insertBefore(e, f); }
  else if (kind === 'raise') {
    for (const e of els.reverse()) {
      let n = e.nextElementSibling; while (n && !isRenderable(n)) n = n.nextElementSibling;
      if (n && !S.sel.includes(n)) e.parentNode.insertBefore(e, n.nextSibling);
    }
  } else if (kind === 'lower') {
    for (const e of els) {
      let p = e.previousElementSibling; while (p && !isRenderable(p)) p = p.previousElementSibling;
      if (p && !S.sel.includes(p)) e.parentNode.insertBefore(e, p);
    }
  }
  commit();
}
function rotateSel(deg) {
  if (!requireSel()) return;
  const c = S.rotCenter || center(selBBox());
  transformSel(M.rotate(deg, c.x, c.y));
}
function flipSel(hz) {
  if (!requireSel()) return;
  const c = center(selBBox());
  transformSel(M.around(hz ? M.scale(-1, 1) : M.scale(1, -1), c.x, c.y));
}
function moveSel(dx, dy) { if (S.sel.length) transformSel(M.translate(dx, dy)); }
function cloneSel() {
  if (!requireSel()) return;
  const out = [];
  withIdCache(() => {
    for (const e of S.sel) {
      if (!e.id) e.setAttribute('id', newId(e.localName));
      const u = mk('use', { id: newId('use') });
      u.setAttributeNS(XLINK, 'xlink:href', '#' + e.id);
      e.parentNode.insertBefore(u, e.nextSibling);
      out.push(u);
    }
  });
  setSel(out, true); commit();
}
function useTarget(u) {
  const hr = u.getAttributeNS(XLINK, 'href') || u.getAttribute('href') || '';
  return hr[0] === '#' ? getById(hr.slice(1)) : null;
}
function unlinkClone(u) {
  const ref = useTarget(u);
  if (!ref) return null;
  const c = ref.cloneNode(true);
  withIdCache(() => { c.removeAttribute('id'); remapIds(c); c.setAttribute('id', newId(c.localName)); });
  const x = parseFloat(u.getAttribute('x')) || 0, y = parseFloat(u.getAttribute('y')) || 0;
  setLocalM(c, M.mul(M.mul(localM(u), M.translate(x, y)), localM(ref)));
  const st = u.getAttribute('style');
  if (st) for (const [k, v] of Object.entries(Geom.parseStyle(st))) if (getSt(c, k) === null) setSt(c, k, v);
  u.replaceWith(c);
  return c;
}
function unlinkSel() {
  const out = S.sel.map((e) => (e.localName === 'use' ? unlinkClone(e) || e : e));
  setSel(out, true); commit();
}
function setClipOrMask(kind) {
  if (!requireSel(2)) return;
  const els = sortDoc(S.sel);
  const top = els.pop();
  const topM = ctmDoc(top);
  let target = els[0];
  if (els.length > 1) {
    const parent = els[els.length - 1].parentNode, Pp = ctmDoc(parent);
    const mats = els.map((e) => M.mul(M.inv(Pp), ctmDoc(e)));
    target = withIdCache(() => mk('g', { id: newId('g') }));
    parent.insertBefore(target, els[els.length - 1].nextSibling);
    els.forEach((e, i) => { target.appendChild(e); setLocalM(e, mats[i]); });
  }
  const id = withIdCache(() => newId(kind === 'clip' ? 'clipPath' : 'mask'));
  const holder = mk(kind === 'clip' ? 'clipPath' : 'mask', kind === 'clip' ? { id, clipPathUnits: 'userSpaceOnUse' } : { id, maskUnits: 'userSpaceOnUse' }, defs());
  setLocalM(top, M.mul(M.inv(ctmDoc(target)), topM));
  holder.appendChild(top);
  if (kind === 'mask') {
    const b = bboxDoc(target);
    // Région du masque : boîte de la cible dans son repère, avec une marge
    const lb = target.getBBox();
    const mg = Math.max(lb.width, lb.height) * 0.1;
    holder.setAttribute('x', fmt(lb.x - mg)); holder.setAttribute('y', fmt(lb.y - mg));
    holder.setAttribute('width', fmt(lb.width + 2 * mg)); holder.setAttribute('height', fmt(lb.height + 2 * mg));
    void b;
  }
  setSt(target, kind === 'clip' ? 'clip-path' : 'mask', `url(#${id})`);
  setSel([target], true); commit();
}
function releaseClipOrMask(kind) {
  if (!requireSel()) return;
  const prop = kind === 'clip' ? 'clip-path' : 'mask';
  const out = [];
  for (const e of [...S.sel]) {
    out.push(e);
    const v = getSt(e, prop);
    const m = v && /url\(\s*["']?#([^"')]+)/.exec(v);
    if (!m) continue;
    const id = m[1], holder = getById(id);
    setSt(e, prop, null);
    if (!holder) continue;
    const stillUsed = [...S.doc.querySelectorAll('*')].some((x) => x !== e && (getSt(x, prop) || '').indexOf('#' + id) >= 0);
    const L = localM(e);
    let after = e;
    for (const c of [...holder.children]) {
      const nc = stillUsed ? c.cloneNode(true) : c;
      if (stillUsed) withIdCache(() => remapIds(nc));
      setLocalM(nc, M.mul(L, localM(c)));
      after.after(nc); after = nc; out.push(nc);
    }
    if (!stillUsed) holder.remove();
  }
  setSel(out, true); commit();
}

// ---------------------------------------------------------------- opérations booléennes (paper.js)
let paperReady = false;
function PP() { if (!paperReady) { paper.setup(new paper.Size(10, 10)); paperReady = true; } return paper; }
function pathTargets(min) {
  const els = sortDoc(S.sel).filter((e) => elSegs(e));
  if (els.length < (min || 1) || els.length !== S.sel.length) {
    toast(els.length !== S.sel.length ? 'Convertissez d\'abord le texte et les images en chemins (non pris en charge)' : `Sélectionnez au moins ${min} formes`);
    return null;
  }
  return els;
}
function toPaper(el, m) {
  PP();
  const segs = Geom.transformSegs(elSegs(el), m || ctmDoc(el));
  const cp = new paper.CompoundPath({ pathData: Geom.serializePath(segs, 5), insert: false });
  cp.fillRule = compSt(el, 'fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero';
  return cp;
}
function pathFromDocD(d, styleFrom, parent, before) {
  const Pinv = M.inv(ctmDoc(parent));
  const segs = Geom.transformSegs(Geom.parsePath(d), Pinv);
  const p = mk('path');
  withIdCache(() => p.setAttribute('id', newId('path')));
  for (const a of [...styleFrom.attributes]) {
    if (['id', 'd', 'transform', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points'].includes(a.name)) continue;
    if (a.namespaceURI === SODI) continue;
    p.setAttributeNS(a.namespaceURI, a.name, a.value);
  }
  p.setAttribute('d', Geom.serializePath(segs));
  parent.insertBefore(p, before || null);
  return p;
}
function boolOp(op) {
  const els = pathTargets(2);
  if (!els) return;
  if ((op === 'diff' || op === 'div' || op === 'excl') && els.length !== 2 && op !== 'excl') return toast('Cette opération demande exactement 2 objets');
  try {
    const ps = els.map((e) => toPaper(e));
    const bottom = els[0], top = els[els.length - 1];
    const parent = bottom.parentNode, before = bottom;
    let results = [];
    if (op === 'union') { let r = ps[0]; for (let i = 1; i < ps.length; i++) r = r.unite(ps[i], { insert: false }); results = [r]; }
    else if (op === 'diff') results = [ps[0].subtract(ps[1], { insert: false })];
    else if (op === 'inter') { let r = ps[0]; for (let i = 1; i < ps.length; i++) r = r.intersect(ps[i], { insert: false }); results = [r]; }
    else if (op === 'excl') { let r = ps[0]; for (let i = 1; i < ps.length; i++) r = r.exclude(ps[i], { insert: false }); results = [r]; }
    else if (op === 'div') results = [ps[0].intersect(ps[1], { insert: false }), ps[0].subtract(ps[1], { insert: false })];
    const out = [];
    for (const r of results) { const d = r.pathData; if (d) out.push(pathFromDocD(d, bottom, parent, before)); }
    for (const e of els) e.remove();
    void top;
    setSel(out, true); commit();
    if (!out.length) toast('Le résultat est vide');
  } catch (e) { toast('Opération impossible : ' + e.message); }
}
function combineSel() {
  const els = pathTargets(1);
  if (!els) return;
  const top = els[els.length - 1];
  const parent = top.parentNode;
  let segs = [];
  for (const e of els) segs = segs.concat(Geom.transformSegs(elSegs(e), ctmDoc(e)));
  const p = pathFromDocD(Geom.serializePath(segs, 6), top, parent, top.nextSibling);
  for (const e of els) e.remove();
  setSel([p], true); commit();
}
function breakApartSel() {
  const els = pathTargets(1);
  if (!els) return;
  const out = [];
  for (const e of els) {
    const subs = Geom.splitSubpaths(Geom.transformSegs(elSegs(e), ctmDoc(e)));
    if (subs.length < 2) { out.push(e); continue; }
    for (const s of subs) out.push(pathFromDocD(Geom.serializePath(s, 6), e, e.parentNode, e));
    e.remove();
  }
  setSel(out, true); commit();
}
function simplifySel(strength) {
  const els = pathTargets(1);
  if (!els) return;
  PP();
  const out = [];
  for (const e of els) {
    const cp = toPaper(e, ctmDoc(e));
    const b = cp.bounds, diag = Math.hypot(b.width, b.height) || 1;
    const kids = cp.children.length ? cp.children : [cp];
    for (const k of kids) { k.flatten(diag * 0.002); k.simplify(diag * 0.0015 * (strength || 1)); }
    out.push(pathFromDocD(cp.pathData, e, e.parentNode, e));
    e.remove();
  }
  setSel(out, true); commit();
}
function reverseSel() {
  const els = S.sel.filter((e) => e.localName === 'path');
  if (!els.length) return toast('Sélectionnez un chemin');
  for (const e of els) e.setAttribute('d', Geom.serializePath(Geom.reverseSegs(Geom.parsePath(e.getAttribute('d')))));
  commit();
}

// ---------------------------------------------------------------- calques
function addLayer(name, above) {
  const l = withIdCache(() => mk('g', { id: newId('layer') }));
  l.setAttributeNS(INK, 'inkscape:groupmode', 'layer');
  l.setAttributeNS(INK, 'inkscape:label', name || ('Calque ' + (layers().length + 1)));
  const cur = layerOf(S.ctx);
  if (cur !== S.doc && above !== false) cur.parentNode.insertBefore(l, cur.nextSibling);
  else S.doc.appendChild(l);
  setCtx(l); setSel([], true); commit();
  return l;
}
function deleteLayer() {
  const l = layerOf(S.ctx);
  if (l === S.doc) return toast('Aucun calque courant');
  const prev = l.previousElementSibling && isLayer(l.previousElementSibling) ? l.previousElementSibling : (l.nextElementSibling && isLayer(l.nextElementSibling) ? l.nextElementSibling : l.parentNode);
  l.remove(); setCtx(prev); setSel([], true); commit();
}
function moveLayer(dir) {
  const l = layerOf(S.ctx);
  if (l === S.doc) return;
  if (dir > 0) { let n = l.nextElementSibling; while (n && !isLayer(n)) n = n.nextElementSibling; if (n) n.after(l); }
  else { let p = l.previousElementSibling; while (p && !isLayer(p)) p = p.previousElementSibling; if (p) p.before(l); }
  commit();
}
function moveSelToLayer(dir) {
  if (!requireSel()) return;
  const all = []; const walk = (p) => { for (const c of p.children) if (isLayer(c)) { all.push(c); walk(c); } }; walk(S.doc);
  const cur = layerOf(S.sel[0]);
  const i = all.indexOf(cur), t = all[i + dir];
  if (!t) return toast('Pas d\'autre calque dans cette direction');
  const Pt = ctmDoc(t);
  for (const e of sortDoc(S.sel)) { const m = M.mul(M.inv(Pt), ctmDoc(e)); t.appendChild(e); setLocalM(e, m); }
  setCtx(t); commit();
  toast('Déplacé vers « ' + labelOf(t) + ' »');
}
function setVisible(el, vis) {
  setSt(el, 'display', vis ? null : 'none');
  if (vis && el.getAttribute('display') === 'none') el.removeAttribute('display');
}
function setLocked(el, lock) { if (lock) el.setAttributeNS(SODI, 'sodipodi:insensitive', 'true'); else el.removeAttributeNS(SODI, 'insensitive'); }

// ---------------------------------------------------------------- magnétisme
function buildSnap(exclude) {
  const pts = [];
  if (!S.snap) return pts;
  const ex = new Set(exclude || []);
  const excluded = (e) => { for (let x = e; x && x !== S.doc; x = x.parentNode) if (ex.has(x)) return true; return false; };
  if (S.snapPage) {
    const { x, y, w, h: hh } = S.vb;
    for (const [px, py] of [[x, y], [x + w, y], [x, y + hh], [x + w, y + hh], [x + w / 2, y + hh / 2], [x + w / 2, y], [x + w / 2, y + hh], [x, y + hh / 2], [x + w, y + hh / 2]]) pts.push({ x: px, y: py, k: 'page' });
  }
  let count = 0, nodeCount = 0;
  const walk = (p) => {
    for (const c of p.children) {
      if (count > 500) return;
      if (isLayer(c)) { if (!isHidden(c)) walk(c); continue; }
      if (!isRenderable(c) || isHidden(c) || excluded(c)) continue;
      count++;
      if (S.snapObj) {
        const b = bboxDoc(c);
        if (b) for (const [px, py] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height], [b.x + b.width / 2, b.y + b.height / 2]]) pts.push({ x: px, y: py, k: 'bbox' });
      }
      if (S.snapNodes && nodeCount < 4000 && (c.localName === 'path' || GEOM_ATTRS[c.localName])) {
        const segs = elSegs(c);
        if (segs) {
          const m = ctmDoc(c);
          for (const s of segs) if (s.c !== 'Z') { const q = M.apply(m, s); pts.push({ x: q.x, y: q.y, k: 'node' }); nodeCount++; }
        }
      }
    }
  };
  walk(S.doc);
  return pts;
}
function snapPoint(p, cache) {
  S.snapMark = null;
  if (!S.snap) return p;
  const tol = 12 / scrScale();
  let best = null, bd = tol;
  if (cache) for (const q of cache) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = q; } }
  if (!best && S.grid && S.snapGrid) {
    const g = S.gridSize, gx = S.vb.x + Math.round((p.x - S.vb.x) / g) * g, gy = S.vb.y + Math.round((p.y - S.vb.y) / g) * g;
    const dx = Math.abs(gx - p.x), dy = Math.abs(gy - p.y);
    const r = { x: dx < tol ? gx : p.x, y: dy < tol ? gy : p.y };
    if (dx < tol || dy < tol) { S.snapMark = r; return r; }
  }
  if (best) { S.snapMark = { x: best.x, y: best.y }; return { x: best.x, y: best.y }; }
  return p;
}
/** Correction de déplacement : aimante un des points de référence */
function snapDelta(refPts, dx, dy, cache) {
  S.snapMark = null;
  if (!S.snap) return { dx, dy };
  const tol = 12 / scrScale();
  let best = null;
  for (const r of refPts) {
    const p = { x: r.x + dx, y: r.y + dy };
    for (const q of cache) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < tol && (!best || d < best.d)) best = { d, cx: q.x - p.x, cy: q.y - p.y, at: q };
    }
  }
  if (best) { S.snapMark = best.at; return { dx: dx + best.cx, dy: dy + best.cy }; }
  if (S.grid && S.snapGrid) {
    const g = S.gridSize;
    let bx = null, by = null;
    for (const r of refPts) {
      const px = r.x + dx, py = r.y + dy;
      const gx = S.vb.x + Math.round((px - S.vb.x) / g) * g, gy = S.vb.y + Math.round((py - S.vb.y) / g) * g;
      if (Math.abs(gx - px) < tol && (bx === null || Math.abs(gx - px) < Math.abs(bx))) bx = gx - px;
      if (Math.abs(gy - py) < tol && (by === null || Math.abs(gy - py) < Math.abs(by))) by = gy - py;
    }
    return { dx: dx + (bx || 0), dy: dy + (by || 0) };
  }
  return { dx, dy };
}
function bboxPts(b) { return [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x, y: b.y + b.height }, { x: b.x + b.width, y: b.y + b.height }, center(b)]; }

// ---------------------------------------------------------------- calque de dessin des poignées
let overlayRAF = 0;
function scheduleOverlay() { if (!overlayRAF) overlayRAF = requestAnimationFrame(() => { overlayRAF = 0; drawOverlay(); }); }
function ov(tag, attrs, parent) { return mk(tag, attrs, parent || $('ss-overlay')); }
function drawOverlay() {
  const o = $('ss-overlay');
  if (!S.doc) return;
  o.replaceChildren();
  updateV();
  if (S.grid) drawGrid(o);
  if (S.tool && S.tool.overlay) S.tool.overlay(o); else drawSelBoxes(o, false);
  if (S.snapMark) {
    const p = scr(S.snapMark);
    ov('rect', { x: p.x - 5, y: p.y - 5, width: 10, height: 10, fill: 'none', stroke: '#ff3b30', 'stroke-width': 2, transform: `rotate(45 ${p.x} ${p.y})` });
  }
}
function drawGrid(o) {
  const sr = stageRect();
  const inv = M.inv(S.V);
  const a = M.apply(inv, { x: 0, y: 0 }), b = M.apply(inv, { x: sr.width, y: sr.height });
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  let g = S.gridSize;
  const sc = scrScale();
  let minor = g * sc >= 7, major = g * 5;
  if (!minor) { if (major * sc < 7) return; }
  const lines = (step) => {
    let d = '';
    const ox = S.vb.x, oy = S.vb.y;
    for (let x = ox + Math.ceil((x0 - ox) / step) * step; x <= x1; x += step) { const p = scr({ x, y: y0 }), q = scr({ x, y: y1 }); d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }
    for (let y = oy + Math.ceil((y0 - oy) / step) * step; y <= y1; y += step) { const p = scr({ x: x0, y }), q = scr({ x: x1, y }); d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }
    return d;
  };
  if (minor && (x1 - x0) / g < 400 && (y1 - y0) / g < 400) ov('path', { d: lines(g), stroke: 'rgba(61,139,253,.22)', 'stroke-width': 1, fill: 'none' }, o);
  if ((x1 - x0) / major < 400) ov('path', { d: lines(major), stroke: 'rgba(61,139,253,.45)', 'stroke-width': 1, fill: 'none' }, o);
}
function rectPoly(b) {
  const p = [scr({ x: b.x, y: b.y }), scr({ x: b.x + b.width, y: b.y }), scr({ x: b.x + b.width, y: b.y + b.height }), scr({ x: b.x, y: b.y + b.height })];
  return p.map((q) => q.x.toFixed(1) + ',' + q.y.toFixed(1)).join(' ');
}
function drawSelBoxes(o, handles) {
  if (!S.sel.length) return null;
  if (S.sel.length > 1) for (const e of S.sel) { const b = bboxDoc(e); if (b) ov('polygon', { points: rectPoly(b), fill: 'none', stroke: '#3d8bfd', 'stroke-width': 1, 'stroke-dasharray': '3 3' }, o); }
  const b = selBBox();
  if (!b) return null;
  ov('polygon', { points: rectPoly(b), fill: 'none', stroke: '#000', 'stroke-width': 1, 'stroke-opacity': 0.5, 'stroke-dasharray': '4 4' }, o);
  ov('polygon', { points: rectPoly(b), fill: 'none', stroke: '#fff', 'stroke-width': 1, 'stroke-opacity': 0.8, 'stroke-dasharray': '4 4', 'stroke-dashoffset': 4 }, o);
  if (!handles) return b;
  const p = (fx, fy) => scr({ x: b.x + b.width * fx, y: b.y + b.height * fy });
  const H8 = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
  // poignées un peu écartées de la boîte pour rester visibles sur les petits objets
  const cpos = scr(center(b));
  const offs = (q) => { const dx = q.x - cpos.x, dy = q.y - cpos.y, l = Math.hypot(dx, dy) || 1; return { x: q.x + dx / l * 10, y: q.y + dy / l * 10 }; };
  if (S.handleMode === 'scale') {
    for (const k in H8) {
      const q = offs(p(...H8[k]));
      const ang = Math.atan2(q.y - cpos.y, q.x - cpos.x) * 180 / Math.PI;
      const g = ov('g', { transform: `translate(${q.x},${q.y}) rotate(${ang})`, 'data-h': k, style: 'pointer-events:all;cursor:pointer' }, o);
      ov('circle', { r: 20, fill: 'transparent', 'data-h': k }, g);
      ov('path', { d: 'M-7 0h14M3-4l4 4-4 4M-3-4l-4 4 4 4', stroke: '#000', 'stroke-width': 3.4, fill: 'none', 'stroke-linecap': 'round', 'data-h': k }, g);
      ov('path', { d: 'M-7 0h14M3-4l4 4-4 4M-3-4l-4 4 4 4', stroke: '#fff', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round', 'data-h': k }, g);
    }
  } else {
    for (const k of ['nw', 'ne', 'se', 'sw']) {
      const q = offs(p(...H8[k])), hk = 'r-' + k;
      const ang = Math.atan2(q.y - cpos.y, q.x - cpos.x) * 180 / Math.PI + 90;
      const g = ov('g', { transform: `translate(${q.x},${q.y}) rotate(${ang})`, 'data-h': hk, style: 'pointer-events:all;cursor:pointer' }, o);
      ov('circle', { r: 20, fill: 'transparent', 'data-h': hk }, g);
      for (const [c, w] of [['#000', 3.4], ['#fff', 1.6]]) ov('path', { d: 'M-7 2a8 8 0 0 1 14 0M4-2l3 4-4 1', stroke: c, 'stroke-width': w, fill: 'none', 'stroke-linecap': 'round', 'data-h': hk }, g);
    }
    for (const k of ['n', 'e', 's', 'w']) {
      const q = offs(p(...H8[k])), hk = 'k-' + k;
      const ang = Math.atan2(q.y - cpos.y, q.x - cpos.x) * 180 / Math.PI + 90;
      const g = ov('g', { transform: `translate(${q.x},${q.y}) rotate(${ang})`, 'data-h': hk, style: 'pointer-events:all;cursor:pointer' }, o);
      ov('circle', { r: 18, fill: 'transparent', 'data-h': hk }, g);
      for (const [c, w] of [['#000', 3.4], ['#fff', 1.6]]) ov('path', { d: 'M-7 0h14M4-3l3 3-3 3M-4-3l-3 3 3 3', stroke: c, 'stroke-width': w, fill: 'none', 'stroke-linecap': 'round', 'data-h': hk }, g);
    }
    const c = scr(S.rotCenter || center(b));
    const g = ov('g', { transform: `translate(${c.x},${c.y})`, 'data-h': 'c', style: 'pointer-events:all;cursor:move' }, o);
    ov('circle', { r: 18, fill: 'transparent', 'data-h': 'c' }, g);
    for (const [col, w] of [['#000', 3.4], ['#fff', 1.6]]) ov('path', { d: 'M-8 0h16M0-8v16', stroke: col, 'stroke-width': w, 'data-h': 'c' }, g);
    ov('circle', { r: 3.5, fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'data-h': 'c' }, g);
  }
  return b;
}

// ---------------------------------------------------------------- outils
function placeInCtx() {
  // Matrice document → repère local du contexte, et transformation éventuelle à poser sur l'élément
  const P = ctmDoc(S.ctx), Pinv = M.inv(P);
  const simple = Math.abs(P.b) < 1e-9 && Math.abs(P.c) < 1e-9;
  return { simple, Pinv, map: (p) => (simple ? M.apply(Pinv, p) : p), extra: simple ? null : M.toString(Pinv), k: simple ? Math.abs(Pinv.a) : 1, ky: simple ? Math.abs(Pinv.d) : 1 };
}
function canDraw() {
  if (isLocked(S.ctx) || isHidden(S.ctx)) { toast('Le calque courant est verrouillé ou masqué'); return false; }
  return true;
}
function addNew(el) {
  withIdCache(() => { if (!el.id) el.setAttribute('id', newId(el.localName)); });
  S.ctx.appendChild(el);
  return el;
}

const Tools = {};

// --- Sélecteur
Tools.select = {
  label: 'Sélecteur (S)', icon: 'select',
  down(ev) {
    this.mode = null; this.T = null;
    const hd = ev.handle;
    if (hd && S.sel.length) {
      this.mode = 'handle'; this.h = hd; this.b0 = selBBox(); this.p0 = ev.p;
      this.starts = startsFor(S.sel); this.cache = buildSnap(S.sel);
      this.c0 = S.rotCenter || center(this.b0);
      return;
    }
    const obj = ev.alt ? null : hitAt(ev.cx, ev.cy);
    this.obj = obj;
    if (obj) {
      if (ev.shift) {
        this.mode = 'toggle';
        return;
      }
      this.justSelected = !S.sel.includes(obj);
      if (this.justSelected) { S.handleMode = 'scale'; setSel([obj]); }
      this.mode = 'move'; this.p0 = ev.p; this.b0 = selBBox();
      this.starts = startsFor(S.sel); this.cache = buildSnap(S.sel);
    } else {
      this.mode = 'rubber'; this.p0 = ev.p; this.p1 = ev.p;
    }
  },
  move(ev) {
    if (!ev.moved) return;
    if (this.mode === 'move') {
      let dx = ev.p.x - this.p0.x, dy = ev.p.y - this.p0.y;
      if (ev.ctrl) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (this.b0) ({ dx, dy } = snapDelta(bboxPts(this.b0), dx, dy, this.cache));
      this.T = M.translate(dx, dy);
      applyT(this.starts, this.T);
      scheduleOverlay();
      setStatus(`Déplacement : ${fmt(u2d(dx), 2)}, ${fmt(u2d(dy), 2)} ${S.unit}`);
    } else if (this.mode === 'rubber') {
      this.p1 = ev.p; scheduleOverlay();
    } else if (this.mode === 'handle') {
      this.T = this.handleT(ev);
      if (this.T) { applyT(this.starts, this.T); scheduleOverlay(); }
    }
  },
  handleT(ev) {
    const b = this.b0, h0 = this.h;
    if (h0 === 'c') { S.rotCenter = snapPoint(ev.p, this.cache); return null; }
    if (h0.startsWith('r-')) {
      const c = this.c0;
      let a = (Math.atan2(ev.p.y - c.y, ev.p.x - c.x) - Math.atan2(this.p0.y - c.y, this.p0.x - c.x)) * 180 / Math.PI;
      if (S.snap && S.snapAngle) a = Math.round(a / 15) * 15;
      setStatus(`Rotation : ${fmt(a, 2)}°`);
      return M.rotate(a, c.x, c.y);
    }
    if (h0.startsWith('k-')) {
      const s = h0[2];
      if (s === 'n' || s === 's') {
        const ay = s === 'n' ? b.y + b.height : b.y, hy = s === 'n' ? b.y : b.y + b.height;
        const k = (ev.p.x - this.p0.x) / ((hy - ay) || 1);
        setStatus(`Inclinaison horizontale : ${fmt(Math.atan(k) * 180 / Math.PI, 2)}°`);
        return M.around(M.of(1, 0, k, 1, 0, 0), b.x + b.width / 2, ay);
      }
      const ax = s === 'w' ? b.x + b.width : b.x, hx = s === 'w' ? b.x : b.x + b.width;
      const k = (ev.p.y - this.p0.y) / ((hx - ax) || 1);
      setStatus(`Inclinaison verticale : ${fmt(Math.atan(k) * 180 / Math.PI, 2)}°`);
      return M.around(M.of(1, k, 0, 1, 0, 0), ax, b.y + b.height / 2);
    }
    const fx = { nw: 0, n: null, ne: 1, e: 1, se: 1, s: null, sw: 0, w: 0 }[h0];
    const fy = { nw: 0, n: 0, ne: 0, e: null, se: 1, s: 1, sw: 1, w: null }[h0];
    const p = snapPoint(ev.p, this.cache);
    const ax = fx === null ? b.x : b.x + b.width * (1 - fx), ay = fy === null ? b.y : b.y + b.height * (1 - fy);
    let sx = fx === null ? 1 : (p.x - ax) / ((b.x + b.width * fx - ax) || 1);
    let sy = fy === null ? 1 : (p.y - ay) / ((b.y + b.height * fy - ay) || 1);
    if ((S.keepRatio || ev.ctrl) && fx !== null && fy !== null) { const s = Math.abs(sx) > Math.abs(sy) ? sx : sy; sx = s; sy = s; }
    if (Math.abs(sx) < 1e-3) sx = 1e-3 * (sx < 0 ? -1 : 1);
    if (Math.abs(sy) < 1e-3) sy = 1e-3 * (sy < 0 ? -1 : 1);
    setStatus(`Dimension : ${fmt(u2d(b.width * Math.abs(sx)), 2)} × ${fmt(u2d(b.height * Math.abs(sy)), 2)} ${S.unit}`);
    return M.around(M.scale(sx, sy), ax, ay);
  },
  up(ev) {
    S.snapMark = null;
    if (this.mode === 'toggle') {
      const o = this.obj;
      setSel(S.sel.includes(o) ? S.sel.filter((e) => e !== o) : S.sel.concat([o]));
    } else if (this.mode === 'move') {
      if (ev.moved && this.T) { bakeAll(S.sel); commit(); }
      else if (!ev.moved && !this.justSelected) { S.handleMode = S.handleMode === 'scale' ? 'rotate' : 'scale'; onSelChange(); }
      else onSelChange();
    } else if (this.mode === 'rubber') {
      if (ev.moved) {
        const r = { x: Math.min(this.p0.x, this.p1.x), y: Math.min(this.p0.y, this.p1.y), width: Math.abs(this.p1.x - this.p0.x), height: Math.abs(this.p1.y - this.p0.y) };
        const hits = [];
        const test = (c) => {
          if (!isRenderable(c) || isHidden(c) || isLocked(c)) return;
          const b = bboxDoc(c);
          if (b && b.x >= r.x && b.y >= r.y && b.x + b.width <= r.x + r.width && b.y + b.height <= r.y + r.height) hits.push(c);
        };
        const walk = (p) => { for (const c of p.children) { if (isLayer(c)) { if (!isHidden(c) && !isLocked(c)) walk(c); } else test(c); } };
        if (S.ctx !== S.doc && !isLayer(S.ctx)) { for (const c of S.ctx.children) test(c); } else walk(S.doc);
        if (hits.length) { const l = hits[hits.length - 1].parentNode; if (isLayer(l) || l === S.doc) setCtx(l); }
        setSel(ev.shift ? [...new Set(S.sel.concat(hits))] : hits);
      } else if (!ev.shift) setSel([]);
    } else if (this.mode === 'handle') {
      if (this.T) { bakeAll(S.sel); commit(); } else onSelChange();
    }
    this.mode = null;
    scheduleOverlay();
  },
  cancel() {
    if ((this.mode === 'move' || this.mode === 'handle') && this.starts) applyT(this.starts, M.id());
    this.mode = null; S.snapMark = null;
  },
  busy() { return !!this.mode; },
  dbl(ev) {
    const t = hitAt(ev.cx, ev.cy);
    if (t && t.localName === 'g' && !isLayer(t)) { setCtx(t); setSel([]); toast('Dans le groupe « ' + labelOf(t) + ' » (double-touchez le vide pour sortir)'); return; }
    if (t && t.localName === 'text') { setSel([t]); editText(t); return; }
    if (t && (t.localName === 'path' || GEOM_ATTRS[t.localName])) { setSel([t]); setTool('node'); return; }
    if (!t && S.ctx !== S.doc && !isLayer(S.ctx)) { const g = S.ctx; setCtx(S.ctx.parentNode); setSel([g]); }
  },
  long(ev) {
    const t = hitAt(ev.cx, ev.cy);
    if (t && !S.sel.includes(t)) setSel([t]);
    showCtxMenu(ev.cx, ev.cy);
  },
  overlay(o) {
    drawSelBoxes(o, this.mode !== 'move' || !this.T);
    if (this.mode === 'rubber' && this.p1) {
      const r = { x: Math.min(this.p0.x, this.p1.x), y: Math.min(this.p0.y, this.p1.y), width: Math.abs(this.p1.x - this.p0.x), height: Math.abs(this.p1.y - this.p0.y) };
      ov('polygon', { points: rectPoly(r), fill: 'rgba(61,139,253,.12)', stroke: '#3d8bfd', 'stroke-width': 1 }, o);
    }
  },
};

// --- Nœuds
Tools.node = {
  label: 'Nœuds (N)', icon: 'node',
  activate() { this.load(); },
  reset() { this.load(); },
  load() {
    this.el = null; this.subs = null; this.selN = new Set();
    const e = S.sel.length === 1 ? S.sel[0] : null;
    if (e && e.localName === 'path') { this.el = e; this.subs = Geom.segsToNodes(Geom.parsePath(e.getAttribute('d'))); }
  },
  onSel() { if (!S.sel.includes(this.el)) this.load(); },
  Vl() { return M.mul(S.V, ctmDoc(this.el)); },
  write() { this.el.setAttribute('d', Geom.serializePath(Geom.nodesToSegs(this.subs))); },
  node(key) { const [si, ni] = key.split(':').map(Number); return this.subs[si] && this.subs[si].nodes[ni]; },
  down(ev) {
    this.mode = null;
    const hd = ev.handle;
    if (this.el && hd) {
      const [kind, key] = [hd.split('|')[0], hd.split('|')[1]];
      this.local0 = M.apply(M.inv(this.Vl()), { x: ev.sx, y: ev.sy });
      this.cache = buildSnap([this.el]);
      if (kind === 'n') {
        if (ev.shift) { if (this.selN.has(key)) this.selN.delete(key); else this.selN.add(key); this.mode = 'nop'; }
        else if (!this.selN.has(key)) { this.selN = new Set([key]); }
        if (this.mode !== 'nop') {
          this.mode = 'nodes';
          this.orig = [...this.selN].map((k) => { const n = this.node(k); return { n, x: n.x, y: n.y, hin: n.hin && { ...n.hin }, hout: n.hout && { ...n.hout } }; });
          this.grab = key;
        }
      } else {
        this.mode = 'handle'; this.hkind = kind; this.hkey = key;
      }
      scheduleOverlay(); refreshCtl();
      return;
    }
    const t = hitAt(ev.cx, ev.cy);
    if (t && t !== this.el) {
      setSel([t]); this.load();
      if (!this.el) { refreshCtl(); toast('Objet → Chemin pour modifier les nœuds de cette forme'); }
      this.mode = 'nop'; scheduleOverlay(); return;
    }
    if (t && t === this.el) { this.mode = 'nop'; this.segTap = ev; return; }
    this.mode = 'rubber'; this.p0 = ev.p; this.p1 = ev.p;
  },
  move(ev) {
    if (!ev.moved || !this.el) { if (this.mode === 'rubber') { this.p1 = ev.p; scheduleOverlay(); } return; }
    const Vl = this.Vl(), Vi = M.inv(Vl);
    if (this.mode === 'nodes') {
      let lp = M.apply(Vi, { x: ev.sx, y: ev.sy });
      // aimantation du nœud saisi
      const g = this.node(this.grab);
      const og = this.orig.find((o) => o.n === g);
      if (og) {
        const Ld = ctmDoc(this.el);
        const target = { x: og.x + lp.x - this.local0.x, y: og.y + lp.y - this.local0.y };
        const sp = snapPoint(M.apply(Ld, target), this.cache);
        const st = M.apply(M.inv(Ld), sp);
        lp = { x: lp.x + st.x - target.x, y: lp.y + st.y - target.y };
      }
      const dx = lp.x - this.local0.x, dy = lp.y - this.local0.y;
      for (const o of this.orig) {
        o.n.x = o.x + dx; o.n.y = o.y + dy;
        if (o.hin) o.n.hin = { x: o.hin.x + dx, y: o.hin.y + dy };
        if (o.hout) o.n.hout = { x: o.hout.x + dx, y: o.hout.y + dy };
      }
      this.write(); scheduleOverlay();
    } else if (this.mode === 'handle') {
      const n = this.node(this.hkey);
      const lp = M.apply(Vi, { x: ev.sx, y: ev.sy });
      const mine = this.hkind === 'hi' ? 'hin' : 'hout', other = mine === 'hin' ? 'hout' : 'hin';
      n[mine] = lp;
      if (n.type !== 'cusp' && n[other] && !ev.shift) {
        const dx = lp.x - n.x, dy = lp.y - n.y, l = Math.hypot(dx, dy) || 1;
        const lo = n.type === 'symm' ? l : Math.hypot(n[other].x - n.x, n[other].y - n.y);
        n[other] = { x: n.x - dx / l * lo, y: n.y - dy / l * lo };
      } else if (ev.shift) n.type = 'cusp';
      this.write(); scheduleOverlay();
    } else if (this.mode === 'rubber') { this.p1 = ev.p; scheduleOverlay(); }
  },
  up(ev) {
    S.snapMark = null;
    if ((this.mode === 'nodes' || this.mode === 'handle') && ev.moved) commit();
    else if (this.mode === 'rubber') {
      if (ev.moved && this.el) {
        const r = { x0: Math.min(this.p0.x, this.p1.x), y0: Math.min(this.p0.y, this.p1.y), x1: Math.max(this.p0.x, this.p1.x), y1: Math.max(this.p0.y, this.p1.y) };
        const L = ctmDoc(this.el);
        if (!ev.shift) this.selN = new Set();
        this.subs.forEach((sp, si) => sp.nodes.forEach((n, ni) => { const p = M.apply(L, n); if (p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1) this.selN.add(si + ':' + ni); }));
      } else if (!ev.moved) {
        if (this.selN.size) this.selN = new Set(); else { setSel([]); this.load(); }
      }
      refreshCtl();
    } else if (this.mode === 'nop' && this.segTap && !ev.moved) {
      // toucher le tracé : sélectionne les deux nœuds du segment le plus proche
      const k = this.nearestSeg(this.segTap);
      if (k) { this.selN = ev.shift ? new Set([...this.selN, ...k]) : new Set(k); refreshCtl(); }
    }
    this.segTap = null; this.mode = null; scheduleOverlay();
  },
  nearestSeg(ev) {
    const Vl = this.Vl();
    let best = null, bd = 30;
    this.subs.forEach((sp, si) => {
      const n = sp.nodes.length, cnt = sp.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) {
        const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
        const p0 = a, p1 = a.hout || a, p2 = b.hin || b, p3 = b;
        for (let t = 0; t <= 1; t += 0.05) {
          const u = 1 - t;
          const q = { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
          const s = M.apply(Vl, q);
          const d = Math.hypot(s.x - ev.sx, s.y - ev.sy);
          if (d < bd) { bd = d; best = [si + ':' + i, si + ':' + ((i + 1) % n)]; }
        }
      }
    });
    return best;
  },
  cancel() {
    if (this.mode === 'nodes' || this.mode === 'handle') { this.load(); }
    this.mode = null;
  },
  busy() { return !!this.mode && this.mode !== 'nop'; },
  dbl(ev) {
    const t = hitAt(ev.cx, ev.cy);
    if (!t) { setTool('select'); return; }
    if (t === this.el) {
      // double-touche sur le tracé : insère un nœud
      const k = this.nearestSeg(ev);
      if (k) { this.selN = new Set(k); this.insertNodes(); }
    }
  },
  overlay(o) {
    if (!this.el || !S.doc.contains(this.el)) { drawSelBoxes(o, false); return; }
    const Vl = this.Vl();
    const segs = Geom.transformSegs(Geom.nodesToSegs(this.subs), Vl);
    ov('path', { d: Geom.serializePath(segs, 1), fill: 'none', stroke: '#ff3b30', 'stroke-width': 1, 'stroke-opacity': 0.8 }, o);
    const showH = new Set();
    for (const k of this.selN) {
      const [si, ni] = k.split(':').map(Number); const sp = this.subs[si]; if (!sp) continue;
      showH.add(k);
      const n = sp.nodes.length;
      if (ni > 0 || sp.closed) showH.add(si + ':' + ((ni - 1 + n) % n));
      if (ni < n - 1 || sp.closed) showH.add(si + ':' + ((ni + 1) % n));
    }
    const handleG = ov('g', {}, o);
    const nodeG = ov('g', {}, o);
    this.subs.forEach((sp, si) => sp.nodes.forEach((n, ni) => {
      const key = si + ':' + ni, s = M.apply(Vl, n), sel = this.selN.has(key);
      if (showH.has(key)) {
        for (const [hk, hv] of [['hi', n.hin], ['ho', n.hout]]) {
          if (!hv) continue;
          // une poignée de nœud voisin n'est utile que du côté du nœud sélectionné
          const q = M.apply(Vl, hv);
          ov('line', { x1: s.x, y1: s.y, x2: q.x, y2: q.y, stroke: '#3d8bfd', 'stroke-width': 1 }, handleG);
          const g = ov('g', { transform: `translate(${q.x},${q.y})`, 'data-h': hk + '|' + key, style: 'pointer-events:all' }, handleG);
          ov('circle', { r: 15, fill: 'transparent', 'data-h': hk + '|' + key }, g);
          ov('circle', { r: 4.5, fill: '#fff', stroke: '#3d8bfd', 'stroke-width': 1.5, 'data-h': hk + '|' + key }, g);
        }
      }
      const g = ov('g', { transform: `translate(${s.x},${s.y})`, 'data-h': 'n|' + key, style: 'pointer-events:all' }, nodeG);
      ov('circle', { r: 16, fill: 'transparent', 'data-h': 'n|' + key }, g);
      const fill = sel ? '#3d8bfd' : '#fff', st = sel ? '#fff' : '#555';
      if (n.type === 'cusp') ov('rect', { x: -5, y: -5, width: 10, height: 10, transform: 'rotate(45)', fill, stroke: st, 'stroke-width': 1.3, 'data-h': 'n|' + key }, g);
      else if (n.type === 'symm') ov('circle', { r: 5.5, fill, stroke: st, 'stroke-width': 1.3, 'data-h': 'n|' + key }, g);
      else ov('rect', { x: -5, y: -5, width: 10, height: 10, fill, stroke: st, 'stroke-width': 1.3, 'data-h': 'n|' + key }, g);
    }));
    if (this.mode === 'rubber' && this.p1) {
      const r = { x: Math.min(this.p0.x, this.p1.x), y: Math.min(this.p0.y, this.p1.y), width: Math.abs(this.p1.x - this.p0.x), height: Math.abs(this.p1.y - this.p0.y) };
      ov('polygon', { points: rectPoly(r), fill: 'rgba(61,139,253,.12)', stroke: '#3d8bfd', 'stroke-width': 1 }, o);
    }
  },
  selList() { return [...this.selN].map((k) => { const [si, ni] = k.split(':').map(Number); return { si, ni, sp: this.subs[si], n: this.subs[si] && this.subs[si].nodes[ni] }; }).filter((x) => x.n); },
  pairs() {
    // segments dont les deux extrémités sont sélectionnées
    const out = [];
    for (const { si, ni, sp } of this.selList()) {
      const nn = sp.nodes.length, j = ni + 1;
      if (j < nn && this.selN.has(si + ':' + j)) out.push({ sp, a: ni, b: j });
      else if (sp.closed && j === nn && this.selN.has(si + ':0')) out.push({ sp, a: ni, b: 0 });
    }
    return out;
  },
  apply(fn) {
    if (!this.el) return toast('Sélectionnez un chemin');
    fn();
    this.write(); commit(); scheduleOverlay();
  },
  insertNodes() {
    let pairs = this.pairs();
    if (!pairs.length) {
      const l = this.selList();
      if (l.length === 1) { const { sp, ni } = l[0]; if (ni < sp.nodes.length - 1) pairs = [{ sp, a: ni, b: ni + 1 }]; else if (sp.closed) pairs = [{ sp, a: ni, b: 0 }]; }
    }
    if (!pairs.length) return toast('Sélectionnez deux nœuds voisins');
    this.apply(() => {
      for (const { sp, a, b } of pairs.sort((x, y) => y.a - x.a)) {
        const A = sp.nodes[a], B = sp.nodes[b];
        const [l, r] = Geom.splitCubic(A, A.hout || A, B.hin || B, B, 0.5);
        const line = !A.hout && !B.hin;
        const mid = { x: l[3].x, y: l[3].y, hin: line ? null : { ...l[2] }, hout: line ? null : { ...r[1] }, type: line ? 'cusp' : 'smooth' };
        if (!line) { A.hout = { ...l[1] }; B.hin = { ...r[2] }; }
        sp.nodes.splice(a + 1, 0, mid);
      }
      this.selN = new Set();
    });
  },
  deleteNodes() {
    if (!this.selN.size) return toast('Sélectionnez des nœuds');
    this.apply(() => {
      const bySub = {};
      for (const { si, ni } of this.selList()) (bySub[si] = bySub[si] || []).push(ni);
      for (const si in bySub) { const sp = this.subs[si]; for (const ni of bySub[si].sort((a, b) => b - a)) sp.nodes.splice(ni, 1); }
      this.subs = this.subs.filter((sp) => sp.nodes.length > 1);
      this.selN = new Set();
    });
    if (!this.subs.length) { const e = this.el; e.remove(); setSel([], true); this.load(); commit(); }
  },
  setType(type) {
    if (!this.selN.size) return toast('Sélectionnez des nœuds');
    this.apply(() => {
      for (const { sp, ni, n } of this.selList()) {
        n.type = type;
        if (type === 'cusp') continue;
        const nn = sp.nodes.length;
        const prev = ni > 0 ? sp.nodes[ni - 1] : (sp.closed ? sp.nodes[nn - 1] : null);
        const next = ni < nn - 1 ? sp.nodes[ni + 1] : (sp.closed ? sp.nodes[0] : null);
        let dx, dy;
        if (n.hin && n.hout) { dx = n.hout.x - n.hin.x; dy = n.hout.y - n.hin.y; }
        else if (prev && next) { dx = next.x - prev.x; dy = next.y - prev.y; }
        else if (next) { dx = next.x - n.x; dy = next.y - n.y; } else if (prev) { dx = n.x - prev.x; dy = n.y - prev.y; } else continue;
        const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        let li = n.hin ? Math.hypot(n.hin.x - n.x, n.hin.y - n.y) : (prev ? Math.hypot(prev.x - n.x, prev.y - n.y) / 3 : 0);
        let lo = n.hout ? Math.hypot(n.hout.x - n.x, n.hout.y - n.y) : (next ? Math.hypot(next.x - n.x, next.y - n.y) / 3 : 0);
        if (type === 'symm') li = lo = (li + lo) / 2;
        if (prev || n.hin) n.hin = { x: n.x - dx * li, y: n.y - dy * li };
        if (next || n.hout) n.hout = { x: n.x + dx * lo, y: n.y + dy * lo };
      }
    });
  },
  segType(curve) {
    let pairs = this.pairs();
    if (!pairs.length) return toast('Sélectionnez deux nœuds voisins');
    this.apply(() => {
      for (const { sp, a, b } of pairs) {
        const A = sp.nodes[a], B = sp.nodes[b];
        if (curve) {
          if (!A.hout) A.hout = { x: A.x + (B.x - A.x) / 3, y: A.y + (B.y - A.y) / 3 };
          if (!B.hin) B.hin = { x: B.x - (B.x - A.x) / 3, y: B.y - (B.y - A.y) / 3 };
        } else { A.hout = null; B.hin = null; A.type = 'cusp'; B.type = 'cusp'; }
      }
    });
  },
  breakNodes() {
    const l = this.selList();
    if (l.length !== 1) return toast('Sélectionnez un seul nœud');
    this.apply(() => {
      const { sp, ni, si } = l[0];
      const n = sp.nodes[ni];
      if (sp.closed) {
        const nodes = sp.nodes.slice(ni).concat(sp.nodes.slice(0, ni));
        const end = { ...n, hout: null, hin: n.hin && { ...n.hin } };
        nodes[0] = { ...n, hin: null };
        nodes.push(end);
        sp.nodes = nodes; sp.closed = false;
      } else {
        if (ni === 0 || ni === sp.nodes.length - 1) return;
        const a = sp.nodes.slice(0, ni + 1), b = sp.nodes.slice(ni);
        a[a.length - 1] = { ...n, hout: null };
        b[0] = { ...n, hin: null };
        sp.nodes = a;
        this.subs.splice(si + 1, 0, { closed: false, nodes: b });
      }
      this.selN = new Set();
    });
  },
  joinNodes() {
    const l = this.selList();
    if (l.length !== 2) return toast('Sélectionnez deux nœuds d\'extrémité');
    const isEnd = (x) => !x.sp.closed && (x.ni === 0 || x.ni === x.sp.nodes.length - 1);
    if (!isEnd(l[0]) || !isEnd(l[1])) return toast('Les deux nœuds doivent être des extrémités de tracés ouverts');
    this.apply(() => {
      const [p, q] = l;
      const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01 * S.upp;
      if (p.sp === q.sp) {
        const sp = p.sp, f = sp.nodes[0], la = sp.nodes[sp.nodes.length - 1];
        if (near(f, la) && sp.nodes.length > 2) { f.hin = la.hin; sp.nodes.pop(); }
        sp.closed = true;
      } else {
        const rev = (sp) => { sp.nodes.reverse(); for (const n of sp.nodes) { const t = n.hin; n.hin = n.hout; n.hout = t; } };
        if (p.ni === 0) rev(p.sp);
        if (q.ni !== 0) rev(q.sp);
        const a = p.sp.nodes[p.sp.nodes.length - 1], b = q.sp.nodes[0];
        let rest = q.sp.nodes;
        if (near(a, b)) { a.hout = b.hout; rest = rest.slice(1); }
        p.sp.nodes = p.sp.nodes.concat(rest);
        this.subs.splice(this.subs.indexOf(q.sp), 1);
      }
      this.selN = new Set();
    });
  },
  selectAllNodes() { if (!this.subs) return; this.selN = new Set(); this.subs.forEach((sp, si) => sp.nodes.forEach((n, ni) => this.selN.add(si + ':' + ni))); scheduleOverlay(); refreshCtl(); },
};

// --- Outils de formes (rectangle, ellipse, étoile, spirale) : glisser pour tracer
function shapeTool(cfg) {
  return Object.assign({
    down(ev) {
      if (!canDraw()) { this.el = null; return; }
      this.cache = buildSnap([]);
      this.p0 = snapPoint(ev.p, this.cache);
      this.place = placeInCtx();
      this.el = null;
    },
    move(ev) {
      if (!this.p0 || !ev.moved) return;
      const p = snapPoint(ev.p, this.cache);
      if (!this.el) { this.el = addNew(this.create()); if (this.place.extra) this.el.setAttribute('transform', this.place.extra); }
      this.update(this.p0, p, ev);
      scheduleOverlay();
    },
    up(ev) {
      S.snapMark = null;
      if (this.el) { const e = this.el; this.el = null; setSel([e], true); commit(); }
      else if (!ev.moved) {
        const t = hitAt(ev.cx, ev.cy);
        setSel(t ? [t] : []);
      }
      this.p0 = null;
    },
    cancel() { if (this.el) this.el.remove(); this.el = null; this.p0 = null; S.snapMark = null; },
    busy() { return !!this.p0; },
    overlay(o) { drawSelBoxes(o, false); },
  }, cfg);
}
Tools.rect = shapeTool({
  label: 'Rectangle (R)', icon: 'rect',
  create() { const r = mk('rect', { style: newShapeStyle() }); if (S.rectRx) { r.setAttribute('rx', fmt(S.rectRx)); r.setAttribute('ry', fmt(S.rectRx)); } return r; },
  update(a, b, ev) {
    let w = b.x - a.x, hh = b.y - a.y;
    if (ev.ctrl || S.keepRatio) { const s = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * s; hh = Math.sign(hh || 1) * s; }
    const p = this.place.map({ x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + hh) });
    const e = this.el;
    e.setAttribute('x', fmt(p.x)); e.setAttribute('y', fmt(p.y));
    e.setAttribute('width', fmt(Math.abs(w) * this.place.k)); e.setAttribute('height', fmt(Math.abs(hh) * this.place.ky));
    setStatus(`Rectangle : ${fmt(u2d(Math.abs(w)), 2)} × ${fmt(u2d(Math.abs(hh)), 2)} ${S.unit}`);
  },
});
Tools.ellipse = shapeTool({
  label: 'Ellipse (E)', icon: 'ellipse',
  create() { return mk('ellipse', { style: newShapeStyle() }); },
  update(a, b, ev) {
    let w = b.x - a.x, hh = b.y - a.y;
    if (ev.ctrl || S.keepRatio) { const s = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * s; hh = Math.sign(hh || 1) * s; }
    const c = this.place.map({ x: a.x + w / 2, y: a.y + hh / 2 });
    const e = this.el;
    e.setAttribute('cx', fmt(c.x)); e.setAttribute('cy', fmt(c.y));
    e.setAttribute('rx', fmt(Math.abs(w) / 2 * this.place.k)); e.setAttribute('ry', fmt(Math.abs(hh) / 2 * this.place.ky));
    setStatus(`Ellipse : ${fmt(u2d(Math.abs(w)), 2)} × ${fmt(u2d(Math.abs(hh)), 2)} ${S.unit}`);
  },
});
function ctxSegsToD(segs, place) { return Geom.serializePath(place.simple ? Geom.transformSegs(segs, place.Pinv) : segs); }
Tools.star = shapeTool({
  label: 'Étoiles et polygones (*)', icon: 'star',
  create() { return mk('path', { style: newShapeStyle() }); },
  update(a, b, ev) {
    const r = Math.hypot(b.x - a.x, b.y - a.y);
    let ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI + 90;
    if (ev.ctrl || (S.snap && S.snapAngle)) ang = Math.round(ang / 15) * 15;
    const st = S.star;
    this.el.setAttribute('d', ctxSegsToD(Geom.starSegs(a.x, a.y, r, st.corners, st.ratio, st.poly, ang, st.round), this.place));
    setStatus(`${st.poly ? 'Polygone' : 'Étoile'} : rayon ${fmt(u2d(r), 2)} ${S.unit}, angle ${fmt(ang, 1)}°`);
  },
});
Tools.spiral = shapeTool({
  label: 'Spirale (I)', icon: 'spiral',
  create() { return mk('path', { style: newLineStyle() }); },
  update(a, b) {
    const r = Math.hypot(b.x - a.x, b.y - a.y), sp = S.spiral;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    let segs = Geom.spiralSegs(0, 0, r, sp.turns, sp.div, sp.inner);
    const turnEnd = sp.turns * 2 * Math.PI;
    segs = Geom.transformSegs(segs, M.mul(M.translate(a.x, a.y), M.rotate((ang - turnEnd) * 180 / Math.PI)));
    this.el.setAttribute('d', ctxSegsToD(segs, this.place));
    setStatus(`Spirale : rayon ${fmt(u2d(r), 2)} ${S.unit}, ${sp.turns} tours`);
  },
});

// --- Crayon (main levée)
Tools.pencil = {
  label: 'Crayon (P)', icon: 'pencil',
  down(ev) { if (!canDraw()) { this.pts = null; return; } this.cache = buildSnap([]); this.pts = [snapPoint(ev.p, this.cache)]; this.spts = [{ x: ev.sx, y: ev.sy }]; },
  move(ev) {
    if (!this.pts) return;
    const l = this.spts[this.spts.length - 1];
    if (Math.hypot(ev.sx - l.x, ev.sy - l.y) < 2) return;
    this.pts.push(ev.p); this.spts.push({ x: ev.sx, y: ev.sy }); scheduleOverlay();
  },
  up(ev) {
    S.snapMark = null;
    const pts = this.pts; this.pts = null;
    if (!pts) return;
    if (pts.length < 3 || !ev.moved) { scheduleOverlay(); if (!ev.moved) { const t = hitAt(ev.cx, ev.cy); setSel(t ? [t] : []); } return; }
    const last = snapPoint(pts[pts.length - 1], this.cache);
    pts[pts.length - 1] = last;
    const closeIt = Math.hypot(last.x - pts[0].x, last.y - pts[0].y) * scrScale() < 14;
    let d;
    if (S.pencil.mode === 'bezier') {
      PP();
      const p = new paper.Path({ segments: pts.map((q) => [q.x, q.y]), insert: false });
      p.simplify(Math.max(0.5, S.pencil.smooth) / scrScale());
      if (closeIt) p.closePath();
      d = p.pathData;
    } else {
      const segs = pts.filter((q, i) => i === 0 || i === pts.length - 1 || i % 2 === 0).map((q, i) => ({ c: i ? 'L' : 'M', x: q.x, y: q.y }));
      if (closeIt) segs.push({ c: 'Z' });
      d = Geom.serializePath(segs);
    }
    const place = placeInCtx();
    const el = mk('path', { style: newLineStyle(), d: ctxSegsToD(Geom.parsePath(d), place) });
    if (place.extra) el.setAttribute('transform', place.extra);
    addNew(el); setSel([el], true); commit();
  },
  cancel() { this.pts = null; S.snapMark = null; },
  busy() { return !!this.pts; },
  overlay(o) {
    drawSelBoxes(o, false);
    if (this.spts && this.pts) ov('polyline', { points: this.spts.map((q) => q.x + ',' + q.y).join(' '), fill: 'none', stroke: '#ff3b30', 'stroke-width': 1.5 }, o);
  },
};

// --- Plume (courbes de Bézier)
Tools.pen = {
  label: 'Plume, courbes de Bézier (B)', icon: 'pen',
  activate() { this.nodes = []; },
  reset() { this.nodes = []; },
  down(ev) {
    if (!canDraw()) return;
    if (!this.nodes) this.nodes = [];
    this.cache = this.cache && this.nodes.length ? this.cache : buildSnap([]);
    let p = snapPoint(ev.p, this.cache);
    const sc = scrScale();
    if (this.nodes.length > 1) {
      const f = this.nodes[0];
      if (Math.hypot(p.x - f.x, p.y - f.y) * sc < 16) { this.finish(true); this.dragging = null; return; }
    }
    if (this.nodes.length) {
      const l = this.nodes[this.nodes.length - 1];
      if (Math.hypot(p.x - l.x, p.y - l.y) * sc < 10 && Date.now() - (this.lastT || 0) < 450) { this.finish(false); this.dragging = null; return; }
    }
    if (S.pen.mode === 'para' && this.nodes.length) {
      const l = this.nodes[this.nodes.length - 1];
      if (Math.abs(p.x - l.x) > Math.abs(p.y - l.y)) p = { x: p.x, y: l.y }; else p = { x: l.x, y: p.y };
    }
    const n = { x: p.x, y: p.y, hin: null, hout: null, type: 'cusp' };
    this.nodes.push(n); this.dragging = n; this.lastT = Date.now();
    scheduleOverlay(); refreshCtl();
  },
  move(ev) {
    if (!this.dragging || !ev.moved || S.pen.mode !== 'bezier') return;
    const n = this.dragging;
    n.hout = { x: ev.p.x, y: ev.p.y };
    n.hin = { x: 2 * n.x - ev.p.x, y: 2 * n.y - ev.p.y };
    n.type = 'symm';
    scheduleOverlay();
  },
  up() { this.dragging = null; S.snapMark = null; },
  finish(close) {
    const ns = this.nodes || [];
    this.nodes = [];
    if (ns.length < 2) { scheduleOverlay(); refreshCtl(); return; }
    const segs = Geom.nodesToSegs([{ closed: !!close, nodes: ns }]);
    const place = placeInCtx();
    const el = mk('path', { style: close ? newShapeStyle() : newLineStyle(), d: ctxSegsToD(segs, place) });
    if (place.extra) el.setAttribute('transform', place.extra);
    addNew(el); setSel([el], true); commit(); refreshCtl();
  },
  backspace() { if (this.nodes && this.nodes.length) { this.nodes.pop(); scheduleOverlay(); refreshCtl(); return true; } return false; },
  cancel() { this.dragging = null; },
  abort() { this.nodes = []; scheduleOverlay(); refreshCtl(); },
  busy() { return !!(this.nodes && this.nodes.length); },
  overlay(o) {
    drawSelBoxes(o, false);
    const ns = this.nodes || [];
    if (!ns.length) return;
    const segs = Geom.transformSegs(Geom.nodesToSegs([{ closed: false, nodes: ns }]), S.V);
    ov('path', { d: Geom.serializePath(segs, 1), fill: 'none', stroke: '#ff3b30', 'stroke-width': 1.5 }, o);
    ns.forEach((n, i) => {
      const s = scr(n);
      for (const hv of [n.hin, n.hout]) if (hv) { const q = scr(hv); ov('line', { x1: s.x, y1: s.y, x2: q.x, y2: q.y, stroke: '#3d8bfd' }, o); ov('circle', { cx: q.x, cy: q.y, r: 3.5, fill: '#fff', stroke: '#3d8bfd' }, o); }
      ov('rect', { x: s.x - 4.5, y: s.y - 4.5, width: 9, height: 9, fill: i === 0 ? '#ffcc00' : '#fff', stroke: '#333' }, o);
    });
  },
};

// --- Texte
function textLines(t) {
  const lines = [...t.children].filter((c) => c.localName === 'tspan' && (c.getAttributeNS(SODI, 'role') === 'line' || t.children.length > 1));
  if (lines.length) return lines.map((c) => c.textContent);
  return (t.textContent || '').split('\n');
}
function setTextLines(t, lines) {
  const fs = parseFloat(compSt(t, 'font-size')) || 16 * S.upp;
  const lhRaw = getSt(t, 'line-height');
  let lh = 1.25;
  if (lhRaw) { const v = parseFloat(lhRaw); if (/%$/.test(lhRaw)) lh = v / 100; else if (/[a-z]$/i.test(lhRaw)) lh = v / fs; else lh = v; }
  const first = t.querySelector('tspan');
  const x = t.getAttribute('x') || (first && first.getAttribute('x')) || '0';
  const y = parseFloat(t.getAttribute('y') || (first && first.getAttribute('y')) || '0');
  t.setAttribute('x', x); t.setAttribute('y', fmt(y));
  t.replaceChildren();
  lines.forEach((ln, i) => {
    const sp = mk('tspan', { x, y: fmt(y + i * fs * lh) }, t);
    sp.setAttributeNS(SODI, 'sodipodi:role', 'line');
    sp.textContent = ln;
  });
}
function textStyleString() {
  const T = S.text;
  const size = T.size || +fmt(16 * S.upp, 4);
  const fill = S.style.fill === 'none' ? '#000000' : S.style.fill;
  return `font-size:${fmt(size, 4)}px;line-height:${T.lh};font-family:${T.family};font-weight:${T.bold ? 'bold' : 'normal'};font-style:${T.italic ? 'italic' : 'normal'};text-anchor:${T.align};text-align:${T.align === 'middle' ? 'center' : T.align === 'end' ? 'end' : 'start'};fill:${fill};stroke:none`;
}
async function editText(t) {
  const v = await askText('Modifier le texte', '', textLines(t).join('\n'), true);
  if (v === null) return;
  if (!v.trim()) { t.remove(); setSel([], true); commit(); return; }
  setTextLines(t, v.split('\n'));
  commit();
}
Tools.text = {
  label: 'Texte (T)', icon: 'text',
  down() {},
  async up(ev) {
    if (ev.moved) return;
    const t = hitAt(ev.cx, ev.cy);
    if (t && t.localName === 'text') { setSel([t]); editText(t); return; }
    if (!canDraw()) return;
    const p = snapPoint(ev.p, buildSnap([]));
    S.snapMark = null;
    const v = await askText('Nouveau texte', '', '', true);
    if (!v || !v.trim()) return;
    const place = placeInCtx();
    const q = place.map(p);
    const el = mk('text', { style: textStyleString(), x: fmt(q.x), y: fmt(q.y) });
    el.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    if (place.extra) el.setAttribute('transform', place.extra);
    addNew(el);
    if (place.simple && place.k !== 1) setSt(el, 'font-size', fmt((S.text.size || 16 * S.upp) * place.k, 4) + 'px');
    setTextLines(el, v.split('\n'));
    setSel([el], true); commit();
  },
  overlay(o) { drawSelBoxes(o, false); },
};

// --- Pipette
Tools.dropper = {
  label: 'Pipette (D)', icon: 'dropper',
  down() {},
  up(ev) {
    if (ev.moved) return;
    const t = hitAt(ev.cx, ev.cy, true);
    if (!t) return toast('Touchez un objet pour prélever sa couleur');
    const which = S.dropper;
    let v = paintOf(t, which);
    const op = parseFloat(compSt(t, which + '-opacity'));
    if (S.sel.length && !S.sel.includes(t)) {
      for (const e of S.sel) { setStDeep(e, which, v); if (op < 1) setSt(e, which + '-opacity', fmt(op, 3)); }
      commit(); toast((which === 'fill' ? 'Remplissage' : 'Contour') + ' appliqué : ' + v);
    } else {
      if (v && !/^url/.test(v)) S.style[which] = v;
      toast('Couleur prélevée : ' + v);
      updateStyleInd();
    }
  },
  overlay(o) { drawSelBoxes(o, false); },
};

// --- Mesure
Tools.measure = {
  label: 'Mesure (M)', icon: 'measure',
  down(ev) { this.cache = buildSnap([]); this.a = snapPoint(ev.p, this.cache); this.b = this.a; },
  move(ev) { if (this.a) { this.b = snapPoint(ev.p, this.cache); scheduleOverlay(); this.report(); } },
  up() { S.snapMark = null; this.drag = false; scheduleOverlay(); this.report(); },
  report() {
    if (!this.a || !this.b) return;
    const dx = this.b.x - this.a.x, dy = this.b.y - this.a.y;
    const len = u2d(Math.hypot(dx, dy)), ang = -Math.atan2(dy, dx) * 180 / Math.PI;
    this.txt = `${fmt(len, 3)} ${S.unit} · ${fmt(ang, 2)}° · Δx ${fmt(u2d(dx), 3)} · Δy ${fmt(u2d(dy), 3)}`;
    setStatus('Mesure : ' + this.txt);
    const l = $('ss-measure-out'); if (l) l.textContent = this.txt;
  },
  overlay(o) {
    drawSelBoxes(o, false);
    if (!this.a || !this.b) return;
    const a = scr(this.a), b = scr(this.b);
    ov('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#ff9500', 'stroke-width': 2 }, o);
    for (const p of [a, b]) ov('circle', { cx: p.x, cy: p.y, r: 4, fill: '#ff9500' }, o);
    if (this.txt) {
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 12 };
      const t = ov('text', { x: m.x, y: m.y, 'text-anchor': 'middle', 'font-size': 13, fill: '#fff', stroke: '#000', 'stroke-width': 3, 'paint-order': 'stroke', style: 'font-family:system-ui,sans-serif' }, o);
      t.textContent = this.txt.split(' · ').slice(0, 2).join(' · ');
    }
  },
};

// --- Zoom
Tools.zoom = {
  label: 'Zoom (Z)', icon: 'zoom',
  down(ev) { this.a = { x: ev.sx, y: ev.sy }; this.b = this.a; },
  move(ev) { if (this.a) { this.b = { x: ev.sx, y: ev.sy }; scheduleOverlay(); } },
  up(ev) {
    const a = this.a, b = this.b; this.a = null;
    if (!a) return;
    if (!ev.moved || Math.hypot(b.x - a.x, b.y - a.y) < 10) zoomAt(ev.shift ? 0.5 : 2, ev.sx, ev.sy);
    else {
      const inv = M.inv(S.V), p = M.apply(inv, a), q = M.apply(inv, b);
      fitDocRect({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(q.x - p.x), height: Math.abs(q.y - p.y) }, 1);
    }
  },
  cancel() { this.a = null; },
  overlay(o) {
    drawSelBoxes(o, false);
    if (this.a && this.b) ov('rect', { x: Math.min(this.a.x, this.b.x), y: Math.min(this.a.y, this.b.y), width: Math.abs(this.b.x - this.a.x), height: Math.abs(this.b.y - this.a.y), fill: 'rgba(255,255,255,.1)', stroke: '#fff', 'stroke-dasharray': '4 3' }, o);
  },
};

const TOOL_ORDER = ['select', 'node', '|', 'rect', 'ellipse', 'star', 'spiral', '|', 'pencil', 'pen', 'text', '|', 'dropper', 'measure', 'zoom'];
function setTool(name) {
  if (S.tool && S.tool.deactivate) S.tool.deactivate();
  if (S.tool === Tools.pen && Tools.pen.busy()) Tools.pen.finish(false);
  S.toolName = name; S.tool = Tools[name];
  if (S.tool.activate) S.tool.activate();
  for (const b of document.querySelectorAll('#ss-tools .ib')) b.classList.toggle('on', b.dataset.tool === name);
  refreshCtl(); updateStatus(); scheduleOverlay();
}

// ---------------------------------------------------------------- pointeurs, gestes, clavier
const ptrs = new Map();
let gesture = null, active = false, downInfo = null, longTimer = 0, lastTap = null;
function evInfo(e) {
  const r = stageRect();
  const p = toDoc(e.clientX, e.clientY);
  return {
    cx: e.clientX, cy: e.clientY, sx: e.clientX - r.left, sy: e.clientY - r.top, p,
    shift: e.shiftKey || S.multi, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey,
    handle: e.target && e.target.getAttribute && e.target.getAttribute('data-h'),
    moved: downInfo ? downInfo.moved : false, raw: e,
  };
}
function initPointer() {
  const st = $('ss-stage');
  st.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    try { st.setPointerCapture(e.pointerId); } catch (x) { /* */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    closeCtxMenu();
    if (document.activeElement && document.activeElement.blur && document.activeElement !== document.body) document.activeElement.blur();
    if (ptrs.size === 2) {
      clearTimeout(longTimer);
      if (active && S.tool.cancel) S.tool.cancel();
      active = false;
      const [a, b] = [...ptrs.values()];
      gesture = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z0: S.zoom, px: S.panX, py: S.panY };
      scheduleOverlay();
      return;
    }
    if (ptrs.size > 2 || gesture) return;
    if (e.button === 1 || (e.button === 0 && spaceDown)) { gesture = { pan: true, x0: e.clientX, y0: e.clientY, px: S.panX, py: S.panY }; return; }
    downInfo = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
    active = true;
    const info = evInfo(e);
    Promise.resolve(S.tool.down && S.tool.down(info)).catch(console.error);
    clearTimeout(longTimer);
    if (e.pointerType !== 'mouse') longTimer = setTimeout(() => {
      if (active && downInfo && !downInfo.moved && S.tool.long) {
        if (S.tool.cancel) S.tool.cancel();
        active = false;
        S.tool.long(info);
      }
    }, 550);
  });
  st.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture) {
      if (gesture.pan) { S.panX = gesture.px + e.clientX - gesture.x0; S.panY = gesture.py + e.clientY - gesture.y0; applyView(); return; }
      if (ptrs.size < 2) return;
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nz = Math.min(256, Math.max(0.02, gesture.z0 * d / gesture.d0));
      const r = stageRect();
      const m0 = { x: gesture.m0.x - r.left, y: gesture.m0.y - r.top }, m1 = { x: m.x - r.left, y: m.y - r.top };
      S.panX = m1.x - (m0.x - gesture.px) * nz / gesture.z0;
      S.panY = m1.y - (m0.y - gesture.py) * nz / gesture.z0;
      S.zoom = nz;
      applyView();
      return;
    }
    if (!active || !downInfo) return;
    if (!downInfo.moved && Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) > (e.pointerType === 'mouse' ? 3 : 8)) { downInfo.moved = true; clearTimeout(longTimer); }
    if (S.tool.move) S.tool.move(evInfo(e));
  });
  const end = (e, cancelled) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    clearTimeout(longTimer);
    if (gesture) { if (ptrs.size === 0) gesture = null; return; }
    if (!active) return;
    active = false;
    const info = evInfo(e);
    downInfo = null;
    if (cancelled) { if (S.tool.cancel) S.tool.cancel(); scheduleOverlay(); return; }
    Promise.resolve(S.tool.up && S.tool.up(info)).catch(console.error);
    if (info.moved) lastTap = null;
    else {
      const now = Date.now();
      if (lastTap && now - lastTap.t < 350 && Math.hypot(lastTap.x - info.cx, lastTap.y - info.cy) < 25) { lastTap = null; if (S.tool.dbl) S.tool.dbl(info); }
      else lastTap = { t: now, x: info.cx, y: info.cy };
    }
  };
  st.addEventListener('pointerup', (e) => end(e, false));
  st.addEventListener('pointercancel', (e) => end(e, true));
  st.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const t = hitAt(e.clientX, e.clientY);
    if (t && !S.sel.includes(t)) setSel([t]);
    showCtxMenu(e.clientX, e.clientY);
  });
  st.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = stageRect();
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
    else { S.panX -= e.shiftKey ? e.deltaY : e.deltaX; S.panY -= e.shiftKey ? 0 : e.deltaY; applyView(); }
  }, { passive: false });
}
let spaceDown = false;
function inField(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
function initKeys() {
  document.addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });
  document.addEventListener('keydown', (e) => {
    if (inField(e)) { if (e.key === 'Escape') e.target.blur(); return; }
    if (!$('ss-modal').classList.contains('hidden')) return;
    const k = e.key, c = e.ctrlKey || e.metaKey, sh = e.shiftKey, alt = e.altKey;
    const step = (sh ? 10 : 1) * 2 * S.upp * (alt ? 0.5 / S.zoom : 1);
    let done = true;
    if (k === ' ') { spaceDown = true; }
    else if (c && !sh && k.toLowerCase() === 'z') undo();
    else if (c && (k.toLowerCase() === 'y' || (sh && k.toLowerCase() === 'z'))) redo();
    else if (c && k.toLowerCase() === 'c' && !sh) copySel(false);
    else if (c && k.toLowerCase() === 'x') copySel(true);
    else if (c && k.toLowerCase() === 'v') paste(alt || sh);
    else if (c && k.toLowerCase() === 'd') duplicateSel();
    else if (c && k.toLowerCase() === 'a') { if (S.toolName === 'node') Tools.node.selectAllNodes(); else selectAll(alt); }
    else if (c && !sh && k.toLowerCase() === 'g') groupSel();
    else if (c && sh && k.toLowerCase() === 'g') ungroupSel();
    else if (c && k.toLowerCase() === 's') saveDoc(sh ? 'plain' : 'inkscape');
    else if (c && k.toLowerCase() === 'o') openDialog();
    else if (c && k.toLowerCase() === 'n') newDocument();
    else if (c && sh && k.toLowerCase() === 'e') openPanel('export');
    else if (c && sh && k.toLowerCase() === 'f') openPanel('fill');
    else if (c && sh && k.toLowerCase() === 'a') openPanel('align');
    else if (c && sh && k.toLowerCase() === 'm') openPanel('transform');
    else if (c && sh && k.toLowerCase() === 'x') openPanel('xml');
    else if (c && sh && k.toLowerCase() === 'l') openPanel('layers');
    else if (c && sh && k.toLowerCase() === 'd') openPanel('doc');
    else if (c && sh && k.toLowerCase() === 'c') objectToPath();
    else if (c && sh && k.toLowerCase() === 'k') breakApartSel();
    else if (c && k.toLowerCase() === 'k') combineSel();
    else if (c && k.toLowerCase() === 'l') simplifySel(1);
    else if (c && (k === '+' || k === '=')) boolOp('union');
    else if (c && k === '-') boolOp('diff');
    else if (c && k === '*') boolOp('inter');
    else if (c && k === '^') boolOp('excl');
    else if (c && k === '/') boolOp('div');
    else if (c) done = false;
    else if (k === 'Delete' || k === 'Backspace') {
      if (S.toolName === 'pen' && Tools.pen.backspace()) { /* */ }
      else if (S.toolName === 'node' && Tools.node.selN && Tools.node.selN.size) Tools.node.deleteNodes();
      else deleteSel();
    } else if (k === 'Escape') {
      if (S.tool.busy && S.tool.busy()) { if (S.tool.abort) S.tool.abort(); else S.tool.cancel(); scheduleOverlay(); }
      else setSel([]);
    } else if (k === 'Enter') { if (S.toolName === 'pen') Tools.pen.finish(false); else if (S.sel.length === 1 && S.sel[0].localName === 'g' && !isLayer(S.sel[0])) { setCtx(S.sel[0]); setSel([]); } }
    else if (k === 'ArrowLeft') moveSel(-step, 0); else if (k === 'ArrowRight') moveSel(step, 0);
    else if (k === 'ArrowUp') moveSel(0, -step); else if (k === 'ArrowDown') moveSel(0, step);
    else if (k === 'PageUp') zorder(sh ? 'top' : 'raise'); else if (k === 'PageDown') zorder(sh ? 'bottom' : 'lower');
    else if (k === 'Home') zorder('top'); else if (k === 'End') zorder('bottom');
    else if (k === '[') rotateSel(-15); else if (k === ']') rotateSel(15);
    else if (k === 'h' || k === 'H') flipSel(true); else if (k === 'v' || k === 'V') flipSel(false);
    else if (k === '+' || k === '=') zoomAt(1.4); else if (k === '-') zoomAt(1 / 1.4);
    else if (k === '1') zoom11(); else if (k === '5') fitPage(); else if (k === '4') fitDrawing(); else if (k === '3') fitSelection();
    else if (k === '#') { S.grid = !S.grid; scheduleOverlay(); }
    else if (k === '%') { S.snap = !S.snap; toast(S.snap ? 'Magnétisme activé' : 'Magnétisme désactivé'); refreshCtl(); }
    else {
      const map = { s: 'select', F1: 'select', n: 'node', F2: 'node', r: 'rect', F4: 'rect', e: 'ellipse', F5: 'ellipse', '*': 'star', i: 'spiral', F9: 'spiral', p: 'pencil', F6: 'pencil', b: 'pen', t: 'text', F8: 'text', d: 'dropper', F7: 'dropper', m: 'measure', z: 'zoom', F3: 'zoom' };
      const t = map[k] || map[k.toLowerCase()];
      if (t) setTool(t); else done = false;
    }
    if (done) e.preventDefault();
  });
}

// ---------------------------------------------------------------- interface : barres
function updateTitle() {
  $('ss-name').textContent = S.name;
  $('ss-dirty').textContent = S.dirty ? ' •' : '';
  document.title = (S.dirty ? '* ' : '') + S.name + ' — SVG Studio';
}
let statusOverride = null;
function setStatus(t) { $('ss-status').textContent = t; statusOverride = t; }
function updateStatus() {
  if (!S.doc) return;
  const where = isLayer(S.ctx) ? 'calque « ' + labelOf(S.ctx) + ' »' : (S.ctx === S.doc ? 'racine' : 'groupe « ' + labelOf(S.ctx) + ' »');
  let t;
  if (!S.sel.length) t = Tools[S.toolName].label.replace(/ \(.*\)$/, '') + ' — ' + where + '. Deux doigts : zoom et défilement.';
  else if (S.sel.length === 1) t = describe(S.sel[0]) + (S.sel[0].id ? ' #' + S.sel[0].id : '') + ' dans ' + where + (S.toolName === 'select' ? '. Touchez à nouveau pour les poignées de ' + (S.handleMode === 'scale' ? 'rotation' : 'dimension') + '.' : '');
  else t = S.sel.length + ' objets sélectionnés dans ' + where;
  $('ss-status').textContent = t;
}
function swatch(v) {
  const s = h('span', { class: 'sw' }, h('i'));
  if (!v || v === 'none') s.classList.add('none');
  else if (/^url/.test(v)) s.firstChild.style.background = gradientCss(v) || 'repeating-linear-gradient(45deg,#888 0 4px,#bbb 4px 8px)';
  else s.firstChild.style.background = v;
  return s;
}
function gradientCss(url) {
  const m = /#([^)"']+)/.exec(url); const g = m && getById(m[1]);
  if (!g) return null;
  const stops = gradStops(g);
  if (!stops.length) return null;
  return 'linear-gradient(to right,' + stops.map((s) => `rgba(${s.c.r},${s.c.g},${s.c.b},${s.c.a * s.o}) ${fmt(s.off * 100)}%`).join(',') + ')';
}
function gradStops(g) {
  // suit la chaîne href (Inkscape sépare les arrêts dans un dégradé parent)
  let cur = g, guard = 0;
  while (cur && !cur.querySelector('stop') && guard++ < 5) { const hr = cur.getAttributeNS(XLINK, 'href') || cur.getAttribute('href'); cur = hr ? getById(hr.slice(1)) : null; }
  if (!cur) return [];
  return [...cur.querySelectorAll('stop')].map((s) => {
    const col = Geom.parseColor(getSt(s, 'stop-color') || '#000') || { r: 0, g: 0, b: 0, a: 1 };
    const o = parseFloat(getSt(s, 'stop-opacity') || '1');
    let off = s.getAttribute('offset') || '0'; off = /%$/.test(off) ? parseFloat(off) / 100 : parseFloat(off);
    return { el: s, c: col, o: isNaN(o) ? 1 : o, off: isNaN(off) ? 0 : off };
  });
}
function updateStyleInd() {
  const ind = $('ss-styleind');
  let f = S.style.fill, s = S.style.stroke, w = defaultSW();
  if (S.sel.length) {
    const e = S.sel[0].localName === 'g' && S.sel[0].firstElementChild ? S.sel[0] : S.sel[0];
    f = paintOf(e, 'fill'); s = paintOf(e, 'stroke'); w = parseFloat(compSt(e, 'stroke-width')) || 0;
  }
  ind.replaceChildren(h('span', { text: 'R' }), swatch(f), h('span', { text: 'C' }), swatch(s));
  ind.title = `Remplissage ${f || '?'} — contour ${s || '?'} (${fmt(u2d(w), 3)} ${S.unit})`;
}
const PALETTE = ['none', '#000000', '#1a1a1a', '#333333', '#4d4d4d', '#666666', '#808080', '#999999', '#b3b3b3', '#cccccc', '#e6e6e6', '#ffffff',
  '#800000', '#d40000', '#ff0000', '#ff2a2a', '#ff5555', '#ff8080', '#ffaaaa', '#ffd5d5', '#803300', '#d45500', '#ff6600', '#ff7f2a', '#ff9955', '#ffb380', '#ffccaa',
  '#806600', '#d4aa00', '#ffcc00', '#ffdd55', '#ffe680', '#ffeeaa', '#668000', '#aad400', '#ccff00', '#ddff55', '#338000', '#55d400', '#66ff00', '#99ff55',
  '#008000', '#00d400', '#00ff00', '#55ff55', '#80ff80', '#aaffaa', '#008033', '#00d455', '#00ff66', '#008066', '#00d4aa', '#00ffcc', '#006680', '#00aad4', '#00ccff', '#55ddff',
  '#003380', '#0055d4', '#0066ff', '#2a7fff', '#5599ff', '#80b3ff', '#aaccff', '#000080', '#0000d4', '#0000ff', '#5555ff', '#8080ff', '#aaaaff', '#330080', '#5500d4', '#6600ff', '#7f2aff', '#9955ff',
  '#660080', '#aa00d4', '#cc00ff', '#dd55ff', '#800066', '#d400aa', '#ff00cc', '#ff55dd', '#ff80e5', '#800033', '#d40055', '#ff0066', '#ff2a7f', '#ff5599', '#ff80b2'];
function buildPalette() {
  const pal = $('ss-palette');
  for (const c of PALETTE) {
    const b = h('button', { class: 'pc' + (c === 'none' ? ' none' : ''), title: c === 'none' ? 'Aucun' : c, style: c === 'none' ? '' : 'background:' + c });
    let lt = 0, long = false;
    b.addEventListener('pointerdown', () => { long = false; lt = setTimeout(() => { long = true; applyPaint(S.palTarget === 'fill' ? 'stroke' : 'fill', c); }, 500); });
    b.addEventListener('pointerup', () => { clearTimeout(lt); if (!long) applyPaint(S.palTarget, c); });
    b.addEventListener('pointerleave', () => clearTimeout(lt));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); });
    pal.append(b);
  }
  const tgt = $('ss-paltarget');
  const upd = () => { tgt.textContent = S.palTarget === 'fill' ? 'Fond' : 'Trait'; tgt.title = 'La palette colore le ' + (S.palTarget === 'fill' ? 'remplissage' : 'contour') + ' (appui long : l\'autre)'; };
  tgt.onclick = () => { S.palTarget = S.palTarget === 'fill' ? 'stroke' : 'fill'; upd(); };
  upd();
}
function applyPaint(which, val) {
  if (!S.sel.length) {
    S.style[which] = val; updateStyleInd();
    toast((which === 'fill' ? 'Remplissage' : 'Contour') + ' par défaut : ' + (val === 'none' ? 'aucun' : val));
    return;
  }
  for (const e of S.sel) {
    const wasNone = compSt(e, 'stroke') === 'none';
    setStDeep(e, which, val);
    if (which === 'stroke' && val !== 'none' && wasNone && getSt(e, 'stroke-width') === null) setSt(e, 'stroke-width', fmt(defaultSW(), 6));
    if (getSt(e, which + '-opacity') !== null && val !== 'none') setSt(e, which + '-opacity', null);
  }
  S.style[which] = val;
  commit();
}

// ---------------------------------------------------------------- barre des réglages de l'outil
function numInput(val, onchange, opts) {
  opts = opts || {};
  const i = h('input', { type: 'number', step: opts.step || 'any', value: val === null || val === undefined ? '' : val, inputmode: 'decimal', title: opts.title || null });
  if (opts.min !== undefined) i.min = opts.min;
  if (opts.max !== undefined) i.max = opts.max;
  if (opts.width) i.style.width = opts.width;
  i.addEventListener('change', () => { const v = parseFloat(i.value); if (!isNaN(v)) onchange(v); });
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); });
  return i;
}
const lbl = (t) => h('span', { class: 'lbl', text: t });
const sep = () => h('span', { class: 'sep' });
function toggleBtn(icon, title, on, fn) { const b = ib(icon, title, fn); if (on) b.classList.add('on'); return b; }
function segBtns(opts, cur, fn) {
  return h('div', { class: 'seg' }, opts.map(([v, label, title]) => h('button', { class: v === cur ? 'on' : '', title: title || null, onclick: () => fn(v) }, label)));
}
let ctlRefreshPending = false;
function refreshCtl() {
  if (ctlRefreshPending) return;
  ctlRefreshPending = true;
  requestAnimationFrame(() => {
    ctlRefreshPending = false;
    const box = $('ss-ctl');
    if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    const sl = box.scrollLeft;
    box.replaceChildren(...(CTL[S.toolName] ? CTL[S.toolName]() : []));
    box.scrollLeft = sl;
  });
}
function selRectOf(type) { return S.sel.filter((e) => e.localName === type); }
const CTL = {
  select() {
    const b = selBBox();
    const setGeom = (k, v) => {
      const bb = selBBox(); if (!bb) return;
      let T;
      const vv = d2u(v);
      if (k === 'x') T = M.translate(vv + S.vb.x - bb.x, 0);
      if (k === 'y') T = M.translate(0, vv + S.vb.y - bb.y);
      if (k === 'w' || k === 'h') {
        let sx = k === 'w' ? vv / (bb.width || 1) : 1, sy = k === 'h' ? vv / (bb.height || 1) : 1;
        if (S.keepRatio) { if (k === 'w') sy = sx; else sx = sy; }
        if (!(sx > 0) || !(sy > 0)) return;
        T = M.around(M.scale(sx, sy), bb.x, bb.y);
      }
      transformSel(T);
    };
    const v = (x) => (b ? +fmt(u2d(x), 3) : '');
    return [
      toggleBtn('multi', 'Sélection multiple (comme Maj)', S.multi, () => { S.multi = !S.multi; refreshCtl(); }),
      sep(),
      lbl('X'), numInput(b ? v(b.x - S.vb.x) : '', (x) => setGeom('x', x)),
      lbl('Y'), numInput(b ? v(b.y - S.vb.y) : '', (x) => setGeom('y', x)),
      lbl('L'), numInput(b ? v(b.width) : '', (x) => setGeom('w', x)),
      toggleBtn('ratio', 'Conserver les proportions', S.keepRatio, () => { S.keepRatio = !S.keepRatio; refreshCtl(); }),
      lbl('H'), numInput(b ? v(b.height) : '', (x) => setGeom('h', x)),
      lbl(S.unit), sep(),
      ib('rotccw', 'Rotation 90° anti-horaire', () => rotateSel(-90)), ib('rotcw', 'Rotation 90° horaire', () => rotateSel(90)),
      ib('fliph', 'Miroir horizontal (H)', () => flipSel(true)), ib('flipv', 'Miroir vertical (V)', () => flipSel(false)), sep(),
      ib('bottom', 'Arrière-plan (Fin)', () => zorder('bottom')), ib('lower', 'Descendre (Pg↓)', () => zorder('lower')),
      ib('raise', 'Monter (Pg↑)', () => zorder('raise')), ib('top', 'Premier plan (Début)', () => zorder('top')), sep(),
      ib('group', 'Grouper (Ctrl+G)', groupSel), ib('ungroup', 'Dégrouper (Ctrl+Maj+G)', ungroupSel),
      ib('dup', 'Dupliquer (Ctrl+D)', duplicateSel), ib('del', 'Supprimer', deleteSel), sep(),
      toggleBtn('snap', 'Magnétisme (%)', S.snap, () => { S.snap = !S.snap; refreshCtl(); }),
      toggleBtn('grid', 'Grille (#)', S.grid, () => { S.grid = !S.grid; refreshCtl(); scheduleOverlay(); }),
    ];
  },
  node() {
    const T = Tools.node;
    if (!T.el) {
      const one = S.sel.length === 1 && GEOM_ATTRS[S.sel[0].localName];
      return [lbl(one ? 'Cette forme n\'est pas un chemin' : 'Touchez un chemin pour modifier ses nœuds'), one ? tb('Objet en chemin', () => { objectToPath(); T.load(); refreshCtl(); scheduleOverlay(); }, 'primary') : null];
    }
    const n = T.selN.size;
    return [
      tb('+ Nœud', () => T.insertNodes(), '', 'Insérer un nœud au milieu des segments sélectionnés'),
      tb('− Nœud', () => T.deleteNodes(), '', 'Supprimer les nœuds sélectionnés'),
      tb('Joindre', () => T.joinNodes(), '', 'Joindre deux extrémités'),
      tb('Séparer', () => T.breakNodes(), '', 'Séparer le tracé au nœud'), sep(),
      tb('◇ Angle', () => T.setType('cusp'), '', 'Rendre angulaire'),
      tb('▢ Doux', () => T.setType('smooth'), '', 'Rendre doux'),
      tb('○ Symétrique', () => T.setType('symm'), '', 'Rendre symétrique'), sep(),
      tb('Droite', () => T.segType(false), '', 'Segments en lignes droites'),
      tb('Courbe', () => T.segType(true), '', 'Segments en courbes'), sep(),
      tb('Tous', () => T.selectAllNodes(), '', 'Sélectionner tous les nœuds (Ctrl+A)'),
      lbl(n ? n + ' nœud(s)' : ''),
      toggleBtn('multi', 'Sélection multiple', S.multi, () => { S.multi = !S.multi; refreshCtl(); }),
      toggleBtn('snap', 'Magnétisme', S.snap, () => { S.snap = !S.snap; refreshCtl(); }),
    ];
  },
  rect() {
    const r = selRectOf('rect')[0];
    const num = (a) => (r ? +fmt(u2d(parseFloat(r.getAttribute(a)) || 0), 3) : '');
    const set = (a, v) => { for (const e of selRectOf('rect')) { e.setAttribute(a, fmt(d2u(v))); if ((a === 'rx' || a === 'ry') && !e.hasAttribute(a === 'rx' ? 'ry' : 'rx')) e.setAttribute(a === 'rx' ? 'ry' : 'rx', fmt(d2u(v))); } if (a === 'rx') S.rectRx = d2u(v); commit(); };
    return [
      lbl('L'), numInput(num('width'), (v) => set('width', v), { min: 0 }), lbl('H'), numInput(num('height'), (v) => set('height', v), { min: 0 }), sep(),
      lbl('Rx'), numInput(r ? num('rx') : +fmt(u2d(S.rectRx), 3), (v) => { if (r) set('rx', v); else S.rectRx = d2u(v); }, { min: 0 }),
      lbl('Ry'), numInput(r ? num('ry') : +fmt(u2d(S.rectRx), 3), (v) => { if (r) set('ry', v); }, { min: 0 }),
      tb('Coins droits', () => { S.rectRx = 0; for (const e of selRectOf('rect')) { e.removeAttribute('rx'); e.removeAttribute('ry'); } if (r) commit(); else refreshCtl(); }),
      lbl(S.unit), sep(), toggleBtn('ratio', 'Carré (ou Ctrl)', S.keepRatio, () => { S.keepRatio = !S.keepRatio; refreshCtl(); }),
      toggleBtn('snap', 'Magnétisme', S.snap, () => { S.snap = !S.snap; refreshCtl(); }),
    ];
  },
  ellipse() {
    const e0 = S.sel.find((e) => e.localName === 'ellipse' || e.localName === 'circle');
    const g = (a) => { if (!e0) return ''; const v = e0.localName === 'circle' ? e0.getAttribute('r') : e0.getAttribute(a); return +fmt(u2d(parseFloat(v) || 0), 3); };
    const set = (a, v) => {
      for (const e of S.sel.filter((x) => x.localName === 'ellipse' || x.localName === 'circle')) {
        let el = e;
        if (e.localName === 'circle') { el = mk('ellipse'); for (const at of [...e.attributes]) if (at.name !== 'r') el.setAttributeNS(at.namespaceURI, at.name, at.value); el.setAttribute('rx', e.getAttribute('r')); el.setAttribute('ry', e.getAttribute('r')); e.replaceWith(el); S.sel[S.sel.indexOf(e)] = el; }
        el.setAttribute(a, fmt(d2u(v)));
      }
      commit();
    };
    return [lbl('Rx'), numInput(g('rx'), (v) => set('rx', v), { min: 0 }), lbl('Ry'), numInput(g('ry'), (v) => set('ry', v), { min: 0 }), lbl(S.unit), sep(),
      toggleBtn('ratio', 'Cercle (ou Ctrl)', S.keepRatio, () => { S.keepRatio = !S.keepRatio; refreshCtl(); }),
      toggleBtn('snap', 'Magnétisme', S.snap, () => { S.snap = !S.snap; refreshCtl(); })];
  },
  star() {
    const st = S.star;
    return [
      segBtns([[true, 'Polygone'], [false, 'Étoile']], st.poly, (v) => { st.poly = v; refreshCtl(); }), sep(),
      lbl('Sommets'), numInput(st.corners, (v) => { st.corners = Math.max(3, Math.min(100, Math.round(v))); }, { min: 3, max: 100, step: 1, width: '56px' }),
      lbl('Rapport'), numInput(st.ratio, (v) => { st.ratio = Math.max(0.01, Math.min(1, v)); }, { min: 0.01, max: 1, step: 0.05, width: '62px' }),
      lbl('Arrondi'), numInput(st.round, (v) => { st.round = Math.max(0, Math.min(1, v)); }, { min: 0, max: 1, step: 0.05, width: '62px' }),
      tb('Défauts', () => { Object.assign(st, { poly: false, corners: 5, ratio: 0.5, round: 0 }); refreshCtl(); }),
    ];
  },
  spiral() {
    const sp = S.spiral;
    return [lbl('Tours'), numInput(sp.turns, (v) => { sp.turns = Math.max(0.5, Math.min(50, v)); }, { min: 0.5, step: 0.5, width: '60px' }),
      lbl('Divergence'), numInput(sp.div, (v) => { sp.div = Math.max(0.05, Math.min(10, v)); }, { min: 0.05, step: 0.1, width: '60px' }),
      lbl('Rayon intérieur'), numInput(sp.inner, (v) => { sp.inner = Math.max(0, Math.min(0.99, v)); }, { min: 0, max: 0.99, step: 0.05, width: '60px' }),
      tb('Défauts', () => { Object.assign(sp, { turns: 3, div: 1, inner: 0 }); refreshCtl(); })];
  },
  pencil() {
    const p = S.pencil;
    return [segBtns([['bezier', 'Lissé'], ['lines', 'Segments']], p.mode, (v) => { p.mode = v; refreshCtl(); }), sep(),
      lbl('Lissage'), h('input', { type: 'range', min: 1, max: 50, value: p.smooth, style: 'width:120px', oninput: (e) => { p.smooth = +e.target.value; } }),
      lbl('Reliez au point de départ pour fermer')];
  },
  pen() {
    const T = Tools.pen;
    const n = (T.nodes || []).length;
    return [segBtns([['bezier', 'Bézier'], ['lines', 'Droites'], ['para', 'Paraxial']], S.pen.mode, (v) => { S.pen.mode = v; refreshCtl(); }), sep(),
      tb('Terminer', () => T.finish(false), n > 1 ? 'primary' : ''), tb('Fermer', () => T.finish(true)), tb('↶ Nœud', () => T.backspace()), tb('Abandonner', () => T.abort()),
      lbl(n ? n + ' nœud(s) — touchez le premier pour fermer' : 'Touchez pour un angle, glissez pour une courbe')];
  },
  text() {
    const T = S.text;
    const texts = S.sel.filter((e) => e.localName === 'text');
    const t0 = texts[0];
    if (t0) {
      T.family = (compSt(t0, 'font-family') || T.family).replace(/["']/g, '');
      T.size = parseFloat(compSt(t0, 'font-size')) || T.size;
      T.bold = /bold|[6-9]00/.test(compSt(t0, 'font-weight'));
      T.italic = compSt(t0, 'font-style') === 'italic';
      T.align = compSt(t0, 'text-anchor') || 'start';
    }
    const apply = (prop, val) => { for (const t of texts) { setStDeep(t, prop, val); if (prop === 'text-anchor') setSt(t, 'text-align', val === 'middle' ? 'center' : val); if (prop === 'font-size' || prop === 'line-height') setTextLines(t, textLines(t)); } if (texts.length) commit(); };
    const fams = ['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'Roboto', 'Noto Sans', 'Noto Serif', 'Arial', 'Helvetica', 'Times New Roman', 'Georgia', 'Verdana', 'Courier New', 'DejaVu Sans', 'Liberation Sans'];
    if (!fams.includes(T.family)) fams.unshift(T.family);
    return [
      h('select', { onchange: (e) => { T.family = e.target.value; apply('font-family', T.family); } }, fams.map((f) => h('option', { value: f, selected: f === T.family, text: f }))),
      lbl('Taille'), numInput(+fmt(T.size || 16 * S.upp, 3), (v) => { T.size = v; apply('font-size', fmt(v, 4) + 'px'); }, { min: 0.01, width: '64px' }),
      h('div', { class: 'seg' },
        h('button', { class: T.bold ? 'on' : '', onclick: () => { T.bold = !T.bold; apply('font-weight', T.bold ? 'bold' : 'normal'); refreshCtl(); }, html: '<b>G</b>', title: 'Gras' }),
        h('button', { class: T.italic ? 'on' : '', onclick: () => { T.italic = !T.italic; apply('font-style', T.italic ? 'italic' : 'normal'); refreshCtl(); }, html: '<i>I</i>', title: 'Italique' })),
      segBtns([['start', '⇤', 'Aligner à gauche'], ['middle', '↔', 'Centrer'], ['end', '⇥', 'Aligner à droite']], T.align, (v) => { T.align = v; apply('text-anchor', v); refreshCtl(); }),
      lbl('Interligne'), numInput(T.lh, (v) => { T.lh = v; apply('line-height', String(v)); }, { min: 0.1, step: 0.05, width: '58px' }),
      t0 ? tb('Modifier le texte…', () => editText(t0), 'primary') : lbl('Touchez la zone de dessin pour écrire'),
    ];
  },
  dropper() {
    return [segBtns([['fill', 'Remplissage'], ['stroke', 'Contour']], S.dropper, (v) => { S.dropper = v; refreshCtl(); }),
      lbl(S.sel.length ? 'Touchez un objet : sa couleur est appliquée à la sélection' : 'Touchez un objet : sa couleur devient la couleur par défaut')];
  },
  measure() { return [lbl('Glissez pour mesurer :'), h('span', { id: 'ss-measure-out', text: Tools.measure.txt || '—' })]; },
  zoom() {
    return [ib('zoom', 'Zoom avant', () => zoomAt(1.5)), ib('zoomout', 'Zoom arrière', () => zoomAt(1 / 1.5)), sep(),
      tb('1:1', zoom11), tb('Page', fitPage), tb('Dessin', fitDrawing), tb('Sélection', fitSelection), lbl('Touchez : zoom ×2 — glissez : cadrer')];
  },
};

// ---------------------------------------------------------------- menus
function menuDef() {
  const P = (n) => () => openPanel(n);
  return [
    ['Fichier', [
      ['Nouveau', newDocument, 'Ctrl+N'], ['Nouveau d\'après un modèle…', newFromTemplate], ['Ouvrir…', openDialog, 'Ctrl+O'], ['Ouvrir l\'exemple', openExample],
      ['Importer une image ou un SVG…', () => $('ss-file-import').click()],
      ['Enregistrer (SVG Inkscape)', () => saveDoc('inkscape'), 'Ctrl+S'], ['Enregistrer en SVG simple', () => saveDoc('plain'), 'Ctrl+Maj+S'],
      ['Renommer le fichier…', renameDoc], ['Exporter en PNG…', P('export'), 'Ctrl+Maj+E'], ['Propriétés du document…', P('doc'), 'Ctrl+Maj+D']]],
    ['Édition', [
      ['Annuler', undo, 'Ctrl+Z'], ['Rétablir', redo, 'Ctrl+Maj+Z'], ['Couper', () => copySel(true), 'Ctrl+X'], ['Copier', () => copySel(false), 'Ctrl+C'],
      ['Coller', () => paste(false), 'Ctrl+V'], ['Coller sur place', () => paste(true), 'Ctrl+Alt+V'], ['Coller le style', pasteStyle],
      ['Dupliquer', duplicateSel, 'Ctrl+D'], ['Cloner', cloneSel], ['Délier le clone', unlinkSel], ['Supprimer', deleteSel, 'Suppr'],
      ['Tout sélectionner', () => selectAll(false), 'Ctrl+A'], ['Tout sélectionner dans tous les calques', () => selectAll(true), 'Ctrl+Alt+A'],
      ['Inverser la sélection', invertSel], ['Sélectionner même remplissage', () => selectSame('fill')], ['Sélectionner même contour', () => selectSame('stroke')],
      ['Désélectionner', () => setSel([]), 'Échap'], ['Éditeur XML…', P('xml'), 'Ctrl+Maj+X']]],
    ['Affichage', [
      ['Zoom avant', () => zoomAt(1.4), '+'], ['Zoom arrière', () => zoomAt(1 / 1.4), '−'], ['Zoom 1:1', zoom11, '1'],
      ['Ajuster la page', fitPage, '5'], ['Ajuster le dessin', fitDrawing, '4'], ['Ajuster la sélection', fitSelection, '3'],
      ['Grille', () => { S.grid = !S.grid; scheduleOverlay(); refreshCtl(); }, '#', () => S.grid],
      ['Magnétisme', () => { S.snap = !S.snap; refreshCtl(); }, '%', () => S.snap],
      ['Mode contour', () => { S.outline = !S.outline; $('ss-stage').classList.toggle('outline', S.outline); }, '', () => S.outline]]],
    ['Objet', [
      ['Remplissage et contour…', P('fill'), 'Ctrl+Maj+F'], ['Objets et calques…', P('layers'), 'Ctrl+Maj+L'], ['Transformer…', P('transform'), 'Ctrl+Maj+M'],
      ['Aligner et distribuer…', P('align'), 'Ctrl+Maj+A'], ['Grouper', groupSel, 'Ctrl+G'], ['Dégrouper', ungroupSel, 'Ctrl+Maj+G'],
      ['Premier plan', () => zorder('top'), 'Début'], ['Monter', () => zorder('raise'), 'Pg↑'], ['Descendre', () => zorder('lower'), 'Pg↓'], ['Arrière-plan', () => zorder('bottom'), 'Fin'],
      ['Rotation 90° horaire', () => rotateSel(90)], ['Rotation 90° anti-horaire', () => rotateSel(-90)], ['Miroir horizontal', () => flipSel(true), 'H'], ['Miroir vertical', () => flipSel(false), 'V'],
      ['Découpe : définir', () => setClipOrMask('clip')], ['Découpe : retirer', () => releaseClipOrMask('clip')],
      ['Masque : définir', () => setClipOrMask('mask')], ['Masque : retirer', () => releaseClipOrMask('mask')]]],
    ['Chemin', [
      ['Objet en chemin', objectToPath, 'Ctrl+Maj+C'], ['Union', () => boolOp('union'), 'Ctrl++'], ['Différence', () => boolOp('diff'), 'Ctrl+−'],
      ['Intersection', () => boolOp('inter'), 'Ctrl+*'], ['Exclusion', () => boolOp('excl'), 'Ctrl+^'], ['Division', () => boolOp('div'), 'Ctrl+/'],
      ['Combiner', combineSel, 'Ctrl+K'], ['Séparer', breakApartSel, 'Ctrl+Maj+K'], ['Simplifier', () => simplifySel(1), 'Ctrl+L'], ['Simplifier fortement', () => simplifySel(4)],
      ['Inverser le sens', reverseSel]]],
    ['Texte', [
      ['Outil Texte', () => setTool('text'), 'T'], ['Modifier le texte sélectionné…', () => { const t = S.sel.find((e) => e.localName === 'text'); if (t) editText(t); else toast('Sélectionnez un texte'); }]]],
    ['Calque', [
      ['Ajouter un calque…', async () => { const n = await askText('Nouveau calque', 'Nom', 'Calque ' + (layers().length + 1)); if (n !== null) addLayer(n); }],
      ['Renommer le calque…', renameLayer], ['Supprimer le calque', deleteLayer], ['Monter le calque', () => moveLayer(1)], ['Descendre le calque', () => moveLayer(-1)],
      ['Déplacer la sélection au calque supérieur', () => moveSelToLayer(1)], ['Déplacer la sélection au calque inférieur', () => moveSelToLayer(-1)],
      ['Calques et objets…', P('layers')]]],
    ['Aide', [['Raccourcis clavier', showShortcuts], ['À propos de SVG Studio', showAbout]]],
  ];
}
function buildMenu() {
  const inner = $('ss-menu-inner');
  const head = h('div', { class: 'mh' }, ic('pen'), 'SVG Studio', h('span', { class: 'muted', style: 'font-weight:400;font-size:12px', text: 'v' + VERSION }));
  inner.replaceChildren(head);
  for (const [title, items] of menuDef()) {
    const sec = h('div', { class: 'ms' + (title === 'Fichier' ? ' open' : '') });
    const t = h('div', { class: 'mt', text: title, onclick: () => sec.classList.toggle('open') });
    const list = h('div', { class: 'mi' });
    for (const [label, fn, key, chk] of items) {
      const b = h('button', { class: chk ? 'chk' + (chk() ? ' on' : '') : '', onclick: () => { closeMenu(); setTimeout(fn, 0); } }, h('span', { text: label }), key ? h('span', { class: 'k', text: key }) : null);
      list.append(b);
    }
    sec.append(t, list); inner.append(sec);
  }
}
function openMenu() { buildMenu(); $('ss-menu').classList.remove('hidden'); }
function closeMenu() { $('ss-menu').classList.add('hidden'); }
function showCtxMenu(x, y) {
  const m = $('ss-ctxmenu');
  const items = S.sel.length ? [
    ['Dupliquer', duplicateSel, 'Ctrl+D'], ['Copier', () => copySel(false)], ['Couper', () => copySel(true)], ['Coller', () => paste(false)], ['Supprimer', deleteSel],
    S.sel.length > 1 ? ['Grouper', groupSel] : null, S.sel.some((e) => e.localName === 'g') ? ['Dégrouper', ungroupSel] : null,
    S.sel.length === 1 && S.sel[0].localName === 'g' ? ['Entrer dans le groupe', () => { setCtx(S.sel[0]); setSel([]); }] : null,
    ['Premier plan', () => zorder('top')], ['Arrière-plan', () => zorder('bottom')],
    S.sel.length === 1 && S.sel[0].localName === 'text' ? ['Modifier le texte…', () => editText(S.sel[0])] : null,
    ['Remplissage et contour…', () => openPanel('fill')], ['Transformer…', () => openPanel('transform')], ['Éditeur XML…', () => openPanel('xml')],
  ] : [['Coller', () => paste(false)], ['Tout sélectionner', () => selectAll(false)], ['Ajuster la page', fitPage], ['Propriétés du document…', () => openPanel('doc')]];
  m.replaceChildren(...items.filter(Boolean).map(([l, fn, k]) => h('button', { onclick: () => { closeCtxMenu(); fn(); } }, h('span', { text: l }), k ? h('span', { class: 'k', text: k }) : null)));
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
}
function closeCtxMenu() { $('ss-ctxmenu').classList.add('hidden'); }
function selectSame(which) {
  if (!requireSel()) return;
  const v = new Set(S.sel.map((e) => paintOf(e, which)));
  const out = [];
  const walk = (p) => { for (const c of p.children) { if (isLayer(c)) { if (!isHidden(c) && !isLocked(c)) walk(c); } else if (isRenderable(c) && !isHidden(c) && !isLocked(c) && v.has(paintOf(c, which))) out.push(c); } };
  walk(S.doc); setSel(out);
}

// ---------------------------------------------------------------- boîtes de dialogue
function modal(title, body, actions) {
  return new Promise((resolve) => {
    const box = $('ss-modal-box');
    const close = (v) => { $('ss-modal').classList.add('hidden'); resolve(v); };
    box.replaceChildren(h('h3', { text: title }), body,
      h('div', { class: 'acts' }, (actions || [['OK', true, 'primary']]).map(([l, v, cls]) => h('button', { class: 'tb ' + (cls || ''), onclick: () => close(typeof v === 'function' ? v() : v) }, l))));
    $('ss-modal').classList.remove('hidden');
    $('ss-modal').onclick = (e) => { if (e.target === $('ss-modal')) close(null); };
    modal.close = close;
    const f = box.querySelector('textarea, input');
    if (f) setTimeout(() => { f.focus(); if (f.select && f.tagName === 'INPUT') f.select(); }, 50);
  });
}
function askText(title, label, value, multi) {
  const f = multi ? h('textarea', { rows: 4 }) : h('input', { type: 'text', style: 'width:100%' });
  f.value = value || '';
  if (!multi) f.addEventListener('keydown', (e) => { if (e.key === 'Enter') modal.close(f.value); });
  return modal(title, h('div', {}, label ? h('div', { class: 'note', text: label }) : null, f), [['Annuler', null], ['OK', () => f.value, 'primary']]);
}
function confirmBox(title, msg, okLabel) { return modal(title, h('div', { text: msg }), [['Annuler', false], [okLabel || 'Continuer', true, 'primary']]); }
function showShortcuts() {
  const rows = [['S / F1', 'Sélecteur'], ['N / F2', 'Nœuds'], ['R / F4', 'Rectangle'], ['E / F5', 'Ellipse'], ['*', 'Étoile'], ['I / F9', 'Spirale'], ['P / F6', 'Crayon'], ['B', 'Plume'], ['T / F8', 'Texte'], ['D / F7', 'Pipette'], ['M', 'Mesure'], ['Z / F3', 'Zoom'],
    ['Ctrl+Z / Ctrl+Maj+Z', 'Annuler / rétablir'], ['Ctrl+C / X / V / D', 'Copier / couper / coller / dupliquer'], ['Ctrl+G / Ctrl+Maj+G', 'Grouper / dégrouper'], ['Pg↑ / Pg↓ / Début / Fin', 'Ordre d\'empilement'],
    ['H / V', 'Miroirs'], ['[ / ]', 'Rotation de 15°'], ['Flèches (Maj ×10)', 'Déplacer'], ['Ctrl+ + − * ^ /', 'Union, différence, intersection, exclusion, division'], ['Ctrl+K / Ctrl+Maj+K', 'Combiner / séparer'],
    ['Ctrl+L', 'Simplifier'], ['Ctrl+Maj+C', 'Objet en chemin'], ['Ctrl+Maj+F / A / M / X / L / D / E', 'Panneaux'], ['1 / 3 / 4 / 5 / + / −', 'Zoom'], ['# / %', 'Grille / magnétisme'], ['Espace + glisser, molette', 'Défilement'],
    ['Deux doigts', 'Zoom et défilement'], ['Appui long', 'Menu contextuel'], ['Double-touche', 'Entrer dans un groupe, modifier un texte ou les nœuds']];
  modal('Raccourcis', h('table', {}, rows.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', { text: k })), h('td', { text: v })))));
}
function showAbout() {
  modal('SVG Studio ' + VERSION, h('div', {},
    h('p', { text: 'Éditeur de dessin vectoriel SVG pour Android, dans l\'esprit d\'Inkscape : formes, chemins de Bézier, nœuds, texte, calques, dégradés, opérations booléennes, alignement, transformations, éditeur XML et export PNG.' }),
    h('p', { class: 'note', text: 'Les fichiers restent sur l\'appareil. Opérations booléennes : bibliothèque paper.js (licence MIT). Ce logiciel n\'est pas affilié au projet Inkscape.' })));
}

// ---------------------------------------------------------------- fichiers
function b64FromBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function bytesFromB64(b64) { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
async function bytesToText(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(ds).text();
  }
  return new TextDecoder('utf-8').decode(bytes);
}
let saveResolver = null;
function saveBytes(name, mime, bytes) {
  if (window.AndroidBridge && window.AndroidBridge.saveFile) {
    return new Promise((res) => { saveResolver = res; window.AndroidBridge.saveFile(name, mime, b64FromBytes(bytes)); });
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return Promise.resolve(true);
}
window.ssFileSaved = (ok, name) => {
  toast(ok ? 'Enregistré : ' + name : 'Enregistrement annulé');
  if (saveResolver) { const r = saveResolver; saveResolver = null; r(ok); }
};
function serializeDoc(plain) {
  const c = S.doc.cloneNode(true);
  if (plain) {
    const all = [c, ...c.querySelectorAll('*')];
    for (const e of all) {
      if (e !== c && (e.namespaceURI === INK || e.namespaceURI === SODI)) { e.remove(); continue; }
      for (const a of [...e.attributes]) {
        if (a.namespaceURI === INK || a.namespaceURI === SODI) e.removeAttributeNode(a);
        else if (a.namespaceURI === XMLNS && (a.value === INK || a.value === SODI)) e.removeAttributeNode(a);
      }
    }
  } else {
    if (!c.getAttributeNS(XMLNS, 'inkscape') && c.querySelector('*')) c.setAttributeNS(XMLNS, 'xmlns:inkscape', INK);
    if (!c.getAttributeNS(XMLNS, 'sodipodi')) c.setAttributeNS(XMLNS, 'xmlns:sodipodi', SODI);
  }
  let s = new XMLSerializer().serializeToString(c);
  return '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!-- Créé avec SVG Studio ' + VERSION + ' -->\n' + s + '\n';
}
async function saveDoc(kind) {
  if (S.tool === Tools.pen && Tools.pen.busy()) Tools.pen.finish(false);
  let name = S.name.replace(/\.svgz$/i, '.svg');
  if (!/\.svg$/i.test(name)) name += '.svg';
  if (kind === 'plain') name = name.replace(/(_simple)?\.svg$/i, '_simple.svg');
  const ok = await saveBytes(name, 'image/svg+xml', new TextEncoder().encode(serializeDoc(kind === 'plain')));
  if (ok && kind !== 'plain') { S.dirty = false; updateTitle(); scheduleAutosave(); }
}
async function renameDoc() {
  const n = await askText('Nom du fichier', '', S.name);
  if (n && n.trim()) { S.name = n.trim().replace(/[\\/:*?"<>|]/g, '_'); if (!/\.svgz?$/i.test(S.name)) S.name += '.svg'; updateTitle(); scheduleAutosave(); }
}
async function guardDirty() {
  if (!S.dirty) return true;
  return await confirmBox('Modifications non enregistrées', 'Le document « ' + S.name + ' » a été modifié. Continuer sans enregistrer ?', 'Continuer');
}
async function newDocument() {
  if (!(await guardDirty())) return;
  loadSVGText(newDocText(), 'dessin.svg');
}
async function newFromTemplate() {
  const T = [['A4 portrait (mm)', 210, 297, 'mm'], ['A4 paysage (mm)', 297, 210, 'mm'], ['A3 portrait (mm)', 297, 420, 'mm'], ['A5 portrait (mm)', 148, 210, 'mm'], ['Lettre US (in)', 8.5, 11, 'in'],
    ['Carte de visite (mm)', 85, 55, 'mm'], ['Icône 24 px', 24, 24, 'px'], ['Icône 48 px', 48, 48, 'px'], ['Icône 512 px', 512, 512, 'px'], ['Écran 1920 × 1080 px', 1920, 1080, 'px'],
    ['Publication carrée 1080 px', 1080, 1080, 'px'], ['Bannière 1500 × 500 px', 1500, 500, 'px']];
  const sel = h('select', { style: 'width:100%' }, T.map((t, i) => h('option', { value: i, text: t[0] })));
  const r = await modal('Nouveau d\'après un modèle', sel, [['Annuler', null], ['Créer', () => +sel.value, 'primary']]);
  if (r === null || r === undefined) return;
  if (!(await guardDirty())) return;
  const [, w, hh, u] = T[r];
  loadSVGText(newDocText(w, hh, u), 'dessin.svg');
}
async function openDialog() { if (!(await guardDirty())) return; $('ss-file-open').value = ''; $('ss-file-open').click(); }
async function openBytes(name, bytes) {
  try {
    const txt = await bytesToText(bytes);
    loadSVGText(txt, name);
    toast('Ouvert : ' + name);
  } catch (e) { toast('Impossible d\'ouvrir : ' + e.message, 3500); }
}
window.ssOpenExternal = async (name, b64) => {
  if (!(await guardDirty())) return;
  const bytes = bytesFromB64(b64);
  if (/\.(png|jpe?g|gif|webp)$/i.test(name)) { importImageBytes(name, bytes); return; }
  openBytes(name, bytes);
};
window.ssOpenFailed = () => toast('Impossible de lire ce fichier');
function importSVGText(txt) {
  const root = parseSVG(txt);
  sanitize(root);
  const imp = document.importNode(root, true);
  if (!canDraw()) return;
  const g = mk('g');
  withIdCache(() => {
    g.setAttribute('id', newId('g'));
    imp.removeAttribute('id');
    remapIds(imp);
    for (const c of [...imp.children]) {
      if (c.localName === 'namedview' || c.localName === 'metadata') continue;
      if (c.localName === 'defs') { for (const d of [...c.children]) defs().appendChild(d); continue; }
      g.appendChild(c);
    }
  });
  // mise à l'échelle depuis le repère du SVG importé
  const vb = (imp.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const wpx = Geom.toPx(imp.getAttribute('width')), hpx = Geom.toPx(imp.getAttribute('height'));
  let m = M.id();
  if (vb.length === 4 && vb[2] > 0 && wpx) m = M.mul(M.scale(wpx / vb[2], (hpx || wpx * vb[3] / vb[2]) / vb[3]), M.translate(-vb[0], -vb[1]));
  m = M.mul(M.scale(S.upp), m);
  m = M.mul(M.inv(ctmDoc(S.ctx)), m);
  setLocalM(g, m);
  S.ctx.appendChild(g);
  setSel([g], true);
  const b = selBBox(), vc = viewCenterDoc();
  if (b) transformSel(M.translate(vc.x - b.x - b.width / 2, vc.y - b.y - b.height / 2), true);
  commit();
}
function importImageBytes(name, bytes) {
  if (!canDraw()) return;
  const mime = /\.png$/i.test(name) ? 'image/png' : /\.gif$/i.test(name) ? 'image/gif' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
  const url = 'data:' + mime + ';base64,' + b64FromBytes(bytes);
  const img = new Image();
  img.onload = () => {
    const vc = viewCenterDoc();
    let w = img.naturalWidth * S.upp, hh = img.naturalHeight * S.upp;
    const maxW = S.vb.w * 0.8;
    if (w > maxW) { hh *= maxW / w; w = maxW; }
    const place = placeInCtx();
    const p = place.map({ x: vc.x - w / 2, y: vc.y - hh / 2 });
    const el = mk('image', { x: fmt(p.x), y: fmt(p.y), width: fmt(w * place.k), height: fmt(hh * place.ky), preserveAspectRatio: 'none', style: 'image-rendering:optimizeQuality' });
    el.setAttributeNS(XLINK, 'xlink:href', url);
    if (place.extra) el.setAttribute('transform', place.extra);
    addNew(el); setSel([el], true); commit();
  };
  img.onerror = () => toast('Image illisible');
  img.src = url;
}
async function onImportFile(f) {
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (/svgz?$/i.test(f.name) || f.type === 'image/svg+xml') {
    try { importSVGText(await bytesToText(bytes)); } catch (e) { toast('SVG illisible : ' + e.message); }
  } else importImageBytes(f.name, bytes);
}
function openExample() {
  guardDirty().then((ok) => {
    if (!ok) return;
    loadSVGText(EXAMPLE_SVG, 'exemple.svg');
  });
}
const EXAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="${INK}" xmlns:sodipodi="${SODI}" width="160mm" height="120mm" viewBox="0 0 160 120" version="1.1" id="svg1">
<sodipodi:namedview id="namedview1" pagecolor="#ffffff" inkscape:document-units="mm"/>
<defs id="defs1"><linearGradient id="ciel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:#5aa9ff"/><stop offset="1" style="stop-color:#cfe8ff"/></linearGradient>
<radialGradient id="soleil" cx="0.5" cy="0.5" r="0.5"><stop offset="0" style="stop-color:#fff6b0"/><stop offset="1" style="stop-color:#ffb400"/></radialGradient></defs>
<g inkscape:label="Fond" inkscape:groupmode="layer" id="layer1"><rect id="ciel1" x="0" y="0" width="160" height="80" style="fill:url(#ciel);stroke:none"/>
<path id="colline" d="M 0,80 C 30,60 50,62 80,74 C 110,86 130,64 160,70 L 160,120 L 0,120 Z" style="fill:#4caf50;stroke:none"/></g>
<g inkscape:label="Objets" inkscape:groupmode="layer" id="layer2"><circle id="soleil1" cx="128" cy="24" r="12" style="fill:url(#soleil);stroke:#ff9800;stroke-width:0.8"/>
<g id="maison"><rect id="mur" x="30" y="62" width="34" height="26" style="fill:#f4e1c1;stroke:#5d4037;stroke-width:0.8"/><path id="toit" d="M 26,63 L 47,46 L 68,63 Z" style="fill:#c62828;stroke:#5d4037;stroke-width:0.8;stroke-linejoin:round"/>
<rect id="porte" x="43" y="72" width="8" height="16" rx="1" style="fill:#795548;stroke:none"/></g>
<path id="etoile" d="M 100,40 L 103.5,47 L 111,48 L 105.5,53 L 107,60.5 L 100,57 L 93,60.5 L 94.5,53 L 89,48 L 96.5,47 Z" style="fill:#ffeb3b;stroke:#f57f17;stroke-width:0.6"/>
<text xml:space="preserve" id="titre" x="80" y="108" style="font-size:9px;line-height:1.25;font-family:sans-serif;font-weight:bold;text-anchor:middle;text-align:center;fill:#1b5e20"><tspan sodipodi:role="line" x="80" y="108">SVG Studio</tspan></text></g></svg>`;

// ---------------------------------------------------------------- retour Android
window.ssBack = () => {
  if (!$('ss-modal').classList.contains('hidden')) { modal.close(null); return true; }
  if (!$('ss-ctxmenu').classList.contains('hidden')) { closeCtxMenu(); return true; }
  if (!$('ss-menu').classList.contains('hidden')) { closeMenu(); return true; }
  if (!$('ss-panel').classList.contains('hidden')) { closePanel(); return true; }
  if (S.tool.busy && S.tool.busy()) { if (S.tool.abort) S.tool.abort(); else S.tool.cancel(); scheduleOverlay(); return true; }
  if (S.ctx !== S.doc && !isLayer(S.ctx)) { const g = S.ctx; setCtx(S.ctx.parentNode); setSel([g]); return true; }
  if (S.sel.length) { setSel([]); return true; }
  if (S.toolName !== 'select') { setTool('select'); return true; }
  return false;
};

// ---------------------------------------------------------------- démarrage
function init() {
  const top = [['ss-btn-menu', 'menu'], ['ss-btn-undo', 'undo'], ['ss-btn-redo', 'redo'], ['ss-btn-fit', 'fit'], ['ss-btn-save', 'save'], ['ss-btn-panels', 'panels'], ['ss-panel-close', 'close']];
  for (const [id, i] of top) $(id).append(ic(i));
  $('ss-btn-menu').onclick = openMenu;
  $('ss-btn-undo').onclick = undo; $('ss-btn-redo').onclick = redo;
  $('ss-btn-fit').onclick = () => (S.sel.length ? fitSelection() : fitPage());
  $('ss-btn-save').onclick = () => saveDoc('inkscape');
  $('ss-btn-panels').onclick = () => openPanel(lastPanel || 'fill');
  $('ss-panel-close').onclick = closePanel;
  $('ss-menu').addEventListener('click', (e) => { if (e.target === $('ss-menu')) closeMenu(); });
  $('ss-styleind').onclick = () => openPanel('fill');
  const tools = $('ss-tools');
  for (const t of TOOL_ORDER) {
    if (t === '|') { tools.append(h('div', { class: 'sep' })); continue; }
    const b = ib(Tools[t].icon, Tools[t].label, () => setTool(t));
    b.dataset.tool = t; tools.append(b);
  }
  tools.append(h('div', { class: 'sep' }), ib('layer', 'Calques et objets', () => openPanel('layers')), ib('xml', 'Éditeur XML', () => openPanel('xml')));
  buildPalette();
  $('ss-file-open').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) openBytes(f.name, new Uint8Array(await f.arrayBuffer())); });
  $('ss-file-import').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) onImportFile(f); e.target.value = ''; });
  initPointer(); initKeys();
  // glisser-déposer (version navigateur)
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0]; if (!f) return;
    if (/svgz?$/i.test(f.name) && !S.sel.length && !(e.shiftKey)) { if (await guardDirty()) openBytes(f.name, new Uint8Array(await f.arrayBuffer())); }
    else onImportFile(f);
  });
  let restored = false;
  try {
    const a = JSON.parse(localStorage.getItem('ss-autosave') || 'null');
    if (a && a.svg) { loadSVGText(a.svg, a.name || 'dessin.svg'); S.dirty = !!a.dirty; updateTitle(); restored = true; }
  } catch (e) { restored = false; }
  if (!restored) loadSVGText(newDocText(), 'dessin.svg');
  setTool('select');
  new ResizeObserver(() => { scheduleOverlay(); }).observe($('ss-canvas'));
  requestAnimationFrame(() => { fitPage(); if (restored) toast('Dernier document restauré'); });
  window.ssReady = true;
}
document.addEventListener('DOMContentLoaded', init);
