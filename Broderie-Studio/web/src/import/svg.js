// Lecture SVG : le navigateur calcule styles et transformations, nous en tirons des formes en millimètres.
import { analyserImage } from './image.js';
import { hex, rgb } from '../moteur/profils.js';

/** Chemin SVG → lignes aplaties : [{ pts, ferme }]. */
export function aplatir(d, tol = 0.1) {
  const j = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [], out = []; let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '', px = 0, py = 0, prec = '', cur = null; const n = () => +j[i++];
  // Les drapeaux d'arc peuvent être collés (« 0 01.5 ») : on relit alors caractère par caractère.
  const drapeau = () => { const t = j[i]; if (t === '0' || t === '1') { i++; return +t; } if (/^[01]/.test(t)) { j[i] = t.slice(1); return +t[0]; } i++; return +t ? 1 : 0; };
  const va = (a, b) => { cur ||= nouv(); cur.pts.push([a, b]); x = a; y = b; }, nouv = () => { const c = { pts: [[x, y]], ferme: false }; out.push(c); return c; };
  const cub = (a, b, c, e, f, g) => { const l = Math.hypot(a - x, b - y) + Math.hypot(c - a, e - b) + Math.hypot(f - c, g - e), k = Math.max(2, Math.min(120, Math.ceil(Math.sqrt(l / tol) * 0.9))), X = x, Y = y; for (let q = 1; q <= k; q++) { const t = q / k, u = 1 - t; va(u * u * u * X + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * f, u * u * u * Y + 3 * u * u * t * b + 3 * u * t * t * e + t * t * t * g); } };
  while (i < j.length) {
    if (/[a-zA-Z]/.test(j[i])) cmd = j[i++]; else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l'; else if (!cmd || /z/i.test(cmd)) { i++; continue; } const r = cmd === cmd.toLowerCase(), ox = r ? x : 0, oy = r ? y : 0, C = cmd.toUpperCase();
    if (C === 'M') { x = n() + ox; y = n() + oy; sx = x; sy = y; cur = null; } else if (C === 'L') va(n() + ox, n() + oy); else if (C === 'H') va(n() + ox, y); else if (C === 'V') va(x, n() + oy);
    else if (C === 'C') { const a = n() + ox, b = n() + oy, c = n() + ox, e = n() + oy, f = n() + ox, g = n() + oy; cub(a, b, c, e, f, g); px = c; py = e; }
    else if (C === 'S') { const a = /[CS]/.test(prec) ? 2 * x - px : x, b = /[CS]/.test(prec) ? 2 * y - py : y, c = n() + ox, e = n() + oy, f = n() + ox, g = n() + oy; cub(a, b, c, e, f, g); px = c; py = e; }
    else if (C === 'Q' || C === 'T') { let a, b; if (C === 'Q') { a = n() + ox; b = n() + oy; } else { a = /[QT]/.test(prec) ? 2 * x - px : x; b = /[QT]/.test(prec) ? 2 * y - py : y; } const f = n() + ox, g = n() + oy; cub(x + (2 / 3) * (a - x), y + (2 / 3) * (b - y), f + (2 / 3) * (a - f), g + (2 / 3) * (b - g), f, g); px = a; py = b; }
    else if (C === 'A') {
      let rx = Math.abs(n()), ry = Math.abs(n()); const fi = (n() * Math.PI) / 180, gr = drapeau(), ba = drapeau(), X = n() + ox, Y = n() + oy; if (!rx || !ry || (X === x && Y === y)) { va(X, Y); } else {
        const c = Math.cos(fi), s = Math.sin(fi), dx = (x - X) / 2, dy = (y - Y) / 2, u = c * dx + s * dy, v = -s * dx + c * dy, L = (u / rx) ** 2 + (v / ry) ** 2; if (L > 1) { rx *= Math.sqrt(L); ry *= Math.sqrt(L); }
        const k = (gr === ba ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * v * v - ry * ry * u * u) / (rx * rx * v * v + ry * ry * u * u))), cu = (k * rx * v) / ry, cv = (-k * ry * u) / rx, cx = c * cu - s * cv + (x + X) / 2, cy = s * cu + c * cv + (y + Y) / 2, t0 = Math.atan2((v - cv) / ry, (u - cu) / rx); let dt = Math.atan2((-v - cv) / ry, (-u - cu) / rx) - t0; if (ba && dt < 0) dt += 2 * Math.PI; if (!ba && dt > 0) dt -= 2 * Math.PI;
        const m = Math.max(3, Math.min(200, Math.ceil(Math.abs(dt) / Math.acos(Math.max(0.5, 1 - tol / Math.max(rx, ry, tol * 2))) / 1.6))); for (let q = 1; q <= m; q++) { const t = t0 + (dt * q) / m; q === m ? va(X, Y) : va(c * rx * Math.cos(t) - s * ry * Math.sin(t) + cx, s * rx * Math.cos(t) + c * ry * Math.sin(t) + cy); } } }
    else if (C === 'Z') { if (cur) { cur.ferme = true; const p = cur.pts; if (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop(); } x = sx; y = sy; cur = null; } else i++;
    prec = C;
  }
  return out.filter((s) => s.pts.length > 1);
}

