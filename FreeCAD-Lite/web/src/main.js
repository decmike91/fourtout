// FreeCAD Lite : application principale (interface, ateliers, fichiers).
import './style.css';
import { Vector3 } from 'three';
import { initGeom, meshOf, stlBinary, transform as gTransform, slice as gSlice, volume } from './geom.js';
import { parseMeshFile, writeOBJ, writeGLB, packPart, splitComponents } from './meshio.js';
import { Matrix4, Quaternion, Euler, Vector2, ShapeUtils } from 'three';
import {
  Doc, LABELS, matrixToPlacement, placementMatrix, boolTools, applyThreadSize, SCHEMAS, PRIM_DIMS, ADDITIVE, SUBTRACTIVE, BOOL_NAMES, sketchMatrix, faceSupport,
  newSketchData, getProp, setProp,
} from './model.js';
import { Viewer3D } from './viewer3d.js';
import { SketchEditor, fmt } from './sketcher.js';
import { arcPoints, circlePoints } from './profile.js';
import { icon } from './icons.js';
import { arrangeTargets, align as alignObjs, distribute, sameRotation, thicknessOf, setThickness, AXES } from './arrange.js';
import { exampleFlange, exampleBooleans } from './examples.js';
import { WASM_B64 } from './wasm-inline.js';
import { D, desktopOpen, desktopSave, updateDialog } from './desktop.js';

const VERSION = '1.6.0';
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

const doc = new Doc();
const state = { wb: 'partdesign', sel: null, sels: [], multi: false, gizmo: null, filter: '', history: [], face: null, editing: null, tab: 'tree', panelOpen: true };
let viewer, editor;

// ---------- Messages ----------
let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  if (!msg) { t.classList.remove('show'); return; }
  t.textContent = msg;
  t.classList.toggle('err', !!err);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), err ? 4200 : 2800);
}
function setStatus(html) { $('#status').innerHTML = html; }

// ---------- Boîtes de dialogue ----------
let dialogClose = null;
function openDialog({ title, body, buttons, onClose, wide }) {
  const d = $('#dialog');
  const box = $('#dialogBox');
  box.className = wide ? 'wide' : '';
  box.innerHTML = '';
  box.append(el('h3', {}, title));
  const content = el('div', { class: 'dlg-body' });
  if (body) content.append(body);
  box.append(content);
  const bar = el('div', { class: 'dlg-buttons' });
  for (const b of buttons || []) bar.append(el('button', { class: b.primary ? 'primary' : b.danger ? 'danger' : '', onclick: () => b.action() }, b.label));
  box.append(bar);
  d.hidden = false;
  dialogClose = () => { d.hidden = true; dialogClose = null; onClose?.(); };
  const first = box.querySelector('input:not([type=checkbox]),select');
  if (first && first.type === 'number') setTimeout(() => { first.focus(); first.select?.(); }, 60);
  return dialogClose;
}
function closeDialog() { dialogClose?.(); }

function askNumber(title, value, unit) {
  return new Promise((resolve) => {
    const inp = el('input', { type: 'number', step: 'any', inputmode: 'decimal', value: String(value) });
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeDialog(); resolve(v); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(parseFloat(inp.value)); });
    openDialog({
      title, body: el('label', { class: 'field' }, el('span', {}, unit === '°' ? 'Valeur (°)' : 'Valeur (mm)'), inp),
      buttons: [{ label: 'Annuler', action: () => finish(null) }, { label: 'OK', primary: true, action: () => finish(parseFloat(inp.value.replace(',', '.'))) }],
      onClose: () => { if (!done) { done = true; resolve(null); } },
    });
  });
}

function confirmBox(title, text, okLabel = 'OK') {
  return new Promise((resolve) => {
    let done = false;
    openDialog({
      title, body: el('p', {}, text),
      buttons: [{ label: 'Annuler', action: () => { done = true; closeDialog(); resolve(false); } }, { label: okLabel, primary: true, action: () => { done = true; closeDialog(); resolve(true); } }],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

// ---------- Fichiers ----------
function toB64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
async function saveFile(name, mime, data, path) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  if (D) {
    try {
      const r = await desktopSave(name, bytes, path);
      if (r) toast('Enregistré : ' + r.path);
      return r;
    } catch (e) { toast('Enregistrement impossible : ' + String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); return null; }
  }
  if (window.AndroidBridge && window.AndroidBridge.saveFile) {
    window.AndroidBridge.saveFile(name, mime, toB64(bytes));
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Fichier enregistré : ' + name);
}
window.fcFileSaved = (ok, name) => toast(ok ? 'Fichier enregistré : ' + name : 'Enregistrement annulé', !ok);

const MESH_EXT = /\.(obj|glb|gltf)$/i;

// Ouvre un fichier : document .fcl, ou maillage .obj / .glb / .gltf (nouveau document ou import dans le document courant).
function handleFile(name, buffer, opts = {}) {
  const into = !!opts.into;
  try {
    const u8 = new Uint8Array(buffer);
    const head = new TextDecoder().decode(u8.subarray(0, 4000));
    const isDoc = !MESH_EXT.test(name) && /^\s*\{/.test(head) && /"objects"\s*:/.test(new TextDecoder().decode(u8));
    leaveSketch(false);
    // Le document précédent reste récupérable avec « Annuler ».
    const replaceDoc = (data) => { doc.checkpoint(); const undo = doc.undoStack.slice(); doc.load(data); doc.undoStack = undo; };
    state.filePath = null;
    if (isDoc) {
      replaceDoc(new TextDecoder().decode(u8));
      state.filePath = opts.path || null;
      doc.data.name = name.replace(/\.(fcl|json)$/i, '');
      state.sel = null;
      refresh(true);
      toast('Document ouvert : ' + name);
      return;
    }
    const parts = parseMeshFile(name, buffer);
    const base = name.replace(/\.[^.]+$/, '');
    const gltf = /\.(glb|gltf)$/i.test(name) || (u8[0] === 0x67 && u8[1] === 0x6c);
    if (!into) {
      replaceDoc({ version: 1, name: base, nextId: 1, objects: [], activeBody: null });
    } else doc.checkpoint();
    const ids = [];
    for (const part of parts) {
      const { key, b64 } = packPart(part);
      doc.addBlob(key, b64);
      // glTF est en mètres (comme dans FreeCAD, ×1000 pour des millimètres) ; OBJ est pris tel quel.
      const o = doc.add('Mesh::Import', { blob: key, up: 'Y', scale: gltf ? 1000 : 1, origin: 'file', weld: 0, simplify: 0, color: part.color || undefined }, (part.name || base).replace(/\s+/g, '_').slice(0, 40));
      ids.push(o.id);
    }
    // Beaucoup de pièces : rangement en groupes selon le début du nom (ex. « AR6_… », « quille_… »).
    let groups = 0;
    if (ids.length > 12) {
      const by = new Map();
      for (const id of ids) {
        const k = doc.get(id).name.split(/[_\s.-]/)[0] || 'Pièces';
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(id);
      }
      for (const [k, list] of by) {
        if (list.length < 2) continue;
        doc.add('App::Group', { items: list, open: false }, k);
        groups++;
      }
    }
    setSelection(ids.length === 1 ? [ids[0]] : []);
    setWorkbench('part');
    refresh(true);
    viewer.setView('iso');
    const tris = parts.reduce((n, p) => n + p.idx.length / 3, 0);
    const open = ids.filter((id) => doc.cache.get(id)?.mesh).length;
    let hint = '';
    if (ids.length === 1) {
      const n = splitComponents(parts[0].pos, parts[0].idx, 1000).length;
      if (n > 1) hint = ` · ${n} pièces séparées détectées : touchez « Décomposer » pour les sélectionner une par une`;
    }
    if (groups) hint += ` · rangées en ${groups} groupes`;
    if (open) hint += ' · pour les surfaces ouvertes, réglez « Épaisseur » dans leurs propriétés';
    toast(`${name} : ${parts.length} pièce(s), ${tris.toLocaleString('fr-FR')} triangles` + (open ? ` (${open} ouverte(s))` : '') + hint, false);
  } catch (e) { toast('Impossible d\'ouvrir ce fichier : ' + e.message, true); }
}

function pickFile(accept, opts) {
  const inp = el('input', { type: 'file', accept });
  inp.addEventListener('change', () => {
    const f = inp.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => handleFile(f.name, r.result, opts);
    r.onerror = () => toast('Lecture du fichier impossible', true);
    r.readAsArrayBuffer(f);
  });
  inp.click();
}
async function desktopPick(kind, opts) {
  try { const f = await desktopOpen(kind); if (f) handleFile(f.name, f.buffer, { ...opts, path: f.path }); } catch (e) { toast('Ouverture impossible : ' + e.message, true); }
}
const openFile = () => (D ? desktopPick('open', {}) : pickFile('.fcl,.json,.obj,.glb,.gltf,application/json,model/gltf-binary,model/obj,text/plain,application/octet-stream'));
const importMesh = () => (D ? desktopPick('mesh', { into: true }) : pickFile('.obj,.glb,.gltf,model/gltf-binary,model/obj,application/octet-stream', { into: true }));

// Enregistrer le document (.fcl) : au même endroit sur ordinateur, « sous » pour choisir.
async function saveDocument(as = false) {
  const r = await saveFile(safeName() + '.fcl', 'application/json', doc.serialize(true), as ? null : state.filePath);
  if (D && r) { state.filePath = r.path; const n = r.name.replace(/\.fcl$/i, ''); if (n && n !== doc.data.name) { doc.data.name = n; refresh(); } }
}

window.fcOpenFailed = () => toast('Impossible de lire ce fichier (illisible ou plus de 80 Mo).', true);
// Fichier transmis par Android (« Ouvrir avec » / « Partager »).
let pendingExternal = null;
window.fcOpenExternal = (name, b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (!window.fcReady) { pendingExternal = [name, bytes.buffer]; return; }
  handleFile(name, bytes.buffer);
};

const safeName = () => (doc.data.name || 'Document').replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'Document';

function exportMesh(kind) {
  const shapes = doc.displayShapes();
  if (!shapes.length) { toast('Aucun objet visible à exporter.', true); return; }
  const list = state.sel && shapes.some((s) => s.id === displayIdOf(state.sel)) ? shapes.filter((s) => s.id === displayIdOf(state.sel)) : shapes;
  const meshes = list.map((s) => s.mesh || meshOf(s.shape));
  if (kind === 'stl') { saveFile(safeName() + '.stl', 'model/stl', stlBinary(meshes)); return; }
  // OBJ et glTF : Y vers le haut ; glTF en mètres.
  const k = kind === 'glb' ? 0.001 : 1;
  const parts = meshes.map((me, i) => {
    const n = me.pos.length / me.numProp, pos = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) {
      const x = me.pos[v * me.numProp], y = me.pos[v * me.numProp + 1], z = me.pos[v * me.numProp + 2];
      pos[v * 3] = x * k; pos[v * 3 + 1] = z * k; pos[v * 3 + 2] = -y * k;
    }
    return { name: list[i].name, pos, idx: me.tri, color: doc.get(list[i].id)?.props.color };
  });
  if (kind === 'glb') saveFile(safeName() + '.glb', 'model/gltf-binary', writeGLB(parts));
  else saveFile(safeName() + '.obj', 'text/plain', writeOBJ(parts));
}

// Sauvegarde automatique : IndexedDB (gros maillages), localStorage en secours.
function idb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('IndexedDB indisponible')); return; }
    const r = indexedDB.open('fclite', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbSet(k, v) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function idbGet(k) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }

let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const data = doc.serialize();
    try { await idbSet('autosave', data); try { localStorage.removeItem('fclite.autosave'); } catch (e) { /* */ } return; } catch (e) { /* repli */ }
    try { localStorage.setItem('fclite.autosave', data); } catch (e) { /* stockage plein ou indisponible */ }
  }, 500);
}

// ---------- Sélection ----------
function displayIdOf(id) {
  const b = doc.bodyOf(id);
  if (b) return b.id;
  let cur = id;
  for (let guard = 0; guard < 50; guard++) {
    const parent = doc.objects.find((o) => o.type !== 'Sketcher::Sketch' && o.type !== 'App::Group' && doc.childrenOf(o).includes(cur) && doc.get(cur)?.type !== 'Sketcher::Sketch');
    if (!parent) break;
    cur = parent.id;
  }
  return cur;
}

