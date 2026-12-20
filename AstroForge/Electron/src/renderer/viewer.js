'use strict';
/* Visionneuse : affiche la région visible de l'image courante, rendue en 8 bits par le moteur à la résolution d'écran.
   Zoom molette (autour du curseur), déplacement à la souris, lecture des pixels, modes « pointer » et « recadrer »,
   aperçu des filtres et superpositions (annotations, repères). */
const Viewer = (() => {
  const vue = $('#vue'), cImg = $('#c-img'), cOver = $('#c-over');
  const ctx = cImg.getContext('2d'), octx = cOver.getContext('2d');
  const off = document.createElement('canvas'), offCtx = off.getContext('2d');
  const S = {
    doc: null, zoom: null, cx: 0, cy: 0, stf: true, filter: null, token: 0, last: null,
    annotations: [], marks: [], vectors: null, mode: null, onPick: null, onCrop: null, crop: null, showAnnot: true
  };
  let W = 0, H = 0, dpr = 1, timer = null;

  function resize() {
    dpr = window.devicePixelRatio || 1;
    W = Math.max(1, Math.round(vue.clientWidth * dpr)); H = Math.max(1, Math.round(vue.clientHeight * dpr));
    for (const c of [cImg, cOver]) { c.width = W; c.height = H; }
    refresh(0);
  }
  new ResizeObserver(resize).observe(vue);

  /* transformation écran ↔ image */
  function scale() { if (!S.doc) return 1; return S.zoom == null ? Math.min(W / S.doc.w, H / S.doc.h) : S.zoom * dpr; }
  function origin() {
    const k = scale();
    if (S.zoom == null) return [S.doc.w / 2 - W / (2 * k), S.doc.h / 2 - H / (2 * k)];
    return [S.cx - W / (2 * k), S.cy - H / (2 * k)];
  }
  function toImage(ev) {
    const r = vue.getBoundingClientRect(), k = scale(), [ox, oy] = origin();
    return [((ev.clientX - r.left) * dpr) / k + ox, ((ev.clientY - r.top) * dpr) / k + oy];
  }
  function toScreen(x, y) { const k = scale(), [ox, oy] = origin(); return [(x - ox) * k, (y - oy) * k]; }
  function region() {
    const k = scale(), [ox, oy] = origin(), d = S.doc;
    const x0 = Math.max(0, Math.floor(ox)), y0 = Math.max(0, Math.floor(oy));
    const x1 = Math.min(d.w, Math.ceil(ox + W / k)), y1 = Math.min(d.h, Math.ceil(oy + H / k));
    return { x0, y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }

  function refresh(delay = 40) { clearTimeout(timer); timer = setTimeout(draw, delay); }
  async function draw() {
    if (!S.doc) { ctx.clearRect(0, 0, W, H); octx.clearRect(0, 0, W, H); $('#vide').style.display = ''; return; }
    $('#vide').style.display = 'none';
    const tok = ++S.token, k = scale(), reg = region();
    const full = S.zoom == null || (reg.w >= S.doc.w && reg.h >= S.doc.h);
    const maxW = Math.max(16, Math.min(4096, Math.ceil(reg.w * Math.min(k, 1)))), maxH = Math.max(16, Math.min(4096, Math.ceil(reg.h * Math.min(k, 1))));
    let r, dest;
    try {
      if (S.filter) {
        const stretching = S.filter.group === 'Étirement';
        r = await E('filterPreview', { doc: S.doc.id, filter: S.filter.id, params: S.filter.params, mask: S.filter.mask,
          region: full ? null : reg, maxW, maxH, mode: S.stf && !stretching ? 'auto' : 'linéaire' });
        dest = r.region || { x0: 0, y0: 0, w: S.doc.w, h: S.doc.h };
      } else {
        r = await E('preview', Object.assign({ doc: S.doc.id, maxW, maxH, mode: S.stf ? 'auto' : 'linéaire' }, full ? {} : reg));
        dest = full ? { x0: 0, y0: 0, w: S.doc.w, h: S.doc.h } : reg;
      }
    } catch (e) { if (tok === S.token) logLine(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); return; }
    if (tok !== S.token || !S.doc) return;
    off.width = r.w; off.height = r.h;
    offCtx.putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer || r.rgba, r.rgba.byteOffset || 0, r.w * r.h * 4), r.w, r.h), 0, 0);
    S.last = { dest };
    paint();
  }
  function paint() {
    ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, W, H);
    if (!S.doc || !S.last) return;
    const { dest } = S.last, [sx, sy] = toScreen(dest.x0, dest.y0), k = scale();
    ctx.imageSmoothingEnabled = k < 2;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, sx, sy, dest.w * k, dest.h * k);
    overlay();
    $('#v-zoom').textContent = Math.round(100 * k / dpr) + ' %';
  }
  function overlay() {
    octx.clearRect(0, 0, W, H);
    if (!S.doc) return;
    const k = scale();
    octx.font = `${12 * dpr}px Segoe UI, sans-serif`; octx.lineWidth = 1.2 * dpr;
    if (S.showAnnot) for (const a of S.annotations) {
      const [x, y] = toScreen(a.x, a.y), r = Math.max(6 * dpr, (a.r || 8) * k);
      octx.strokeStyle = a.color || '#7fd1ff'; octx.fillStyle = a.color || '#7fd1ff';
      octx.beginPath(); octx.arc(x, y, r, 0, 2 * Math.PI); octx.stroke();
      if (a.label) octx.fillText(a.label, x + r + 3 * dpr, y - r / 2);
    }
    if (S.vectors && S.showAnnot) drawVectors(octx, S.vectors, (x, y) => toScreen(x, y), k, dpr);
    for (const m of S.marks) {
      const [x, y] = toScreen(m.x, m.y), r = 9 * dpr;
      octx.strokeStyle = m.color || '#f0a04b'; octx.fillStyle = m.color || '#f0a04b';
      octx.beginPath(); octx.moveTo(x - r, y); octx.lineTo(x - 3 * dpr, y); octx.moveTo(x + 3 * dpr, y); octx.lineTo(x + r, y);
      octx.moveTo(x, y - r); octx.lineTo(x, y - 3 * dpr); octx.moveTo(x, y + 3 * dpr); octx.lineTo(x, y + r); octx.stroke();
      if (m.label) octx.fillText(m.label, x + r + 2, y - r);
    }
    if (S.crop) {
      const [x0, y0] = toScreen(S.crop.x0, S.crop.y0), [x1, y1] = toScreen(S.crop.x1, S.crop.y1);
      octx.fillStyle = 'rgba(0,0,0,.5)';
      octx.fillRect(0, 0, W, Math.min(y0, y1)); octx.fillRect(0, Math.max(y0, y1), W, H);
      octx.fillRect(0, Math.min(y0, y1), Math.min(x0, x1), Math.abs(y1 - y0)); octx.fillRect(Math.max(x0, x1), Math.min(y0, y1), W, Math.abs(y1 - y0));
      octx.strokeStyle = '#f0a04b'; octx.setLineDash([6 * dpr, 4 * dpr]); octx.strokeRect(x0, y0, x1 - x0, y1 - y0); octx.setLineDash([]);
      const c = cropRect(); octx.fillStyle = '#ffbf73'; octx.fillText(`${c.w} × ${c.h}`, Math.min(x0, x1) + 4, Math.min(y0, y1) - 6);
    }
  }
  function cropRectUnused() {}
  function cropRect() {
    const c = S.crop, d = S.doc;
    const x0 = Math.max(0, Math.round(Math.min(c.x0, c.x1))), y0 = Math.max(0, Math.round(Math.min(c.y0, c.y1)));
    const x1 = Math.min(d.w, Math.round(Math.max(c.x0, c.x1))), y1 = Math.min(d.h, Math.round(Math.max(c.y0, c.y1)));
    return { x0, y0, w: x1 - x0, h: y1 - y0 };
  }

  /* ---------- souris ---------- */
  let drag = null, pixBusy = false, pixNext = null;
  vue.style.touchAction = 'none';
  vue.addEventListener('wheel', (ev) => {
    if (!S.doc) return; ev.preventDefault();
    const [ix, iy] = toImage(ev), k0 = scale() / dpr;
    const k1 = Math.max(0.02, Math.min(32, k0 * (ev.deltaY < 0 ? 1.25 : 0.8)));
    // garder le point sous le curseur immobile
    const r = vue.getBoundingClientRect(), mx = (ev.clientX - r.left) * dpr, my = (ev.clientY - r.top) * dpr;
    S.zoom = k1; S.cx = ix - (mx - W / 2) / (k1 * dpr); S.cy = iy - (my - H / 2) / (k1 * dpr);
    paintFast(); refresh();
  }, { passive: false });
  /* souris, stylet et doigts (événements « pointer ») : glisser = déplacer, deux doigts = zoom, appui = lecture du pixel */
  const pointers = new Map(); let pinch = null, tap = null, lastTap = 0;
  vue.addEventListener('pointerdown', (ev) => {
    if (!S.doc) return;
    try { vue.setPointerCapture(ev.pointerId); } catch (e) { /* ignoré */ }
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()], r = vue.getBoundingClientRect();
      const mx = ((p1.x + p2.x) / 2 - r.left) * dpr, my = ((p1.y + p2.y) / 2 - r.top) * dpr, k = scale(), [ox, oy] = origin();
      pinch = { d0: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1, z0: k / dpr, ix: mx / k + ox, iy: my / k + oy };
      drag = null; tap = null; vue.classList.remove('pan');
      return;
    }
    if (pointers.size > 2) return;
    tap = { x: ev.clientX, y: ev.clientY, t: Date.now(), touch: ev.pointerType !== 'mouse' };
    const [ix, iy] = toImage(ev);
    if (S.mode === 'crop' && ev.button === 0) { S.crop = { x0: ix, y0: iy, x1: ix, y1: iy }; drag = { crop: true }; return; }
    if (S.mode === 'pick' && ev.button === 0) { const cb = S.onPick; setMode(null); tap = null; cb && cb(ix, iy); return; }
    if (S.zoom == null) { S.zoom = scale() / dpr; S.cx = S.doc.w / 2; S.cy = S.doc.h / 2; }
    drag = { x: ev.clientX, y: ev.clientY, cx: S.cx, cy: S.cy }; vue.classList.add('pan');
  });
  vue.addEventListener('pointermove', (ev) => {
    if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && pointers.size >= 2) {
      const [p1, p2] = [...pointers.values()], r = vue.getBoundingClientRect();
      const mx = ((p1.x + p2.x) / 2 - r.left) * dpr, my = ((p1.y + p2.y) / 2 - r.top) * dpr;
      const k1 = Math.max(0.02, Math.min(32, pinch.z0 * Math.hypot(p1.x - p2.x, p1.y - p2.y) / pinch.d0));
      S.zoom = k1; S.cx = pinch.ix - (mx - W / 2) / (k1 * dpr); S.cy = pinch.iy - (my - H / 2) / (k1 * dpr);
      paintFast(); refresh(80); return;
    }
    if (tap && Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y) > 6) tap = null;
    if (drag && drag.crop) { const [ix, iy] = toImage(ev); S.crop.x1 = ix; S.crop.y1 = iy; overlay(); return; }
    if (drag) { const k = scale(); S.cx = drag.cx - (ev.clientX - drag.x) * dpr / k; S.cy = drag.cy - (ev.clientY - drag.y) * dpr / k; paintFast(); refresh(80); return; }
    if (S.doc && ev.pointerType === 'mouse') { pixNext = toImage(ev); readPixel(); }
  });
  const up = (ev) => {
    pointers.delete(ev.pointerId);
    if (pinch) { if (pointers.size < 2) { pinch = null; drag = null; } return; }
    if (drag && drag.crop) { drag = null; const c = cropRect(); if (c.w > 4 && c.h > 4 && S.onCrop) S.onCrop(c); return; }
    if (drag) { drag = null; vue.classList.remove('pan'); }
    if (tap && S.doc && ev.type === 'pointerup') {
      // appui court : valeur du pixel ; double appui : ajuster à la fenêtre
      if (tap.touch) { pixNext = toImage(ev); readPixel(); if (Date.now() - lastTap < 320) { fit(); lastTap = 0; } else lastTap = Date.now(); }
      tap = null;
    }
  };
  vue.addEventListener('pointerup', up); vue.addEventListener('pointercancel', up);
  vue.addEventListener('dblclick', () => fit());
  async function readPixel() {
    if (pixBusy || !pixNext || !S.doc) return;
    pixBusy = true; const [x, y] = pixNext; pixNext = null;
    try {
      const p = await E('pixel', { doc: S.doc.id, x, y });
      if (p) {
        const v = p.v.map(a => a.toFixed(4)).join(' / ');
        let s = `x ${p.x}  y ${p.y}  ${v}`;
        if (p.sky) s += `  AD ${fmtRA(p.sky[0])}  Déc ${fmtDec(p.sky[1])}`;
        $('#v-pix').textContent = s;
      }
    } catch (e) { /* ignoré */ }
    pixBusy = false; if (pixNext) readPixel();
  }
  /* déplacement immédiat de l'image déjà rendue pendant le calcul de la nouvelle */
  function paintFast() { if (S.last) paint(); }

  function setMode(m, cb, text) {
    S.mode = m; S.onPick = m === 'pick' ? cb : null; S.onCrop = m === 'crop' ? cb : null;
    if (m !== 'crop') S.crop = null;
    const mi = $('#mode-info'); mi.style.display = m ? 'block' : 'none'; mi.textContent = text || '';
    vue.style.cursor = m ? 'crosshair' : '';
    overlay();
  }
  function fit() { S.zoom = null; refresh(0); }
  function zoomBy(f) { if (!S.doc) return; if (S.zoom == null) { S.zoom = scale() / dpr; S.cx = S.doc.w / 2; S.cy = S.doc.h / 2; } S.zoom = Math.max(0.02, Math.min(32, S.zoom * f)); refresh(0); }
  function zoom100() { if (!S.doc) return; if (S.zoom == null) { S.cx = S.doc.w / 2; S.cy = S.doc.h / 2; } S.zoom = 1; refresh(0); }
  function show(doc, keepView = false) {
    const same = S.doc && doc && S.doc.id === doc.id && S.doc.w === doc.w && S.doc.h === doc.h;
    S.doc = doc;
    if (!same || !keepView) { S.zoom = null; S.annotations = []; S.marks = []; }
    if (!doc) S.last = null;
    refresh(0);
  }
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && S.mode) setMode(null); });
  return { S, drawVectors, show, refresh, fit, zoomBy, zoom100, setMode, overlay, region: () => S.doc ? region() : null, isFull: () => S.zoom == null };
})();