const attr = (e, a) => { const v = e[a]?.baseVal?.value; return Number.isFinite(v) ? v : 0; };
function chemin(e) {
  switch (e.localName) {
    case 'path': return e.getAttribute('d') || '';
    case 'rect': { const x = attr(e, 'x'), y = attr(e, 'y'), l = attr(e, 'width'), h = attr(e, 'height'); let rx = e.hasAttribute('rx') ? attr(e, 'rx') : attr(e, 'ry'), ry = e.hasAttribute('ry') ? attr(e, 'ry') : rx; if (l <= 0 || h <= 0) return ''; rx = Math.min(rx, l / 2); ry = Math.min(ry, h / 2); return rx && ry ? `M${x + rx} ${y}H${x + l - rx}A${rx} ${ry} 0 0 1 ${x + l} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + l - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z` : `M${x} ${y}H${x + l}V${y + h}H${x}Z`; }
    case 'circle': case 'ellipse': { const x = attr(e, 'cx'), y = attr(e, 'cy'), a = e.localName === 'circle' ? attr(e, 'r') : attr(e, 'rx'), b = e.localName === 'circle' ? a : attr(e, 'ry'); return a && b ? `M${x - a} ${y}A${a} ${b} 0 1 1 ${x + a} ${y}A${a} ${b} 0 1 1 ${x - a} ${y}Z` : ''; }
    case 'line': return `M${attr(e, 'x1')} ${attr(e, 'y1')}L${attr(e, 'x2')} ${attr(e, 'y2')}`;
    case 'polyline': case 'polygon': { const p = (e.getAttribute('points') || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []; return p.length > 3 ? 'M' + p.join(' ') + (e.localName === 'polygon' ? 'Z' : '') : ''; }
  } return '';
}

export async function lireSVG(texte) {
  const doc = new DOMParser().parseFromString(texte, 'image/svg+xml'), racine = doc.documentElement; if (doc.querySelector('parsererror') || racine.localName !== 'svg') throw new Error('ce fichier SVG est illisible');
  for (const e of [...racine.querySelectorAll('script,foreignObject,iframe,animate,animateTransform,animateMotion,set')]) e.remove(); for (const e of [racine, ...racine.querySelectorAll('*')]) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !/^(#|data:image\/)/i.test(a.value.trim()))) e.removeAttribute(a.name);
  const vb = (racine.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number), mm = (v) => { const m = /^([\d.]+)\s*(mm|cm|in|pt|pc|px)?$/.exec((v || '').trim()); return m ? { v: m[1] * { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 }[m[2] || 'px'], reel: !!m[2] && m[2] !== 'px' } : null; }, W = mm(racine.getAttribute('width')), H = mm(racine.getAttribute('height')), ok = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const boite = ok ? vb : [0, 0, W ? (W.v * 96) / 25.4 : 300, H ? (H.v * 96) / 25.4 : 150], ech = W ? W.v / boite[2] : H ? H.v / boite[3] : 25.4 / 96; const reelle = !!(W?.reel || H?.reel);
  racine.setAttribute('viewBox', boite.join(' ')); racine.setAttribute('width', boite[2]); racine.setAttribute('height', boite[3]); racine.setAttribute('preserveAspectRatio', 'none'); racine.removeAttribute('style');
  const hote = document.createElement('div'); hote.style.cssText = 'position:fixed;left:-99999px;top:0;opacity:0;pointer-events:none;contain:strict;width:10px;height:10px'; const ombre = hote.attachShadow({ mode: 'closed' }); document.body.append(hote); const svg = document.importNode(racine, true); ombre.append(svg); const avis = new Set(), formes = [];
  try {
    for (let t = 0; t < 6; t++) { const us = [...svg.querySelectorAll('use')]; if (!us.length) break; for (const u of us) { const id = (u.getAttribute('href') || u.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').slice(1), c = id && svg.querySelector('#' + CSS.escape(id)), g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); if (!c || c.contains(u)) { u.remove(); continue; } for (const a of [...u.attributes]) if (!/^(x|y|width|height|id|href|xlink:href)$/.test(a.name)) g.setAttribute(a.name, a.value); g.setAttribute('transform', `${u.getAttribute('transform') || ''} translate(${attr(u, 'x')} ${attr(u, 'y')})`); let k = c.cloneNode(true); k.removeAttribute('id'); if (k.localName === 'symbol') { const q = document.createElementNS('http://www.w3.org/2000/svg', 'g'); const v = (k.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number); if (v.length === 4 && u.hasAttribute('width')) q.setAttribute('transform', `scale(${attr(u, 'width') / v[2]} ${(attr(u, 'height') || attr(u, 'width')) / v[3]}) translate(${-v[0]} ${-v[1]})`); q.append(...k.childNodes); k = q; } g.append(k); u.replaceWith(g); } }
    const inv = svg.getScreenCTM().inverse(), textes = [], groupe = (e) => { const g = e.closest('g[id],g'); return e.getAttribute('inkscape:label') || e.id || ''; };
    const peinture = (v, st) => { if (!v || v === 'none' || v === 'transparent') return null; const u = /url\(["']?#([^"')]+)/.exec(v); if (u) { const g = svg.querySelector('#' + CSS.escape(u[1])); let q = g; for (let t = 0; q && !q.querySelector('stop') && t < 5; t++) { const h = (q.getAttribute('href') || q.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').slice(1); q = h ? svg.querySelector('#' + CSS.escape(h)) : null; } const s = q ? [...q.querySelectorAll('stop')].map((x) => getComputedStyle(x).stopColor) : []; if (!s.length) return null; avis.add('Les dégradés deviennent une couleur unie (la moyenne) : un fil n’a qu’une couleur.'); const m = s.map((x) => x.match(/[\d.]+/g).map(Number)); return hex(...[0, 1, 2].map((i) => m.reduce((t, x) => t + x[i], 0) / m.length)); } const m = v.match(/[\d.]+/g)?.map(Number); return m && (m[3] === undefined || m[3] > 0.05) ? hex(m[0], m[1], m[2]) : null; };
    for (const e of svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text,image')) {
      if (e.closest('defs,clipPath,mask,pattern,marker,symbol')) continue; const st = getComputedStyle(e); if (st.display === 'none' || st.visibility !== 'visible' || !e.checkVisibility?.() && e.closest('[display=none]')) continue; let op = 1; for (let p = e; p && p !== svg.parentNode; p = p.parentNode) if (p.nodeType === 1) op *= +getComputedStyle(p).opacity; if (op < 0.05) continue;
      if (e.localName === 'text') { textes.push(e); continue; } if (e.localName === 'image') { avis.add('Une image est incluse dans le SVG : elle n’est pas brodée. Ouvrez-la à part en PNG ou JPEG.'); continue; }
      if (st.clipPath !== 'none' || st.maskImage !== 'none' && st.mask !== 'none' || e.closest('[clip-path],[mask]')) avis.add('Ce SVG utilise des masques, qui sont ignorés : des parties cachées peuvent apparaître. Masquez-les dans la liste des formes.');
      const m = inv.multiply(e.getScreenCTM()), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1, tol = Math.max(1e-4, 0.03 / ech / k), S = aplatir(chemin(e), tol); if (!S.length) continue; const T = (p) => [(m.a * p[0] + m.c * p[1] + m.e) * ech, (m.b * p[0] + m.d * p[1] + m.f) * ech];
      const plein = +st.fillOpacity > 0.05 && e.localName !== 'line' ? peinture(st.fill) : null, tr = +st.strokeOpacity > 0.05 && parseFloat(st.strokeWidth) > 0 ? peinture(st.stroke) : null, nom = groupe(e), ajout = [];
      if (plein) { const geo = S.filter((s) => s.pts.length > 2).map((s) => s.pts.map(T)); if (geo.length) ajout.push({ couleur: plein, nom, genre: 'surface', regle: st.fillRule, geo }); }
      if (tr) { const w = parseFloat(st.strokeWidth) * (st.vectorEffect === 'non-scaling-stroke' ? 1 : k) * ech; for (const f of [true, false]) { const geo = S.filter((s) => s.ferme === f).map((s) => s.pts.map(T)); if (geo.length) ajout.push({ couleur: tr, nom, genre: 'trait', trait: w, ferme: f, geo }); } }
      formes.push(...ajout);
    }
    if (textes.length) { avis.add('Les textes du SVG ont été convertis en formes avec la police installée sur ce PC. Vérifiez leur aspect.'); formes.push(...(await textesEnFormes(svg, textes, boite, ech))); }
  } finally { hote.remove(); }
  return { formes, avis: [...avis], reelle, l: boite[2] * ech, h: boite[3] * ech };
}

/** Les textes seuls sont dessinés en grand puis vectorisés. */
async function textesEnFormes(svg, textes, b, ech) {
  const out = [], k = Math.min(3000 / b[2], 3000 / b[3]);
  for (const t of textes) {
    const st = getComputedStyle(t), c = /rgb/.test(st.fill) ? hex(...st.fill.match(/[\d.]+/g).map(Number)) : '#15161a', copie = svg.cloneNode(false), g = document.createElementNS('http://www.w3.org/2000/svg', 'g'), m = svg.getScreenCTM().inverse().multiply(t.getScreenCTM()), q = t.cloneNode(true);
    q.removeAttribute('transform'); for (const e of [q, ...q.querySelectorAll('*')]) { e.style.fill = '#000'; e.style.stroke = 'none'; } for (const p of ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'word-spacing', 'white-space']) q.style.setProperty(p, st.getPropertyValue(p)); g.setAttribute('transform', `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`); g.append(q); copie.append(g); copie.setAttribute('width', b[2] * k); copie.setAttribute('height', b[3] * k);
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copie)); await img.decode(); const L = Math.round(b[2] * k), H = Math.round(b[3] * k), cv = new OffscreenCanvas(L, H), x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, L, H);
    const R = analyserImage(x.getImageData(0, 0, L, H), { couleurs: 1, fond: 'garder', details: 8, filtre: 0, lissage: 1 }); if (R.formes.length) out.push({ couleur: c, nom: t.textContent.trim().slice(0, 30), genre: 'surface', geo: R.formes.flatMap((f) => f.geo.map((r) => r.map(([X, Y]) => [(X / k + b[0]) * ech, (Y / k + b[1]) * ech]))) });
  }
  return out;
}
export { rgb };