// Sélection : un objet, ou plusieurs en mode « sélection multiple ».
function setSelection(ids) {
  state.sels = ids.filter((id) => doc.get(id));
  state.sel = state.sels.length ? state.sels[state.sels.length - 1] : null;
}

function viewIds() {
  return state.sels.map((id) => (doc.get(id)?.type === 'Sketcher::Sketch' ? id : displayIdOf(id)));
}

function select(id, { fromView = false } = {}) {
  if (state.multi && id != null) {
    const i = state.sels.indexOf(id);
    setSelection(i >= 0 ? state.sels.filter((x) => x !== id) : [...state.sels, id]);
  } else if (state.multi && fromView) {
    // Appui dans le vide en mode multiple : on garde la sélection.
  } else setSelection(id != null ? [id] : []);
  if (id != null) {
    state.history = state.history.filter((x) => x !== id);
    state.history.push(id);
    if (state.history.length > 6) state.history.shift();
  }
  const o = doc.get(state.sel);
  if (o?.type === 'PartDesign::Body') { doc.data.activeBody = o.id; }
  else if (o && doc.bodyOf(o.id)) doc.data.activeBody = doc.bodyOf(o.id).id;
  viewer?.setSelection(viewIds());
  renderTree();
  renderProps();
  updateStatus();
  updateGizmo();
}

// ---------- Poignée de manipulation ----------
const GIZMO_NAMES = { translate: 'Déplacer', rotate: 'Tourner', scale: 'Étirer' };
function hasPlacement(o) { return o && SCHEMAS[o.type]?.some((f) => f.type === 'placement'); }

function bboxCenter(id) {
  const e = doc.cache.get(id);
  if (e?.shape) { const b = e.shape.boundingBox(); return b.min.map((v, i) => (v + b.max[i]) / 2); }
  const m = e?.mesh;
  if (m) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i += m.numProp) for (let j = 0; j < 3; j++) { const v = m.pos[i + j]; if (v < mn[j]) mn[j] = v; if (v > mx[j]) mx[j] = v; }
    return mn.map((v, j) => (v + mx[j]) / 2);
  }
  return null;
}

// Pièces manipulées par la poignée : la sélection, ou le contenu d'un groupe sélectionné.
function gizmoTargets() {
  const o = doc.get(state.sel);
  let ids = state.sels.length === 1 && o?.type === 'App::Group' ? doc.childrenOf(o) : state.sels;
  return ids.map((id) => doc.get(id)).filter((x) => hasPlacement(x) && !doc.cache.get(x.id)?.error).map((x) => x.id);
}

function updateGizmo() {
  if (!viewer) return;
  const ids = state.gizmo && !state.editing ? gizmoTargets() : [];
  if (!ids.length) { viewer.detachGizmo(); return; }
  const centers = [];
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const e = doc.cache.get(id);
    let b = null;
    if (e?.shape) b = e.shape.boundingBox();
    else if (e?.mesh) { const c = bboxCenter(id); b = { min: c, max: c }; }
    if (!b) continue;
    for (let j = 0; j < 3; j++) { mn[j] = Math.min(mn[j], b.min[j]); mx[j] = Math.max(mx[j], b.max[j]); }
    centers.push(1);
  }
  const first = doc.get(ids[0]);
  const c = centers.length ? mn.map((v, j) => (v + mx[j]) / 2) : (first.props.placement?.pos || [0, 0, 0]);
  const rot = ids.length === 1 ? (first.props.placement?.rot || [0, 0, 0]) : [0, 0, 0];
  const q = new Quaternion().setFromEuler(new Euler(...rot.map((r) => r * Math.PI / 180), 'ZYX'));
  const m = new Matrix4().compose(new Vector3(...c), q, new Vector3(1, 1, 1));
  viewer.attachGizmo({
    displayIds: ids.filter((id) => displayIdOf(id) === id), matrix: m, mode: state.gizmo,
    onCommit: (D) => {
      doc.checkpoint();
      const news = ids.map((id) => matrixToPlacement(D.clone().multiply(placementMatrix(doc.get(id).props.placement))));
      if (news.some((pl) => pl.scale.some((v) => v <= 1e-6))) { doc.undoStack.pop(); toast('Échelle trop petite.', true); refresh(); return; }
      ids.forEach((id, i) => { doc.get(id).props.placement = news[i]; });
      refresh();
    },
  });
}

function setGizmo(mode) {
  state.gizmo = state.gizmo === mode ? null : mode;
  buildToolbar();
  const o = doc.get(state.sel);
  void o;
  if (state.gizmo && !gizmoTargets().length) toast(`${GIZMO_NAMES[state.gizmo]} : touchez une pièce, un groupe, ou sélectionnez-en plusieurs.`);
  else if (state.gizmo) toast(state.gizmo === 'scale' ? 'Tirez une poignée pour étirer selon un axe, ou le centre pour agrandir.' : `${GIZMO_NAMES[state.gizmo]} : tirez les poignées colorées.`);
  updateGizmo();
}

function toggleMulti() {
  state.multi = !state.multi;
  if (!state.multi && state.sels.length > 1) setSelection([state.sel]);
  buildToolbar();
  viewer.setSelection(viewIds()); renderTree(); renderProps(); updateGizmo();
  toast(state.multi ? 'Sélection multiple : touchez les pièces une à une, puis Union, Soustraire…' : 'Sélection simple');
}

function selectedShapes() {
  return state.sels.map((id) => displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.get(id)?.type !== 'Sketcher::Sketch');
}

function decomposeSelected() {
  const ids = selectedShapes();
  if (!ids.length) { toast('Sélectionnez la pièce à décomposer.', true); return; }
  doc.checkpoint();
  let made = [];
  try { for (const id of ids) made = made.concat(doc.decompose(id)); } catch (e) { doc.undoStack.pop(); toast(e.message, true); return; }
  if (!made.length) { doc.undoStack.pop(); toast('Cette pièce est d\'un seul tenant : rien à séparer.', true); return; }
  setSelection([]);
  refresh();
  setTab('tree');
  toast(`${made.length} pièces séparées : touchez-les pour les sélectionner.`);
}

function duplicateSelected() {
  const ids = state.sels.length ? state.sels : [];
  if (!ids.length) { toast('Sélectionnez une primitive ou un maillage à dupliquer.', true); return; }
  doc.checkpoint();
  const made = [];
  try {
    for (const id of ids) {
      const c = doc.duplicate(id);
      // Décalage visible de la copie.
      const e = doc.cache.get(id);
      let dx = 10;
      if (e?.shape) { const b = e.shape.boundingBox(); dx = Math.max(1, (b.max[0] - b.min[0]) * 1.1); }
      if (c.props.placement) c.props.placement.pos = [c.props.placement.pos[0] + dx, c.props.placement.pos[1], c.props.placement.pos[2]];
      made.push(c.id);
    }
  } catch (e) { doc.undoStack.pop(); toast(e.message, true); return; }
  setSelection(made);
  refresh();
  toast('Copie créée à côté de l\'original.');
}

