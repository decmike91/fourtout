/* SVG Studio — panneaux : remplissage et contour, transformer, aligner, calques et objets, XML, document, export */
'use strict';

let curPanel = null, lastPanel = null;
const PANEL_ORDER = [['fill', 'Fond et contour'], ['transform', 'Transformer'], ['align', 'Aligner'], ['layers', 'Calques'], ['xml', 'XML'], ['doc', 'Document'], ['export', 'Export']];
const Panels = {};

function openPanel(name) {
  curPanel = name; lastPanel = name;
  $('ss-panel').classList.remove('hidden');
  renderPanel(true);
}
function closePanel() { curPanel = null; $('ss-panel').classList.add('hidden'); }
function refreshPanel() {
  if (!curPanel) return;
  const body = $('ss-panel-body');
  const ae = document.activeElement;
  if (body.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
  if (pickerDragging) return;
  renderPanel(false);
}
function renderPanel(scrollTop) {
  const tabs = $('ss-panel-tabs');
  tabs.replaceChildren(...PANEL_ORDER.map(([k, l]) => h('button', { class: k === curPanel ? 'on' : '', onclick: () => openPanel(k), text: l })));
  const on = tabs.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  const body = $('ss-panel-body');
  const st = body.scrollTop;
  body.replaceChildren();
  try { Panels[curPanel](body); } catch (e) { console.error(e); body.append(h('div', { class: 'note', text: 'Erreur : ' + e.message })); }
  body.scrollTop = scrollTop ? 0 : st;
}
const row = (label, ...kids) => h('div', { class: 'row' }, label !== null ? h('label', { text: label }) : null, ...kids);
const sub = (t) => h('div', { class: 'sub', text: t });
const note = (t) => h('div', { class: 'note', text: t });

// ---------------------------------------------------------------- sélecteur de couleur
let pickerDragging = false;
function colorPicker(rgba, onInput, onDone, noAlpha) {
  let { r, g, b } = rgba, a = rgba.a === undefined ? 1 : rgba.a;
  let hsv = Geom.rgb2hsv(r, g, b);
  const sv = h('div', { class: 'cp-sv' }), dot = h('div', { class: 'cp-dot' });
  sv.append(dot);
  const hue = h('div', { class: 'cp-bar cp-hue' }), hk = h('div', { class: 'cp-knob' }); hue.append(hk);
  const alpha = h('div', { class: 'cp-bar cp-alpha' }), ai = h('i'), ak = h('div', { class: 'cp-knob' }); alpha.append(ai, ak);
  const hex = h('input', { class: 'hex', type: 'text', maxlength: 9, spellcheck: 'false', autocapitalize: 'off' });
  const ri = h('input', { type: 'number', min: 0, max: 255 }), gi = h('input', { type: 'number', min: 0, max: 255 }), bi = h('input', { type: 'number', min: 0, max: 255 }), aIn = h('input', { type: 'number', min: 0, max: 100 });
  const prev = h('span', { class: 'sw cp-prev' }, h('i'));
  const cur = () => ({ r, g, b, a });
  const paint = () => {
    const hc = Geom.hsv2rgb(hsv.h, 1, 1);
    sv.style.background = `rgb(${hc.r},${hc.g},${hc.b})`;
    dot.style.left = (hsv.s * 100) + '%'; dot.style.top = ((1 - hsv.v) * 100) + '%';
    hk.style.left = (hsv.h / 360 * 100) + '%';
    ai.style.background = `linear-gradient(to right, rgba(${r},${g},${b},0), rgb(${r},${g},${b}))`;
    ak.style.left = (a * 100) + '%';
    if (document.activeElement !== hex) hex.value = Geom.toHex({ r, g, b }) + (a < 1 ? Math.round(a * 255).toString(16).padStart(2, '0') : '');
    if (document.activeElement !== ri) ri.value = r; if (document.activeElement !== gi) gi.value = g; if (document.activeElement !== bi) bi.value = b;
    if (document.activeElement !== aIn) aIn.value = Math.round(a * 100);
    prev.firstChild.style.background = `rgba(${r},${g},${b},${a})`;
  };
  const fromHsv = () => { ({ r, g, b } = Geom.hsv2rgb(hsv.h, hsv.s, hsv.v)); };
  const drag = (el, fn) => {
    el.addEventListener('pointerdown', (e) => {
      pickerDragging = true; el.setPointerCapture(e.pointerId);
      const mv = (ev) => { const rc = el.getBoundingClientRect(); fn(Math.max(0, Math.min(1, (ev.clientX - rc.left) / rc.width)), Math.max(0, Math.min(1, (ev.clientY - rc.top) / rc.height))); paint(); onInput(cur()); };
      mv(e);
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); pickerDragging = false; onDone(cur()); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  };
  drag(sv, (x, y) => { hsv.s = x; hsv.v = 1 - y; fromHsv(); });
  drag(hue, (x) => { hsv.h = Math.min(359.9, x * 360); fromHsv(); });
  drag(alpha, (x) => { a = Math.round(x * 100) / 100; });
  const fieldChange = () => {
    const c = Geom.parseColor(hex.value.trim().startsWith('#') ? hex.value.trim() : '#' + hex.value.trim());
    if (c) { r = c.r; g = c.g; b = c.b; a = c.a; hsv = Geom.rgb2hsv(r, g, b); }
    paint(); onInput(cur()); onDone(cur());
  };
  hex.addEventListener('change', fieldChange);
  for (const [inp, k] of [[ri, 'r'], [gi, 'g'], [bi, 'b']]) inp.addEventListener('change', () => {
    const v = Math.max(0, Math.min(255, Math.round(+inp.value || 0)));
    if (k === 'r') r = v; if (k === 'g') g = v; if (k === 'b') b = v;
    hsv = Geom.rgb2hsv(r, g, b); paint(); onInput(cur()); onDone(cur());
  });
  aIn.addEventListener('change', () => { a = Math.max(0, Math.min(100, +aIn.value || 0)) / 100; paint(); onInput(cur()); onDone(cur()); });
  paint();
  return h('div', { class: 'cp' }, sv, h('div', { class: 'cp-bar-wrap' }, hue), noAlpha ? null : alpha,
    h('div', { class: 'cp-fields' }, prev, hex, h('span', { class: 'lbl muted', text: 'R' }), ri, h('span', { class: 'lbl muted', text: 'V' }), gi, h('span', { class: 'lbl muted', text: 'B' }), bi,
      noAlpha ? null : h('span', { class: 'lbl muted', text: 'A %' }), noAlpha ? null : aIn));
}

// ---------------------------------------------------------------- Remplissage et contour
let fillTab = 'fill', gradStopIdx = 0;
function gradOf(el, which) {
  const p = paintOf(el, which);
  const m = p && /url\(#([^)]+)\)/.exec(p);
  const g = m && getById(m[1]);
  return g && (g.localName === 'linearGradient' || g.localName === 'radialGradient') ? g : null;
}
function stopsHolder(g) {
  let cur = g, guard = 0;
  while (cur && !cur.querySelector('stop') && guard++ < 5) { const hr = cur.getAttributeNS(XLINK, 'href') || cur.getAttribute('href'); cur = hr ? getById(hr.slice(1)) : null; }
  return cur || g;
}
function makeGradient(kind, c) {
  const g = mk(kind === 'linear' ? 'linearGradient' : 'radialGradient', {}, defs());
  withIdCache(() => g.setAttribute('id', newId(kind === 'linear' ? 'linearGradient' : 'radialGradient')));
  if (kind === 'linear') { g.setAttribute('x1', '0'); g.setAttribute('y1', '0.5'); g.setAttribute('x2', '1'); g.setAttribute('y2', '0.5'); }
  else { g.setAttribute('cx', '0.5'); g.setAttribute('cy', '0.5'); g.setAttribute('r', '0.5'); }
  const hex = Geom.toHex(c);
  mk('stop', { offset: '0', style: `stop-color:${hex};stop-opacity:${fmt(c.a, 3)}` }, g);
  mk('stop', { offset: '1', style: `stop-color:${hex};stop-opacity:0` }, g);
  return g;
}
function firstColorOf(el, which) {
  const p = paintOf(el, which);
  if (p && p[0] === '#') { const c = Geom.parseColor(p); c.a = parseFloat(compSt(el, which + '-opacity')) || 1; return c; }
  const g = gradOf(el, which);
  if (g) { const s = gradStops(g)[0]; if (s) return { ...s.c, a: s.o }; }
  return Geom.parseColor(which === 'fill' ? (S.style.fill !== 'none' ? S.style.fill : '#3d8bfd') : (S.style.stroke !== 'none' ? S.style.stroke : '#000000')) || { r: 0, g: 0, b: 0, a: 1 };
}
function setPaint(which, kind) {
  const els = S.sel;
  if (kind === 'none' || kind === 'unset') { for (const e of els) { setStDeep(e, which, kind === 'none' ? 'none' : null); setSt(e, which + '-opacity', null); } commit(); return; }
  if (kind === 'flat') {
    for (const e of els) {
      const c = firstColorOf(e, which);
      setStDeep(e, which, Geom.toHex(c)); setSt(e, which + '-opacity', c.a < 1 ? fmt(c.a, 3) : null);
      if (which === 'stroke' && getSt(e, 'stroke-width') === null) setSt(e, 'stroke-width', fmt(defaultSW(), 6));
    }
    commit(); return;
  }
  const c = els.length ? firstColorOf(els[0], which) : { r: 61, g: 139, b: 253, a: 1 };
  const g = makeGradient(kind, c);
  for (const e of els) { setStDeep(e, which, `url(#${g.id})`); setSt(e, which + '-opacity', null); if (which === 'stroke' && getSt(e, 'stroke-width') === null) setSt(e, 'stroke-width', fmt(defaultSW(), 6)); }
  gradStopIdx = 0;
  commit();
}
Panels.fill = (body) => {
  const els = S.sel;
  const e0 = els[0];
  body.append(h('div', { class: 'row' }, segBtns([['fill', 'Remplissage'], ['stroke', 'Contour'], ['style', 'Style du contour']], fillTab, (v) => { fillTab = v; renderPanel(false); })));
  if (!e0) {
    body.append(note('Aucune sélection : la couleur choisie sera utilisée pour les nouveaux objets.'));
    if (fillTab === 'style') {
      body.append(row('Épaisseur', numInput(+fmt(u2d(defaultSW()), 4), (v) => { S.style.sw = d2u(v); updateStyleInd(); }, { min: 0 }), h('span', { class: 'muted', text: S.unit })));
      return;
    }
    const which = fillTab;
    body.append(h('div', { class: 'row' }, tb('Aucun', () => { S.style[which] = 'none'; updateStyleInd(); renderPanel(false); }, S.style[which] === 'none' ? 'on' : '')));
    const c = Geom.parseColor(S.style[which]) || { r: 0, g: 0, b: 0, a: 1 };
    body.append(colorPicker(c, (cc) => { S.style[which] = Geom.toHex(cc); updateStyleInd(); }, () => {}, true));
    return;
  }
  if (fillTab === 'style') return strokeStyle(body, els);
  const which = fillTab;
  const p = paintOf(e0, which);
  const g = gradOf(e0, which);
  const explicit = getSt(e0, which) !== null;
  const kind = p === 'none' ? 'none' : g ? (g.localName === 'linearGradient' ? 'linear' : 'radial') : (p && /^url/.test(p)) ? 'other' : (!explicit && e0.localName !== 'g' && compSt(e0, which) === 'rgb(0, 0, 0)' && which === 'fill') ? 'unset' : 'flat';
  body.append(h('div', { class: 'row' }, segBtns([['none', '✕ Aucun'], ['flat', '■ Uni'], ['linear', '▤ Linéaire'], ['radial', '◉ Radial'], ['unset', '? Non défini']], kind, (v) => { setPaint(which, v); })));
  if (kind === 'flat' || kind === 'unset') {
    const c = firstColorOf(e0, which);
    body.append(colorPicker(c, (cc) => {
      for (const e of els) { setStDeep(e, which, Geom.toHex(cc)); setSt(e, which + '-opacity', cc.a < 1 ? fmt(cc.a, 3) : null); }
      S.style[which] = Geom.toHex(cc); updateStyleInd();
    }, () => commit()));
    const fr = compSt(e0, 'fill-rule');
    if (which === 'fill') body.append(row('Règle', segBtns([['nonzero', 'Non nul'], ['evenodd', 'Pair-impair']], fr || 'nonzero', (v) => { for (const e of els) setSt(e, 'fill-rule', v); commit(); })));
  } else if (kind === 'linear' || kind === 'radial') gradientEditor(body, g, kind);
  else if (kind === 'other') body.append(note('Peinture par motif ou référence : ' + p + ' (modifiable dans l\'éditeur XML).'));
  commonEffects(body, els);
};
function gradientEditor(body, g, kind) {
  const holder = stopsHolder(g);
  const stops = gradStops(g);
  if (gradStopIdx >= stops.length) gradStopIdx = 0;
  body.append(sub('Dégradé ' + (kind === 'linear' ? 'linéaire' : 'radial') + ' #' + g.id));
  const list = h('div', {});
  stops.forEach((s, i) => {
    list.append(h('div', { class: 'tr' + (i === gradStopIdx ? ' sel' : ''), onclick: () => { gradStopIdx = i; renderPanel(false); } },
      h('span', { class: 'sw' }, h('i', { style: `background:rgba(${s.c.r},${s.c.g},${s.c.b},${s.c.a * s.o})` })),
      h('span', { class: 'nm', text: 'Arrêt ' + (i + 1) }),
      numInput(+fmt(s.off * 100, 1), (v) => { s.el.setAttribute('offset', fmt(Math.max(0, Math.min(100, v)) / 100, 4)); commit(); }, { min: 0, max: 100, width: '64px' }), h('span', { class: 'muted', text: '%' }),
      stops.length > 2 ? ib('del', 'Supprimer l\'arrêt', (e) => { e.stopPropagation(); s.el.remove(); commit(); }) : null));
  });
  body.append(list);
  body.append(h('div', { class: 'btns' },
    tb('+ Arrêt', () => {
      const a = stops[gradStopIdx], b = stops[gradStopIdx + 1] || stops[gradStopIdx - 1];
      const off = b ? (a.off + b.off) / 2 : 0.5;
      const ns = mk('stop', { offset: fmt(off, 4), style: `stop-color:${Geom.toHex(a.c)};stop-opacity:${fmt(a.o, 3)}` });
      const after = stops.find((s) => s.off > off);
      holder.insertBefore(ns, after ? after.el : null);
      gradStopIdx = [...holder.querySelectorAll('stop')].indexOf(ns);
      commit();
    }),
    tb('Inverser', () => { for (const s of stops) s.el.setAttribute('offset', fmt(1 - s.off, 4)); for (const s of stops.slice().reverse()) holder.appendChild(s.el); commit(); })));
  const s = stops[gradStopIdx];
  if (s) body.append(colorPicker({ ...s.c, a: s.o }, (cc) => { setSt(s.el, 'stop-color', Geom.toHex(cc)); setSt(s.el, 'stop-opacity', fmt(cc.a, 3)); }, () => commit()));
  const userSpace = g.getAttribute('gradientUnits') === 'userSpaceOnUse';
  const toBBox = () => { if (userSpace) { g.removeAttribute('gradientUnits'); g.removeAttribute('gradientTransform'); } };
  if (kind === 'linear') {
    const n = (a, d) => parseFloat(g.getAttribute(a) || d);
    const ang = userSpace ? 0 : Math.round(Math.atan2(n('y2', 0) - n('y1', 0), n('x2', 1) - n('x1', 0)) * 180 / Math.PI);
    const r = h('input', { type: 'range', min: -180, max: 180, value: ang, class: 'grow' });
    const out = h('span', { text: ang + '°', style: 'width:44px' });
    const set = (deg) => { toBBox(); const t = deg * Math.PI / 180, c = Math.cos(t) / 2, sn = Math.sin(t) / 2; g.setAttribute('x1', fmt(0.5 - c, 4)); g.setAttribute('y1', fmt(0.5 - sn, 4)); g.setAttribute('x2', fmt(0.5 + c, 4)); g.setAttribute('y2', fmt(0.5 + sn, 4)); out.textContent = deg + '°'; };
    r.oninput = () => set(+r.value); r.onchange = () => commit();
    body.append(row('Angle', r, out));
  } else {
    for (const [a, l, d] of [['cx', 'Centre X', 0.5], ['cy', 'Centre Y', 0.5], ['r', 'Rayon', 0.5]]) {
      const v = userSpace ? d : parseFloat(g.getAttribute(a) || d);
      body.append(row(l + ' %', numInput(+fmt(v * 100, 1), (x) => { toBBox(); g.setAttribute(a, fmt(x / 100, 4)); if (a !== 'r') { g.removeAttribute('f' + a[1]); } commit(); }, { step: 5 })));
    }
  }
  if (userSpace) body.append(note('Ce dégradé est positionné en coordonnées absolues (Inkscape). Modifier l\'angle ou le centre le recale sur la boîte de l\'objet.'));
  const spread = g.getAttribute('spreadMethod') || 'pad';
  body.append(row('Répétition', segBtns([['pad', 'Aucune'], ['reflect', 'Réfléchie'], ['repeat', 'Directe']], spread, (v) => { if (v === 'pad') g.removeAttribute('spreadMethod'); else g.setAttribute('spreadMethod', v); commit(); })));
}
function blurInfo(el) {
  const f = getSt(el, 'filter');
  const m = f && /url\(#([^)]+)\)/.exec(f);
  const flt = m && getById(m[1]);
  const gb = flt && flt.querySelector('feGaussianBlur');
  let b; try { b = el.getBBox(); } catch (e) { b = { width: 1, height: 1 }; }
  const diag = Math.hypot(b.width, b.height) || 1;
  return { flt, gb, diag, pct: gb ? (parseFloat(gb.getAttribute('stdDeviation')) || 0) * 400 / diag : 0 };
}
function setBlur(el, pct) {
  const info = blurInfo(el);
  if (pct <= 0) {
    setSt(el, 'filter', null);
    if (info.flt && info.flt.children.length === 1 && !S.doc.querySelector(`[style*="#${info.flt.id})"]`)) info.flt.remove();
    return;
  }
  let flt = info.flt, gb = info.gb;
  if (!flt || !gb || flt.children.length !== 1) {
    flt = mk('filter', { style: 'color-interpolation-filters:sRGB' }, defs());
    withIdCache(() => flt.setAttribute('id', newId('filter')));
    gb = mk('feGaussianBlur', {}, flt);
    setSt(el, 'filter', `url(#${flt.id})`);
  }
  const sd = pct * info.diag / 400;
  gb.setAttribute('stdDeviation', fmt(sd, 4));
  let b; try { b = el.getBBox(); } catch (e) { b = { width: 1, height: 1 }; }
  const mx = Math.min(2, 3 * sd / (b.width || 1)), my = Math.min(2, 3 * sd / (b.height || 1));
  flt.setAttribute('x', fmt(-mx, 4)); flt.setAttribute('y', fmt(-my, 4)); flt.setAttribute('width', fmt(1 + 2 * mx, 4)); flt.setAttribute('height', fmt(1 + 2 * my, 4));
}
function commonEffects(body, els) {
  const e0 = els[0];
  body.append(sub('Effets'));
  const bl = Math.round(blurInfo(e0).pct * 10) / 10;
  const br = h('input', { type: 'range', min: 0, max: 100, step: 0.5, value: bl, class: 'grow' }), bo = h('span', { text: bl + ' %', style: 'width:52px' });
  br.oninput = () => { for (const e of els) setBlur(e, +br.value); bo.textContent = br.value + ' %'; };
  br.onchange = () => commit();
  body.append(row('Flou', br, bo));
  const op = Math.round((parseFloat(getSt(e0, 'opacity') || '1') || 0) * 100);
  const or = h('input', { type: 'range', min: 0, max: 100, value: op, class: 'grow' }), oo = h('span', { text: op + ' %', style: 'width:52px' });
  or.oninput = () => { for (const e of els) setSt(e, 'opacity', +or.value >= 100 ? null : fmt(+or.value / 100, 3)); oo.textContent = or.value + ' %'; };
  or.onchange = () => commit();
  body.append(row('Opacité', or, oo));
  const mb = getSt(e0, 'mix-blend-mode') || 'normal';
  body.append(row('Fusion', h('select', { onchange: (e) => { for (const x of els) setSt(x, 'mix-blend-mode', e.target.value === 'normal' ? null : e.target.value); commit(); } },
    [['normal', 'Normal'], ['multiply', 'Produit'], ['screen', 'Superposition'], ['overlay', 'Incrustation'], ['darken', 'Obscurcir'], ['lighten', 'Éclaircir'], ['color-dodge', 'Densité couleur -'], ['color-burn', 'Densité couleur +'], ['difference', 'Différence'], ['exclusion', 'Exclusion'], ['hue', 'Teinte'], ['saturation', 'Saturation'], ['color', 'Couleur'], ['luminosity', 'Luminosité']]
      .map(([v, l]) => h('option', { value: v, text: l, selected: v === mb })))));
}
const DASHES = [['', 'Continu'], ['1,1', '· · · ·'], ['2,2', '‒ ‒ ‒'], ['4,2', '— — —'], ['6,3', '—— ——'], ['8,3,2,3', '—— · ——'], ['1,3', '·   ·   ·'], ['12,4', '——— ———'], ['4,2,1,2', '— · — ·']];
const MARKERS = [['', 'Aucun'], ['arrow', 'Flèche'], ['tri', 'Triangle'], ['circle', 'Rond'], ['square', 'Carré'], ['diamond', 'Losange'], ['bar', 'Barre']];
function ensureMarker(type, color, pos) {
  const id = `ss-${type}-${pos === 'start' ? 's' : 'e'}-${color.replace('#', '')}`;
  let m = getById(id);
  if (m) return id;
  m = mk('marker', { id, viewBox: '0 0 10 10', refX: 5, refY: 5, markerWidth: 4, markerHeight: 4, orient: pos === 'mid' ? 'auto' : 'auto-start-reverse', style: 'overflow:visible' }, defs());
  m.setAttributeNS(INK, 'inkscape:stockid', type);
  const st = `fill:${color};stroke:none`;
  if (type === 'arrow') mk('path', { d: 'M 0,0 L 10,5 L 0,10 L 3,5 Z', style: st, transform: 'translate(-1,0)' }, m);
  if (type === 'tri') mk('path', { d: 'M 0,0 L 10,5 L 0,10 Z', style: st }, m);
  if (type === 'circle') mk('circle', { cx: 5, cy: 5, r: 4, style: st }, m);
  if (type === 'square') mk('rect', { x: 1, y: 1, width: 8, height: 8, style: st }, m);
  if (type === 'diamond') mk('path', { d: 'M 5,0 L 10,5 L 5,10 L 0,5 Z', style: st }, m);
  if (type === 'bar') mk('rect', { x: 4, y: 0, width: 2, height: 10, style: st }, m);
  return id;
}
function strokeStyle(body, els) {
  const e0 = els[0];
  const sw = parseFloat(compSt(e0, 'stroke-width')) || 0;
  const units = [['u', 'unités'], ['px', 'px'], ['mm', 'mm'], ['pt', 'pt'], ['in', 'in']];
  if (!S.swUnit) S.swUnit = S.unit === 'mm' ? 'mm' : 'px';
  const toDisp = (v) => (S.swUnit === 'u' ? v : v / S.upp / Geom.UNITS[S.swUnit]);
  const fromDisp = (v) => (S.swUnit === 'u' ? v : v * Geom.UNITS[S.swUnit] * S.upp);
  body.append(row('Épaisseur',
    numInput(+fmt(toDisp(sw), 4), (v) => {
      const nv = fromDisp(Math.max(0, v));
      for (const e of els) {
        const old = parseFloat(compSt(e, 'stroke-width')) || nv;
        setStDeep(e, 'stroke-width', fmt(nv, 6));
        const da = getSt(e, 'stroke-dasharray');
        if (da && da !== 'none' && old) setSt(e, 'stroke-dasharray', da.split(/[\s,]+/).map((x) => fmt(parseFloat(x) * nv / old, 4)).join(','));
      }
      S.style.sw = nv; commit();
    }, { min: 0 }),
    h('select', { onchange: (e) => { S.swUnit = e.target.value; renderPanel(false); } }, units.map(([v, l]) => h('option', { value: v, text: l, selected: v === S.swUnit })))));
  if (compSt(e0, 'stroke') === 'none') body.append(note('L\'objet n\'a pas de contour : choisissez une couleur dans l\'onglet Contour (ou appui long sur la palette).'));
  const daCur = (getSt(e0, 'stroke-dasharray') || '').replace(/\s+/g, ',');
  let curPat = '';
  if (daCur && daCur !== 'none' && sw) curPat = daCur.split(',').map((x) => fmt(parseFloat(x) / sw, 2)).join(',');
  const known = DASHES.some(([v]) => v === curPat);
  body.append(row('Pointillés', h('select', {
    class: 'grow', onchange: (e) => {
      for (const el of els) { const w = parseFloat(compSt(el, 'stroke-width')) || 1; setSt(el, 'stroke-dasharray', e.target.value ? e.target.value.split(',').map((x) => fmt(+x * w, 4)).join(',') : null); }
      commit();
    },
  }, (known ? DASHES : DASHES.concat([[curPat, 'Personnalisé (' + curPat + ')']])).map(([v, l]) => h('option', { value: v, text: l, selected: v === curPat })))));
  const cap = compSt(e0, 'stroke-linecap') || 'butt', join = compSt(e0, 'stroke-linejoin') || 'miter';
  body.append(row('Extrémités', segBtns([['butt', 'Nettes'], ['round', 'Arrondies'], ['square', 'Carrées']], cap, (v) => { for (const e of els) setStDeep(e, 'stroke-linecap', v); commit(); })));
  body.append(row('Jonctions', segBtns([['miter', 'Raides'], ['round', 'Arrondies'], ['bevel', 'Biseautées']], join, (v) => { for (const e of els) setStDeep(e, 'stroke-linejoin', v); commit(); })));
  body.append(row('Limite de raideur', numInput(parseFloat(compSt(e0, 'stroke-miterlimit')) || 4, (v) => { for (const e of els) setStDeep(e, 'stroke-miterlimit', fmt(Math.max(1, v), 3)); commit(); }, { min: 1 })));
  body.append(row('Ordre', segBtns([['normal', 'Fond puis contour'], ['stroke', 'Contour dessous']], /^stroke/.test(compSt(e0, 'paint-order')) ? 'stroke' : 'normal', (v) => { for (const e of els) setSt(e, 'paint-order', v === 'normal' ? null : 'stroke fill markers'); commit(); })));
  body.append(sub('Marqueurs'));
  for (const [pos, label] of [['start', 'Début'], ['mid', 'Milieu'], ['end', 'Fin']]) {
    const v = getSt(e0, 'marker-' + pos) || '';
    const mm = /url\(#ss-([a-z]+)-/.exec(v);
    const cur = mm ? mm[1] : (v && v !== 'none' ? 'other' : '');
    const opts = MARKERS.concat(cur === 'other' ? [['other', 'Autre (' + v + ')']] : []);
    body.append(row(label, h('select', {
      class: 'grow', onchange: (e) => {
        const t = e.target.value;
        for (const el of els) {
          if (!t) { setSt(el, 'marker-' + pos, null); continue; }
          if (t === 'other') continue;
          let col = paintOf(el, 'stroke'); if (!col || col[0] !== '#') col = '#000000';
          setSt(el, 'marker-' + pos, `url(#${ensureMarker(t, col, pos)})`);
        }
        commit();
      },
    }, opts.map(([k, l]) => h('option', { value: k, text: l, selected: k === cur })))));
  }
}

// ---------------------------------------------------------------- Transformer
let trTab = 'move';
const trVals = { dx: 0, dy: 0, rel: true, sw: 100, sh: 100, pct: true, prop: true, ang: 0, kx: 0, ky: 0, each: false, mat: null, editCur: false };
Panels.transform = (body) => {
  body.append(h('div', { class: 'row' }, segBtns([['move', 'Déplacer'], ['scale', 'Dimension'], ['rotate', 'Rotation'], ['skew', 'Inclinaison'], ['matrix', 'Matrice']], trTab, (v) => { trTab = v; renderPanel(false); })));
  const V = trVals;
  const b = selBBox();
  if (!b) { body.append(note('Sélectionnez un ou plusieurs objets.')); return; }
  const n = (k, opts) => numInput(+fmt(V[k], 4), (v) => { V[k] = v; }, opts);
  if (trTab === 'move') {
    if (!V.rel) { V.dx = +fmt(u2d(b.x - S.vb.x), 3); V.dy = +fmt(u2d(b.y - S.vb.y), 3); }
    body.append(row('Horizontal', n('dx'), h('span', { class: 'muted', text: S.unit })), row('Vertical', n('dy'), h('span', { class: 'muted', text: S.unit })),
      row('Relatif', h('input', { type: 'checkbox', checked: V.rel, onchange: (e) => { V.rel = e.target.checked; if (V.rel) { V.dx = 0; V.dy = 0; } renderPanel(false); } })));
  } else if (trTab === 'scale') {
    body.append(row('Largeur', n('sw', { min: 0 }), h('span', { class: 'muted', text: V.pct ? '%' : S.unit })), row('Hauteur', n('sh', { min: 0 }), h('span', { class: 'muted', text: V.pct ? '%' : S.unit })),
      row('Unité', segBtns([[true, '%'], [false, S.unit]], V.pct, (v) => { V.pct = v; if (v) { V.sw = 100; V.sh = 100; } else { V.sw = +fmt(u2d(b.width), 3); V.sh = +fmt(u2d(b.height), 3); } renderPanel(false); })),
      row('Proportionnel', h('input', { type: 'checkbox', checked: V.prop, onchange: (e) => { V.prop = e.target.checked; } })));
  } else if (trTab === 'rotate') {
    body.append(row('Angle', n('ang'), h('span', { class: 'muted', text: '°' })),
      h('div', { class: 'btns' }, ...[-90, -45, -15, 15, 45, 90].map((a) => tb((a > 0 ? '↻ ' : '↺ ') + Math.abs(a) + '°', () => { V.ang = a; applyTransformPanel(); }))));
  } else if (trTab === 'skew') {
    body.append(row('Horizontal', n('kx'), h('span', { class: 'muted', text: '°' })), row('Vertical', n('ky'), h('span', { class: 'muted', text: '°' })));
  } else if (trTab === 'matrix') {
    const m = S.sel.length === 1 ? localM(S.sel[0]) : M.id();
    if (!V.mat || V.matFor !== S.sel[0]) { V.mat = { ...m }; V.matFor = S.sel[0]; }
    const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:300px' });
    for (const k of ['a', 'c', 'e', 'b', 'd', 'f']) {
      const i = numInput(+fmt(V.mat[k], 6), (v) => { V.mat[k] = v; }); i.style.width = '100%';
      grid.append(h('div', {}, h('div', { class: 'muted', text: k }), i));
    }
    body.append(grid, row('Remplacer la matrice actuelle', h('input', { type: 'checkbox', checked: V.editCur, onchange: (e) => { V.editCur = e.target.checked; } })));
  }
  if (trTab !== 'move' && trTab !== 'matrix') body.append(row('Chaque objet séparément', h('input', { type: 'checkbox', checked: V.each, onchange: (e) => { V.each = e.target.checked; } })));
  body.append(h('div', { class: 'btns', style: 'margin-top:12px' }, tb('Appliquer', applyTransformPanel, 'primary'),
    tb('Réinitialiser', () => { Object.assign(V, { dx: 0, dy: 0, rel: true, sw: 100, sh: 100, pct: true, ang: 0, kx: 0, ky: 0, mat: null }); renderPanel(false); }),
    tb('Supprimer les transformations', () => { for (const e of S.sel) e.removeAttribute('transform'); commit(); })));
};
function applyTransformPanel() {
  const V = trVals;
  if (!requireSel()) return;
  const b = selBBox();
  const each = V.each && S.sel.length > 1 && trTab !== 'move' && trTab !== 'matrix';
  const targets = each ? S.sel.map((e) => [e]) : [S.sel];
  const makeT = (bb) => {
    const c = trTab === 'rotate' && S.rotCenter && !each ? S.rotCenter : center(bb);
    if (trTab === 'move') return V.rel ? M.translate(d2u(V.dx), d2u(V.dy)) : M.translate(d2u(V.dx) + S.vb.x - bb.x, d2u(V.dy) + S.vb.y - bb.y);
    if (trTab === 'scale') {
      let sx = V.pct ? V.sw / 100 : d2u(V.sw) / (bb.width || 1), sy = V.pct ? V.sh / 100 : d2u(V.sh) / (bb.height || 1);
      if (V.prop) sy = sx;
      if (!(sx > 0) || !(sy > 0)) return null;
      return M.around(M.scale(sx, sy), c.x, c.y);
    }
    if (trTab === 'rotate') return M.rotate(V.ang, c.x, c.y);
    if (trTab === 'skew') return M.around(M.mul(M.skewX(V.kx), M.skewY(V.ky)), c.x, c.y);
    return null;
  };
  if (trTab === 'matrix') {
    if (V.editCur) { for (const e of S.sel) setLocalM(e, V.mat); }
    else { const c = center(b); applyT(startsFor(S.sel), M.around(V.mat, 0, 0)); void c; }
    commit(); return;
  }
  for (const grp of targets) {
    const T = makeT(selBBox(grp));
    if (T) { applyT(startsFor(grp), T); bakeAll(grp); }
  }
  commit();
}

// ---------------------------------------------------------------- Aligner et distribuer
const alVals = { rel: 'last', group: false };
const AL_ICONS = {
  left: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4"/><rect x="7" y="14" width="7" height="4"/>',
  hcenter: '<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4"/><rect x="8" y="14" width="8" height="4"/>',
  right: '<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4"/><rect x="10" y="14" width="7" height="4"/>',
  top: '<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12"/><rect x="14" y="7" width="4" height="7"/>',
  vcenter: '<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14"/><rect x="14" y="8" width="4" height="8"/>',
  bottom: '<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12"/><rect x="14" y="10" width="4" height="7"/>',
  leftout: '<path d="M14 3v18"/><rect x="3" y="6" width="9" height="4"/><rect x="16" y="14" width="5" height="4"/>',
  rightout: '<path d="M10 3v18"/><rect x="12" y="6" width="9" height="4"/><rect x="3" y="14" width="5" height="4"/>',
  topout: '<path d="M3 14h18"/><rect x="6" y="3" width="4" height="9"/><rect x="14" y="16" width="4" height="5"/>',
  bottomout: '<path d="M3 10h18"/><rect x="6" y="12" width="4" height="9"/><rect x="14" y="3" width="4" height="5"/>',
  dhc: '<path d="M5 3v18M12 3v18M19 3v18" stroke-dasharray="2 2"/><rect x="3" y="8" width="4" height="8"/><rect x="10" y="6" width="4" height="12"/><rect x="17" y="9" width="4" height="6"/>',
  dhg: '<rect x="2" y="8" width="5" height="8"/><rect x="10" y="6" width="4" height="12"/><rect x="17" y="9" width="5" height="6"/><path d="M7 12h3M14 12h3"/>',
  dvc: '<path d="M3 5h18M3 12h18M3 19h18" stroke-dasharray="2 2"/><rect x="8" y="3" width="8" height="4"/><rect x="6" y="10" width="12" height="4"/><rect x="9" y="17" width="6" height="4"/>',
  dvg: '<rect x="8" y="2" width="8" height="5"/><rect x="6" y="10" width="12" height="4"/><rect x="9" y="17" width="6" height="5"/><path d="M12 7v3M12 14v3"/>',
  dl: '<path d="M4 3v18M12 3v18M20 3v18" stroke-dasharray="2 2"/><rect x="4" y="6" width="5" height="4"/><rect x="12" y="11" width="6" height="4"/><rect x="20" y="16" width="2" height="4"/>',
  dt: '<path d="M3 4h18M3 12h18M3 20h18" stroke-dasharray="2 2"/><rect x="5" y="4" width="4" height="5"/><rect x="11" y="12" width="4" height="6"/>',
  rand: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="16" cy="9" r="1.3" fill="currentColor"/><circle cx="10" cy="16" r="1.3" fill="currentColor"/><circle cx="16" cy="15" r="1.3" fill="currentColor"/>',
};
function alIcon(k, title, fn) { const b = h('button', { class: 'ib', title, 'aria-label': title, onclick: fn, style: 'border:1px solid var(--line);background:var(--bg3)' }); const s = document.createElementNS(SVGNS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); s.innerHTML = AL_ICONS[k]; b.append(s); return b; }
function alignAnchor(items) {
  switch (alVals.rel) {
    case 'first': return items.find((x) => x.el === S.sel[0]).b;
    case 'last': return items.find((x) => x.el === S.sel[S.sel.length - 1]).b;
    case 'big': return items.reduce((a, x) => (x.b.width * x.b.height > a.width * a.height ? x.b : a), items[0].b);
    case 'small': return items.reduce((a, x) => (x.b.width * x.b.height < a.width * a.height ? x.b : a), items[0].b);
    case 'page': return { x: S.vb.x, y: S.vb.y, width: S.vb.w, height: S.vb.h };
    case 'drawing': return drawingBBox();
    default: return unionRect(items.map((x) => x.b));
  }
}
function doAlign(kind) {
  if (!requireSel()) return;
  let items = S.sel.map((el) => ({ el, b: visualBBox(el) })).filter((x) => x.b);
  if (alVals.rel !== 'page' && alVals.rel !== 'drawing' && items.length < 2 && !alVals.group) return toast('Sélectionnez au moins 2 objets, ou alignez par rapport à la page');
  const A = alignAnchor(items);
  if (alVals.group) items = [{ el: null, els: S.sel, b: unionRect(items.map((x) => x.b)) }];
  for (const it of items) {
    if (it.el && alVals.rel !== 'page' && alVals.rel !== 'drawing' && alVals.rel !== 'sel' && it.b === A) continue;
    const b = it.b; let dx = 0, dy = 0;
    switch (kind) {
      case 'left': dx = A.x - b.x; break;
      case 'hcenter': dx = A.x + A.width / 2 - (b.x + b.width / 2); break;
      case 'right': dx = A.x + A.width - (b.x + b.width); break;
      case 'top': dy = A.y - b.y; break;
      case 'vcenter': dy = A.y + A.height / 2 - (b.y + b.height / 2); break;
      case 'bottom': dy = A.y + A.height - (b.y + b.height); break;
      case 'leftout': dx = A.x - (b.x + b.width); break;
      case 'rightout': dx = A.x + A.width - b.x; break;
      case 'topout': dy = A.y - (b.y + b.height); break;
      case 'bottomout': dy = A.y + A.height - b.y; break;
    }
    if (dx || dy) { const els = it.els || [it.el]; applyT(startsFor(els), M.translate(dx, dy)); bakeAll(els); }
  }
  commit();
}
function doDistribute(kind) {
  if (kind === 'rand') {
    if (!requireSel(2)) return;
    const items = S.sel.map((el) => ({ el, b: visualBBox(el) })).filter((x) => x.b);
    const U = unionRect(items.map((x) => x.b));
    for (const it of items) {
      const nx = U.x + Math.random() * Math.max(0, U.width - it.b.width), ny = U.y + Math.random() * Math.max(0, U.height - it.b.height);
      applyT(startsFor([it.el]), M.translate(nx - it.b.x, ny - it.b.y)); bakeAll([it.el]);
    }
    return commit();
  }
  if (!requireSel(3)) return;
  const hz = kind === 'dhc' || kind === 'dhg' || kind === 'dl';
  const items = S.sel.map((el) => ({ el, b: visualBBox(el) })).filter((x) => x.b);
  const key = (x) => (hz ? (kind === 'dl' ? x.b.x : x.b.x + x.b.width / 2) : (kind === 'dt' ? x.b.y : x.b.y + x.b.height / 2));
  items.sort((a, b) => key(a) - key(b));
  const n = items.length, first = items[0], last = items[n - 1];
  if (kind === 'dhg' || kind === 'dvg') {
    const total = hz ? (last.b.x + last.b.width - first.b.x) : (last.b.y + last.b.height - first.b.y);
    const sizes = items.reduce((s, x) => s + (hz ? x.b.width : x.b.height), 0);
    const gap = (total - sizes) / (n - 1);
    let pos = hz ? first.b.x : first.b.y;
    for (const it of items) {
      const cur = hz ? it.b.x : it.b.y;
      if (it !== first) { applyT(startsFor([it.el]), hz ? M.translate(pos - cur, 0) : M.translate(0, pos - cur)); bakeAll([it.el]); }
      pos += (hz ? it.b.width : it.b.height) + gap;
    }
  } else {
    const k0 = key(first), k1 = key(last);
    items.forEach((it, i) => {
      const target = k0 + (k1 - k0) * i / (n - 1), d = target - key(it);
      if (Math.abs(d) > 1e-9) { applyT(startsFor([it.el]), hz ? M.translate(d, 0) : M.translate(0, d)); bakeAll([it.el]); }
    });
  }
  commit();
}
Panels.align = (body) => {
  body.append(row('Relatif à', h('select', { class: 'grow', onchange: (e) => { alVals.rel = e.target.value; } },
    [['last', 'Dernier sélectionné'], ['first', 'Premier sélectionné'], ['big', 'Plus grand objet'], ['small', 'Plus petit objet'], ['page', 'Page'], ['drawing', 'Dessin'], ['sel', 'Boîte de sélection']]
      .map(([v, l]) => h('option', { value: v, text: l, selected: v === alVals.rel })))));
  body.append(row('Comme un groupe', h('input', { type: 'checkbox', checked: alVals.group, onchange: (e) => { alVals.group = e.target.checked; } })));
  body.append(sub('Aligner'));
  body.append(h('div', { class: 'btns' }, alIcon('left', 'Bords gauches', () => doAlign('left')), alIcon('hcenter', 'Centrer sur l\'axe vertical', () => doAlign('hcenter')), alIcon('right', 'Bords droits', () => doAlign('right')),
    alIcon('top', 'Bords supérieurs', () => doAlign('top')), alIcon('vcenter', 'Centrer sur l\'axe horizontal', () => doAlign('vcenter')), alIcon('bottom', 'Bords inférieurs', () => doAlign('bottom'))));
  body.append(h('div', { class: 'btns', style: 'margin-top:6px' }, alIcon('leftout', 'Bord droit contre le bord gauche de l\'ancre', () => doAlign('leftout')), alIcon('rightout', 'Bord gauche contre le bord droit de l\'ancre', () => doAlign('rightout')),
    alIcon('topout', 'Bord inférieur contre le haut de l\'ancre', () => doAlign('topout')), alIcon('bottomout', 'Bord supérieur contre le bas de l\'ancre', () => doAlign('bottomout'))));
  body.append(sub('Distribuer'));
  body.append(h('div', { class: 'btns' }, alIcon('dhc', 'Centres à distances égales (horizontal)', () => doDistribute('dhc')), alIcon('dhg', 'Espacements égaux (horizontal)', () => doDistribute('dhg')), alIcon('dl', 'Bords gauches à distances égales', () => doDistribute('dl')),
    alIcon('dvc', 'Centres à distances égales (vertical)', () => doDistribute('dvc')), alIcon('dvg', 'Espacements égaux (vertical)', () => doDistribute('dvg')), alIcon('dt', 'Bords supérieurs à distances égales', () => doDistribute('dt')),
    alIcon('rand', 'Disperser au hasard', () => doDistribute('rand'))));
  body.append(note(S.sel.length ? S.sel.length + ' objet(s) sélectionné(s).' : 'Sélectionnez des objets à aligner.'));
};

// ---------------------------------------------------------------- Calques et objets
let layTab = 'layers';
const expanded = new WeakSet();
function layerRow(l, depth) {
  const hidden = /display\s*:\s*none/.test(l.getAttribute('style') || '') || l.getAttribute('display') === 'none';
  const locked = l.getAttributeNS(SODI, 'insensitive') === 'true';
  return h('div', { class: 'tr' + (layerOf(S.ctx) === l ? ' sel cur' : ''), style: `padding-left:${depth * 18}px`, onclick: () => { setCtx(l); setSel([]); renderPanel(false); } },
    ib(hidden ? 'eyeoff' : 'eye', hidden ? 'Afficher' : 'Masquer', (e) => { e.stopPropagation(); setVisible(l, hidden); commit(); }),
    ib(locked ? 'lock' : 'unlock', locked ? 'Déverrouiller' : 'Verrouiller', (e) => { e.stopPropagation(); setLocked(l, !locked); commit(); }),
    h('span', { class: 'nm', text: labelOf(l) }));
}
async function renameLayer() {
  const l = layerOf(S.ctx);
  if (l === S.doc) return toast('Aucun calque courant');
  const n = await askText('Renommer le calque', '', labelOf(l));
  if (n !== null && n.trim()) { l.setAttributeNS(INK, 'inkscape:label', n.trim()); commit(); }
}
function duplicateLayer() {
  const l = layerOf(S.ctx);
  if (l === S.doc) return;
  const c = l.cloneNode(true);
  withIdCache(() => remapIds(c));
  c.setAttributeNS(INK, 'inkscape:label', labelOf(l) + ' copie');
  l.after(c); setCtx(c); commit();
}
Panels.layers = (body) => {
  body.append(h('div', { class: 'row' }, segBtns([['layers', 'Calques'], ['objects', 'Objets']], layTab, (v) => { layTab = v; renderPanel(false); })));
  if (layTab === 'layers') {
    body.append(h('div', { class: 'btns' },
      tb('+ Ajouter', async () => { const n = await askText('Nouveau calque', 'Nom', 'Calque ' + (layers().length + 1)); if (n !== null) addLayer(n); }),
      tb('Renommer', renameLayer), tb('Dupliquer', duplicateLayer), tb('▲', () => moveLayer(1), '', 'Monter'), tb('▼', () => moveLayer(-1), '', 'Descendre'), tb('Supprimer', deleteLayer, 'danger')));
    const list = h('div', { class: 'tree', style: 'margin-top:8px' });
    const walk = (p, d) => { for (const l of layers(p).reverse()) { list.append(layerRow(l, d)); walk(l, d + 1); } };
    walk(S.doc, 0);
    if (!list.children.length) list.append(note('Aucun calque : les objets sont à la racine du document.'));
    body.append(list);
    if (S.sel.length) body.append(h('div', { class: 'btns', style: 'margin-top:10px' }, tb('Sélection → calque supérieur', () => moveSelToLayer(1)), tb('Sélection → calque inférieur', () => moveSelToLayer(-1))));
    return;
  }
  const tree = h('div', { class: 'tree' });
  let count = 0;
  const selSet = new Set(S.sel);
  for (const e of S.sel) for (let x = e.parentNode; x && x !== S.doc; x = x.parentNode) expanded.add(x);
  const walk = (p, d) => {
    const kids = [...p.children].filter((c) => isRenderable(c)).reverse();
    for (const c of kids) {
      if (count++ > 1500) return;
      const isG = c.localName === 'g' || c.localName === 'a' || c.localName === 'svg';
      const isOpen = isLayer(c) ? !c.__closed : expanded.has(c);
      const hidden = /display\s*:\s*none/.test(c.getAttribute('style') || '') || c.getAttribute('display') === 'none';
      const locked = c.getAttributeNS(SODI, 'insensitive') === 'true';
      const r = h('div', {
        class: 'tr' + (selSet.has(c) ? ' sel' : '') + (c === S.ctx ? ' cur' : ''), style: `padding-left:${d * 16}px`,
        onclick: () => {
          if (isLayer(c)) { setCtx(c); setSel([]); renderPanel(false); return; }
          if (isLocked(c) || isHidden(c)) { toast('Objet masqué ou verrouillé'); return; }
          setCtx(c.parentNode);
          if (S.multi) setSel(selSet.has(c) ? S.sel.filter((x) => x !== c) : S.sel.concat([c])); else setSel([c]);
        },
      },
      h('span', { class: 'tw', text: isG && c.children.length ? (isOpen ? '▾' : '▸') : '', onclick: (e) => { e.stopPropagation(); if (isLayer(c)) c.__closed = !c.__closed; else if (expanded.has(c)) expanded.delete(c); else expanded.add(c); renderPanel(false); } }),
      h('span', { class: 'nm' }, isLayer(c) ? h('b', { text: labelOf(c) }) : h('span', { text: c.getAttributeNS(INK, 'label') || c.id || '' }), ' ', h('span', { class: 'tag', text: isLayer(c) ? 'calque' : c.localName })),
      ib(hidden ? 'eyeoff' : 'eye', hidden ? 'Afficher' : 'Masquer', (e) => { e.stopPropagation(); setVisible(c, hidden); if (!hidden) setSel(S.sel.filter((x) => x !== c), true); commit(); }),
      ib(locked ? 'lock' : 'unlock', locked ? 'Déverrouiller' : 'Verrouiller', (e) => { e.stopPropagation(); setLocked(c, !locked); if (!locked) setSel(S.sel.filter((x) => x !== c), true); commit(); }));
      tree.append(r);
      if (isG && isOpen) walk(c, d + 1);
    }
  };
  walk(S.doc, 0);
  if (S.sel.length === 1) {
    const e = S.sel[0];
    body.append(h('div', { class: 'btns' }, tb('Renommer…', async () => { const n = await askText('Étiquette de l\'objet', '', e.getAttributeNS(INK, 'label') || e.id || ''); if (n !== null) { if (n.trim()) e.setAttributeNS(INK, 'inkscape:label', n.trim()); else e.removeAttributeNS(INK, 'label'); commit(); } }),
      tb('▲', () => zorder('raise'), '', 'Monter'), tb('▼', () => zorder('lower'), '', 'Descendre')));
  }
  body.append(tree);
};

// ---------------------------------------------------------------- Éditeur XML
let xmlNode = null;
const xmlOpen = new WeakSet();
function nsFor(name) {
  const p = name.split(':')[0];
  return { inkscape: INK, sodipodi: SODI, xlink: XLINK, xml: 'http://www.w3.org/XML/1998/namespace' }[p] || null;
}
function setAttrQ(el, name, value) { const ns = name.includes(':') ? nsFor(name) : null; if (ns) el.setAttributeNS(ns, name, value); else el.setAttribute(name, value); }
Panels.xml = (body) => {
  if (S.sel.length === 1 && (!xmlNode || !S.doc.contains(xmlNode) || (isRenderable(xmlNode) && xmlNode !== S.sel[0] && !xmlNode.contains(S.sel[0]) && xmlNode.nodeType === 1 && S.sel[0] !== xmlNode))) xmlNode = S.sel[0];
  if (!xmlNode || (xmlNode !== S.doc && !S.doc.contains(xmlNode))) xmlNode = S.sel[0] || S.doc;
  for (let x = xmlNode.parentNode; x && x !== S.doc.parentNode; x = x.parentNode) xmlOpen.add(x);
  xmlOpen.add(S.doc);
  const tree = h('div', { class: 'tree', style: 'max-height:38vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:2px' });
  let count = 0;
  const label = (n) => {
    if (n.nodeType === 3) return h('span', { class: 'muted', text: '« ' + n.data.trim().slice(0, 40) + ' »' });
    const id = n.getAttribute('id'), lb = n.getAttributeNS && n.getAttributeNS(INK, 'label');
    return h('span', {}, h('span', { class: 'tag', text: '<' + n.nodeName + '>' }), ' ', h('span', { text: (id ? '#' + id : '') + (lb ? ' « ' + lb + ' »' : '') }));
  };
  const walk = (n, d) => {
    if (count++ > 2000) return;
    const kids = [...n.childNodes].filter((c) => c.nodeType === 1 || (c.nodeType === 3 && c.data.trim()));
    const open = xmlOpen.has(n);
    const r = h('div', {
      class: 'tr' + (n === xmlNode ? ' sel' : ''), style: `padding-left:${d * 14}px;min-height:32px`,
      onclick: () => {
        xmlNode = n;
        if (n.nodeType === 1 && isRenderable(n) && n !== S.doc && !isLayer(n) && !isLocked(n)) { setCtx(n.parentNode); setSel([n]); }
        else renderPanel(false);
      },
    }, h('span', { class: 'tw', text: kids.length && n.nodeType === 1 ? (open ? '▾' : '▸') : '', onclick: (e) => { e.stopPropagation(); if (open) xmlOpen.delete(n); else xmlOpen.add(n); renderPanel(false); } }), h('span', { class: 'nm' }, label(n)));
    tree.append(r);
    if (open && n.nodeType === 1) for (const c of kids) walk(c, d + 1);
  };
  walk(S.doc, 0);
  body.append(tree);
  const n = xmlNode;
  const acts = h('div', { class: 'btns', style: 'margin:8px 0' });
  if (n !== S.doc) {
    acts.append(
      tb('Supprimer', () => { const p = n.parentNode; n.remove(); xmlNode = p; setSel(S.sel.filter((e) => S.doc.contains(e)), true); commit(); }, 'danger'),
      tb('Dupliquer', () => { const c = n.cloneNode(true); if (c.nodeType === 1) withIdCache(() => remapIds(c)); n.after(c); xmlNode = c; commit(); }),
      tb('▲', () => { const p = n.previousSibling; if (p) { p.before(n); commit(); } }, '', 'Monter'),
      tb('▼', () => { const x = n.nextSibling; if (x) { x.after(n); commit(); } }, '', 'Descendre'),
      tb('⇤', () => { const p = n.parentNode; if (p && p !== S.doc) { p.after(n); commit(); } }, '', 'Désindenter (sortir du parent)'),
      tb('⇥', () => { let p = n.previousElementSibling; if (p && n.nodeType === 1) { p.appendChild(n); xmlOpen.add(p); commit(); } }, '', 'Indenter (dans l\'élément précédent)'));
  }
  if (n.nodeType === 1) {
    acts.append(tb('+ Élément', async () => {
      const t = await askText('Nouvel élément enfant', 'Nom de la balise (ex. rect, g, circle, text)', 'rect');
      if (!t || !/^[A-Za-z][\w:.-]*$/.test(t.trim())) return;
      const name = t.trim();
      const ns = name.includes(':') ? nsFor(name) : SVGNS;
      const e = document.createElementNS(ns || SVGNS, name);
      withIdCache(() => e.setAttribute('id', newId(name.replace(/.*:/, ''))));
      n.appendChild(e); xmlOpen.add(n); xmlNode = e; commit();
    }), tb('+ Texte', () => { n.appendChild(document.createTextNode('texte')); xmlOpen.add(n); commit(); }));
  }
  body.append(acts);
  if (n.nodeType === 3) {
    const ta = h('textarea', { rows: 4, style: 'width:100%' }); ta.value = n.data;
    ta.addEventListener('change', () => { n.data = ta.value; commit(); });
    body.append(sub('Contenu du nœud texte'), ta);
    return;
  }
  body.append(sub('Attributs de <' + n.nodeName + '>'));
  for (const a of [...n.attributes]) {
    if (a.namespaceURI === XMLNS) continue;
    const ta = h('textarea', { rows: Math.min(6, Math.max(1, Math.ceil(a.value.length / 34))), spellcheck: 'false' }); ta.value = a.value;
    ta.addEventListener('change', () => { setAttrQ(n, a.name, ta.value); if (n === S.doc) refreshDocInfo(); commit(); });
    body.append(h('div', { class: 'attr' }, h('span', { class: 'an', text: a.name }), ta,
      ib('close', 'Supprimer l\'attribut', () => { n.removeAttributeNode(a); if (n === S.doc) refreshDocInfo(); commit(); })));
  }
  const nn = h('input', { type: 'text', placeholder: 'nom', spellcheck: 'false', autocapitalize: 'off', style: 'width:110px' });
  const nv = h('input', { type: 'text', placeholder: 'valeur', spellcheck: 'false', autocapitalize: 'off', class: 'grow' });
  body.append(h('div', { class: 'row' }, nn, nv, tb('Ajouter', () => {
    const k = nn.value.trim(); if (!k || !/^[A-Za-z_][\w:.-]*$/.test(k)) return toast('Nom d\'attribut invalide');
    try { setAttrQ(n, k, nv.value); if (n === S.doc) refreshDocInfo(); commit(); } catch (e) { toast(e.message); }
  })));
};

// ---------------------------------------------------------------- Propriétés du document
const PAGE_PRESETS = [['A4', 210, 297, 'mm'], ['A3', 297, 420, 'mm'], ['A5', 148, 210, 'mm'], ['A6', 105, 148, 'mm'], ['Lettre US', 8.5, 11, 'in'], ['Légal US', 8.5, 14, 'in'], ['Carte de visite', 85, 55, 'mm'], ['Icône 16', 16, 16, 'px'], ['Icône 32', 32, 32, 'px'], ['Icône 64', 64, 64, 'px'], ['HD 1280×720', 1280, 720, 'px'], ['Full HD 1920×1080', 1920, 1080, 'px'], ['4K 3840×2160', 3840, 2160, 'px']];
function setPageSize(w, hh, unit, scaleUserPerUnit) {
  const d = S.doc;
  const k = scaleUserPerUnit !== undefined ? scaleUserPerUnit : (S.vb.w / (S.wPx / Geom.UNITS[unit]));
  d.setAttribute('width', fmt(w, 4) + (unit === 'px' ? '' : unit));
  d.setAttribute('height', fmt(hh, 4) + (unit === 'px' ? '' : unit));
  d.setAttribute('viewBox', `${fmt(S.vb.x, 4)} ${fmt(S.vb.y, 4)} ${fmt(w * k, 4)} ${fmt(hh * k, 4)}`);
  const nv = ensureNamedview(); nv.setAttributeNS(INK, 'inkscape:document-units', unit);
  refreshDocInfo(); commit(); fitPage();
}
Panels.doc = (body) => {
  const unit = S.unit;
  const W = +fmt(S.wPx / Geom.UNITS[unit], 4), Hh = +fmt(S.hPx / Geom.UNITS[unit], 4);
  const scale = S.vb.w / W;
  body.append(sub('Page'));
  body.append(row('Format', h('select', {
    class: 'grow', onchange: (e) => {
      const p = PAGE_PRESETS[+e.target.value]; if (!p) return;
      const [, w, hh, u] = p;
      setPageSize(w, hh, u, u === unit ? scale : 1);
    },
  }, h('option', { value: '', text: 'Personnalisé' }), PAGE_PRESETS.map((p, i) => h('option', { value: i, text: `${p[0]} (${p[1]} × ${p[2]} ${p[3]})`, selected: p[1] === W && p[2] === Hh && p[3] === unit })))));
  let w = W, hh = Hh;
  body.append(row('Largeur', numInput(W, (v) => { w = v; setPageSize(w, hh, unit, scale); }, { min: 0.001 }), lbl(unit)));
  body.append(row('Hauteur', numInput(Hh, (v) => { hh = v; setPageSize(w, hh, unit, scale); }, { min: 0.001 }), lbl(unit)));
  body.append(row('Unité', h('select', {
    onchange: (e) => {
      const u = e.target.value;
      const wu = S.wPx / Geom.UNITS[u], hu = S.hPx / Geom.UNITS[u];
      setPageSize(+fmt(wu, 4), +fmt(hu, 4), u, S.vb.w / wu);
    },
  }, ['px', 'mm', 'cm', 'in', 'pt', 'pc'].map((u) => h('option', { value: u, text: u, selected: u === unit })))),
  tb('⇄ Orientation', () => setPageSize(Hh, W, unit, scale)));
  body.append(row('Échelle', numInput(+fmt(scale, 6), (v) => { if (v > 0) setPageSize(W, Hh, unit, v); }, { min: 0.000001 }), lbl('unités utilisateur par ' + unit)));
  body.append(row('viewBox', h('span', { class: 'muted', text: [S.vb.x, S.vb.y, S.vb.w, S.vb.h].map((v) => fmt(v, 3)).join(' ') })));
  body.append(h('div', { class: 'btns' }, tb('Ajuster la page au dessin ou à la sélection', () => {
    const b = S.sel.length ? unionRect(S.sel.map(visualBBox)) : unionRect([drawingBBox()]);
    if (!b || !(b.width > 0) || !(b.height > 0)) return toast('Rien à ajuster');
    const k = S.vb.w / S.wPx;
    const d = S.doc;
    const wu = b.width / k / Geom.UNITS[unit], hu = b.height / k / Geom.UNITS[unit];
    d.setAttribute('width', fmt(wu, 4) + (unit === 'px' ? '' : unit)); d.setAttribute('height', fmt(hu, 4) + (unit === 'px' ? '' : unit));
    d.setAttribute('viewBox', `${fmt(b.x, 4)} ${fmt(b.y, 4)} ${fmt(b.width, 4)} ${fmt(b.height, 4)}`);
    refreshDocInfo(); commit(); fitPage();
  })));
  const nv = namedview();
  const pc = Geom.parseColor((nv && nv.getAttribute('pagecolor')) || '#ffffff') || { r: 255, g: 255, b: 255, a: 1 };
  body.append(sub('Arrière-plan'));
  const checker = nv && (nv.getAttributeNS(INK, 'pagecheckerboard') === 'true' || nv.getAttributeNS(INK, 'pagecheckerboard') === '1');
  body.append(row('Damier', h('input', { type: 'checkbox', checked: checker, onchange: (e) => { const n = ensureNamedview(); n.setAttributeNS(INK, 'inkscape:pagecheckerboard', e.target.checked ? 'true' : 'false'); refreshDocInfo(); commit(); } })));
  body.append(colorPicker(pc, (c) => { $('ss-page').setAttribute('fill', Geom.toHex(c)); }, (c) => { const n = ensureNamedview(); n.setAttribute('pagecolor', Geom.toHex(c)); refreshDocInfo(); commit(); }, true));
  body.append(sub('Grille et magnétisme'));
  body.append(row('Afficher la grille', h('input', { type: 'checkbox', checked: S.grid, onchange: (e) => { S.grid = e.target.checked; scheduleOverlay(); refreshCtl(); } })));
  body.append(row('Espacement', numInput(+fmt(u2d(S.gridSize), 4), (v) => { if (v > 0) { S.gridSize = d2u(v); scheduleOverlay(); } }, { min: 0.0001 }), lbl(unit)));
  const ck = (label, key) => row(label, h('input', { type: 'checkbox', checked: S[key], onchange: (e) => { S[key] = e.target.checked; refreshCtl(); } }));
  body.append(ck('Magnétisme activé', 'snap'), ck('… sur la grille', 'snapGrid'), ck('… sur les boîtes des objets', 'snapObj'), ck('… sur les nœuds', 'snapNodes'), ck('… sur la page', 'snapPage'), ck('Rotation par pas de 15°', 'snapAngle'));
  body.append(sub('Comportement'));
  body.append(ck('Transformations optimisées (intégrées à la géométrie)', 'optimize'), ck('Mettre à l\'échelle l\'épaisseur des contours', 'scaleStroke'));
  body.append(sub('Métadonnées'));
  const meta = (tag, label) => {
    let el = [...S.doc.children].find((c) => c.localName === tag);
    const i = h('input', { type: 'text', class: 'grow', value: el ? el.textContent : '' });
    i.addEventListener('change', () => {
      if (!el) { el = mk(tag); S.doc.insertBefore(el, S.doc.firstChild); }
      el.textContent = i.value; if (!i.value) el.remove(); commit();
    });
    return row(label, i);
  };
  body.append(meta('title', 'Titre'), meta('desc', 'Description'));
};

// ---------------------------------------------------------------- Export PNG
const exVals = { area: 'page', dpi: 96, bg: 'none', only: false, fmt: 'png', quality: 92 };
function exportArea() {
  if (exVals.area === 'drawing') return drawingBBox() && unionRect([(() => { const els = []; const w = (p) => { for (const c of p.children) { if (isLayer(c)) { if (!isHidden(c)) w(c); } else if (isRenderable(c) && !isHidden(c)) els.push(c); } }; w(S.doc); return unionRect(els.map(visualBBox)); })()]);
  if (exVals.area === 'sel') return S.sel.length ? unionRect(S.sel.map(visualBBox)) : null;
  return { x: S.vb.x, y: S.vb.y, width: S.vb.w, height: S.vb.h };
}
async function renderImage(area, wpx, hpx, bg, only, type, quality) {
  const marks = [];
  if (only) for (const e of S.sel) { e.setAttribute('data-ss-keep', '1'); marks.push(e); }
  const c = S.doc.cloneNode(true);
  for (const e of marks) e.removeAttribute('data-ss-keep');
  if (only) {
    const keep = [...c.querySelectorAll('[data-ss-keep]')];
    const keepSet = new Set();
    for (const k of keep) { k.removeAttribute('data-ss-keep'); for (let x = k; x && x !== c; x = x.parentNode) keepSet.add(x); for (const d of k.querySelectorAll('*')) keepSet.add(d); }
    for (const e of [...c.querySelectorAll('*')]) {
      if (keepSet.has(e) || !isRenderable(e)) continue;
      let inKeep = false; for (let x = e.parentNode; x && x !== c; x = x.parentNode) if (keepSet.has(x) && !isLayer(x) && x.localName !== 'g') inKeep = true;
      if (!inKeep && !keepSet.has(e) && ![...e.querySelectorAll('*')].some((d) => keepSet.has(d))) e.setAttribute('display', 'none');
    }
  }
  c.setAttribute('viewBox', `${area.x} ${area.y} ${area.width} ${area.height}`);
  c.setAttribute('width', wpx); c.setAttribute('height', hpx);
  c.setAttribute('preserveAspectRatio', 'none');
  c.removeAttribute('x'); c.removeAttribute('y');
  const txt = new XMLSerializer().serializeToString(c);
  const url = URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = wpx; cv.height = hpx;
    const g = cv.getContext('2d');
    if (bg && bg !== 'none') { g.fillStyle = bg; g.fillRect(0, 0, wpx, hpx); }
    g.drawImage(img, 0, 0, wpx, hpx);
    const blob = await new Promise((res) => cv.toBlob(res, type, quality));
    if (!blob) throw new Error('image trop grande pour la mémoire');
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}
Panels.export = (body) => {
  const V = exVals;
  body.append(row('Zone', segBtns([['page', 'Page'], ['drawing', 'Dessin'], ['sel', 'Sélection']], V.area, (v) => { V.area = v; renderPanel(false); })));
  const a = exportArea();
  if (!a || !(a.width > 0) || !(a.height > 0)) { body.append(note(V.area === 'sel' ? 'Sélectionnez des objets à exporter.' : 'Zone vide.')); return; }
  const pxW = a.width / S.upp, pxH = a.height / S.upp;
  const dims = () => ({ w: Math.max(1, Math.round(pxW * V.dpi / 96)), h: Math.max(1, Math.round(pxH * V.dpi / 96)) });
  const d = dims();
  const wi = numInput(d.w, (v) => { V.dpi = v / pxW * 96; renderPanel(false); }, { min: 1, step: 1 });
  const hi = numInput(d.h, (v) => { V.dpi = v / pxH * 96; renderPanel(false); }, { min: 1, step: 1 });
  body.append(row('Taille', wi, lbl('×'), hi, lbl('px')));
  body.append(row('Résolution', numInput(+fmt(V.dpi, 2), (v) => { if (v > 0) { V.dpi = v; renderPanel(false); } }, { min: 1 }), lbl('ppp'),
    h('div', { class: 'btns' }, ...[96, 150, 300].map((x) => tb(String(x), () => { V.dpi = x; renderPanel(false); })))));
  body.append(row('Format', segBtns([['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']], V.fmt, (v) => { V.fmt = v; if (v === 'jpeg' && V.bg === 'none') V.bg = 'page'; renderPanel(false); })));
  body.append(row('Fond', segBtns([['none', 'Transparent'], ['page', 'Couleur de page'], ['#ffffff', 'Blanc']], V.bg, (v) => { V.bg = v; renderPanel(false); })));
  if (V.area === 'sel') body.append(row('Masquer le reste', h('input', { type: 'checkbox', checked: V.only, onchange: (e) => { V.only = e.target.checked; } })));
  const base = S.name.replace(/\.svgz?$/i, '');
  const fn = h('input', { type: 'text', class: 'grow', value: base + (V.area === 'sel' ? '_selection' : '') + '.' + (V.fmt === 'jpeg' ? 'jpg' : V.fmt) });
  body.append(row('Fichier', fn));
  const go = tb('Exporter', async () => {
    const dd = dims();
    if (dd.w * dd.h > 120e6 || dd.w > 16384 || dd.h > 16384) return toast('Image trop grande (16 384 px maximum par côté)');
    go.disabled = true; go.textContent = 'Rendu…';
    try {
      let bg = V.bg === 'page' ? ((namedview() && namedview().getAttribute('pagecolor')) || '#ffffff') : V.bg;
      if (V.fmt === 'jpeg' && bg === 'none') bg = '#ffffff';
      const mime = 'image/' + V.fmt;
      const bytes = await renderImage(a, dd.w, dd.h, bg, V.area === 'sel' && V.only, mime, V.quality / 100);
      let name = fn.value.trim() || 'export';
      const ext = V.fmt === 'jpeg' ? 'jpg' : V.fmt;
      if (!new RegExp('\\.' + ext + '$', 'i').test(name)) name += '.' + ext;
      await saveBytes(name, mime, bytes);
    } catch (e) { toast('Export impossible : ' + e.message, 3500); } finally { go.disabled = false; go.textContent = 'Exporter'; }
  }, 'primary');
  body.append(h('div', { class: 'btns', style: 'margin-top:12px' }, go));
  body.append(note(`Zone : ${fmt(u2d(a.width), 2)} × ${fmt(u2d(a.height), 2)} ${S.unit}.`));
};
