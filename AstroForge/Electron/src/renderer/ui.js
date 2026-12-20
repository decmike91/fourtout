'use strict';
/* Petits outils d'interface communs */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const base = (p) => String(p).split(/[\\/]/).pop();
const fmt = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(d);

/* ---------- journal, notifications, état ---------- */
function logLine(text, err = false) {
  const j = $('#journal'); if (!j) return;
  const d = el('div', { class: err ? 'err' : '' }, new Date().toLocaleTimeString() + '  ' + text);
  j.append(d);
  while (j.childNodes.length > 400) j.firstChild.remove();
  j.scrollTop = j.scrollHeight;
}
let toastTimer = null;
function toast(msg, ok = false) {
  const t = $('#toast'); t.textContent = msg; t.className = ok ? 'ok' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ok ? 3500 : 7000);
}
function setStatus(s) { $('#etat').textContent = s; }
function setProgress(d, t, label) {
  const b = $('#prog-barre');
  if (t > 0) { b.classList.remove('indet'); b.style.width = Math.min(100, 100 * d / t).toFixed(1) + '%'; $('#prog-txt').textContent = `${label || ''} ${d}/${t}`; }
  else { b.classList.add('indet'); $('#prog-txt').textContent = label || ''; }
}

/* ---------- appels au moteur ---------- */
async function E(cmd, args) { return window.af.engine(cmd, args); }
let busyCount = 0;
/* exécute une tâche longue : barre de progression, bouton Annuler, erreurs dans le journal */
async function job(label, fn, { cancel = false, quiet = false } = {}) {
  busyCount++; document.body.classList.add('occupe');
  setStatus(label); setProgress(0, 0, '');
  if (cancel) $('#b-cancel').hidden = false;
  const t0 = performance.now();
  try {
    const r = await fn();
    if (!quiet) setStatus(`${label} — ${T('Terminé.')} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
    return r;
  } catch (e) {
    const msg = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    if (/annulé/.test(msg)) { setStatus(T('Annulé.')); logLine(T('Annulé.')); }
    else { setStatus(T('Erreur') + ' : ' + msg); logLine(label + ' : ' + msg, true); toast(msg); }
    return undefined;
  } finally {
    busyCount--; if (!busyCount) { document.body.classList.remove('occupe'); $('#b-cancel').hidden = true; const b = $('#prog-barre'); b.classList.remove('indet'); b.style.width = '0'; $('#prog-txt').textContent = ''; }
  }
}

/* ---------- fenêtre modale ---------- */
function modal(title, body, buttons = []) {
  $('#modal-titre').textContent = title;
  const c = $('#modal-corps'); c.innerHTML = ''; c.append(body);
  const p = $('#modal-pied'); p.innerHTML = '';
  for (const b of buttons) p.append(el('button', { class: b.primary ? 'principal' : '', onclick: () => { if (b.click() !== false) closeModal(); } }, b.label));
  p.append(el('button', { onclick: closeModal }, T('Fermer la fenêtre')));
  $('#modal').hidden = false;
}
function closeModal() { $('#modal').hidden = true; }
/* saisie d'un texte (Electron n'a pas window.prompt) */
function askText(title, value = '') {
  return new Promise((resolve) => {
    const inp = el('input', { value, style: 'width:100%' });
    let done = false;
    modal(title, el('div', {}, inp), [{ label: 'OK', primary: true, click: () => { done = true; resolve(inp.value.trim() || null); } }]);
    setTimeout(() => inp.focus(), 50);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; closeModal(); resolve(inp.value.trim() || null); } });
    const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe($('#modal'), { attributes: true });
  });
}

/* tableau triable : cols = [{ key, label, d (décimales) | fn }] */
function table(cols, rows, { rowClass } = {}) {
  const t = el('table', { class: 'tab' });
  let sortKey = null, dir = 1;
  const render = () => {
    t.innerHTML = '';
    t.append(el('tr', {}, cols.map(c => el('th', { onclick: () => { dir = sortKey === c.key ? -dir : 1; sortKey = c.key; render(); } }, c.label + (sortKey === c.key ? (dir > 0 ? ' ▲' : ' ▼') : '')))));
    const rs = rows.slice();
    if (sortKey) rs.sort((a, b) => { const x = a[sortKey], y = b[sortKey]; return (x > y ? 1 : x < y ? -1 : 0) * dir; });
    for (const r of rs) t.append(el('tr', { class: rowClass ? rowClass(r) : '' }, cols.map(c => el('td', { title: c.key === 'path' ? r[c.key] : null }, c.fn ? c.fn(r) : (c.d != null ? fmt(r[c.key], c.d) : (r[c.key] == null ? '' : String(r[c.key])))))));
  };
  render();
  return t;
}

/* ---------- contrôles ---------- */
function field(label, input) { return el('label', { class: 'champ' }, el('span', {}, T(label)), input); }
function dropdown(options, value, onchange) {
  const s = el('select', { onchange: onchange ? () => onchange(s.value) : null });
  for (const o of options) { const [v, l] = Array.isArray(o) ? o : [o, o]; s.append(el('option', { value: v }, T(l))); }
  if (value != null) s.value = value;
  return s;
}
function number(value, { min, max, step = 'any', onchange } = {}) {
  const i = el('input', { type: 'number', value, min, max, step });
  if (onchange) i.addEventListener('change', () => onchange(Number(i.value)));
  return i;
}
function check(label, value, onchange) {
  const i = el('input', { type: 'checkbox' }); i.checked = !!value;
  if (onchange) i.addEventListener('change', () => onchange(i.checked));
  const l = el('label', { class: 'case' }, i, el('span', {}, T(label)));
  l.input = i; return l;
}
/* curseur + champ numérique : spec [clé, libellé, min, max, pas, défaut, décimales] */
function slider(spec, value, oninput) {
  const [key, label, min, max, step, , dec] = spec;
  const r = el('input', { type: 'range', min, max, step, value });
  const n = el('input', { type: 'number', min, max, step, value: Number(value).toFixed(Math.max(0, dec)) });
  const set = (v, from) => { if (from !== r) r.value = v; if (from !== n) n.value = Number(v).toFixed(Math.max(0, dec)); oninput(key, Number(v)); };
  r.addEventListener('input', () => set(r.value, r));
  n.addEventListener('change', () => set(n.value, n));
  const w = el('div', { class: 'curseur' }, el('label', {}, el('span', {}, label)), r, n);
  w.setValue = (v) => { r.value = v; n.value = Number(v).toFixed(Math.max(0, dec)); };
  return w;
}
/* liste de fichiers avec boutons Ajouter / Vider */
function fileList(title, { kind, onchange, folder = false } = {}) {
  const files = [];
  const count = el('span', { class: 'compte' }, '0');
  const list = el('div', { class: 'liste', 'data-vide': '—' });
  const refresh = () => { count.textContent = files.length; list.innerHTML = ''; for (const f of files.slice(0, 300)) list.append(el('div', { title: f }, base(f))); if (files.length > 300) list.append(el('div', {}, `… +${files.length - 300}`)); onchange && onchange(files); };
  const add = async () => { const r = await window.af.open({ multi: true, kind, title: T(title) }); if (r) { for (const f of r) if (!files.includes(f)) files.push(f); refresh(); } };
  const w = el('div', {},
    el('div', { class: 'ligne' }, el('b', {}, T(title)), count, el('span', { class: 'flex' }),
      el('button', { class: 'mini', onclick: add }, T('Ajouter…')), el('button', { class: 'mini', onclick: () => { files.length = 0; refresh(); } }, T('Vider'))),
    list);
  w.files = files; w.set = (arr) => { files.length = 0; files.push(...arr); refresh(); }; w.add = (arr) => { for (const f of arr) if (!files.includes(f)) files.push(f); refresh(); };
  void folder;
  return w;
}