function updateStatus() {
  if (state.editing) return;
  const o = doc.get(state.sel);
  if (!o) { setStatus(`<b>${esc(doc.data.name)}</b> · ${doc.objects.length} objet(s)`); return; }
  if (state.sels.length > 1) { setStatus(`<b>${state.sels.length} objets sélectionnés</b> · ${state.sels.map((id) => esc(doc.get(id)?.name)).join(', ')}`); return; }
  const e = doc.cache.get(o.id);
  let s = `<b>${esc(o.name)}</b> · ${LABELS[o.type] || o.type}`;
  if (e?.error) s += ` · <span class="bad">${esc(e.error)}</span>`;
  else if (e?.shape) s += ` · volume ${fmt(volume(e.shape), 1)} mm³`;
  else if (e?.profile) s += ` · forme 2D, ${fmt(e.area, 1)} mm²`;
  else if (e?.mesh) s += ` · maillage ouvert, ${(e.triangles || 0).toLocaleString('fr-FR')} triangles`;
  setStatus(s);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Recalcul et affichage ----------
function refresh(fit = false) {
  try { doc.recompute(); } catch (e) { toast('Erreur de recalcul : ' + e.message, true); }
  // state.sel peut avoir été modifié directement : il prime alors sur la sélection multiple.
  setSelection(state.sel == null ? [] : state.sels.includes(state.sel) ? state.sels : [state.sel]);
  updateViewer(fit);
  renderTree();
  renderProps();
  updateStatus();
  updateUndo();
  autosave();
}

// Contours et face remplie d'une forme 2D, en coordonnées 3D.
function profileDisplay({ loops, matrix }) {
  const segs = [], fill = [];
  const v = new Vector3();
  const W = (x, y) => { v.set(x, y, 0).applyMatrix4(matrix); return [v.x, v.y, v.z]; };
  for (const l of loops) for (let i = 0; i < l.length; i++) { segs.push(...W(...l[i]), ...W(...l[(i + 1) % l.length])); }
  const area = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const inside = (pt, l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const [xi, yi] = l[i], [xj, yj] = l[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const outers = loops.filter((l) => area(l) > 0).map((l) => ({ l, holes: [], a: area(l) }));
  for (const h of loops.filter((l) => area(l) <= 0)) {
    const host = outers.filter((o) => inside(h[0], o.l)).sort((x, y) => x.a - y.a)[0];
    if (host) host.holes.push(h);
  }
  for (const o of outers) {
    const contour = o.l.map(([x, y]) => new Vector2(x, y));
    const holes = o.holes.map((h) => h.map(([x, y]) => new Vector2(x, y)));
    const all = [...o.l, ...o.holes.flat()];
    for (const t of ShapeUtils.triangulateShape(contour, holes)) for (const k of t) fill.push(...W(...all[k]));
  }
  return { segs: new Float32Array(segs), constr: new Float32Array(0), fill: new Float32Array(fill) };
}

function sketchSegments(o) {
  const m = doc.bodyMatrix(o.id).multiply(sketchMatrix(o.props.support));
  const segs = [], cons = [];
  const v = new Vector3();
  const pm = new Map(o.props.points.map((p) => [p.id, p]));
  const push = (arr, pts, closed) => {
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      v.set(a[0], a[1], 0).applyMatrix4(m); arr.push(v.x, v.y, v.z);
      v.set(b[0], b[1], 0).applyMatrix4(m); arr.push(v.x, v.y, v.z);
    }
  };
  for (const g of o.props.geo) {
    const arr = g.construction ? cons : segs;
    try {
      if (g.type === 'line') { const a = pm.get(g.p1), b = pm.get(g.p2); push(arr, [[a.x, a.y], [b.x, b.y]], false); }
      else if (g.type === 'circle') push(arr, circlePoints(o.props, g, 64), true);
      else if (g.type === 'arc') push(arr, arcPoints(o.props, g), false);
    } catch (e) { /* géométrie incomplète */ }
  }
  return { segs: new Float32Array(segs), constr: new Float32Array(cons) };
}

function updateViewer(fit) {
  if (!viewer) return;
  const shapes = [];
  for (const s of doc.displayShapes()) {
    try {
      const color = doc.get(s.id)?.props.color;
      let sig;
      if (s.shape) { const b = s.shape.boundingBox(); sig = `s${s.shape.numTri()}|${s.shape.volume().toPrecision(12)}|${b.min.join()}|${b.max.join()}`; }
      else { const P = s.mesh.pos; let h = 0; for (let i = 0; i < P.length; i += 7) h = (h * 31 + P[i] * 1000) % 1e12; sig = `m${P.length}|${s.mesh.tri.length}|${h}`; }
      shapes.push({ id: s.id, sig: sig + '|' + color, open: !!s.mesh, color, mesh: s.mesh, getMesh: () => meshOf(s.shape) });
    } catch (e) { console.warn(e); }
  }
  const sketches = doc.objects.filter((o) => o.type === 'Sketcher::Sketch' && o.visible).map((o) => ({ id: o.id, ...sketchSegments(o) }));
  for (const o of doc.objects) {
    const e = doc.cache.get(o.id);
    if (o.type === 'Part::Boolean' && e?.profile && o.visible && !doc.consumed(o.id)) sketches.push({ id: o.id, ...profileDisplay(e.profile) });
  }
  viewer.setContent(shapes, sketches);
  viewer.setSelection(viewIds());
  if (fit) viewer.fit();
  updateGizmo();
}

function updateTitle() {
  document.title = `${doc.data.name || 'Sans nom'}${state.filePath ? ' — ' + state.filePath : ''} — FreeCAD Lite`;
}

function updateUndo() {
  updateTitle();
  $('#btnUndo').disabled = !doc.undoStack.length;
  $('#btnRedo').disabled = !doc.redoStack.length;
}

// ---------- Arborescence ----------
const TYPE_ICON = {
  'Part::Box': 'box', 'Part::Cylinder': 'cylinder', 'Part::Sphere': 'sphere', 'Part::Cone': 'cone', 'Part::Torus': 'torus',
  'Part::Extrusion': 'extrude', 'Part::Revolution': 'revolve', 'Part::Mirror': 'mirror', 'Sketcher::Sketch': 'sketch',
  'PartDesign::Body': 'body', 'PartDesign::Pad': 'pad', 'PartDesign::Pocket': 'pocket', 'PartDesign::Revolution': 'pdrevolution',
  'PartDesign::Groove': 'groove', 'PartDesign::Additive': 'addprim', 'PartDesign::Subtractive': 'subprim',
  'Part::Tenon': 'tenon', 'Part::Mortise': 'mortise', 'Part::Thread': 'thread',
  'PartDesign::Mirrored': 'mirrored', 'PartDesign::LinearPattern': 'linpat', 'PartDesign::PolarPattern': 'polpat', 'Mesh::Import': 'meshimp',
};
const typeIcon = (o) => (o.type === 'App::Group' ? 'folder' : o.type === 'Part::Boolean' ? ({ fuse: 'union', cut: 'cut', common: 'common', xor: 'xor' }[o.props.op]) : TYPE_ICON[o.type]);

function renderTree() {
  const host = $('#tree');
  host.innerHTML = '';
  host.append(el('div', { class: 'tree-doc' }, el('span', { class: 'ico', html: icon('folder') }), doc.data.name || 'Sans nom'));
  // Recherche par nom quand le document est grand.
  if (doc.objects.length > 15 || state.filter) {
    const q = el('input', { type: 'search', class: 'tree-search', placeholder: `Rechercher parmi ${doc.objects.length} objets…`, value: state.filter });
    q.addEventListener('input', () => { state.filter = q.value; renderTree(); const n = $('#tree .tree-search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
    host.append(q);
  }
  // Ouvre les groupes qui contiennent la sélection.
  for (const id of state.sels) { const g = doc.groupOf(id); if (g) g.props.open = true; }
  const seen = new Set();
  const row = (o, depth, flat = false) => {
    if (!o || seen.has(o.id)) return;
    seen.add(o.id);
    let e = doc.cache.get(o.id);
    if (o.id === state.editing && editor?.info) e = { ...e, dof: editor.info.dof, error: editor.info.ok === false ? 'Conflit' : null };
    const body = doc.bodyOf(o.id);
    const isTip = body && body.props.tip === o.id;
    const cls = ['tree-row'];
    if (state.sels.includes(o.id)) cls.push('sel');
    if (e?.inactive) cls.push('inactive');
    if (o.type === 'PartDesign::Body' && doc.data.activeBody === o.id) cls.push('active');
    const isGroup = o.type === 'App::Group';
    const vis = isGroup ? o.props.items.some((id) => doc.get(id)?.visible) : o.visible;
    const eyeBtn = el('button', {
      class: 'eye' + (vis ? '' : ' off'), title: 'Afficher / masquer', html: icon(vis ? 'eye' : 'eyeoff'),
      onclick: (ev) => {
        ev.stopPropagation(); doc.checkpoint();
        if (isGroup) for (const id of o.props.items) { const x = doc.get(id); if (x) x.visible = !vis; }
        else o.visible = !o.visible;
        refresh();
      },
    });
    const chevron = isGroup ? el('button', { class: 'chev' + (o.props.open ? ' open' : ''), title: 'Déplier / replier', onclick: (ev) => { ev.stopPropagation(); o.props.open = !o.props.open; renderTree(); } }, '▸') : null;
    const r = el('div', { class: cls.join(' '), style: `padding-left:${(isGroup ? 0 : 8) + depth * 16}px`, onclick: () => select(o.id), ondblclick: () => editObject(o.id) },
      chevron,
      el('span', { class: 'ico', html: icon(typeIcon(o)) }),
      el('span', { class: 'name' }, o.name),
      isGroup ? el('span', { class: 'tag' }, String(doc.childrenOf(o).length)) : null,
      isTip ? el('span', { class: 'tag tip', title: 'Fonction résultante' }, 'résultat') : null,
      e?.error ? el('span', { class: 'tag err', title: e.error, html: icon('warn') }) : null,
      e?.mesh ? el('span', { class: 'tag', title: e.warning }, 'ouvert') : null,
      o.type === 'Sketcher::Sketch' && e && !e.error ? el('span', { class: 'tag ' + (e.dof === 0 ? 'ok' : '') }, e.dof === 0 ? '✓' : `${e.dof} ddl`) : null,
      eyeBtn,
    );
    host.append(r);
    if (flat) return;
    if (isGroup && !o.props.open) { for (const c of o.props.items) markSeen(c); return; }
    for (const c of doc.childrenOf(o)) row(doc.get(c), depth + 1);
  };
  const markSeen = (id) => { if (seen.has(id)) return; seen.add(id); const x = doc.get(id); if (x) for (const c of doc.childrenOf(x)) markSeen(c); };
  if (state.filter.trim()) {
    const f = state.filter.trim().toLowerCase();
    const hits = doc.objects.filter((o) => o.name.toLowerCase().includes(f));
    for (const o of hits) row(o, 0, true);
    if (!hits.length) host.append(el('p', { class: 'hint' }, 'Aucun objet ne correspond.'));
    return;
  }
  for (const o of doc.roots()) row(o, 0);
  for (const o of doc.objects) row(o, 0);
  if (!doc.objects.length) host.append(el('p', { class: 'hint' }, 'Document vide. Choisissez un atelier puis un outil dans la barre du haut, ou ouvrez un exemple depuis le menu ☰.'));
}

// ---------- Formulaires de propriétés ----------
function shapeCandidates(self) {
  const dependsOn = (o, target, depth = 0) => {
    if (!o || depth > 60) return false;
    if (o.id === target) return true;
    return doc.deps(o).some((d) => dependsOn(doc.get(d), target, depth + 1));
  };
  const sk = self.type === 'Part::Boolean';
  return doc.objects.filter((o) => o.id !== self.id && !['App::Group'].includes(o.type) && (o.type === 'Sketcher::Sketch' ? sk : !doc.bodyOf(o.id)) && !dependsOn(o, self.id));
}

function sketchCandidates(self) {
  const body = doc.bodyOf(self.id);
  const list = doc.objects.filter((o) => o.type === 'Sketcher::Sketch' && (body ? body.props.features.includes(o.id) : !doc.bodyOf(o.id) || true));
  if (!body) list.push(...doc.objects.filter((o) => o.type === 'Part::Boolean' && o.id !== self.id && doc.cache.get(o.id)?.profile));
  return list;
}

function featureCandidates(self) {
  const body = doc.bodyOf(self.id);
  if (!body) return [];
  const idx = body.props.features.indexOf(self.id);
  return body.props.features.slice(0, idx < 0 ? undefined : idx).map((id) => doc.get(id)).filter((o) => o && (ADDITIVE.has(o.type) || SUBTRACTIVE.has(o.type)));
}

function buildForm(o, onChange) {
  const form = el('div', { class: 'form' });
  const fields = SCHEMAS[o.type] || [];
  const apply = (k, v) => {
    setProp(o, k, v);
    if (o.type === 'Part::Thread') {
      if (k === 'size') applyThreadSize(o);
      const names = { screw: 'Vis', rod: 'Tige_filetée', nut: 'Écrou', tap: 'Taraudage' };
      if (k === 'kind' && /^(Vis|Tige_filetée|Écrou|Taraudage)\d*$/.test(o.name)) { o.name = ''; o.name = doc.uniqueName(names[v] || 'Filetage'); }
      if (k === 'diameter' || k === 'pitch') o.props.size = 'custom';
    }
    onChange(k);
  };
  for (const f of fields) {
    let label = f.label;
    if ((o.type === 'PartDesign::Additive' || o.type === 'PartDesign::Subtractive') && ['a', 'b', 'c'].includes(f.k)) {
      const dims = PRIM_DIMS[o.props.shape] || [];
      label = dims[['a', 'b', 'c'].indexOf(f.k)];
      if (!label) continue;
    }
    if (o.type === 'PartDesign::Pad' && f.k === 'length2' && o.props.mode !== 'two') continue;
    if (o.type === 'Part::Thread') {
      const k = o.props.kind;
      if (f.k === 'head' && k !== 'screw') continue;
      if (f.k === 'target' && k !== 'tap') continue;
      if (f.k === 'length' && k === 'nut') continue;
      if (f.k === 'clearance' && k !== 'nut' && k !== 'tap') continue;
    }
    if (o.type === 'Part::Tenon' && f.k === 'length' && o.props.through) continue;
    if (o.type === 'PartDesign::Pocket' && f.k === 'length' && o.props.mode === 'through') continue;
    const val = getProp(o, f.k);
    if (f.type === 'num' || f.type === 'int') {
      const inp = el('input', { type: 'number', step: f.type === 'int' ? '1' : 'any', inputmode: 'decimal', value: val ?? '' });
      inp.addEventListener('change', () => {
        let v = parseFloat(String(inp.value).replace(',', '.'));
        if (Number.isNaN(v)) { inp.value = val; return; }
        if (f.type === 'int') v = Math.round(v);
        if (f.min !== undefined && v < f.min) v = f.min;
        inp.value = v;
        apply(f.k, v);
      });
      form.append(el('label', { class: 'field' }, el('span', {}, label), el('div', { class: 'inp' }, inp, f.unit ? el('em', {}, f.unit) : null)));
    } else if (f.type === 'bool') {
      const inp = el('input', { type: 'checkbox' });
      inp.checked = !!val;
      inp.addEventListener('change', () => apply(f.k, inp.checked));
      form.append(el('label', { class: 'field check' }, inp, el('span', {}, label)));
    } else if (f.type === 'select' || f.type === 'sketch' || f.type === 'shape' || f.type === 'feature') {
      let opts;
      if (f.type === 'select') opts = f.options.filter((x) => !(o.type === 'Sketcher::Sketch' && x[0] === 'face' && o.props.support?.mode !== 'face'));
      else {
        const list = f.type === 'sketch' ? sketchCandidates(o) : f.type === 'shape' ? shapeCandidates(o) : featureCandidates(o);
        opts = [['', '— choisir —'], ...list.map((x) => [String(x.id), x.name])];
      }
      const s = el('select', {}, opts.map(([v, t]) => el('option', { value: v }, t)));
      s.value = val == null ? '' : String(val);
      s.addEventListener('change', () => {
        let v = s.value;
        if (f.type !== 'select') v = v === '' ? null : Number(v);
        apply(f.k, v);
      });
      form.append(el('label', { class: 'field' }, el('span', {}, label), s));
    } else if (f.type === 'shapelist') {
      const cur = new Set(boolTools(o.props));
      const box = el('div', { class: 'checklist' });
      for (const c of shapeCandidates(o).filter((x) => x.id !== o.props.base)) {
        const cb = el('input', { type: 'checkbox' });
        cb.checked = cur.has(c.id);
        cb.addEventListener('change', () => {
          const list = boolTools(o.props).filter((x) => x !== c.id);
          if (cb.checked) list.push(c.id);
          delete o.props.tool;
          apply('tools', list);
        });
        box.append(el('label', { class: 'field check' }, cb, el('span', {}, c.name)));
      }
      form.append(el('div', { class: 'field' }, el('span', {}, label), box));
    } else if (f.type === 'placement') {
      const pl = o.props.placement || { pos: [0, 0, 0], rot: [0, 0, 0] };
      if (!pl.scale) pl.scale = [1, 1, 1];
      const grid = el('div', { class: 'placement' });
      const mk = (lab, arr, i, unit) => {
        const inp = el('input', { type: 'number', step: 'any', inputmode: 'decimal', value: arr[i] });
        inp.addEventListener('change', () => {
          const v = parseFloat(String(inp.value).replace(',', '.'));
          if (Number.isNaN(v)) { inp.value = arr[i]; return; }
          const npl = JSON.parse(JSON.stringify(o.props.placement || pl));
          if (!npl.scale) npl.scale = [1, 1, 1];
          if (unit === '×' && v <= 0) { inp.value = arr[i]; return; }
          (unit === '°' ? npl.rot : unit === '×' ? npl.scale : npl.pos)[i] = v;
          apply('placement', npl);
        });
        return el('label', { class: 'mini' }, el('span', {}, lab), inp);
      };
      ['X', 'Y', 'Z'].forEach((a, i) => grid.append(mk('Pos. ' + a, pl.pos, i, 'mm')));
      ['X', 'Y', 'Z'].forEach((a, i) => grid.append(mk('Rot. ' + a + ' (°)', pl.rot, i, '°')));
      ['X', 'Y', 'Z'].forEach((a, i) => grid.append(mk('Étir. ' + a + ' (×)', pl.scale, i, '×')));
      form.append(el('div', { class: 'field' }, el('span', {}, 'Placement'), grid));
    }
  }
  return form;
}

function renderProps() {
  const host = $('#props');
  host.innerHTML = '';
  if (state.editing) { renderSketchInfo(host); return; }
  if (state.sels.length > 1) { renderMultiProps(host); return; }
  if (doc.get(state.sel)?.type === 'App::Group') { renderGroupProps(host, doc.get(state.sel)); return; }
  const o = doc.get(state.sel);
  if (!o) { host.append(el('p', { class: 'hint' }, 'Touchez un objet dans la vue 3D ou dans l\'arborescence pour voir et modifier ses propriétés.')); return; }
  const e = doc.cache.get(o.id);
  const name = el('input', { class: 'rename', value: o.name });
  name.addEventListener('change', () => { const v = name.value.trim(); if (v) { doc.checkpoint(); o.name = v; refresh(); } });
  host.append(el('div', { class: 'props-head' }, el('span', { class: 'ico big', html: icon(typeIcon(o)) }), el('div', {}, name, el('small', {}, LABELS[o.type] || o.type))));
  if (e?.error) host.append(el('div', { class: 'error' }, e.error));
  else if (e?.inactive) host.append(el('div', { class: 'note' }, 'Fonction située après la fonction résultante : non calculée.'));
  else if (e?.warning) host.append(el('div', { class: 'note' }, e.warning));
  if (o.type === 'Part::Tenon' && e?.dims) host.append(el('div', { class: 'note' }, `Tenon ${fmt(e.dims.width)} × ${fmt(e.dims.thickness)} mm, longueur ${fmt(e.dims.length)} mm · section de la pièce ${fmt(e.dims.section[0])} × ${fmt(e.dims.section[1])} mm · profondeur disponible ${fmt(e.dims.depth)} mm. Ces réglages s'appliquent aussi à la mortaise associée.`));
  if (o.type === 'Part::Mortise') host.append(el('div', { class: 'note' }, 'Mortaise calculée à partir de son tenon : modifiez les cotes sur l\'objet Tenon.'));
  if (o.type === 'Part::Thread' && e?.info) host.append(el('div', { class: 'note' }, `Diamètre du fond de filet ${fmt(e.info.minor)} mm · clé de ${fmt(e.info.s)} mm${o.props.kind === 'tap' && o.props.target == null ? ' · outil seul : choisissez la pièce à tarauder, ou utilisez Soustraire' : ''}.`));
  if (e?.note) host.append(el('div', { class: 'note' }, e.note + '. Réglez cette épaisseur ci-dessous.'));
  if (e?.profile) host.append(el('div', { class: 'note' }, `Forme 2D de ${fmt(e.area, 1)} mm² : utilisez Extrusion ou Révolution (atelier Part ou Sketcher) pour en faire un volume.`));
  if (o.type === 'Mesh::Import' && e && !e.error) host.append(el('div', { class: 'note' }, `${(e.triangles || 0).toLocaleString('fr-FR')} triangles dans le fichier` + (e.shape ? ` · solide fermé, ${e.shape.numTri().toLocaleString('fr-FR')} triangles après traitement` : '')));
  let first = true;
  host.append(buildForm(o, (k) => {
    if (first) { /* point de reprise pour annuler */ }
    first = false;
    if (['shape', 'mode', 'support.mode', 'kind', 'size', 'diameter', 'pitch', 'through'].includes(k)) renderProps();
    refresh();
  }));
  // Le point de reprise est pris au premier focus d'un champ.
  host.querySelectorAll('input,select').forEach((i) => i.addEventListener('focus', () => { if (!host._cp) { doc.checkpoint(); host._cp = true; updateUndo(); } }, { once: true }));
  if (o.type !== 'Sketcher::Sketch' && !doc.bodyOf(o.id)) {
    const col = el('input', { type: 'color', value: o.props.color || '#cccccc' });
    col.addEventListener('change', () => { doc.checkpoint(); o.props.color = col.value; refresh(); });
    host.append(el('div', { class: 'form' }, el('label', { class: 'field colorline' }, el('span', {}, 'Couleur'), col)));
  }
  const acts = el('div', { class: 'actions' });
  if (o.type === 'Sketcher::Sketch') acts.append(btn('editsketch', 'Éditer l\'esquisse', () => openSketch(o.id), 'primary'));
  else if (SCHEMAS[o.type]?.length) acts.append(btn('editsketch', 'Modifier…', () => editObject(o.id)));
  const body = doc.bodyOf(o.id);
  if (body && o.type !== 'Sketcher::Sketch' && body.props.tip !== o.id) acts.append(btn('tip', 'Fonction résultante', () => { doc.checkpoint(); body.props.tip = o.id; refresh(); }));
  if (o.type === 'PartDesign::Body' && doc.data.activeBody !== o.id) acts.append(btn('body', 'Activer', () => { doc.data.activeBody = o.id; renderTree(); renderProps(); }));
  if (hasPlacement(o) || doc.bodyOf(o.id)) { acts.append(btn('align', 'Aligner…', alignDialog)); acts.append(btn('thickness', 'Épaisseur…', thicknessDialog)); }
  acts.append(btn(o.visible ? 'eyeoff' : 'eye', o.visible ? 'Masquer' : 'Afficher', () => { doc.checkpoint(); o.visible = !o.visible; refresh(); }));
  acts.append(btn('trash', 'Supprimer', () => deleteObject(o.id), 'danger'));
  host.append(acts);
}

function renderGroupProps(host, g) {
  const items = doc.childrenOf(g);
  const name = el('input', { class: 'rename', value: g.name });
  name.addEventListener('change', () => { const v = name.value.trim(); if (v) { doc.checkpoint(); g.name = v; refresh(); } });
  host.append(el('div', { class: 'props-head' }, el('span', { class: 'ico big', html: icon('folder') }), el('div', {}, name, el('small', {}, `Groupe de ${items.length} pièce(s)`))));
  host.append(el('p', { class: 'hint' }, 'Avec Déplacer, Tourner ou Étirer, la poignée agit sur tout le groupe.'));
  const col = el('input', { type: 'color', value: doc.get(items[0])?.props.color || '#cccccc' });
  col.addEventListener('change', () => { doc.checkpoint(); for (const id of items) doc.get(id).props.color = col.value; refresh(); });
  host.append(el('div', { class: 'form' }, el('label', { class: 'field colorline' }, el('span', {}, 'Couleur de tout le groupe'), col)));
  const acts = el('div', { class: 'actions' });
  acts.append(btn('multi', 'Sélectionner les pièces', () => {
    state.multi = true; setSelection(items); buildToolbar();
    viewer.setSelection(viewIds()); renderTree(); renderProps(); updateStatus(); updateGizmo();
    toast(`${items.length} pièces sélectionnées : Fusionner, Soustraire… dans Propriétés.`);
  }, 'primary'));
  acts.append(btn('align', 'Aligner…', alignDialog));
  acts.append(btn('thickness', 'Épaisseur…', thicknessDialog));
  acts.append(btn('union', 'Fusionner le groupe', () => { setSelection(items); partBoolean('fuse'); }));
  acts.append(btn('trash', 'Dégrouper', () => { doc.checkpoint(); doc.remove(g.id); setSelection([]); refresh(); toast('Groupe supprimé, les pièces sont conservées.'); }, 'danger'));
  host.append(acts);
}

function renderMultiProps(host) {
  host.append(el('div', { class: 'props-head' }, el('span', { class: 'ico big', html: icon('union') }), el('div', {}, el('b', {}, `${state.sels.length} objets sélectionnés`), el('small', {}, 'Le premier touché sert de base pour Soustraire.'))));
  const list = el('div', { class: 'cons-list' });
  state.sels.forEach((id, i) => {
    const o = doc.get(id);
    list.append(el('div', { class: 'cons-row' }, el('span', {}, `${i === 0 ? 'Base : ' : ''}${o?.name}`), el('button', { class: 'val', onclick: () => select(id) }, 'retirer')));
  });
  host.append(list);
  const col = el('input', { type: 'color', value: doc.get(state.sels[0])?.props.color || '#cccccc' });
  col.addEventListener('change', () => { doc.checkpoint(); for (const id of selectedShapes()) doc.get(id).props.color = col.value; refresh(); });
  host.append(el('div', { class: 'form' }, el('label', { class: 'field colorline' }, el('span', {}, 'Couleur de toutes'), col)));
  const acts = el('div', { class: 'actions' });
  acts.append(btn('union', 'Fusionner', () => partBoolean('fuse'), 'primary'));
  acts.append(btn('cut', 'Soustraire', () => partBoolean('cut')));
  acts.append(btn('common', 'Intersection', () => partBoolean('common')));
  acts.append(btn('xor', 'Différence sym.', () => partBoolean('xor')));
  acts.append(btn('align', 'Aligner…', alignDialog));
  acts.append(btn('thickness', 'Épaisseur…', thicknessDialog));
  if (state.sels.length === 2) acts.append(btn('tenon', 'Tenon-mortaise', tenonMortiseTool));
  acts.append(btn('eyeoff', 'Masquer', () => { doc.checkpoint(); for (const id of state.sels) doc.get(id).visible = false; setSelection([]); refresh(); }));
  acts.append(btn('trash', 'Supprimer', async () => {
    if (!(await confirmBox('Supprimer', `Supprimer ${state.sels.length} objets ?`, 'Supprimer'))) return;
    doc.checkpoint(); for (const id of [...state.sels]) doc.remove(id); setSelection([]); refresh();
  }, 'danger'));
  host.append(acts);
}

function renderSketchInfo(host) {
  const o = doc.get(state.editing);
  if (!o) return;
  const info = editor.info || {};
  host.append(el('div', { class: 'props-head' }, el('span', { class: 'ico big', html: icon('sketch') }), el('div', {}, el('b', {}, o.name), el('small', {}, `Plan ${o.props.support?.mode === 'face' ? 'face' : o.props.support?.mode || 'XY'}${o.props.support?.offset ? ' décalé de ' + fmt(o.props.support.offset) + ' mm' : ''}`))));
  host.append(el('div', { class: info.ok === false ? 'error' : info.dof === 0 ? 'okbox' : 'note' },
    info.ok === false ? 'Contraintes en conflit' : info.dof === 0 ? 'Esquisse entièrement contrainte' : `Degrés de liberté restants : ${info.dof}`));
  const list = el('div', { class: 'cons-list' });
  const names = { coincident: 'Coïncidence', pointOnObject: 'Point sur objet', horizontal: 'Horizontale', vertical: 'Verticale', parallel: 'Parallélisme', perpendicular: 'Perpendicularité', tangent: 'Tangence', equal: 'Égalité', symmetric: 'Symétrie', lock: 'Blocage', distance: 'Distance', distanceX: 'Distance X', distanceY: 'Distance Y', radius: 'Rayon', diameter: 'Diamètre', angle: 'Angle', midpoint: 'Milieu' };
  o.props.constraints.forEach((c, i) => {
    const sel = editor.sel.has('c:' + c.id);
    list.append(el('div', { class: 'cons-row' + (sel ? ' sel' : ''), onclick: () => { const k = 'c:' + c.id; editor.sel.has(k) ? editor.sel.delete(k) : editor.sel.add(k); editor.render(); renderProps(); } },
      el('span', {}, `${i + 1}. ${names[c.type] || c.type}`),
      c.value !== undefined && c.type !== 'lock' ? el('button', { class: 'val', onclick: (ev) => { ev.stopPropagation(); editor.editDimension(c); } }, fmt(Math.abs(c.value)) + (c.type === 'angle' ? ' °' : ' mm')) : null,
    ));
  });
  if (!o.props.constraints.length) list.append(el('p', { class: 'hint' }, 'Aucune contrainte. Sélectionnez des éléments puis un outil de contrainte.'));
  host.append(el('h4', {}, `Contraintes (${o.props.constraints.length})`), list);
  host.append(el('p', { class: 'hint' }, 'Astuce : un doigt pour dessiner ou sélectionner, deux doigts pour zoomer et déplacer. En mode Sélection, faites glisser un point pour le déplacer ; touchez deux fois une cote pour la modifier.'));
}

function btn(ic, label, action, cls = '') {
  return el('button', { class: 'act ' + cls, onclick: action }, el('span', { class: 'ico', html: icon(ic) }), label);
}

// ---------- Création et édition d'objets ----------
function activeBody(create = true) {
  let b = doc.get(doc.data.activeBody);
  if (b && b.type === 'PartDesign::Body') return b;
  const bodies = doc.objects.filter((o) => o.type === 'PartDesign::Body');
  if (bodies.length === 1) { doc.data.activeBody = bodies[0].id; return bodies[0]; }
  if (!create) return null;
  b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
  doc.data.activeBody = b.id;
  return b;
}

function insertInBody(body, o) {
  const f = body.props.features;
  const tipIdx = body.props.tip != null ? f.indexOf(body.props.tip) : -1;
  // Insérer après la fonction résultante et les esquisses qui la suivent.
  let idx = tipIdx + 1;
  while (idx < f.length && doc.get(f[idx])?.type === 'Sketcher::Sketch') idx++;
  if (o.type === 'Sketcher::Sketch') f.splice(idx, 0, o.id);
  else { f.splice(idx, 0, o.id); body.props.tip = o.id; }
}

// Ouvre le panneau de tâche d'un objet avec aperçu en direct.
function taskDialog(o, { isNew = false } = {}) {
  const snapshot = isNew ? null : doc.snapshot();
  if (!isNew) doc.checkpoint();
  let accepted = false;
  const body = el('div');
  const rebuild = () => { body.innerHTML = ''; body.append(buildForm(o, (k) => { if (['shape', 'mode', 'kind', 'size', 'diameter', 'pitch', 'through'].includes(k)) rebuild(); live(); })); body.append(errLine); };
  const errLine = el('div', { class: 'error', hidden: true });
  let liveTimer;
  const live = () => {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      refresh();
      const e = doc.cache.get(o.id);
      errLine.hidden = !e?.error;
      errLine.textContent = e?.error || '';
    }, 120);
  };
  rebuild();
  live();
  openDialog({
    title: (isNew ? '' : 'Modifier : ') + (LABELS[o.type] || o.type) + (isNew ? '' : ' — ' + o.name),
    body,
    buttons: [
      { label: 'Annuler', action: () => closeDialog() },
      { label: 'OK', primary: true, action: () => { accepted = true; closeDialog(); } },
    ],
    onClose: () => {
      clearTimeout(liveTimer);
      if (!accepted) {
        if (isNew) { doc.undo(); doc.redoStack.pop(); }
        else { doc.data = JSON.parse(snapshot); doc.undoStack.pop(); }
        state.sel = doc.get(state.sel) ? state.sel : null;
      }
      refresh();
    },
  });
}

function create(type, props = {}, { body = null, dialog = true, name } = {}) {
  doc.checkpoint();
  const o = doc.add(type, props, name);
  if (body) insertInBody(body, o);
  if (props.sketch != null) { const s = doc.get(props.sketch); if (s) s.visible = false; }
  if (type === 'Part::Boolean') for (const k of ['base', 'tool']) { /* les entrées sont masquées par consommation */ }
  setSelection([o.id]);
  refresh();
  if (dialog && SCHEMAS[type]?.length) taskDialog(o, { isNew: true });
  return o;
}

function editObject(id) {
  const o = doc.get(id);
  if (!o) return;
  if (o.type === 'Sketcher::Sketch') { openSketch(id); return; }
  if (!SCHEMAS[o.type]?.length) return;
  taskDialog(o);
}

async function deleteObject(id) {
  const o = doc.get(id);
  if (!o) return;
  const users = doc.objects.filter((x) => x.id !== id && doc.deps(x).includes(id) && x.type !== 'PartDesign::Body');
  let msg = `Supprimer « ${o.name} » ?`;
  if (o.type === 'PartDesign::Body') msg += ' Toutes ses fonctions et esquisses seront supprimées.';
  if (users.length) msg += ` Il est utilisé par : ${users.map((u) => u.name).join(', ')}.`;
  if (!(await confirmBox('Supprimer', msg, 'Supprimer'))) return;
  doc.checkpoint();
  doc.remove(id);
  state.sel = null;
  refresh();
}

function pickSketch({ inBody = null } = {}) {
  const sel = doc.get(state.sel);
  if (sel?.type === 'Sketcher::Sketch' && (!inBody || inBody.props.features.includes(sel.id))) return sel.id;
  if (!inBody && sel?.type === 'Part::Boolean' && doc.cache.get(sel.id)?.profile) return sel.id;
  const used = new Set(doc.objects.map((o) => o.props.sketch).filter((x) => x != null));
  const pool = inBody ? inBody.props.features.map((i) => doc.get(i)).filter((o) => o?.type === 'Sketcher::Sketch') : doc.objects.filter((o) => o.type === 'Sketcher::Sketch' && !doc.bodyOf(o.id));
  const free = pool.filter((o) => !used.has(o.id));
  return (free.pop() || null)?.id ?? null;
}

function pdSketchFeature(type, extra = {}) {
  const body = activeBody(false);
  if (!body) { toast('Créez d\'abord un corps et une esquisse.', true); return; }
  const sk = pickSketch({ inBody: body });
  if (sk == null) { toast('Aucune esquisse libre dans le corps actif : créez une esquisse fermée.', true); return; }
  create(type, { sketch: sk, ...extra }, { body });
}

function pdTransformed(type) {
  const body = activeBody(false);
  if (!body) { toast('Aucun corps actif.', true); return; }
  const sel = doc.get(state.sel);
  let f = sel && body.props.features.includes(sel.id) && (ADDITIVE.has(sel.type) || SUBTRACTIVE.has(sel.type)) ? sel.id : null;
  if (f == null) {
    const tipObj = doc.get(body.props.tip);
    if (tipObj && (ADDITIVE.has(tipObj.type) || SUBTRACTIVE.has(tipObj.type))) f = tipObj.id;
  }
  if (f == null) { toast('Sélectionnez une protrusion, une cavité ou une primitive à reproduire.', true); return; }
  create(type, { feature: f }, { body });
}

function partFromSketch(type) {
  const sk = pickSketch();
  if (sk == null) { toast('Sélectionnez une esquisse fermée (ou créez-en une).', true); return; }
  create(type, { sketch: sk });
}

// Une nouvelle primitive est posée sur la face touchée en dernier (sinon à l'origine).
function primitiveAtFace(type) {
  const f = state.face;
  if (!f || !f.isFace || !f.point) return {};
  const d = { 'Part::Box': [-5, -5, 0], 'Part::Cylinder': [0, 0, 0], 'Part::Cone': [0, 0, 0], 'Part::Sphere': [0, 0, 0], 'Part::Torus': [0, 0, 0] }[type];
  if (!d) return {};
  const n = f.normal || [0, 0, 1];
  // Orientation : l'axe Z de la primitive suit la normale de la face.
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...n).normalize());
  const e = new Euler().setFromQuaternion(q, 'ZYX');
  const off = new Vector3(...d).applyQuaternion(q);
  const r = (v) => +v.toFixed(3);
  return { placement: { pos: f.point.map((v, i) => r(v + off.getComponent(i))), rot: [e.x, e.y, e.z].map((v) => r(v * 180 / Math.PI)), scale: [1, 1, 1] } };
}

// ---------- Assemblages ----------
// Deux pièces : la sélection (mode Multiple), sinon les deux dernières touchées.
function twoPieces() {
  let ids = state.sels.map((id) => displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.cache.get(id)?.shape);
  if (ids.length < 2) ids = state.history.map((id) => displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.cache.get(id)?.shape && !doc.consumed(id)).slice(-2);
  return ids.length >= 2 ? ids.slice(-2) : null;
}

function tenonMortiseTool() {
  const ids = twoPieces();
  if (!ids) { toast('Touchez la pièce qui portera le tenon, puis celle qui recevra la mortaise (deux solides qui se touchent).', true); return; }
  const [a, b] = ids;
  doc.checkpoint();
  const t = doc.add('Part::Tenon', { piece: a, other: b, color: doc.get(a).props.color }, 'Tenon_' + doc.get(a).name);
  const m = doc.add('Part::Mortise', { piece: b, joint: t.id, color: doc.get(b).props.color }, 'Mortaise_' + doc.get(b).name);
  doc.joinGroupOf(a, t.id); doc.joinGroupOf(b, m.id);
  state.multi = false;
  setSelection([t.id]);
  refresh();
  buildToolbar();
  taskDialog(t, { isNew: true });
  const e = doc.cache.get(t.id);
  if (e?.dims) toast(`Tenon ${fmt(e.dims.width)} × ${fmt(e.dims.thickness)} × ${fmt(e.dims.length)} mm (section de la pièce ${fmt(e.dims.section[0])} × ${fmt(e.dims.section[1])} mm).`);
}

function threadTool() {
  const sel = doc.get(displayIdOf(state.sel));
  const onSolid = sel && doc.cache.get(sel.id)?.shape && state.face?.isFace && state.face.id === sel.id;
  const props = { kind: 'screw', size: 'M6', diameter: 6, pitch: 1, length: 20, head: 'hex', clearance: 0.15, left: false };
  if (onSolid) {
    // Trou taraudé sur la face touchée : l'axe du filet entre dans la pièce.
    const f = state.face;
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...f.normal).normalize().negate());
    const e = new Euler().setFromQuaternion(q, 'ZYX');
    const b = doc.cache.get(sel.id).shape.boundingBox();
    const depth = Math.max(...b.max.map((v, i) => v - b.min[i]));
    Object.assign(props, { kind: 'tap', target: sel.id, length: +Math.min(20, depth).toFixed(1), placement: { pos: f.point.map((v) => +v.toFixed(3)), rot: [e.x, e.y, e.z].map((v) => +(v * 180 / Math.PI).toFixed(3)), scale: [1, 1, 1] } });
  } else Object.assign(props, primitiveAtFace('Part::Cylinder'));
  const o = create('Part::Thread', props, { name: onSolid ? 'Taraudage' : 'Vis' });
  if (sel) doc.joinGroupOf(sel.id, o.id);
  if (onSolid) toast(`Trou taraudé M6 dans « ${sel.name} » : réglez dimension et profondeur dans la fenêtre.`);
}