/* dessin de tracés vectoriels définis en coordonnées image (annotations solaires, mesures) ;
   map(x, y) → coordonnées du canevas ; k = échelle image → canevas ; ui = taille d'un « pixel d'interface » */
function drawVectors(g, V, map, k, ui = 1) {
  g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
  for (const L of V.lines || []) {
    if (!L.pts || L.pts.length < 2) continue;
    g.strokeStyle = L.color || '#7fd1ff'; g.globalAlpha = L.alpha != null ? L.alpha : 1; g.lineWidth = (L.width || 1) * ui; g.setLineDash(L.dash ? L.dash.map(d => d * ui) : []);
    g.beginPath(); L.pts.forEach((p, i) => { const [x, y] = map(p[0], p[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (L.closed) g.closePath(); g.stroke();
  }
  g.setLineDash([]); g.globalAlpha = 1;
  for (const C of V.circles || []) {
    const [x, y] = map(C.x, C.y), r = C.px ? C.px * ui : C.r * k;
    g.beginPath(); g.arc(x, y, Math.max(0.5, r), 0, 2 * Math.PI);
    if (C.fill) { g.fillStyle = C.fill; g.fill(); }
    if (C.color) { g.strokeStyle = C.color; g.lineWidth = (C.width || 1) * ui; g.setLineDash(C.dash ? C.dash.map(d => d * ui) : []); g.stroke(); g.setLineDash([]); }
  }
  for (const E of V.ellipses || []) {
    const [x, y] = map(E.x, E.y); g.beginPath(); g.ellipse(x, y, Math.max(0.5, E.a * k), Math.max(0.5, E.b * k), E.rot || 0, 0, 2 * Math.PI);
    g.strokeStyle = E.color || '#ffd166'; g.lineWidth = (E.width || 1) * ui; g.setLineDash(E.dash ? E.dash.map(d => d * ui) : []); g.stroke(); g.setLineDash([]);
  }
  for (const R of V.rects || []) {
    const [x, y] = map(R.x, R.y); g.strokeStyle = R.color || '#ffd166'; g.lineWidth = (R.width || 1) * ui; g.strokeRect(x - R.w * k / 2, y - R.h * k / 2, R.w * k, R.h * k);
  }
  for (const T of V.texts || []) {
    const [x0, y0] = T.screen ? [T.x * ui, T.y * ui] : map(T.x, T.y);
    const size = (T.size || 12) * ui;
    g.font = `${T.bold ? '600 ' : ''}${size}px "Segoe UI", system-ui, sans-serif`; g.textAlign = T.align || 'left'; g.textBaseline = T.baseline || 'alphabetic';
    const lines = String(T.text).split('\n');
    lines.forEach((line, i) => {
      const y = y0 + i * size * 1.25;
      if (T.halo !== false) { g.lineWidth = 3 * ui; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(line, x0 + (T.dx || 0) * ui, y + (T.dy || 0) * ui); }
      g.fillStyle = T.color || '#ffffff'; g.fillText(line, x0 + (T.dx || 0) * ui, y + (T.dy || 0) * ui);
    });
  }
  g.restore();
}

function fmtRA(deg) { let h = ((deg % 360) + 360) % 360 / 15; const H = Math.floor(h); h = (h - H) * 60; const M = Math.floor(h); const s = (h - M) * 60; return `${H}h${String(M).padStart(2, '0')}m${s.toFixed(1).padStart(4, '0')}s`; }
function fmtDec(deg) { const sg = deg < 0 ? '−' : '+'; let d = Math.abs(deg); const D = Math.floor(d); d = (d - D) * 60; const M = Math.floor(d); const s = (d - M) * 60; return `${sg}${D}°${String(M).padStart(2, '0')}′${s.toFixed(0).padStart(2, '0')}″`; }