// Objets utilisables dans un booléen : solides, surfaces ouvertes, esquisses et formes 2D.
const isOperand = (o) => o && !['App::Group', 'PartDesign::Body'].includes(o.type) && (o.type === 'Sketcher::Sketch' || !doc.bodyOf(o.id)) && !doc.consumed(o.id);
const operandId = (id) => (doc.get(id)?.type === 'Sketcher::Sketch' ? id : displayIdOf(id));

function partBoolean(op) {
  const pool = doc.objects.filter((o) => isOperand(o) && (o.type === 'Sketcher::Sketch' ? o.visible : true));
  let ids = state.sels.map(operandId).filter((id, i, a) => a.indexOf(id) === i && isOperand(doc.get(id)));
  if (ids.length < 2) {
    const hist = state.history.map(operandId).filter((id, i, a) => a.indexOf(id) === i && isOperand(doc.get(id)));
    ids = hist.length >= 2 ? hist.slice(-2) : pool.slice(-2).map((o) => o.id);
  }
  if (ids.length < 2) { toast('Il faut deux objets : sélectionnez-les (mode Multiple), ou touchez-les l\'un après l\'autre.', true); return; }
  const [base, ...tools] = ids;
  const flat = ids.map((id) => doc.get(id)).filter((o) => o.type === 'Sketcher::Sketch' || doc.cache.get(o.id)?.profile);
  if (flat.length && flat.length !== ids.length) { toast('Combinez des esquisses entre elles, ou des volumes et surfaces entre eux (extrudez d\'abord l\'esquisse).', true); return; }
  const keepMulti = state.multi;
  state.multi = false;
  const made = create('Part::Boolean', { op, base, tools, color: doc.get(base)?.props.color }, { name: BOOL_NAMES[op], dialog: ids.length === 2 && !keepMulti });
  // Les esquisses utilisées sont masquées, comme dans FreeCAD.
  for (const id of ids) { const x = doc.get(id); if (x?.type === 'Sketcher::Sketch') x.visible = false; }
  doc.joinGroupOf(base, made.id);
  refresh();
  state.multi = keepMulti;
  setSelection([made.id]);
  buildToolbar();
  const e = doc.cache.get(made.id);
  if (e?.error) toast(`${BOOL_NAMES[op]} : ${e.error}`, true);
  else if (e?.profile) toast(`${BOOL_NAMES[op]} de ${ids.length} esquisses : forme 2D (surface ${fmt(e.area, 1)} mm²), à extruder avec Extrusion.`);
  else if (e?.note) toast(`${BOOL_NAMES[op]} créée. ${e.note}.`);
  else toast(`${BOOL_NAMES[op]} de ${ids.length} objets créée.`);
}

// ---------- Aligner, répartir, uniformiser les épaisseurs ----------
function arrangeSelection() {
  if (!state.sels.length) { toast('Sélectionnez d\'abord les objets (bouton Multiple pour en prendre plusieurs).', true); return null; }
  const r = arrangeTargets(doc, state.sels);
  if (!r.ids.length) { toast('Ces objets ne peuvent pas être déplacés (esquisses ou objets sans forme).', true); return null; }
  return r;
}

const seg = (opts, value, onChange) => {
  const box = el('div', { class: 'seg' });
  for (const [v, t] of opts) {
    const b = el('button', { class: v === value ? 'on' : '', onclick: () => { box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); onChange(v); } }, t);
    box.append(b);
  }
  return box;
};

function applyArrange(label, fn) {
  doc.checkpoint();
  try { const msg = fn(); refresh(); updateGizmo(); toast(msg || label); } catch (e) { doc.undoStack.pop(); toast(e.message, true); }
}

function alignDialog() {
  const sel = arrangeSelection();
  if (!sel) return;
  const { ids, skipped } = sel;
  const names = ids.map((id) => doc.get(id).name);
  const axes = new Set([2]);
  let mode = 'min', ref = ids.length > 1 ? 'first' : 'value';
  const axisBox = el('div', { class: 'seg' });
  AXES.forEach((a, k) => {
    const b = el('button', { class: axes.has(k) ? 'on' : '', onclick: () => { axes.has(k) ? axes.delete(k) : axes.add(k); b.classList.toggle('on', axes.has(k)); } }, a);
    axisBox.append(b);
  });
  const val = el('input', { type: 'number', step: 'any', inputmode: 'decimal', value: '0' });
  const valField = el('label', { class: 'field', hidden: ref !== 'value' }, el('span', {}, 'Cote de référence'), el('div', { class: 'inp' }, val, el('em', {}, 'mm')));
  const refs = [['first', `Premier : ${names[0]}`], ['all', 'Toute la sélection'], ['value', 'Une cote (0 = origine)']].filter(([v]) => ids.length > 1 || v === 'value');
  const quick = (label, fn) => el('button', { class: 'act', onclick: () => { closeDialog(); applyArrange(label, fn); } }, label);
  const body = el('div', {},
    el('p', { class: 'hint' }, `${ids.length} objet(s) : ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}` + (skipped.length ? ` · ignorés : ${skipped.join(', ')}` : '')),
    el('div', { class: 'field' }, el('span', {}, 'Axes'), axisBox),
    el('div', { class: 'field' }, el('span', {}, 'Aligner'), seg([['min', 'Minimum'], ['center', 'Centre'], ['max', 'Maximum']], mode, (v) => { mode = v; })),
    el('p', { class: 'hint' }, 'Minimum = gauche (X), avant (Y), bas (Z).'),
    el('div', { class: 'field' }, el('span', {}, 'Sur'), seg(refs, ref, (v) => { ref = v; valField.hidden = v !== 'value'; })),
    valField,
    el('h4', {}, 'Raccourcis'),
    el('div', { class: 'actions tight' },
      quick('Poser sur le plan XY', () => { alignObjs(doc, ids, { axes: [2], mode: 'min', ref: 'value', value: 0 }); return `${ids.length} objet(s) posé(s) sur le plan XY`; }),
      ids.length > 1 ? quick('Même orientation que le premier', () => { sameRotation(doc, ids); return 'Orientation uniformisée'; }) : null,
      ids.length > 2 ? quick('Répartir : espaces égaux', () => { const k = [...axes][0] ?? 0; const g = distribute(doc, ids, { axis: k, mode: 'gaps' }); return `Répartis selon ${AXES[k]} : ${fmt(g)} mm entre chaque objet`; }) : null,
      ids.length > 2 ? quick('Répartir : centres réguliers', () => { const k = [...axes][0] ?? 0; distribute(doc, ids, { axis: k, mode: 'centers' }); return `Centres répartis régulièrement selon ${AXES[k]}`; }) : null),
    ids.length > 2 ? el('p', { class: 'hint' }, 'La répartition se fait selon le premier axe coché.') : null,
  );
  openDialog({
    title: 'Aligner', body,
    buttons: [{ label: 'Annuler', action: closeDialog }, {
      label: 'Aligner', primary: true, action: () => {
        if (!axes.size) { toast('Cochez au moins un axe.', true); return; }
        closeDialog();
        const value = parseFloat(String(val.value).replace(',', '.')) || 0;
        applyArrange('Aligné', () => { const n = alignObjs(doc, ids, { axes: [...axes].sort(), mode, ref, value }); return `${n} objet(s) aligné(s) (${[...axes].sort().map((k) => AXES[k]).join(', ')})`; });
      },
    }],
  });
}

function thicknessDialog() {
  const sel = arrangeSelection();
  if (!sel) return;
  const { ids, skipped } = sel;
  let axis = 'auto', anchorMode = 'center';
  const table = el('div', { class: 'cons-list' });
  const fill = () => {
    table.innerHTML = '';
    for (const id of ids) {
      const th = thicknessOf(doc, id, axis);
      const txt = !th ? '—' : th.kind === 'surface' ? (th.value ? `${fmt(th.value)} mm (surface)` : 'surface sans épaisseur') : `${fmt(th.value)} mm (${AXES[th.axis]})`;
      table.append(el('div', { class: 'cons-row' }, el('span', {}, doc.get(id).name), el('b', {}, txt)));
    }
  };
  fill();
  const first = thicknessOf(doc, ids[0], 'auto');
  const val = el('input', { type: 'number', step: 'any', inputmode: 'decimal', value: first && first.value ? String(+first.value.toFixed(3)) : '1' });
  const body = el('div', {},
    el('p', { class: 'hint' }, 'Donne la même épaisseur à tous les objets sélectionnés. Une surface ouverte reçoit une vraie épaisseur ; les autres objets sont étirés selon leur dimension la plus fine (ou l\'axe choisi).' + (skipped.length ? ` Ignorés : ${skipped.join(', ')}.` : '')),
    el('h4', {}, 'Épaisseurs actuelles'), table,
    el('label', { class: 'field' }, el('span', {}, 'Nouvelle épaisseur'), el('div', { class: 'inp' }, val, el('em', {}, 'mm'))),
    el('div', { class: 'field' }, el('span', {}, 'Direction'), seg([['auto', 'Plus fine'], ['0', 'X'], ['1', 'Y'], ['2', 'Z']], 'auto', (v) => { axis = v === 'auto' ? 'auto' : Number(v); fill(); })),
    el('p', { class: 'hint' }, 'X, Y et Z sont les axes propres de chaque objet (ils tournent avec lui).'),
    el('div', { class: 'field' }, el('span', {}, 'Point fixe'), seg([['center', 'Centre'], ['min', 'Côté minimum']], 'center', (v) => { anchorMode = v; })),
  );
  openDialog({
    title: 'Uniformiser les épaisseurs', body, wide: true,
    buttons: [{ label: 'Annuler', action: closeDialog }, {
      label: 'Appliquer', primary: true, action: () => {
        const value = parseFloat(String(val.value).replace(',', '.'));
        if (!(value > 0)) { toast('Épaisseur invalide.', true); return; }
        closeDialog();
        applyArrange('Épaisseurs uniformisées', () => {
          const rep = setThickness(doc, ids, { value, axis, anchor: anchorMode });
          const done = rep.filter((r) => !r.skipped).length;
          return `${done} objet(s) à ${fmt(value)} mm d'épaisseur` + (rep.length > done ? ` (${rep.length - done} ignoré(s))` : '');
        });
      },
    }],
  });
}

// Choix du plan d'une nouvelle esquisse.
function newSketch() {
  const inPD = state.wb !== 'part';
  const body = inPD ? activeBody(state.wb === 'partdesign') : null;
  const face = state.face && state.face.normal && state.face.isFace ? state.face : null;
  const opts = [['XY', 'Plan XY (dessus)'], ['XZ', 'Plan XZ (face)'], ['YZ', 'Plan YZ (côté)']];
  if (face) opts.unshift(['face', 'Face sélectionnée']);
  let choice = opts[0][0];
  const list = el('div', { class: 'plane-list' });
  for (const [v, t] of opts) {
    const b = el('button', { class: 'plane' + (v === choice ? ' on' : ''), onclick: () => { choice = v; list.querySelectorAll('.plane').forEach((x) => x.classList.toggle('on', x === b)); } }, t);
    list.append(b);
  }
  const off = el('input', { type: 'number', step: 'any', inputmode: 'decimal', value: '0' });
  const rev = el('input', { type: 'checkbox' });
  const bodyEl = el('div', {}, list,
    el('label', { class: 'field' }, el('span', {}, 'Décalage le long de la normale'), el('div', { class: 'inp' }, off, el('em', {}, 'mm'))),
    el('label', { class: 'field check' }, rev, el('span', {}, 'Inverser le sens de la normale')),
    body ? el('p', { class: 'hint' }, `L'esquisse sera ajoutée au corps « ${body.name} ».`) : null);
  openDialog({
    title: 'Nouvelle esquisse : choisir le plan',
    body: bodyEl,
    buttons: [{ label: 'Annuler', action: () => closeDialog() }, {
      label: 'Créer', primary: true, action: () => {
        closeDialog();
        const offset = parseFloat(String(off.value).replace(',', '.')) || 0;
        // Dans un corps déplacé, la face touchée est ramenée dans le repère du corps.
        let fp = face?.point, fn = face?.normal;
        if (choice === 'face' && body && body.props.placement) {
          const inv = placementMatrix(body.props.placement).invert();
          fp = new Vector3(...face.point).applyMatrix4(inv).toArray();
          fn = new Vector3(...face.normal).transformDirection(inv).toArray();
        }
        const support = choice === 'face' ? { ...faceSupport(fp, fn), offset } : { mode: choice, offset };
        if (rev.checked) support.reversed = true;
        doc.checkpoint();
        const o = doc.add('Sketcher::Sketch', { ...newSketchData(), support }, 'Esquisse');
        if (body) insertInBody(body, o);
        state.sel = o.id;
        refresh();
        openSketch(o.id);
      },
    }],
  });
}

// ---------- Mode esquisse ----------
function sketchUnderlay(o) {
  try {
    const body = doc.bodyOf(o.id);
    let shape = null;
    if (body) {
      const f = body.props.features;
      for (let i = f.indexOf(o.id) - 1; i >= 0; i--) { const e = doc.cache.get(f[i]); if (e?.shape) { shape = e.shape; break; } }
    } else {
      const shapes = doc.displayShapes();
      if (shapes.length === 1) shape = shapes[0].shape;
    }
    if (!shape) return [];
    const inv = sketchMatrix(o.props.support).clone().invert();
    const local = gTransform(shape, inv.elements);
    let polys = gSlice(local, -1e-3);
    if (!polys.length) polys = gSlice(local, 1e-3);
    return polys;
  } catch (e) { return []; }
}

function openSketch(id) {
  const o = doc.get(id);
  if (!o) return;
  closeDialog();
  state.editing = id;
  state.sel = id;
  document.body.classList.add('editing');
  $('#view3d').hidden = true;
  $('#viewBtns').hidden = true;
  $('#sketchCanvas').hidden = false;
  editor.open(sketchUnderlay(o));
  buildToolbar();
  renderTree();
  renderProps();
  updateSketchStatus();
}

function leaveSketch(doRefresh = true) {
  if (!state.editing) return;
  editor.finishDraft?.();
  state.editing = null;
  document.body.classList.remove('editing');
  $('#sketchCanvas').hidden = true;
  $('#view3d').hidden = false;
  $('#viewBtns').hidden = false;
  toast('');
  buildToolbar();
  if (doRefresh) refresh();
  viewer.resize();
}

function updateSketchStatus() {
  if (!state.editing) return;
  const o = doc.get(state.editing);
  const r = editor.info || {};
  const s = r.ok === false ? '<span class="bad">Conflit de contraintes</span>' : r.dof === 0 ? '<span class="good">Entièrement contrainte</span>' : `${r.dof} degré(s) de liberté`;
  setStatus(`<b>${esc(o?.name)}</b> · ${s} · outil : ${TOOL_NAMES[editor.tool] || ''}${editor.construction ? ' · <span class="constr">construction</span>' : ''}`);
}
const TOOL_NAMES = { select: 'sélection', line: 'ligne', rect: 'rectangle', circle: 'cercle', arc: 'arc', point: 'point' };

// ---------- Barres d'outils ----------
function toolbarItems() {
  if (state.editing) {
    const T = (t, ic, label) => ({ ic, label, on: editor.tool === t, action: () => { editor.setTool(t); buildToolbar(); updateSketchStatus(); } });
    const C = (t, ic, label) => ({ ic, label, action: () => editor.applyConstraint(t) });
    return [
      [{ ic: 'close', label: 'Fermer', action: () => leaveSketch(), cls: 'primary' }],
      [T('select', 'select', 'Sélection'), T('line', 'polyline', 'Ligne'), T('rect', 'rect', 'Rectangle'), T('circle', 'circle', 'Cercle'), T('arc', 'arc', 'Arc'), T('point', 'point', 'Point'),
        { ic: 'construction', label: 'Construction', on: editor.construction, action: () => { editor.toggleConstruction(); buildToolbar(); updateSketchStatus(); } }],
      [C('coincident', 'coincident', 'Coïncident'), C('pointOnObject', 'pointon', 'Sur objet'), C('horizontal', 'horizontal', 'Horizontal'), C('vertical', 'vertical', 'Vertical'),
        C('parallel', 'parallel', 'Parallèle'), C('perpendicular', 'perpendicular', 'Perpend.'), C('tangent', 'tangent', 'Tangent'), C('equal', 'equal', 'Égal'),
        C('symmetric', 'symmetric', 'Symétrique'), C('lock', 'lock', 'Bloquer')],
      [C('distance', 'distance', 'Distance'), C('distanceX', 'distx', 'Dist. X'), C('distanceY', 'disty', 'Dist. Y'), C('radius', 'radius', 'Rayon'), C('diameter', 'diameter', 'Diamètre'), C('angle', 'angle', 'Angle')],
      [{ ic: 'trash', label: 'Supprimer', action: () => editor.deleteSelection() }, { ic: 'fit', label: 'Ajuster', action: () => editor.fit() },
        { ic: 'grid', label: 'Magnétisme', on: editor.snapGrid, action: () => { editor.snapGrid = !editor.snapGrid; buildToolbar(); toast(editor.snapGrid ? 'Accrochage à la grille activé' : 'Accrochage à la grille désactivé'); } }],
    ];
  }
  const BOOL_TOOLS = [
    { ic: 'union', label: 'Union', action: () => partBoolean('fuse') }, { ic: 'cut', label: 'Soustraire', action: () => partBoolean('cut') },
    { ic: 'common', label: 'Intersection', action: () => partBoolean('common') }, { ic: 'xor', label: 'Diff. sym.', action: () => partBoolean('xor') },
  ];
  const P = (type, ic, label, props) => ({ ic, label, action: () => create(type, { ...props, ...primitiveAtFace(type) }) });
  const EDIT = [
    { ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti },
    { ic: 'move', label: 'Déplacer', on: state.gizmo === 'translate', action: () => setGizmo('translate') },
    { ic: 'rotate', label: 'Tourner', on: state.gizmo === 'rotate', action: () => setGizmo('rotate') },
    { ic: 'stretch', label: 'Étirer', on: state.gizmo === 'scale', action: () => setGizmo('scale') },
    { ic: 'duplicate', label: 'Dupliquer', action: duplicateSelected },
    { ic: 'decompose', label: 'Décomposer', action: decomposeSelected },
  ];
  const ARRANGE = [
    { ic: 'align', label: 'Aligner', action: alignDialog },
    { ic: 'thickness', label: 'Épaisseur', action: thicknessDialog },
  ];
  const JOIN = [
    { ic: 'tenon', label: 'Tenon-mortaise', action: tenonMortiseTool },
    { ic: 'thread', label: 'Filetage', action: threadTool },
  ];
  if (state.wb === 'part') {
    return [
      EDIT,
      ARRANGE,
      JOIN,
      [P('Part::Box', 'box', 'Cube'), P('Part::Cylinder', 'cylinder', 'Cylindre'), P('Part::Sphere', 'sphere', 'Sphère'), P('Part::Cone', 'cone', 'Cône'), P('Part::Torus', 'torus', 'Tore'), { ic: 'meshimp', label: 'Importer', action: importMesh }],
      [{ ic: 'newsketch', label: 'Esquisse', action: newSketch }, { ic: 'extrude', label: 'Extrusion', action: () => partFromSketch('Part::Extrusion') }, { ic: 'revolve', label: 'Révolution', action: () => partFromSketch('Part::Revolution') },
        { ic: 'mirror', label: 'Symétrie', action: () => { const s = displayIdOf(state.sel); if (!doc.get(s) || doc.get(s).type === 'Sketcher::Sketch') { toast('Sélectionnez un solide.', true); return; } create('Part::Mirror', { source: s }); } }],
      BOOL_TOOLS,
    ];
  }
  if (state.wb === 'sketcher') {
    return [
      [{ ic: 'newsketch', label: 'Nouvelle esquisse', action: newSketch },
        { ic: 'editsketch', label: 'Éditer', action: () => { const o = doc.get(state.sel); if (o?.type === 'Sketcher::Sketch') openSketch(o.id); else toast('Sélectionnez une esquisse.', true); } },
        { ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }],
      BOOL_TOOLS,
      [{ ic: 'extrude', label: 'Extrusion', action: () => partFromSketch('Part::Extrusion') }, { ic: 'revolve', label: 'Révolution', action: () => partFromSketch('Part::Revolution') }],
    ];
  }
  const body = (cb) => () => cb(activeBody(false));
  return [
    [{ ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }, ...ARRANGE, ...JOIN],
    [{ ic: 'body', label: 'Corps', action: () => { doc.checkpoint(); const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps'); doc.data.activeBody = b.id; state.sel = b.id; refresh(); toast('Corps créé et activé.'); } },
      { ic: 'newsketch', label: 'Esquisse', action: newSketch }],
    [{ ic: 'pad', label: 'Protrusion', action: () => pdSketchFeature('PartDesign::Pad') }, { ic: 'pdrevolution', label: 'Révolution', action: () => pdSketchFeature('PartDesign::Revolution') },
      { ic: 'addprim', label: 'Primitive +', action: body((b) => create('PartDesign::Additive', {}, { body: b || activeBody() })) }],
    [{ ic: 'pocket', label: 'Cavité', action: () => pdSketchFeature('PartDesign::Pocket') }, { ic: 'groove', label: 'Rainure', action: () => pdSketchFeature('PartDesign::Groove') },
      { ic: 'subprim', label: 'Primitive −', action: body((b) => { if (!b || !doc.cache.get(b.id)?.shape) { toast('Le corps n\'a pas encore de solide.', true); return; } create('PartDesign::Subtractive', { shape: 'cylinder', a: 3, b: 30, c: 0 }, { body: b }); }) }],
    [{ ic: 'mirrored', label: 'Symétrie', action: () => pdTransformed('PartDesign::Mirrored') }, { ic: 'linpat', label: 'Rép. linéaire', action: () => pdTransformed('PartDesign::LinearPattern') },
      { ic: 'polpat', label: 'Rép. circulaire', action: () => pdTransformed('PartDesign::PolarPattern') }],
  ];
}

function buildToolbar() {
  const bar = $('#toolbar');
  const scroll = bar.scrollLeft;
  bar.innerHTML = '';
  toolbarItems().forEach((group, gi) => {
    if (gi) bar.append(el('span', { class: 'sep' }));
    for (const it of group) {
      bar.append(el('button', { class: 'tool' + (it.on ? ' on' : '') + (it.cls ? ' ' + it.cls : ''), title: it.label, onclick: it.action },
        el('span', { class: 'ico', html: icon(it.ic) }), el('span', { class: 'lab' }, it.label)));
    }
  });
  bar.scrollLeft = state.editing ? scroll : 0;
  $('#wb').value = state.wb;
  $('#wb').disabled = !!state.editing;
}

// ---------- Menu ----------
function openMenu() {
  const items = [
    ['Nouveau document', async () => { if (await confirmBox('Nouveau', 'Fermer le document courant ? (pensez à l\'enregistrer)', 'Nouveau')) { leaveSketch(false); doc.load({ version: 1, name: 'Sans nom', nextId: 1, objects: [], activeBody: null }); state.sel = null; refresh(true); } }],
    ['Ouvrir… (.fcl, .obj, .glb)', openFile],
    ['Importer un maillage… (.obj, .glb)', importMesh],
    ...(D ? [['Enregistrer (Ctrl+S)', () => saveDocument(false)], ['Enregistrer sous… (.fcl)', () => saveDocument(true)]] : [['Enregistrer… (.fcl)', () => saveDocument(true)]]),
    ['Renommer le document', async () => { const n = await askText('Nom du document', doc.data.name); if (n) { doc.data.name = n; refresh(); } }],
    ['Exporter en STL', () => exportMesh('stl')],
    ['Exporter en OBJ', () => exportMesh('obj')],
    ['Exporter en GLB (glTF)', () => exportMesh('glb')],
    ['Exemple : bride (Part Design)', () => loadExample(exampleFlange(), 'partdesign')],
    ['Exemple : booléens (Part)', () => loadExample(exampleBooleans(), 'part')],
    ['Aide', showHelp],
    ...(D ? [
      ['Mise à jour…', () => updateDialog({ el, openDialog, closeDialog, toast })],
      ['Créer un raccourci sur le Bureau', async () => { const r = await D.shortcut(); toast(r.ok ? 'Raccourci créé sur le Bureau.' : (r.msg || 'Création du raccourci impossible.'), !r.ok); }],
      ['Ouvrir le dossier des données', () => D.openDataDir()],
    ] : []),
    ['À propos', async () => openDialog({ title: 'FreeCAD Lite ' + VERSION, body: el('div', {}, el('p', {}, `Version allégée inspirée de FreeCAD pour ${D ? 'Windows' : 'Android et navigateur'} : ateliers Part, Part Design et Sketcher.`), D ? el('p', { class: 'hint' }, await D.info().then((i) => `Application ${i.version} · moteur Electron ${i.electron} · données : ${i.dataDir}`)) : null, el('p', {}, 'Moteur géométrique : Manifold (maillages exacts et robustes). Affichage : Three.js. Tout le calcul est fait sur l\'appareil.'), el('p', { class: 'hint' }, 'Projet indépendant, non affilié à l\'équipe FreeCAD.')), buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] })],
  ];
  const m = $('#menu');
  const list = $('#menuList');
  list.innerHTML = '';
  for (const [label, fn] of items) list.append(el('button', { onclick: () => { m.hidden = true; fn(); } }, label));
  m.hidden = false;
}

function askText(title, value) {
  return new Promise((resolve) => {
    const inp = el('input', { type: 'text', value: value || '' });
    let done = false;
    const fin = (v) => { if (done) return; done = true; closeDialog(); resolve(v); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') fin(inp.value.trim()); });
    openDialog({ title, body: inp, buttons: [{ label: 'Annuler', action: () => fin(null) }, { label: 'OK', primary: true, action: () => fin(inp.value.trim()) }], onClose: () => { if (!done) resolve(null); } });
  });
}

function loadExample(data, wb) {
  leaveSketch(false);
  doc.checkpoint();
  const undo = doc.undoStack.slice();
  doc.load(data);
  doc.undoStack = undo;
  state.sel = null;
  setWorkbench(wb);
  refresh(true);
  viewer.setView('iso');
}

function showHelp() {
  const b = el('div', { class: 'help' });
  b.innerHTML = `
  <p><b>Vue 3D</b> : un doigt pour tourner, deux doigts pour zoomer et déplacer. Touchez un solide pour le sélectionner (et une face pour y poser une esquisse).</p>
  <p><b>Part</b> : primitives (cube, cylindre…), extrusion et révolution d'esquisses, symétrie, opérations booléennes. Pour un booléen, touchez la base puis l'outil (ou utilisez Multiple), puis le bouton de l'opération.</p>
  <p><b>Part Design</b> : créez un <i>Corps</i>, puis une <i>Esquisse</i> fermée sur un plan ou sur une face, puis une <i>Protrusion</i>. Ajoutez des cavités, rainures, primitives et répétitions. La « fonction résultante » est l'état final du corps.</p>
  <p><b>Sketcher</b> : dessinez lignes (en continu), rectangles, cercles, arcs (centre, départ, fin) et points. L'accrochage colle aux points existants, aux axes et à la grille. Sélectionnez des éléments puis appliquez une contrainte. Les cotes rouges se modifient d'un double appui. L'esquisse devient verte quand elle est entièrement contrainte.</p>
  <p><b>Fichiers</b> : enregistrement au format .fcl (JSON), export STL, OBJ et GLB. Le travail est aussi sauvegardé automatiquement sur l'appareil.</p>
  <p><b>Maillages .obj / .glb / .gltf</b> : « Ouvrir » les charge dans un nouveau document, « Importer » les ajoute au document courant (un objet par pièce du fichier). Dans les propriétés : axe vertical, échelle (les glTF sont en mètres, multipliés par 1000), origine, simplification et placement. Un maillage fermé devient un solide utilisable dans les booléens (par exemple pour percer ou découper un modèle) ; un maillage ouvert peut seulement être déplacé, mis à l'échelle et réexporté. Après modification, exportez en OBJ ou GLB.</p>
  <p><b>Modifier des pièces</b> (atelier Part, premiers boutons) : <i>Décomposer</i> sépare un modèle d'un seul tenant en pièces ; <i>Multiple</i> permet de toucher plusieurs pièces (la première sert de base) puis <i>Fusionner</i>, <i>Soustraire</i> ou <i>Intersection</i> dans Propriétés ; <i>Déplacer</i>, <i>Tourner</i> et <i>Étirer</i> affichent une poignée à tirer au doigt (étirement par axe, ou au centre pour agrandir) ; <i>Dupliquer</i> copie une pièce. Pour ajouter un élément, touchez une face puis Cube, Cylindre… : il est posé sur la face. La couleur se règle dans Propriétés.</p>
  <p><b>Booléens sur objets non solides</b> : Union, Soustraire, Intersection et Diff. sym. (garde ce qui n'appartient qu'à un seul objet) acceptent aussi les <i>surfaces ouvertes</i> (elles reçoivent une fine épaisseur réglable dans les propriétés du booléen, 1 mm par défaut) et les <i>esquisses</i> d'un même plan, combinées en 2D : le résultat est une forme 2D à extruder ou à faire tourner. Ces boutons sont aussi dans l'atelier Sketcher.</p>
  <p><b>Aligner et uniformiser</b> (boutons Aligner et Épaisseur, ateliers Part et Part Design, ou onglet Propriétés) : sélectionnez des objets de tout type (primitives, maillages, booléens, extrusions, corps, groupes), puis alignez-les au minimum, au centre ou au maximum selon X, Y, Z, sur le premier objet, sur l'ensemble ou sur une cote ; posez-les sur le plan XY, donnez-leur la même orientation ou répartissez-les régulièrement. « Épaisseur » donne la même épaisseur à tous : vraie épaisseur pour une surface ouverte, étirement selon la dimension la plus fine (ou un axe) pour les autres, en gardant le centre ou le côté minimum.</p>
  <p><b>Tenon-mortaise</b> (atelier Part) : touchez la pièce qui portera le tenon, puis celle qui recevra la mortaise (elles doivent se toucher ou s'emboîter), puis Tenon-mortaise. Les cotes se calculent seules (épaisseur au tiers, largeur aux deux tiers, longueur aux deux tiers de la profondeur) et se règlent : tenon traversant, jeu, profondeur supplémentaire, décalages, cheville. Fonctionne aussi sur des pièces inclinées.</p>
  <p><b>Filetage</b> : vis à tête hexagonale, tige filetée, écrou ou trou taraudé, en M2 à M24 (pas ISO) ou sur mesure, pas à droite ou à gauche, avec un jeu pour l'impression 3D. Touchez d'abord une face d'une pièce pour y percer directement un trou taraudé. Les pièces filetées sur un même axe s'emboîtent toujours, quelle que soit leur hauteur.</p>
  <p><b>Gros modèles</b> : les pièces nommées sont rangées en groupes repliables (selon le début du nom, ex. AR6, quille) et une recherche apparaît en haut de l'arborescence. Un groupe sélectionné se déplace, tourne ou s'étire d'un seul geste ; « Sélectionner les pièces » le prépare pour une fusion ou une soustraction. Une surface ouverte (pont, bordé) devient un solide avec « Épaisseur » dans ses propriétés.</p>
  <p class="hint">Limites de cette version légère : pas de congés ni de chanfreins, pas d'import STEP/FCStd, solides maillés (pas de B-rep).</p>`;
  openDialog({ title: 'Aide', body: b, wide: true, buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] });
}

function setWorkbench(wb) {
  state.wb = wb;
  try { localStorage.setItem('fclite.wb', wb); } catch (e) { /* */ }
  buildToolbar();
}

// ---------- Retour Android ----------
window.fcBack = () => {
  if (!$('#menu').hidden) { $('#menu').hidden = true; return true; }
  if (dialogClose) { closeDialog(); return true; }
  if (state.editing) {
    if (editor.draft) { editor.finishDraft(); editor.render(); return true; }
    if (editor.tool !== 'select') { editor.setTool('select'); buildToolbar(); return true; }
    leaveSketch(); return true;
  }
  if (state.sel != null) { select(null); return true; }
  return false;
};

// ---------- Démarrage ----------
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function boot() {
  try {
    await initGeom(WASM_B64 ? b64ToBytes(WASM_B64) : undefined);
  } catch (e) {
    $('#splash').innerHTML = `<p>Impossible de démarrer le moteur géométrique :<br>${esc(e.message)}</p>`;
    return;
  }
  try { viewer = new Viewer3D($('#view3d'), {
    onPick: (hit) => {
      if (!hit) { if (!state.multi) state.face = null; select(null, { fromView: true }); return; }
      state.face = hit;
      select(hit.id, { fromView: true });
    },
  }); } catch (e) {
    $('#splash').innerHTML = `<p>La vue 3D ne peut pas démarrer : WebGL est indisponible sur cet appareil.<br><small>${esc(e.message || e)}</small></p>`;
    return;
  }
  editor = new SketchEditor($('#sketchCanvas'), {
    getSketch: () => doc.get(state.editing),
    checkpoint: () => { doc.checkpoint(); updateUndo(); },
    cancelCheckpoint: () => { doc.undoStack.pop(); updateUndo(); },
    changed: () => { autosave(); renderTree(); renderProps(); updateSketchStatus(); },
    message: (t, err) => toast(t, err),
    askNumber,
    status: () => { updateSketchStatus(); },
    selectionChanged: () => renderProps(),
  });

  $('#btnMenu').onclick = openMenu;
  $('#menu').addEventListener('click', (e) => { if (e.target.id === 'menu') $('#menu').hidden = true; });
  $('#dialog').addEventListener('click', (e) => { if (e.target.id === 'dialog') closeDialog(); });
  $('#wb').onchange = (e) => setWorkbench(e.target.value);
  $('#btnUndo').onclick = () => { editor.finishDraft?.(); if (doc.undo()) afterHistory(); };
  $('#btnRedo').onclick = () => { if (doc.redo()) afterHistory(); };
  for (const b of document.querySelectorAll('#viewBtns button')) b.onclick = () => (b.dataset.v === 'fit' ? viewer.fit() : viewer.setView(b.dataset.v));
  for (const b of document.querySelectorAll('#viewBtns button')) b.innerHTML = icon(b.dataset.v);
  $('#btnMenu').innerHTML = icon('menu');
  $('#btnUndo').innerHTML = icon('undo');
  $('#btnRedo').innerHTML = icon('redo');
  for (const t of document.querySelectorAll('.tabs button')) t.onclick = () => setTab(t.dataset.tab);
  $('#panelToggle').onclick = () => { state.panelOpen = !state.panelOpen; document.body.classList.toggle('panel-closed', !state.panelOpen); setTimeout(() => { viewer.resize(); editor.resize(); }, 220); };
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('#btnUndo').click(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveDocument(e.shiftKey); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); openFile(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); $('#btnRedo').click(); }
    if (e.key === 'Delete' && state.editing) editor.deleteSelection();
    if (e.key === 'Escape') window.fcBack();
  });

  try { const wb = localStorage.getItem('fclite.wb'); if (wb) state.wb = wb; } catch (e) { /* */ }
  let restored = false;
  try {
    let s = null;
    try { s = await idbGet('autosave'); } catch (e) { /* */ }
    if (!s) s = localStorage.getItem('fclite.autosave');
    if (s) { doc.load(s); restored = true; }
  } catch (e) { /* document corrompu : on repart d'un exemple */ }
  if (!restored) { doc.load(exampleFlange()); state.wb = 'partdesign'; }
  buildToolbar();
  setTab('tree');
  refresh(true);
  viewer.setView('iso');
  $('#splash').remove();
  window.fcReady = true;
  if (pendingExternal) { const [n, b] = pendingExternal; pendingExternal = null; handleFile(n, b); }
  // Glisser-déposer un fichier sur la fenêtre.
  document.addEventListener('dragover', (e) => { e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    const path = D && D.pathForFile ? D.pathForFile(f) : null;
    f.arrayBuffer().then((b) => handleFile(f.name, b, { path, into: e.shiftKey })).catch(() => toast('Lecture du fichier impossible', true));
  });
  if (D) {
    // Fichier passé au lancement (« Ouvrir avec », glisser sur le raccourci) ou à une deuxième instance.
    D.on('ouvrir', (f) => { const u8 = new Uint8Array(f.data); handleFile(f.name, u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), { path: f.path }); });
    D.on('maj-dispo', (r) => toast(`FreeCAD Lite ${r.dispo.version} est disponible : menu ☰ → Mise à jour…`));
    D.pret();
  }
}

function afterHistory() {
  if (state.editing && !doc.get(state.editing)) leaveSketch(false);
  if (state.editing) { editor.resolve(); editor.render(); renderProps(); updateUndo(); autosave(); return; }
  refresh();
}

function setTab(tab) {
  state.tab = tab;
  for (const t of document.querySelectorAll('.tabs button')) t.classList.toggle('on', t.dataset.tab === tab);
  $('#tree').hidden = tab !== 'tree';
  $('#props').hidden = tab !== 'props';
}

// Exposé pour les tests automatisés.
window.fcApp = { doc, state, select, refresh, openSketch, leaveSketch, setWorkbench, get editor() { return editor; }, get viewer() { return viewer; }, newSketch, create };

boot();
