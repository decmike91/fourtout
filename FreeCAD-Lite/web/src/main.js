// FreeCAD Lite : application principale (interface, ateliers, fichiers).
import './style.css';
import { Vector3 } from 'three';
import { initGeom, meshOf, stlBinary, transform as gTransform, slice as gSlice, volume } from './geom.js';
import { parseMeshFile, writeOBJ, writeGLB, packPart, splitComponents } from './meshio.js';
import { Matrix4, Quaternion, Euler, Vector2, ShapeUtils } from 'three';
import {
  Doc, LABELS, matrixToPlacement, placementMatrix, boolTools, applyThreadSize, SCHEMAS, PRIM_DIMS, ADDITIVE, SUBTRACTIVE, BOOL_NAMES, sketchMatrix, faceSupport,
  newSketchData, getProp, setProp, applyHolePreset,
} from './model.js';
import { Viewer3D } from './viewer3d.js';
import { SketchEditor, fmt } from './sketcher.js';
import { arcPoints, circlePoints } from './profile.js';
import { icon } from './icons.js';
import { arrangeTargets, align as alignObjs, distribute, sameRotation, thicknessOf, setThickness, AXES } from './arrange.js';
import { exampleFlange, exampleBooleans } from './examples.js';
import { WASM_B64 } from './wasm-inline.js';
import { D, desktopOpen, desktopSave, updateDialog } from './desktop.js';
import { DraftUI } from './draftui.js';
import * as DR from './draft.js';
import { toGcode, CAM_KINDS, CAM_DEFAULTS } from './cam.js';
import { cncConfig, saveCncConfig, polylinesToSVG, latheProfile, cncInfo, cncSend, baseUrl, CNC_DEFAULTS as CNC_LINK_DEFAULTS } from './cnclink.js';
import * as CNC from './cncstudio.js';
import { projetFromOps } from './cncprojet.js';
import { createSolidUI } from './solidui.js';
import { offsetSelection, projectUnderlay, cornerAt } from './sketchtools.js';
import { plainNumber, parseAssign, validName } from './expr.js';

const VERSION = '1.13.0';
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
const is2D = (o) => !!o && (o.type === 'Sketcher::Sketch' || o.type === 'Draft::Drawing');
const fmtMin = (m) => (m < 1 ? `${Math.max(1, Math.round(m * 60))} s` : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}`);
const fileBase = (n) => String(n || 'dessin').replace(/[^\p{L}\p{N} _.-]+/gu, '_').trim() || 'dessin';
// ---------- Réglages (page Configuration) ----------
const SETTINGS_DEF = { startup: 'last', closeSave: 'ask', hand: 'right', boxSel: true, occ: true };
const settings = Object.assign({}, SETTINGS_DEF);
try { Object.assign(settings, JSON.parse(localStorage.getItem('fclite.settings') || '{}')); } catch (e) { /* */ }
function saveSettings() { try { localStorage.setItem('fclite.settings', JSON.stringify(settings)); } catch (e) { /* */ } applySettings(); }
function applySettings() {
  viewer?.setHand?.(settings.hand, settings.boxSel);
  if (viewer) viewer.boxPaths = state.wb === 'cam';
  if (editor) { editor.hand = settings.hand; editor.boxSel = settings.boxSel; }
}
const state = { wb: 'partdesign', sel: null, sels: [], anchor: null, multi: false, gizmo: null, filter: '', history: [], face: null, editing: null, tab: 'tree', panelOpen: true };
let viewer, editor, draft, solid;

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
  for (const b of (buttons || []).filter(Boolean)) bar.append(el('button', { class: b.primary ? 'primary' : b.danger ? 'danger' : '', onclick: () => b.action() }, b.label));
  box.append(bar);
  d.hidden = false;
  dialogClose = () => { d.hidden = true; dialogClose = null; onClose?.(); };
  const first = box.querySelector('input:not([type=checkbox]),select');
  if (first && first.type === 'number') setTimeout(() => { first.focus(); first.select?.(); }, 60);
  return dialogClose;
}
function closeDialog() { dialogClose?.(); }

// Saisie d'une valeur. Dans l'atelier Conception : expressions et paramètres (« largeur * 2 », « ep = 8 ») ;
// l'expression retenue est lue ensuite par takeExpr().
let lastExpr = null;
function evalField(txt) {
  const asg = parseAssign(txt);
  let ex = txt.trim();
  if (asg) {
    if (!validName(asg.name)) throw new Error(`Nom de paramètre invalide : « ${asg.name} »`);
    const p = doc.params.find((x) => x.name === asg.name);
    if (p) p.expr = asg.expr; else doc.params.push({ name: asg.name, expr: asg.expr, comment: '' });
    ex = asg.name;
  }
  const n = plainNumber(ex);
  return n != null ? { v: n, expr: null } : { v: doc.evalExpr(ex), expr: ex };
}
function askNumber(title, value, unit) {
  const exprs = state.wb === 'conception';
  lastExpr = null;
  return new Promise((resolve) => {
    const inp = el('input', exprs ? { type: 'text', class: 'expr', spellcheck: 'false', value: String(value).replace('.', ',') } : { type: 'number', step: 'any', inputmode: 'decimal', value: String(value) });
    const err = el('small', { class: 'exprval' });
    let done = false;
    const read = () => {
      if (!exprs) return parseFloat(String(inp.value).replace(',', '.'));
      try { const r = evalField(inp.value); lastExpr = r.expr; return r.v; } catch (e) { err.textContent = e.message; err.classList.add('bad'); return undefined; }
    };
    const finish = (v) => { if (done || v === undefined) return; done = true; closeDialog(); resolve(v); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(read()); });
    openDialog({
      title, body: el('label', { class: 'field' }, el('span', {}, (unit === '°' ? 'Valeur (°)' : 'Valeur (mm)') + (exprs ? ' — expression ou paramètre accepté' : '')), inp, exprs ? err : null),
      buttons: [{ label: 'Annuler', action: () => finish(null) }, { label: 'OK', primary: true, action: () => finish(read()) }],
      onClose: () => { if (!done) { done = true; resolve(null); } },
    });
    if (exprs) setTimeout(() => { inp.focus(); inp.select(); }, 60);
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
window.fcFileSaved = (ok, name) => {
  if (ok && pendingSavedHash && /\.fcl$/i.test(name || '')) { savedHash = pendingSavedHash; updateTitle(); }
  pendingSavedHash = null;
  toast(ok ? 'Fichier enregistré : ' + name : 'Enregistrement annulé', !ok);
};

const MESH_EXT = /\.(obj|glb|gltf)$/i;

// Ouvre un fichier : document .fcl, ou maillage .obj / .glb / .gltf (nouveau document ou import dans le document courant).
function handleFile(name, buffer, opts = {}) {
  if (/\.(step|stp)$/i.test(name)) { importStep(name, buffer, opts); return; }
  if (/\.dxf$/i.test(name)) { try { loadDXF(name, buffer, opts.drawing ?? null); } catch (e) { toast('DXF illisible : ' + e.message, true); } return; }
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
      state.markSaved = true;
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
const openFile = () => (D ? desktopPick('open', {}) : pickFile('.fcl,.json,.obj,.glb,.gltf,.dxf,application/json,model/gltf-binary,model/obj,text/plain,application/octet-stream'));
const importMesh = () => (D ? desktopPick('mesh', { into: true }) : pickFile('.obj,.glb,.gltf,model/gltf-binary,model/obj,application/octet-stream', { into: true }));

// Enregistrer le document (.fcl) : au même endroit sur ordinateur, « sous » pour choisir.
async function saveDocument(as = false) {
  const sig = docHash();
  if (!D && window.AndroidBridge) pendingSavedHash = sig;
  const r = await saveFile(safeName() + '.fcl', 'application/json', doc.serialize(true), as ? null : state.filePath);
  if (D && r) {
    state.filePath = r.path;
    const n = r.name.replace(/\.fcl$/i, '');
    if (n && n !== doc.data.name) doc.data.name = n;
    savedHash = docHash();
    refresh();
  } else if (!D && !window.AndroidBridge) { savedHash = sig; updateTitle(); }
  return r;
}

// ---------- Modifications non enregistrées ----------
let savedHash = null, pendingSavedHash = null;
function docHash() {
  const t = doc.snapshot();
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0;
  return t.length + ':' + h;
}
const isDirty = () => savedHash !== docHash();
function markSaved() { savedHash = docHash(); updateTitle(); }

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
function sessionInfo() { return JSON.stringify({ filePath: state.filePath || null, savedHash, wb: state.wb, at: Date.now() }); }
async function writeAutosave() {
  const data = doc.serialize();
  try { localStorage.setItem('fclite.session', sessionInfo()); } catch (e) { /* */ }
  try { await idbSet('autosave', data); try { localStorage.removeItem('fclite.autosave'); } catch (e) { /* */ } return; } catch (e) { /* repli */ }
  try { localStorage.setItem('fclite.autosave', data); } catch (e) { /* stockage plein ou indisponible */ }
}
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeAutosave, 500);
}
// Enregistrement immédiat (fermeture de la fenêtre, mise en arrière-plan sur Android).
async function flushSave() { clearTimeout(saveTimer); if (window.fcReady) await writeAutosave(); return true; }
window.fcFlush = () => flushSave();

// ---------- Sélection ----------
function displayIdOf(id) {
  const b = doc.bodyOf(id);
  if (b) return b.id;
  let cur = id;
  for (let guard = 0; guard < 50; guard++) {
    const parent = doc.objects.find((o) => o.type !== 'Sketcher::Sketch' && o.type !== 'App::Group' && doc.childrenOf(o).includes(cur) && !is2D(doc.get(cur)));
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
  return state.sels.map((id) => (is2D(doc.get(id)) || doc.get(id)?.type === 'CAM::Op' ? id : displayIdOf(id)));
}

// toggle : Maj ou Ctrl + clic (vue 3D ou arborescence) ajoute ou retire l'objet, comme le mode « Multiple ».
function select(id, { fromView = false, toggle = false } = {}) {
  if ((state.multi || toggle) && id != null) {
    const i = state.sels.indexOf(id);
    setSelection(i >= 0 ? state.sels.filter((x) => x !== id) : [...state.sels, id]);
  } else if ((state.multi || toggle) && fromView) {
    // Appui dans le vide en mode multiple (ou avec Maj) : on garde la sélection.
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
  if (solid?.active()) solid.renderTimeline();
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

// Sélection de plusieurs objets d'un coup (cadre de la vue 3D, Maj + clic dans l'arborescence).
// add : ajoute à la sélection actuelle (Maj / Ctrl), sinon la remplace.
function selectMany(ids, { add = false, quiet = false } = {}) {
  const base = add ? state.sels.slice() : [];
  for (const id of ids) if (doc.get(id) && !base.includes(id)) base.push(id);
  setSelection(base);
  const o = doc.get(state.sel);
  if (o?.type === 'PartDesign::Body') doc.data.activeBody = o.id;
  else if (o && doc.bodyOf(o.id)) doc.data.activeBody = doc.bodyOf(o.id).id;
  viewer?.setSelection(viewIds());
  renderTree(); renderProps(); updateStatus(); updateGizmo();
  if (solid?.active()) solid.renderTimeline();
  if (!quiet) toast(state.sels.length ? `${state.sels.length} objet${state.sels.length > 1 ? 's' : ''} sélectionné${state.sels.length > 1 ? 's' : ''}` : 'Aucun objet dans le cadre');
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
  if (solid?.active()) solid.renderTimeline();
  if (state.markSaved) { state.markSaved = false; savedHash = docHash(); }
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
  const sketches = doc.objects.filter((o) => o.type === 'Sketcher::Sketch' && o.visible && !doc.isOff(o.id)).map((o) => ({ id: o.id, ...sketchSegments(o) }));
  for (const o of doc.objects) {
    const e = doc.cache.get(o.id);
    if (doc.isOff(o.id)) continue;
    if (o.type === 'Part::Boolean' && e?.profile && o.visible && !doc.consumed(o.id)) sketches.push({ id: o.id, ...profileDisplay(e.profile) });
    if (o.type === 'Draft::Drawing' && o.visible) sketches.push({ id: o.id, ...drawingSegments(o) });
  }
  const paths = doc.objects.filter((o) => o.type === 'CAM::Op' && o.visible && doc.cache.get(o.id)?.path).map((o) => camDisplay(o));
  viewer.setContent(shapes, sketches, paths);
  viewer.setSelection(viewIds());
  if (fit) viewer.fit();
  updateGizmo();
}

function updateTitle() {
  document.title = `${isDirty() ? '• ' : ''}${doc.data.name || 'Sans nom'}${state.filePath ? ' — ' + state.filePath : ''} — FreeCAD Lite`;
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
  'Draft::Drawing': 'drawing', 'CAM::Op': 'cam',
  'PartDesign::Mirrored': 'mirrored', 'PartDesign::LinearPattern': 'linpat', 'PartDesign::PolarPattern': 'polpat', 'Mesh::Import': 'meshimp',
  'PartDesign::Hole': 'hole', 'PartDesign::Fillet': 'fillet', 'PartDesign::Chamfer': 'chamfer', 'PartDesign::Thickness': 'shell', 'Sheet::Metal': 'sheet',
};
const CAM_ICON = { contour: 'contour', pocket: 'pocket2', drill: 'drill', face: 'facing' };
const typeIcon = (o) => (o.type === 'App::Group' ? 'folder' : o.type === 'CAM::Op' ? CAM_ICON[o.props.kind] || 'cam' : o.type === 'Part::Boolean' ? ({ fuse: 'union', cut: 'cut', common: 'common', xor: 'xor' }[o.props.op]) : TYPE_ICON[o.type]);

function renderTree() {
  const host = $('#tree');
  if (solid?.active()) { solid.renderNavigator(host); return; }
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
    const r = el('div', {
      class: cls.join(' '), style: `padding-left:${(isGroup ? 0 : 8) + depth * 16}px`,
      onclick: (ev) => {
        if (r._long) { r._long = false; return; }
        // Ctrl + clic : ajoute / retire ; Maj + clic : toute la plage depuis le dernier objet choisi (comme l'Explorateur).
        const anc = state.anchor != null && doc.get(state.anchor) ? state.anchor : state.sel;
        if (ev.shiftKey && anc != null && anc !== o.id) {
          const ids = [...$('#tree').querySelectorAll('[data-id]')].map((x) => Number(x.dataset.id));
          const a = ids.indexOf(anc), b = ids.indexOf(o.id);
          if (a >= 0 && b >= 0) {
            selectMany(a < b ? ids.slice(a, b + 1) : ids.slice(b, a + 1).reverse(), { add: ev.ctrlKey || ev.metaKey, quiet: true });
            state.anchor = anc;
            return;
          }
        }
        state.anchor = o.id;
        select(o.id, { toggle: ev.ctrlKey || ev.metaKey });
      }, onmousedown: (ev) => { if (ev.shiftKey) ev.preventDefault(); }, ondblclick: () => editObject(o.id), 'data-id': String(o.id),
      oncontextmenu: (ev) => { ev.preventDefault(); contextMenuFor(o.id, ev.clientX, ev.clientY); },
      onpointerdown: (ev) => { if (ev.pointerType === 'mouse') return; clearTimeout(r._t); r._t = setTimeout(() => { r._long = true; contextMenuFor(o.id, ev.clientX, ev.clientY); }, 550); },
      onpointerup: () => clearTimeout(r._t), onpointercancel: () => clearTimeout(r._t), onpointermove: () => clearTimeout(r._t),
    },
      chevron,
      el('span', { class: 'ico', html: icon(typeIcon(o)) }),
      el('span', { class: 'name' }, o.name),
      isGroup ? el('span', { class: 'tag' }, String(doc.childrenOf(o).length)) : null,
      isTip ? el('span', { class: 'tag tip', title: 'Fonction résultante' }, 'résultat') : null,
      e?.error ? el('span', { class: 'tag err', title: e.error, html: icon('warn') }) : null,
      e?.mesh ? el('span', { class: 'tag', title: e.warning }, 'ouvert') : null,
      o.type === 'Sketcher::Sketch' && e && !e.error ? el('span', { class: 'tag ' + (e.dof === 0 ? 'ok' : '') }, e.dof === 0 ? '✓' : `${e.dof} ddl`) : null,
      o.type === 'Draft::Drawing' && e ? el('span', { class: 'tag', title: 'éléments' }, String(e.count || 0)) : null,
      o.type === 'CAM::Op' && e?.stats ? el('span', { class: 'tag', title: 'durée estimée' }, fmtMin(camMinutes(o))) : null,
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
  if (!body) list.push(...doc.objects.filter((o) => (o.type === 'Part::Boolean' || o.type === 'Draft::Drawing') && o.id !== self.id && doc.cache.get(o.id)?.profile));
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
    if (o.type === 'PartDesign::Hole' && ['tap', 'size', 'fit', 'head'].includes(k)) applyHolePreset(o);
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
    if (o.type === 'CAM::Op') {
      const k = o.props.kind;
      if (f.k === 'side' && k !== 'contour') continue;
      if (['tabs', 'tabW', 'tabH'].includes(f.k) && (k !== 'contour' || (f.k !== 'tabs' && !o.props.tabs))) continue;
      if (f.k === 'stepover' && k !== 'pocket' && k !== 'face') continue;
      if ((f.k === 'finish' || f.k === 'climb') && (k === 'drill' || k === 'face')) continue;
      if (f.k === 'peck' && k !== 'drill') continue;
      if (f.k === 'stepDown' && k === 'drill') continue;
    }
    if (o.type === 'PartDesign::Pocket' && f.k === 'length' && o.props.mode === 'through') continue;
    if (o.type === 'PartDesign::Pad' && (f.k === 'length' || f.k === 'length2') && o.props.mode === 'through') continue;
    if (o.type === 'PartDesign::Hole') {
      const p = o.props;
      if ((f.k === 'size') && p.tap === 'simple') continue;
      if (f.k === 'fit' && p.tap !== 'clearance') continue;
      if (f.k === 'diameter' && p.tap !== 'simple') continue;
      if ((f.k === 'cbDiameter' || f.k === 'cbDepth') && p.head !== 'counterbore') continue;
      if ((f.k === 'csDiameter' || f.k === 'csAngle') && p.head !== 'countersink') continue;
      if (f.k === 'depth' && p.extent === 'through') continue;
      if ((f.k === 'clearance' || f.k === 'left') && p.tap !== 'tapped') continue;
    }
    const val = getProp(o, f.k);
    if ((f.type === 'num' || f.type === 'int') && solid?.active()) {
      // Atelier Conception : expressions et paramètres dans tous les champs de valeur.
      form.append(el('label', { class: 'field' }, el('span', {}, label), solid.exprInput(o, f.k, { unit: f.unit ?? '', min: f.min, int: f.type === 'int', onChange: () => apply(f.k, getProp(o, f.k)) })));
    } else if (f.type === 'num' || f.type === 'int') {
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
    } else if (f.type === 'camtool') {
      const tools = doc.data.cam?.tools || [];
      if (!tools.length) continue;
      const sel = el('select', {}, el('option', { value: '' }, '— saisie libre —'), ...tools.map((t) => el('option', { value: String(t.number) }, CNC.toolLabel(t))));
      sel.value = val == null ? '' : String(val);
      sel.addEventListener('change', () => {
        const t = tools.find((x) => String(x.number) === sel.value);
        doc.checkpoint();
        if (t) Object.assign(o.props, CNC.paramsFromTool(t, o.props.kind)); else { o.props.tool = null; o.props.toolName = ''; }
        refresh(); renderProps();
      });
      form.append(el('label', { class: 'field' }, el('span', {}, label), sel));
    } else if (f.type === 'camsrc') {
      const cands = doc.objects.filter((x) => x.id !== o.id && x.type !== 'CAM::Op' && x.type !== 'App::Group' && (is2D(x) || doc.cache.get(x.id)?.profile || (doc.cache.get(x.id)?.shape && !doc.consumed(x.id) && !doc.bodyOf(x.id))));
      const sel = el('select', {}, el('option', { value: '' }, '— choisir —'), ...cands.map((x) => el('option', { value: String(x.id) }, `${x.name} (${is2D(x) || doc.cache.get(x.id)?.profile ? '2D' : 'solide'})`)));
      sel.value = val == null ? '' : String(val);
      sel.addEventListener('change', () => apply(f.k, sel.value === '' ? null : Number(sel.value)));
      form.append(el('label', { class: 'field' }, el('span', {}, label), sel));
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
    if (['shape', 'mode', 'support.mode', 'kind', 'size', 'diameter', 'pitch', 'through', 'tabs', 'tap', 'head', 'extent', 'fit'].includes(k)) renderProps();
    refresh();
  }));
  // Le point de reprise est pris au premier focus d'un champ.
  host.querySelectorAll('input,select').forEach((i) => i.addEventListener('focus', () => { if (!host._cp) { doc.checkpoint(); host._cp = true; updateUndo(); } }, { once: true }));
  if (!is2D(o) && o.type !== 'CAM::Op' && !doc.bodyOf(o.id)) {
    const col = el('input', { type: 'color', value: o.props.color || '#cccccc' });
    col.addEventListener('change', () => { doc.checkpoint(); o.props.color = col.value; refresh(); });
    host.append(el('div', { class: 'form' }, el('label', { class: 'field colorline' }, el('span', {}, 'Couleur'), col)));
  }
  const acts = el('div', { class: 'actions' });
  if (o.type === 'Sketcher::Sketch') acts.append(btn('editsketch', 'Éditer l\'esquisse', () => openSketch(o.id), 'primary'));
  else if (o.type === 'Draft::Drawing') {
    acts.append(btn('drawing', 'Éditer le dessin', () => openDrawing(o.id), 'primary'));
    acts.append(btn('dxfout', 'Exporter DXF', () => saveFile(fileBase(o.name) + '.dxf', 'application/dxf', DR.toDXF(o.props.data))));
    acts.append(btn('dxfout', 'Exporter SVG', () => saveFile(fileBase(o.name) + '.svg', 'image/svg+xml', DR.toSVG(o.props.data))));
    acts.append(btn('gcode', 'Vers CNC Studio', () => cncDialog(o.id)));
  } else if (o.type === 'CAM::Op') {
    acts.append(btn('play', 'Simuler', () => camSimulate([o.id]), 'primary'));
    acts.append(btn('gcode', 'G-code…', () => camExport([o.id])));
  }
  if (o.type === 'Draft::Drawing' || o.type === 'Sketcher::Sketch') { /* rien de plus */ } else if (SCHEMAS[o.type]?.length) acts.append(btn('editsketch', 'Modifier…', () => editObject(o.id)));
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
  acts.append(btn('trash', 'Supprimer', () => deleteObjects([...state.sels]), 'danger'));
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
  if (solid?.active()) { solid.genericPanel(o, { isNew }); return; }
  const snapshot = isNew ? null : doc.snapshot();
  if (!isNew) doc.checkpoint();
  let accepted = false;
  const body = el('div');
  const rebuild = () => { body.innerHTML = ''; body.append(buildForm(o, (k) => { if (['shape', 'mode', 'kind', 'size', 'diameter', 'pitch', 'through', 'tap', 'head', 'extent', 'fit'].includes(k)) rebuild(); live(); })); body.append(errLine); };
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
  if (solid?.active()) { solid.edit(id); return; }
  if (o.type === 'Sketcher::Sketch') { openSketch(id); return; }
  if (o.type === 'Draft::Drawing') { openDrawing(id); return; }
  if (!SCHEMAS[o.type]?.length) return;
  taskDialog(o);
}

// Suppression d'un ou plusieurs objets, avec ou sans les objets qui en dépendent.
async function deleteObjects(idsIn) {
  const ids = (idsIn || []).filter((id) => doc.get(id));
  if (!ids.length) { toast('Sélectionnez d\'abord ce qu\'il faut supprimer.', true); return; }
  const deps = [...new Set(ids.flatMap((id) => doc.dependents(id)))].filter((id) => !ids.includes(id));
  const names = ids.map((id) => doc.get(id).name);
  const body = el('div', {},
    el('p', {}, ids.length === 1 ? `Supprimer « ${names[0]} » ?` : `Supprimer ${ids.length} objets : ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''} ?`),
    ids.some((id) => doc.get(id).type === 'PartDesign::Body') ? el('p', { class: 'hint' }, 'Un corps est supprimé avec toutes ses fonctions et esquisses.') : null,
    ids.some((id) => doc.get(id).type === 'App::Group') ? el('p', { class: 'hint' }, 'Supprimer un groupe garde ses pièces.') : null,
    deps.length ? el('p', { class: 'hint' }, `Utilisé par : ${deps.map((d) => doc.get(d).name).join(', ')}. Vous pouvez les supprimer aussi, ou les garder (ils passeront en erreur).`) : null,
    el('p', { class: 'hint' }, 'Annuler (flèche en haut, Ctrl+Z) récupère tout.'));
  const go = (withDeps) => {
    closeDialog();
    doc.checkpoint();
    const gone = doc.removeMany(ids, withDeps);
    setSelection([]);
    refresh();
    toast(`${gone.length} objet(s) supprimé(s).`);
  };
  const buttons = [{ label: 'Annuler', action: closeDialog }];
  if (deps.length) buttons.push({ label: 'Garder les dépendants', action: () => go(false) }, { label: `Tout supprimer (${ids.length + deps.length})`, danger: true, action: () => go(true) });
  else buttons.push({ label: 'Supprimer', danger: true, action: () => go(false) });
  openDialog({ title: 'Supprimer', body, buttons });
}
const deleteObject = (id) => deleteObjects([id]);
const deleteSelection = () => deleteObjects(state.sels.length ? state.sels : state.sel != null ? [state.sel] : []);

function pickSketch({ inBody = null } = {}) {
  const sel = doc.get(state.sel);
  if (sel?.type === 'Sketcher::Sketch' && (!inBody || inBody.props.features.includes(sel.id))) return sel.id;
  if (!inBody && (sel?.type === 'Part::Boolean' || sel?.type === 'Draft::Drawing') && doc.cache.get(sel.id)?.profile) return sel.id;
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
const isOperand = (o) => o && !['App::Group', 'PartDesign::Body', 'CAM::Op'].includes(o.type) && (is2D(o) || !doc.bodyOf(o.id)) && !doc.consumed(o.id);
const operandId = (id) => (is2D(doc.get(id)) ? id : displayIdOf(id));

function partBoolean(op) {
  const pool = doc.objects.filter((o) => isOperand(o) && (is2D(o) ? o.visible : true));
  let ids = state.sels.map(operandId).filter((id, i, a) => a.indexOf(id) === i && isOperand(doc.get(id)));
  if (ids.length < 2) {
    const hist = state.history.map(operandId).filter((id, i, a) => a.indexOf(id) === i && isOperand(doc.get(id)));
    ids = hist.length >= 2 ? hist.slice(-2) : pool.slice(-2).map((o) => o.id);
  }
  if (ids.length < 2) { toast('Il faut deux objets : sélectionnez-les (mode Multiple), ou touchez-les l\'un après l\'autre.', true); return; }
  const [base, ...tools] = ids;
  const flat = ids.map((id) => doc.get(id)).filter((o) => is2D(o) || doc.cache.get(o.id)?.profile);
  if (flat.length && flat.length !== ids.length) { toast('Combinez des esquisses entre elles, ou des volumes et surfaces entre eux (extrudez d\'abord l\'esquisse).', true); return; }
  const keepMulti = state.multi;
  state.multi = false;
  const made = create('Part::Boolean', { op, base, tools, color: doc.get(base)?.props.color }, { name: BOOL_NAMES[op], dialog: ids.length === 2 && !keepMulti });
  // Les esquisses utilisées sont masquées, comme dans FreeCAD.
  for (const id of ids) { const x = doc.get(id); if (is2D(x)) x.visible = false; }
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
  if (solid?.active()) { solid.run('sketch'); return; }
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
  if (solid?.active()) solid.onSketchOpen(id);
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
  solid?.onSketchLeave();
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
  solid?.updatePalette();
}
const TOOL_NAMES = { select: 'sélection', line: 'ligne', rect: 'rectangle', circle: 'cercle', arc: 'arc', point: 'point', trim: 'ajuster (cliquez le morceau à enlever)' };

// Outils d'esquisse : décaler la sélection, projeter le contour du solide, congé / chanfrein d'un coin.
async function sketchOffset() {
  if (!editor.selected().geos.some((g) => g >= 0)) { toast('Décaler : sélectionnez d\'abord les lignes, arcs ou cercles (cadre ou clics).', true); return; }
  const d = await askNumber('Décaler de (positif : vers l\'extérieur)', 2, 'mm');
  if (d == null || Number.isNaN(d) || Math.abs(d) < 1e-9) return;
  offsetSelection(editor, d);
}
function sketchProject() { projectUnderlay(editor); }
async function sketchCorner(kind) {
  const { pts } = editor.selected();
  if (pts.length !== 1) { toast(`${kind === 'fillet' ? 'Congé' : 'Chanfrein'} : sélectionnez le point de coin entre deux lignes.`, true); return; }
  const v = await askNumber(kind === 'fillet' ? 'Rayon du congé' : 'Distance du chanfrein', 2, 'mm');
  if (v == null || !(v > 0)) return;
  cornerAt(editor, pts[0], v, kind);
}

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
      [T('trim', 'trim', 'Ajuster'), { ic: 'offset', label: 'Décaler', action: sketchOffset }, { ic: 'views', label: 'Projeter', action: sketchProject },
        { ic: 'fillet', label: 'Congé', action: () => sketchCorner('fillet') }, { ic: 'chamfer', label: 'Chanfrein', action: () => sketchCorner('chamfer') }],
      [{ ic: 'trash', label: 'Supprimer', action: () => editor.deleteSelection() }, { ic: 'fit', label: 'Ajuster la vue', action: () => editor.fit() },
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
    { ic: 'trash', label: 'Supprimer', action: deleteSelection },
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
  if (state.wb === 'draft') {
    const selDrawing = () => { const o = doc.get(state.sel); if (o?.type === 'Draft::Drawing') return o; const all = doc.objects.filter((x) => x.type === 'Draft::Drawing'); return all.length === 1 ? all[0] : null; };
    return [
      [{ ic: 'newdrawing', label: 'Nouveau dessin', action: newDrawingDialog },
        { ic: 'drawing', label: 'Éditer', action: () => { const o = selDrawing(); if (o) openDrawing(o.id); else toast('Sélectionnez un dessin.', true); } },
        { ic: 'views', label: 'Mise en plan', action: viewsDialog },
        { ic: 'dxfin', label: 'Importer DXF', action: () => importDXF(null) },
        { ic: 'dxfout', label: 'Exporter DXF', action: () => { const o = selDrawing(); if (o) saveFile(fileBase(o.name) + '.dxf', 'application/dxf', DR.toDXF(o.props.data)); else toast('Sélectionnez un dessin.', true); } }],
      [{ ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }, { ic: 'trash', label: 'Supprimer', action: deleteSelection }],
      [{ ic: 'extrude', label: 'Extrusion', action: () => partFromSketch('Part::Extrusion') }, { ic: 'revolve', label: 'Révolution', action: () => partFromSketch('Part::Revolution') }],
      BOOL_TOOLS,
    ];
  }
  if (state.wb === 'cam') {
    return [
      [{ ic: 'contour', label: 'Contournage', action: () => camOp('contour') }, { ic: 'pocket2', label: 'Poche', action: () => camOp('pocket') },
        { ic: 'drill', label: 'Perçage', action: () => camOp('drill') }, { ic: 'facing', label: 'Surfaçage', action: () => camOp('face') }],
      [{ ic: 'play', label: 'Simuler', action: () => camSimulate(state.sels.filter((i) => doc.get(i)?.type === 'CAM::Op')) },
        { ic: 'gcode', label: 'G-code', action: () => camExport(state.sels.filter((i) => doc.get(i)?.type === 'CAM::Op')) },
        { ic: 'menu', label: 'CNC Studio', action: () => cncDialog() }],
      D?.cncEtat ? [{ ic: 'machine', label: 'Machine', on: !!doc.data.cam?.machine, action: cncMachineDialog }] : null,
      [{ ic: 'newsketch', label: 'Esquisse', action: newSketch }, { ic: 'newdrawing', label: 'Dessin', action: newDrawingDialog },
        { ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }, { ic: 'trash', label: 'Supprimer', action: deleteSelection }],
    ];
  }
  if (state.wb === 'sketcher') {
    return [
      [{ ic: 'newsketch', label: 'Nouvelle esquisse', action: newSketch },
        { ic: 'editsketch', label: 'Éditer', action: () => { const o = doc.get(state.sel); if (o?.type === 'Sketcher::Sketch') openSketch(o.id); else toast('Sélectionnez une esquisse.', true); } },
        { ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }, { ic: 'trash', label: 'Supprimer', action: deleteSelection }],
      BOOL_TOOLS,
      [{ ic: 'extrude', label: 'Extrusion', action: () => partFromSketch('Part::Extrusion') }, { ic: 'revolve', label: 'Révolution', action: () => partFromSketch('Part::Revolution') }],
    ];
  }
  const body = (cb) => () => cb(activeBody(false));
  return [
    [{ ic: 'multi', label: 'Multiple', on: state.multi, action: toggleMulti }, { ic: 'trash', label: 'Supprimer', action: deleteSelection }, ...ARRANGE, ...JOIN],
    [{ ic: 'body', label: 'Corps', action: () => { doc.checkpoint(); const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps'); doc.data.activeBody = b.id; state.sel = b.id; refresh(); toast('Corps créé et activé.'); } },
      { ic: 'newsketch', label: 'Esquisse', action: newSketch }],
    [{ ic: 'pad', label: 'Protrusion', action: () => pdSketchFeature('PartDesign::Pad') }, { ic: 'pdrevolution', label: 'Révolution', action: () => pdSketchFeature('PartDesign::Revolution') },
      { ic: 'addprim', label: 'Primitive +', action: body((b) => create('PartDesign::Additive', {}, { body: b || activeBody() })) }],
    [{ ic: 'pocket', label: 'Cavité', action: () => pdSketchFeature('PartDesign::Pocket') }, { ic: 'groove', label: 'Rainure', action: () => pdSketchFeature('PartDesign::Groove') },
      { ic: 'subprim', label: 'Primitive −', action: body((b) => { if (!b || !doc.cache.get(b.id)?.shape) { toast('Le corps n\'a pas encore de solide.', true); return; } create('PartDesign::Subtractive', { shape: 'cylinder', a: 3, b: 30, c: 0 }, { body: b }); }) },
      { ic: 'hole', label: 'Perçage', action: () => pdSketchFeature('PartDesign::Hole') }],
    [{ ic: 'mirrored', label: 'Symétrie', action: () => pdTransformed('PartDesign::Mirrored') }, { ic: 'linpat', label: 'Rép. linéaire', action: () => pdTransformed('PartDesign::LinearPattern') },
      { ic: 'polpat', label: 'Rép. circulaire', action: () => pdTransformed('PartDesign::PolarPattern') }],
  ];
}

function buildToolbar() {
  const bar = $('#toolbar');
  const scroll = bar.scrollLeft;
  bar.innerHTML = '';
  if (solid?.active()) {
    solid.ribbon(bar);
    $('#wb').value = state.wb;
    $('#wb').disabled = !!state.editing;
    return;
  }
  bar.classList.remove('ribbon');
  toolbarItems().filter(Boolean).forEach((group, gi) => {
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
    ['Nouveau document', async () => { if (await confirmBox('Nouveau', 'Fermer le document courant ? (pensez à l\'enregistrer)', 'Nouveau')) { leaveSketch(false); doc.load({ version: 1, name: 'Sans nom', nextId: 1, objects: [], activeBody: null }); state.sel = null; state.filePath = null; state.markSaved = true; refresh(true); } }],
    ['Ouvrir… (.fcl, .obj, .glb, .dxf)', openFile],
    ['Importer un maillage… (.obj, .glb)', importMesh],
    ...(D ? [['Enregistrer (Ctrl+S)', () => saveDocument(false)], ['Enregistrer sous… (.fcl)', () => saveDocument(true)]] : [['Enregistrer… (.fcl)', () => saveDocument(true)]]),
    ['Renommer le document', async () => { const n = await askText('Nom du document', doc.data.name); if (n) { doc.data.name = n; refresh(); } }],
    ['Exporter en STL', () => exportMesh('stl')],
    ['Exporter en OBJ', () => exportMesh('obj')],
    ['Exporter en GLB (glTF)', () => exportMesh('glb')],
    ...(occAvailable() ? [['Exporter en STEP (moteur exact)', exportStep], ['Importer un STEP…', () => (D ? desktopPick('step', { into: true }) : pickFile('.step,.stp', { into: true }))]] : []),
    ['Envoyer vers CNC Studio…', () => cncDialog()],
    ['Exemple : bride (Part Design)', () => loadExample(exampleFlange(), 'partdesign')],
    ['Exemple : booléens (Part)', () => loadExample(exampleBooleans(), 'part')],
    ['Configuration…', configDialog],
    ['Aide', showHelp],
    ...(D ? [
      ['Mise à jour…', () => updateDialog({ el, openDialog, closeDialog, toast })],
      ['Créer un raccourci sur le Bureau', async () => { const r = await D.shortcut(); toast(r.ok ? 'Raccourci créé sur le Bureau.' : (r.msg || 'Création du raccourci impossible.'), !r.ok); }],
      ['Ouvrir le dossier des données', () => D.openDataDir()],
    ] : []),
    ['À propos', async () => openDialog({ title: 'FreeCAD Lite ' + VERSION, body: el('div', {}, el('p', {}, `Version allégée inspirée de FreeCAD pour ${D ? 'Windows' : 'Android et navigateur'} : ateliers Part, Part Design, Sketcher, Dessin (Draft), Usinage (CAM) et Conception (interface inspirée de SolidCraft).`), D ? el('p', { class: 'hint' }, await D.info().then((i) => `Application ${i.version} · moteur Electron ${i.electron} · données : ${i.dataDir}`)) : null, el('p', {}, 'Moteur géométrique : Manifold (maillages exacts et robustes). Affichage : Three.js. Tout le calcul est fait sur l\'appareil.'), el('p', { class: 'hint' }, 'Projet indépendant, non affilié à l\'équipe FreeCAD ni au projet SolidCraft.')), buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] })],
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
  <p><b>Supprimer</b> : bouton Supprimer, touche Suppr ou menu contextuel. Si d'autres objets en dépendent, choisissez de les garder (ils sont réparés quand c'est possible) ou de tout supprimer. Annuler (Ctrl+Z) rétablit.</p>
  <p><b>Sélection multiple</b> : <b>bouton droit glissé</b> = cadre de sélection (vers la droite : pièces entièrement dans le cadre ; vers la gauche : pièces touchées), dans la vue 3D, l'esquisse et le dessin. <b>Maj</b> ou <b>Ctrl + clic</b> : ajouter ou retirer une pièce ; Maj ou Ctrl en relâchant le cadre : ajouter à la sélection. Arborescence : Ctrl + clic ajoute, Maj + clic prend toute la plage. Déplacer la vue : bouton du milieu ou Maj + glisser. Au doigt : bouton <i>Multiple</i>.</p>
  <p><b>Menu contextuel</b> : clic droit sans glisser (ou appui long au doigt) sur une pièce, une ligne de l'arborescence ou le fond de la vue. Dans <i>Configuration</i> (menu ☰), choisissez droitier ou gaucher : les boutons de la souris sont alors inversés.</p>
  <p><b>Reprise du travail</b> : le projet est sauvegardé en continu et rouvert tel quel au lancement suivant (réglable dans Configuration). Sur Windows, la fermeture de la fenêtre propose d'enregistrer le fichier s'il a été modifié.</p>
  <p><b>Dessin (Draft)</b> : dessin industriel 2D à la manière d'AutoCAD. Tapez les commandes dans la ligne du bas (L ligne, PL polyligne, REC rectangle, C cercle, A arc, POL polygone, T texte, H hachures, DLI/DAL/DRA/DDI cotes, M déplacer, CO copier, RO rotation, SC échelle, MI miroir, O décaler, TR ajuster, EX prolonger, F raccord, CHA chanfrein, AR réseau, X décomposer, J joindre, E effacer, AIDE) ou utilisez les boutons. Coordonnées : <i>x,y</i>, <i>@dx,dy</i>, <i>@distance&lt;angle</i>, ou une distance seule dans la direction du curseur. Accrochages (F3) : extrémité, milieu, centre, quadrant, intersection, perpendiculaire ; Ortho (F8), grille (F7). Calques avec couleur, type de ligne (continu, caché, axe) et épaisseur ; cadre et cartouche A4 à A1 ; import et export DXF, export SVG. <i>Mise en plan</i> : vues de face, dessus, côtés et isométrique d'un solide, en projection européenne, avec arêtes cachées et axes. Les contours fermés d'un dessin s'extrudent ou se tournent comme une esquisse.</p>
  <p><b>Usinage (CAM)</b> : sélectionnez une esquisse, un dessin, une forme 2D ou un solide, puis Contournage (extérieur, intérieur ou sur le trait, pattes de maintien), Poche (avec îlots), Perçage (centres des cercles, débourrage) ou Surfaçage. Réglez la fraise, les profondeurs, l'avance et la broche. <i>Simuler</i> fait suivre le parcours à la fraise ; <i>G-code</i> crée le programme (.nc, G21/G90, M3/M5, pause M0 au changement d'outil). Vérifiez toujours un programme à vide avant d'usiner.</p>
  <p><b>CNC Studio (Windows)</b> : dans l'atelier Usinage, <i>Machine</i> lit les machines, profils et outils de CNC Studio dans son dossier de données (trouvé automatiquement à côté de FreeCAD Lite, sinon Configuration → CNC Studio). La simulation tient compte de la course (boîte verte, rouge si le programme dépasse), des vitesses et accélérations des axes et des limites de broche ; chaque opération peut prendre un outil de la bibliothèque. Dans la fenêtre <i>Envoyer vers CNC Studio</i>, l'adresse est lue dans les réglages de CNC Studio et le bouton « Lancer CNC Studio » le démarre s'il est fermé.</p>
  <p><b>Conception</b> (atelier à la manière de SolidCraft, même document que les autres ateliers) : interface sombre avec ruban à onglets (Modèle, Insérer, Inspecter, Fabriquer, Vue), navigateur à gauche, <i>historique</i> en bas et panneau de fonction à droite avec aperçu en direct. <i>Nouvelle esquisse</i> : cliquez un plan de l'origine ou une face plane ; L ligne, R rectangle, C cercle, D cote, X construction, puis <i>Terminer l'esquisse</i>. <b>E</b> Extrusion (Joindre, Couper, Intersection, Nouveau corps ; un côté, symétrique, deux côtés, à travers tout), Révolution, <b>H</b> Perçage sur la face cliquée (simple, passage de vis ISO, taraudé avec vrai filet, lamage, fraisure), répétitions, symétrie, Combiner, Plan décalé. <b>Paramètres</b> : tapez « nom = valeur » dans n'importe quel champ (ou une cote d'esquisse), puis des expressions (« largeur / 2 + 3 mm », « Extrusion.length »). Historique : glissez le marqueur pour revenir en arrière, double-clic pour modifier une étape, clic droit pour la désactiver. <b>S</b> : recherche de commandes. Souris : <b>bouton droit glissé = orbite</b>, bouton du milieu = déplacer, molette = zoom vers le curseur, bouton gauche = sélection (glissé : cadre), <b>appui long</b> = sélectionner ce qui est caché dessous, clic droit = menu. Clavier : Ctrl+1…7 vues, Ctrl+8 vue normale, Origine = accueil, F6 = ajuster, flèches = tourner de 15°, I mesurer, A apparence, V afficher/masquer, F2 renommer, Échap annuler.</p>
  <p><b>Congé, Chanfrein, Coque</b> (atelier Conception, onglet Modèle) : lancez la commande puis cliquez les arêtes (ou les faces à ouvrir pour la coque) ; un nouveau clic retire. Version Windows : moteur exact OpenCascade, toute arête et toute face. Ailleurs : calcul maillé pour les arêtes droites entre deux faces planes et les arêtes circulaires, coque approchée.</p>
  <p><b>Tôlerie</b> (onglet Tôlerie) : <i>Plaque de base</i> à partir d'une esquisse fermée (épaisseur, rayon de pliage, coefficient K), <i>Bord tombé</i> au clic sur une arête droite (longueur, angle, vers le haut ou le bas), <i>Mise à plat</i> en dessin 2D (lignes de pliage sur le calque Axes), export DXF ou envoi au laser de CNC Studio.</p>
  <p><b>Outils d'esquisse</b> : <i>Ajuster</i> (T, clic sur le morceau à enlever), <i>Décaler</i> (O, copie de la sélection à une distance), <i>Projeter</i> (P, contour du solide sous l'esquisse), <i>Congé</i> et <i>Chanfrein de coin</i> (point de coin sélectionné).</p>
  <p><b>STEP</b> (version Windows) : menu ☰ → Importer un STEP / Exporter en STEP (corps et primitives).</p>
  <p class="hint">Limites : solides maillés dans le moteur principal ; le moteur exact (Windows) sert aux congés, chanfreins, coques et au STEP. Pas d'import FCStd.</p>`;
  openDialog({ title: 'Aide', body: b, wide: true, buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] });
}

function setWorkbench(wb) {
  const was = state.wb;
  if (was === 'conception' && wb !== 'conception') { state.wb = wb; solid?.leave(); }
  state.wb = wb;
  if (wb === 'conception' && was !== 'conception' && solid) solid.enter();
  if (viewer) viewer.boxPaths = wb === 'cam';   // le cadre de sélection prend aussi les parcours d'usinage
  try { localStorage.setItem('fclite.wb', wb); } catch (e) { /* */ }
  buildToolbar();
  if (was !== wb && (was === 'conception' || wb === 'conception') && viewer) { renderTree(); updateViewer(false); }
}

// ---------- Retour Android ----------
window.fcBack = () => {
  if (!$('#menu').hidden) { $('#menu').hidden = true; return true; }
  if (dialogClose) { closeDialog(); return true; }
  if ($('#ctxMenu') && !$('#ctxMenu').hidden) { $('#ctxMenu').hidden = true; return true; }
  if (state.drafting) { if (draft.waiting || draft.sel.size) draft.cancel(true); else draft.close(); return true; }
  if (camSim) { stopSim(); return true; }
  if (state.editing) {
    if (editor.draft) { editor.finishDraft(); editor.render(); return true; }
    if (editor.tool !== 'select') { editor.setTool('select'); buildToolbar(); return true; }
    leaveSketch(); return true;
  }
  if (state.sel != null) { select(null); return true; }
  return false;
};


// ---------- Atelier Dessin (Draft) ----------
function newDrawing(entities = null, { name = 'Dessin', scale = 1, support = { mode: 'XY', offset: 0 }, hidden = false, open = true } = {}) {
  doc.checkpoint();
  const data = DR.newDrawingData();
  if (entities) { let id = 1; data.entities = entities.map((e) => ({ ...e, id: id++ })); data.nextId = id; }
  data.dim.scale = scale;
  const o = doc.add('Draft::Drawing', { data, support }, name);
  if (hidden) o.visible = false;
  setSelection([o.id]);
  refresh();
  if (open) openDrawing(o.id);
  return o;
}

function newDrawingDialog() {
  let plane = 'XY';
  const opts = [['XY', 'Plan XY (dessus)'], ['XZ', 'Plan XZ (face)'], ['YZ', 'Plan YZ (côté)']];
  const list = el('div', { class: 'plane-list' });
  for (const [v, t] of opts) {
    const b = el('button', { class: 'plane' + (v === plane ? ' on' : ''), onclick: () => { plane = v; list.querySelectorAll('.plane').forEach((x) => x.classList.toggle('on', x === b)); } }, t);
    list.append(b);
  }
  const fmtSel = el('select', {}, el('option', { value: '' }, 'Sans cadre'), ...Object.keys(DR.SHEETS).map((k) => el('option', { value: k }, `Cadre ${k} paysage avec cartouche`)));
  openDialog({
    title: 'Nouveau dessin',
    body: el('div', {}, list, el('label', { class: 'field' }, el('span', {}, 'Feuille'), fmtSel),
      el('p', { class: 'hint' }, 'Dessin 2D façon AutoCAD : calques, accrochages, ligne de commande, cotes, hachures, DXF. Ses contours fermés peuvent être extrudés, tournés ou usinés.')),
    buttons: [{ label: 'Annuler', action: closeDialog }, {
      label: 'Créer', primary: true, action: () => {
        closeDialog();
        const ents = fmtSel.value ? DR.titleBlock(fmtSel.value, { titre: doc.data.name }) : null;
        newDrawing(ents, { support: { mode: plane, offset: 0 } });
      },
    }],
  });
}

function openDrawing(id) {
  const o = doc.get(id);
  if (!o || o.type !== 'Draft::Drawing') return;
  if (state.editing) leaveSketch(false);
  stopSim();
  closeDialog();
  $('#menu').hidden = true;
  state.drafting = id;
  setSelection([id]);
  draft.open(id);
}

function closeDrawing() {
  state.drafting = null;
  refresh();
  viewer.resize();
}

// Traits d'un dessin dans la vue 3D (sur son plan, à l'échelle réelle).
function drawingSegments(o) {
  const d = o.props.data || {};
  const sc = d.dim?.scale || 1;
  const m = sketchMatrix(o.props.support);
  const lay = new Map((d.layers || []).map((l) => [l.name, l]));
  const segs = [], cons = [];
  const v = new Vector3();
  let budget = 200000;
  for (const e of d.entities || []) {
    const L = lay.get(e.layer);
    if (L?.visible === false || ['Cartouche', 'Textes', 'Cotes', 'Hachures'].includes(e.layer)) continue;
    const lt = e.lt && e.lt !== 'bylayer' ? e.lt : L?.lt || 'continuous';
    const arr = lt === 'continuous' ? segs : cons;
    for (const pl of DR.tessellate(e)) {
      const pts = e.closed || e.type === 'circle' ? pl.concat([pl[0]]) : pl;
      for (let i = 0; i + 1 < pts.length && budget > 0; i++, budget--) {
        v.set(pts[i][0] / sc, pts[i][1] / sc, 0).applyMatrix4(m); arr.push(v.x, v.y, v.z);
        v.set(pts[i + 1][0] / sc, pts[i + 1][1] / sc, 0).applyMatrix4(m); arr.push(v.x, v.y, v.z);
      }
    }
  }
  return { segs: new Float32Array(segs), constr: new Float32Array(cons) };
}

async function viewsDialog() {
  const shapes = doc.displayShapes();
  if (!shapes.length) { toast('Aucun solide visible à mettre en plan.', true); return; }
  const chosen = state.sels.map((i) => displayIdOf(i)).filter((i) => shapes.some((x) => x.id === i));
  const list = chosen.length ? shapes.filter((x) => chosen.includes(x.id)) : shapes;
  const checks = {};
  const box = el('div', { class: 'checklist' });
  for (const [k, t] of Object.entries(DR.VIEW_LABELS)) {
    const cb = el('input', { type: 'checkbox' });
    cb.checked = ['front', 'top', 'left', 'iso'].includes(k);
    checks[k] = cb;
    box.append(el('label', { class: 'field check' }, cb, el('span', {}, t)));
  }
  const fmtSel = el('select', {}, ...Object.keys(DR.SHEETS).map((k) => el('option', { value: k }, k + ' paysage')), el('option', { value: '' }, 'Sans cadre (échelle 1:1)'));
  fmtSel.value = 'A3';
  const scSel = el('select', {}, el('option', { value: 'auto' }, 'Automatique (la plus grande qui tient)'), ...DR.STD_SCALES.map((v) => el('option', { value: String(v) }, DR.scaleLabel(v))));
  const hid = el('input', { type: 'checkbox' }); hid.checked = true;
  const axes = el('input', { type: 'checkbox' }); axes.checked = true;
  const titre = el('input', { type: 'text', value: list.length === 1 ? list[0].name : doc.data.name });
  const auteur = el('input', { type: 'text', value: '' });
  const mat = el('input', { type: 'text', value: '' });
  const F = (l, i) => el('label', { class: 'field' }, el('span', {}, l), i);
  openDialog({
    title: 'Mise en plan : vues projetées',
    body: el('div', {},
      el('p', { class: 'hint' }, `${list.length} objet(s) : ${list.slice(0, 4).map((x) => x.name).join(', ')}${list.length > 4 ? '…' : ''}. Projection européenne : le dessus sous la face, la vue de gauche à droite.`),
      el('div', { class: 'field' }, el('span', {}, 'Vues'), box), F('Format', fmtSel), F('Échelle', scSel),
      el('label', { class: 'field check' }, hid, el('span', {}, 'Arêtes cachées en traits interrompus')),
      el('label', { class: 'field check' }, axes, el('span', {}, 'Axes des trous et des cylindres')),
      F('Titre', titre), F('Dessiné par', auteur), F('Matière', mat)),
    buttons: [{ label: 'Annuler', action: closeDialog }, {
      label: 'Créer la mise en plan', primary: true, action: () => {
        const keys = Object.keys(checks).filter((k) => checks[k].checked);
        if (!keys.length) { toast('Choisissez au moins une vue.', true); return; }
        closeDialog();
        toast('Calcul des vues…');
        setTimeout(() => {
          try {
            const r = layoutViewsFor(list.map((x) => x.id), keys, { format: fmtSel.value, scale: scSel.value === 'auto' ? 'auto' : +scSel.value, hidden: hid.checked, axes: axes.checked, info: { titre: titre.value, auteur: auteur.value, matiere: mat.value } });
            newDrawing(r.entities, { name: 'Mise en plan ' + (titre.value || ''), scale: r.scale, hidden: true });
            draft.log(`Mise en plan à l'échelle ${DR.scaleLabel(r.scale)} : ${r.entities.length} éléments. Ajoutez les cotes (DLI, DRA, DDI) puis exportez en DXF ou SVG (menu Fichier).`);
          } catch (e) { toast('Mise en plan impossible : ' + e.message, true); console.warn(e); }
        }, 30);
      },
    }],
  });
}

function layoutViewsFor(ids, keys, opts) {
  const meshes = ids.map((id) => doc.entryMesh(id)).filter(Boolean);
  if (!meshes.length) throw new Error('Aucun maillage');
  return DR.layoutViews(meshes, keys, opts);
}

function importDXF(intoId = null) {
  const go = (name, buffer) => handleFile(name, buffer, { drawing: intoId });
  if (D) { desktopOpen('dxf').then((f) => f && go(f.name, f.buffer)).catch((e) => toast('Ouverture impossible : ' + e.message, true)); return; }
  const inp = el('input', { type: 'file', accept: '.dxf,application/dxf,image/vnd.dxf,text/plain' });
  inp.addEventListener('change', () => { const f = inp.files[0]; if (f) f.arrayBuffer().then((b) => go(f.name, b)); });
  inp.click();
}

function loadDXF(name, buffer, intoId) {
  const text = new TextDecoder(/AC10(1[5-9]|2\d|3\d)/.test(new TextDecoder('latin1').decode(new Uint8Array(buffer).subarray(0, 2000))) ? 'utf-8' : 'windows-1252').decode(buffer);
  if (intoId != null && state.drafting === intoId) { try { draft.importDXF(text); } catch (e) { draft.log('Import impossible : ' + e.message); } return; }
  const { data, unsupported } = DR.fromDXF(text);
  if (!data.entities.length) { toast('Aucune entité lisible dans ce DXF.', true); return; }
  doc.checkpoint();
  const o = doc.add('Draft::Drawing', { data, support: { mode: 'XY', offset: 0 } }, name.replace(/\.dxf$/i, ''));
  setSelection([o.id]);
  refresh();
  openDrawing(o.id);
  if (unsupported.length) draft.log(`Ignorés : ${unsupported.map(([t, n]) => `${n} ${t}`).join(', ')}.`);
}

function draftMenuItems(ids) {
  const o = ids.length === 1 ? doc.get(ids[0]) : null;
  const solids = ids.filter((i) => doc.cache.get(displayIdOf(i))?.shape || doc.cache.get(displayIdOf(i))?.mesh);
  return [
    solids.length ? { ic: 'views', label: 'Mise en plan (vues projetées)…', action: viewsDialog } : null,
    o?.type === 'Draft::Drawing' ? { ic: 'dxfout', label: 'Exporter en DXF', action: () => saveFile(fileBase(o.name) + '.dxf', 'application/dxf', DR.toDXF(o.props.data)) } : null,
    o && (is2D(o) || doc.cache.get(o.id)?.profile || doc.cache.get(displayIdOf(o.id))?.shape) ? { ic: 'send', label: 'Envoyer vers CNC Studio…', action: () => cncDialog(o.id) } : null,
  ].filter(Boolean);
}


// ---------- Liaison avec CNC Studio (Windows) ----------
const camMinCache = new WeakMap();
function camMinutes(o) {
  const e = doc.cache.get(o.id);
  if (!e?.path) return 0;
  const mach = doc.data.cam?.machine || null;
  const key = JSON.stringify([mach?.name, mach?.axes, o.props.feed, o.props.plunge]);
  const c = camMinCache.get(e.path);
  if (c && c.key === key) return c.v;
  const tl = CNC.timeline(e.path, o.props, mach);
  const v = tl[tl.length - 1] || 0;
  camMinCache.set(e.path, { key, v });
  return v;
}

function cncConfigBlock() {
  const st = el('p', { class: 'hint' }, 'Recherche de CNC Studio…');
  const maj = async () => {
    try {
      const e = await D.cncEtat();
      const m = doc.data.cam?.machine;
      st.textContent = `${e.dossier ? 'Données de CNC Studio : ' + e.dossier : 'Dossier de CNC Studio non trouvé à côté de FreeCAD Lite.'}${m ? ` · Machine de l'atelier Usinage : ${m.name}` : ''}`;
    } catch (x) { st.textContent = x.message; }
  };
  maj();
  return el('div', {},
    el('p', { class: 'hint' }, 'Les machines et outils de CNC Studio servent à la simulation de l\'atelier Usinage (ses fichiers sont seulement lus). L\'adresse et le code PIN pour les envois se règlent dans la fenêtre « Envoyer vers CNC Studio ».'),
    st,
    el('div', { class: 'actions tight' },
      el('button', { class: 'act', onclick: async () => { try { const d = await D.cncChoisirDossier(); if (d) { toast('Dossier de CNC Studio : ' + d); maj(); } } catch (x) { toast(x.message, true); } } }, 'Dossier de CNC Studio…'),
      el('button', { class: 'act', onclick: () => { closeDialog(); cncMachineDialog(); } }, 'Machine de l\'atelier Usinage…')));
}

async function cncMachineDialog() {
  let data;
  try { data = await D.cncDonnees(); } catch (x) {
    openDialog({
      title: 'Machine CNC Studio',
      body: el('div', {}, el('p', {}, x.message + '.'), el('p', { class: 'hint' }, 'Indiquez le dossier où se trouve CNC_Studio.exe (ou son dossier CNC_Studio_donnees). Les fichiers de CNC Studio sont seulement lus, jamais modifiés.')),
      buttons: [{ label: 'Fermer', action: closeDialog }, { label: 'Choisir le dossier…', primary: true, action: async () => { try { if (await D.cncChoisirDossier()) { closeDialog(); cncMachineDialog(); } } catch (e) { toast(e.message, true); } } }],
    });
    return;
  }
  const machines = CNC.machinesFrom(data);
  const tools = CNC.toolsFrom(data);
  const cur = doc.data.cam?.machine;
  const sel = el('select', {}, ...machines.map((m, i) => el('option', { value: String(i) }, m.label)));
  const i0 = cur ? machines.findIndex((m) => m.key === cur.key) : machines.findIndex((m) => m.kind === 'mill');
  sel.value = String(Math.max(0, i0));
  const det = el('div', {});
  const withTools = el('input', { type: 'checkbox' }); withTools.checked = true;
  const show = () => {
    const m = machines[+sel.value];
    const row = (a) => { const x = m.axes[a]; return x.enabled ? el('tr', {}, el('td', {}, a), el('td', {}, `${x.travel} mm`), el('td', {}, `${x.maxRate} mm/min`), el('td', {}, `${x.accel} mm/s²`)) : null; };
    det.innerHTML = '';
    det.append(el('table', { class: 'tbl' }, el('tr', {}, el('th', {}, 'Axe'), el('th', {}, 'Course'), el('th', {}, 'Vitesse max'), el('th', {}, 'Accélération')), ...['X', 'Y', 'Z'].map(row).filter(Boolean)),
      el('p', {}, m.laser ? `Laser : puissance S max ${m.spindleMax}.` : `Broche : ${m.spindleMin} à ${m.spindleMax} tr/min.`, m.notes ? ' ' + m.notes : ''));
  };
  sel.onchange = show; show();
  openDialog({
    title: 'Machine CNC Studio pour l\'atelier Usinage',
    body: el('div', {},
      el('p', { class: 'hint' }, `Lu dans ${data.dossier}. La machine sert à la simulation : course (boîte verte, rouge si le programme dépasse), vitesses et accélérations pour la durée, limites de broche ; le G-code limite S au maximum de la broche.`),
      el('label', { class: 'field' }, el('span', {}, 'Machine'), sel), det,
      el('label', { class: 'field check' }, withTools, el('span', {}, `Reprendre la bibliothèque d'outils (${tools.length} fraises et forets) : choix de l'outil dans chaque opération`))),
    buttons: [
      cur ? { label: 'Ne plus utiliser', action: () => { closeDialog(); doc.checkpoint(); delete doc.data.cam; refresh(); renderProps(); toast('Atelier Usinage : sans machine.'); } } : null,
      { label: 'Annuler', action: closeDialog },
      { label: 'Utiliser cette machine', primary: true, action: () => {
        const m = machines[+sel.value];
        closeDialog();
        doc.checkpoint();
        doc.data.cam = { machine: m, tools: withTools.checked ? tools : [], dossier: data.dossier, date: new Date().toISOString() };
        refresh(); renderProps();
        toast(`Machine « ${m.name} » utilisée pour la simulation${withTools.checked ? ` et ${tools.length} outils` : ''}.`);
      } },
    ],
  });
}

// ---------- Atelier Usinage (CAM) ----------
function camSourceOk(o) {
  if (!o) return false;
  const e = doc.cache.get(o.id);
  return is2D(o) || !!e?.profile || !!e?.shape;
}

function camOp(kind, srcId = null) {
  let src = srcId ?? state.sel;
  let o = doc.get(src);
  if (o && !is2D(o) && o.type !== 'CAM::Op') { src = displayIdOf(src); o = doc.get(src); }
  if (o?.type === 'CAM::Op') { src = o.props.source; o = doc.get(src); }
  if (!camSourceOk(o)) { toast('Sélectionnez d\'abord la géométrie à usiner : esquisse, dessin, forme 2D ou solide.', true); return null; }
  const e = doc.cache.get(src);
  const props = { ...CAM_DEFAULTS, kind, source: src };
  if (!is2D(o) && !e?.profile && e?.shape) {
    const bb = e.shape.boundingBox();
    const h = bb.max[2] - bb.min[2];
    props.depth = kind === 'face' ? 0.5 : kind === 'pocket' ? Math.min(5, h) : +(h + (kind === 'contour' ? 0.3 : 0)).toFixed(3);
  }
  // Géométrie 2D déjà extrudée : le brut va du plan de l'esquisse au haut de l'extrusion.
  const ext = is2D(o) || e?.profile ? doc.objects.find((x) => (x.type === 'Part::Extrusion' || x.type === 'PartDesign::Pad') && x.props.sketch === src) : null;
  if (ext && ext.props.length > 0) {
    const L = ext.props.length;
    const sym = ext.props.symmetric || ext.props.mode === 'symmetric';
    props.top = sym ? L / 2 : ext.props.reversed ? 0 : L;
    props.depth = kind === 'pocket' ? Math.min(5, L) : +(L + (kind === 'contour' || kind === 'drill' ? 0.3 : 0)).toFixed(3);
  }
  if (kind === 'face') { props.toolD = 20; props.stepover = 0.7; props.depth = 0.5; props.stepDown = 0.5; }
  if (kind === 'drill') { props.toolD = 5; props.stepDown = props.depth; props.peck = 3; props.feed = 300; props.plunge = 120; }
  if (kind === 'pocket') props.side = 'in';
  const made = create('CAM::Op', props, { name: CAM_KINDS[kind] });
  return made;
}

function camDisplay(o) {
  const e = doc.cache.get(o.id);
  const M = e.matrix;
  const feed = [], rapid = [];
  const v = new Vector3();
  const mv = e.path;
  for (let i = 1; i < mv.length; i++) {
    const arr = mv[i].g === 0 ? rapid : feed;
    v.set(...mv[i - 1].p).applyMatrix4(M); arr.push(v.x, v.y, v.z);
    v.set(...mv[i].p).applyMatrix4(M); arr.push(v.x, v.y, v.z);
  }
  return { id: o.id, feed: new Float32Array(feed), rapid: new Float32Array(rapid) };
}

function camOps(ids) {
  const list = (ids && ids.length ? ids.map((i) => doc.get(i)) : doc.objects).filter((o) => o?.type === 'CAM::Op');
  return list.length ? list : doc.objects.filter((o) => o.type === 'CAM::Op' && o.visible);
}

function camExport(ids) {
  const ops = camOps(ids);
  const bad = ops.filter((o) => !doc.cache.get(o.id)?.path);
  if (!ops.length) { toast('Aucune opération d\'usinage.', true); return; }
  if (bad.length) { toast(`Opération en erreur : ${bad.map((o) => o.name).join(', ')}`, true); return; }
  const frames = new Set(ops.map((o) => doc.cache.get(o.id).matrix.elements.map((x) => x.toFixed(5)).join()));
  const mach = doc.data.cam?.machine || null;
  const opsData = ops.map((o) => ({ name: o.name, params: o.props, moves: doc.cache.get(o.id).path }));
  const code = toGcode(opsData, { name: doc.data.name, machine: mach });
  const warn = CNC.checkOps(opsData, mach);
  const st = ops.reduce((a, o) => { const s2 = doc.cache.get(o.id).stats; return { cut: a.cut + s2.cut, minutes: a.minutes + camMinutes(o) }; }, { cut: 0, minutes: 0 });
  const lines = code.split('\n');
  openDialog({
    title: 'Programme G-code',
    wide: true,
    body: el('div', {},
      el('p', {}, `${ops.length} opération(s) : ${ops.map((o) => o.name).join(', ')} · ${lines.length} lignes · ${Math.round(st.cut)} mm d'usinage · environ ${fmtMin(st.minutes)}${mach ? ` (accélérations de « ${mach.name} » comprises)` : ''}.`),
      ...warn.map((w) => el('p', { class: 'note warn' }, '⚠ ' + w)),
      frames.size > 1 ? el('p', { class: 'hint' }, '⚠ Les opérations ne sont pas toutes dans le même plan : chacune est exprimée dans le repère de sa géométrie (origine du plan, Z vers l\'extérieur).') : null,
      el('p', { class: 'hint' }, 'Origine : celle du plan de la géométrie (ou du modèle pour un solide), Z = 0 au plan de l\'esquisse. Vérifiez le programme sur votre machine à vide avant d\'usiner. Changement d\'outil : pause M0.'),
      el('pre', { class: 'gcode' }, lines.slice(0, 200).join('\n') + (lines.length > 200 ? '\n…' : ''))),
    buttons: [{ label: 'Fermer', action: closeDialog }, { label: 'Simuler', action: () => { closeDialog(); camSimulate(ops.map((o) => o.id)); } }, { label: 'Vers CNC Studio…', action: () => { closeDialog(); cncDialog(null, 'gcode', ops.map((o) => o.id)); } }, { label: 'Enregistrer (.nc)', primary: true, action: () => { closeDialog(); saveFile(fileBase(doc.data.name) + '.nc', 'text/plain', code); } }],
  });
}

let camSim = null;
function stopSim() {
  if (!camSim) return;
  cancelAnimationFrame(camSim.raf);
  camSim.bar.remove();
  camSim = null;
  viewer?.showTool(null);
  viewer?.showEnvelope(null);
}

// Simulation : la fraise suit le parcours (avance réelle accélérée).
function camSimulate(ids) {
  stopSim();
  const ops = camOps(ids).filter((o) => doc.cache.get(o.id)?.path);
  if (!ops.length) { toast('Aucune opération à simuler.', true); return; }
  const pts = [];
  const mach = doc.data.cam?.machine || null;
  for (const o of ops) {
    const e = doc.cache.get(o.id);
    const v = new Vector3();
    const t0 = pts.length ? pts[pts.length - 1].t : 0;
    const tl = CNC.timeline(e.path, o.props, mach);
    e.path.forEach((m, k) => {
      v.set(...m.p).applyMatrix4(e.matrix);
      pts.push({ p: [v.x, v.y, v.z], t: t0 + tl[k], d: o.props.toolD, M: e.matrix });
    });
  }
  const warn = CNC.checkOps(ops.map((o) => ({ name: o.name, params: o.props, moves: doc.cache.get(o.id).path })), mach);
  if (mach) {
    // Course de la machine posée au coin du programme (l'origine pièce est réglée sur la machine).
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const q of pts) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], q.p[i]); mx[i] = Math.max(mx[i], q.p[i]); }
    const T = (a, dflt) => (mach.axes[a]?.enabled && mach.axes[a].travel > 0 ? mach.axes[a].travel : dflt);
    const tz = T('Z', mx[2] - mn[2]);
    viewer.showEnvelope([mn[0], mn[1], mx[2] - tz], [mn[0] + T('X', mx[0] - mn[0]), mn[1] + T('Y', mx[1] - mn[1]), mx[2]], !warn.some((w) => /course/.test(w)));
  }
  const total = pts[pts.length - 1].t || 1;
  const range = el('input', { type: 'range', min: 0, max: 1000, value: 0 });
  const speedSel = el('select', { style: 'width:auto;min-height:32px;padding:2px 6px' }, ...[10, 30, 100, 300, 1000].map((k) => el('option', { value: k }, `×${k}`)));
  speedSel.value = String(total > 20 ? 300 : 30);
  const lab = el('span', { class: 'tag' }, '0 %');
  const play = el('button', { class: 'act' }, '❚❚');
  const warnEl = warn.length ? el('span', { class: 'tag', title: warn.join('\n'), style: 'color:#ffd23c;cursor:help', onclick: () => toast(warn.join(' · '), true) }, `⚠ ${warn.length}`) : null;
  const machEl = mach ? el('span', { class: 'tag', title: 'Machine CNC Studio' }, mach.name) : null;
  const bar = el('div', { class: 'note cam-sim', style: 'position:absolute;left:8px;right:8px;bottom:8px;z-index:5;margin:0' }, el('span', { html: icon('play'), style: 'width:22px;height:22px;display:inline-block' }), play, range, speedSel, lab, machEl, warnEl, el('button', { class: 'act', onclick: stopSim }, '✕'));
  if (warn.length) toast(warn[0], true);
  $('#stage').append(bar);
  const M = new Matrix4();
  const at = (time) => {
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid].t < time) lo = mid + 1; else hi = mid; }
    const b = pts[lo], a = pts[Math.max(0, lo - 1)];
    const k = b.t > a.t ? (time - a.t) / (b.t - a.t) : 1;
    const p = [a.p[0] + (b.p[0] - a.p[0]) * k, a.p[1] + (b.p[1] - a.p[1]) * k, a.p[2] + (b.p[2] - a.p[2]) * k];
    // Axe de la fraise = Z du repère de l'opération.
    const R = new Matrix4().extractRotation(b.M);
    M.copy(R).setPosition(p[0], p[1], p[2]);
    viewer.showTool({ matrix: M.toArray() }, b.d);
    lab.textContent = `${Math.round((time / total) * 100)} % · ${fmtMin(time)} / ${fmtMin(total)}`;
  };
  camSim = { bar, raf: 0, time: 0, playing: true, last: performance.now() };
  const loop = (now) => {
    if (!camSim) return;
    const dt = (now - camSim.last) / 60000;
    camSim.last = now;
    if (camSim.playing) {
      camSim.time = Math.min(total, camSim.time + dt * +speedSel.value);
      range.value = String(Math.round((camSim.time / total) * 1000));
      if (camSim.time >= total) { camSim.playing = false; play.textContent = '▶'; }
    }
    at(camSim.time);
    camSim.raf = requestAnimationFrame(loop);
  };
  play.onclick = () => { if (camSim.time >= total) camSim.time = 0; camSim.playing = !camSim.playing; play.textContent = camSim.playing ? '❚❚' : '▶'; };
  range.oninput = () => { camSim.time = (+range.value / 1000) * total; camSim.playing = false; play.textContent = '▶'; };
  camSim.raf = requestAnimationFrame(loop);
}

function camMenuItems(ids) {
  const o = ids.length === 1 ? doc.get(ids[0]) : null;
  if (o?.type === 'CAM::Op') return [{ ic: 'play', label: 'Simuler l\'usinage', action: () => camSimulate(ids) }, { ic: 'gcode', label: 'Exporter le G-code…', action: () => camExport(ids) }, { ic: 'send', label: 'Envoyer vers CNC Studio…', action: () => cncDialog(null, 'gcode', ids) }];
  const d = o && (is2D(o) ? o : doc.get(displayIdOf(o.id)));
  if (!o || !camSourceOk(d)) return [];
  return Object.entries(CAM_KINDS).map(([k, t]) => ({ ic: CAM_ICON[k], label: `Usiner : ${t.toLowerCase()}`, action: () => camOp(k, d.id) }));
}

// ---------- Liaison CNC Studio (tour, fraiseuse, graveur laser) ----------
// Contenus possibles pour l'objet sélectionné : dessin SVG (contours), profil de tour, G-code des opérations d'usinage.
function cncSources(selId, camIds) {
  const out = [];
  const o = selId != null ? doc.get(selId) : null;
  const ops = camOps(camIds || state.sels.filter((i) => doc.get(i)?.type === 'CAM::Op')).filter((x) => doc.cache.get(x.id)?.path);
  if (ops.length) out.push({ k: 'projet', label: `Projet complet pour la fraiseuse : dessin + ${ops.length} opération${ops.length > 1 ? 's' : ''}, modifiables dans CNC Studio`, poste: 'fraiseuse', make: () => {
    const pr = projetFromOps(ops.map((x) => { const cs = doc.camSource({ ...CAM_DEFAULTS, ...x.props }); return { nom: x.name, props: x.props, srcId: x.props.source, src: cs.src, srcNom: cs.nom, solid: cs.solid }; }), { nom: doc.data.name });
    return { format: 'projet', nom: doc.data.name, contenu: JSON.stringify(pr), notes: pr.notes };
  } });
  if (ops.length) out.push({ k: 'gcode', label: `Programme G-code (${ops.length} opération${ops.length > 1 ? 's' : ''} d'usinage)`, poste: 'fraiseuse', make: () => ({ format: 'gcode', nom: fileBase(doc.data.name) + '.nc', contenu: toGcode(ops.map((x) => ({ name: x.name, params: x.props, moves: doc.cache.get(x.id).path })), { name: doc.data.name, machine: doc.data.cam?.machine || null }) }) });
  if (!o) return out;
  const nom = fileBase(o.name);
  const loopsOf = (id) => doc.sketchProfile(id).loops.map((l) => l.map((p) => [p[0], p[1]]));
  const rev = o.type === 'Part::Revolution' || o.type === 'PartDesign::Revolution' ? o : null;
  if (rev && rev.props.sketch != null) out.push({ k: 'tour', label: `Profil de tour (esquisse de « ${o.name} »)`, poste: 'tour', axe: rev.props.axis || 'V', make: (f) => ({ format: 'profil', nom, contenu: JSON.stringify({ points: latheProfile(loopsOf(rev.props.sketch), f.axe, f.face) }) }) });
  if (o.type === 'Draft::Drawing') {
    out.push({ k: 'contours', label: 'Contours fermés du dessin', poste: 'auto', make: (f) => ({ format: 'svg', nom, contenu: polylinesToSVG(loopsOf(o.id).map((pts) => ({ pts, closed: true, color: f.couleur })), { title: o.name }) }) });
    const data = o.props.data;
    const utilises = [...new Set(data.entities.map((e) => e.layer))];
    out.push({ k: 'dessin', label: 'Dessin complet, couleurs des calques (calques au choix)', poste: 'laser', calques: data.layers.filter((l) => utilises.includes(l.name)).map((l) => l.name), data,
      make: (f) => ({ format: 'svg', nom, contenu: cncDrawingSVG(data, f.calques) }) });
  } else if (is2D(o) || doc.cache.get(o.id)?.profile) {
    out.push({ k: 'contours', label: `Contours de « ${o.name} »`, poste: 'auto', make: (f) => ({ format: 'svg', nom, contenu: polylinesToSVG(loopsOf(o.id).map((pts) => ({ pts, closed: true, color: f.couleur })), { title: o.name }) }) });
    // profil de tour seulement pour une vraie demi-coupe : un contour qui touche l'axe V (x = 0) ou H (y = 0) de l'esquisse
    let axeTouche = null;
    if (o.type === 'Sketcher::Sketch') { try { const L = loopsOf(o.id).flat(); axeTouche = L.some((p) => Math.abs(p[0]) < 1e-6) ? 'V' : L.some((p) => Math.abs(p[1]) < 1e-6) ? 'H' : null; } catch (e) { axeTouche = null; } }
    if (axeTouche) out.push({ k: 'tour', axe: axeTouche, label: 'Profil de tour (demi-coupe de l\'esquisse)', poste: 'tour', make: (f) => ({ format: 'profil', nom, contenu: JSON.stringify({ points: latheProfile(loopsOf(o.id), f.axe, f.face) }) }) });
  }
  const sid = displayIdOf(o.id);
  let shape = null; try { shape = sid != null && !is2D(doc.get(sid)) ? doc.shapeOf(sid) : null; } catch (e) { shape = null; }
  if (shape) {
    const bb = shape.boundingBox();
    const fromCs = (cs) => { const l = cs.toPolygons().map((q) => q.map((p) => [p[0], p[1]])); cs.delete(); return l; };
    out.push({ k: 'dessus', label: `Contour vu de dessus de « ${doc.get(sid).name} »`, poste: 'auto', make: (f) => ({ format: 'svg', nom, contenu: polylinesToSVG(fromCs(shape.project()).map((pts) => ({ pts, closed: true, color: f.couleur })), { title: o.name }) }) });
    out.push({ k: 'coupe', label: `Coupe horizontale de « ${doc.get(sid).name} » à la hauteur Z`, poste: 'auto', zmin: bb.min[2], zmax: bb.max[2], make: (f) => {
      const z = Math.min(bb.max[2] - 1e-4, Math.max(bb.min[2] + 1e-4, f.z));
      const loops = gSlice(shape, z).map((q) => q.map((p) => [p[0], p[1]]));
      if (!loops.length) throw new Error(`aucune matière à Z = ${z}`);
      return { format: 'svg', nom: `${nom}_Z${(+z.toFixed(2))}`, contenu: polylinesToSVG(loops.map((pts) => ({ pts, closed: true, color: f.couleur })), { title: o.name }) };
    } });
  }
  return out;
}

// Dessin → SVG pour CNC Studio : seulement les calques choisis ; blanc et couleurs très claires → noir (découpe),
// sinon les traits seraient invisibles et mal classés au laser (noir = Découpe, autres couleurs = Gravure).
const CNC_CALQUES_EXCLUS = ['Axes', 'Cotes', 'Cachés', 'Hachures', 'Cartouche', 'Textes'];
function cncClair(c) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c || '').trim());
  if (!m) return false;
  const h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 200;
}
function cncDrawingSVG(data, calques) {
  const garde = new Set(calques);
  const d = {
    ...data,
    layers: data.layers.map((l) => ({ ...l, visible: garde.has(l.name), color: cncClair(l.color) ? '#000000' : l.color })),
    entities: data.entities.filter((e) => garde.has(e.layer)).map((e) => (e.color && e.color !== 'bylayer' && cncClair(e.color) ? { ...e, color: '#000000' } : e)),
  };
  if (!d.entities.length) throw new Error('aucun élément dans les calques choisis');
  return DR.toSVG(d, { black: false, margin: 0 }).replace(/<rect width="100%"[^>]*\/>/, '');
}

function cncDialog(selId = state.sel, prefer = null, camIds = null) {
  const sources = cncSources(selId, camIds);
  if (!sources.length) { toast('Sélectionnez un dessin, une esquisse, un solide, une révolution ou des opérations d\'usinage.', true); return; }
  const cfg = cncConfig();
  const f = { src: (sources.find((x) => x.k === prefer) || sources[0]).k, poste: 'auto', axe: 'V', face: 'max', couleur: '#000000', z: 0 };
  const field = (label, input, hint) => el('label', { class: 'field' }, el('span', {}, label), input, hint ? el('small', { class: 'hint' }, hint) : null);
  const selSrc = el('select', {}, sources.map((x) => el('option', { value: x.k }, x.label)));
  const selPoste = el('select', {}, el('option', { value: 'auto' }, 'Automatique'), el('option', { value: 'fraiseuse' }, 'Fraiseuse'), el('option', { value: 'laser' }, 'Graveur laser'), el('option', { value: 'tour' }, 'Tour'));
  const selAxe = el('select', {}, el('option', { value: 'V' }, 'Axe V (vertical) de l\'esquisse'), el('option', { value: 'H' }, 'Axe H (horizontal) de l\'esquisse'));
  const selFace = el('select', {}, el('option', { value: 'max' }, 'en haut / à droite'), el('option', { value: 'min' }, 'en bas / à gauche'));
  const selCoul = el('select', {}, el('option', { value: '#000000' }, 'Noir (découpe)'), el('option', { value: '#ff0000' }, 'Rouge (gravure)'), el('option', { value: '#0000ff' }, 'Bleu'));
  const inZ = el('input', { type: 'number', step: 'any', inputmode: 'decimal' });
  const inAdr = el('input', { type: 'text', value: cfg.adr, placeholder: '127.0.0.1:8686', autocomplete: 'off' });
  const inPin = el('input', { type: 'text', inputmode: 'numeric', value: cfg.pin, placeholder: D ? 'inutile sur ce PC' : 'affiché dans CNC Studio (Supervision)', autocomplete: 'off' });
  const statut = el('div', { class: 'note' }, D ? 'CNC Studio sur ce PC : adresse 127.0.0.1:8686, sans code.' : 'Code PIN obligatoire (affiché dans CNC Studio → Supervision et réception). Depuis un téléphone : activer aussi la supervision, puis saisir l\'adresse du PC.');
  // calques du dessin (Dessin complet) : par défaut sans axes, cotes, traits cachés, hachures, cartouche ni textes
  const srcDessin = sources.find((x) => x.k === 'dessin');
  const cases = new Map();
  const boxCalques = el('div', { class: 'checks' });
  if (srcDessin) {
    const defaut = srcDessin.calques.filter((n) => !CNC_CALQUES_EXCLUS.includes(n));
    for (const n of srcDessin.calques) {
      const cb = el('input', { type: 'checkbox' }); cb.checked = (defaut.length ? defaut : srcDessin.calques).includes(n);
      const L = srcDessin.data.layers.find((l) => l.name === n);
      cases.set(n, cb);
      boxCalques.append(el('label', { class: 'field check' }, cb, el('i', { class: 'sw', style: `display:inline-block;width:10px;height:10px;margin:0 6px;background:${cncClair(L?.color) ? '#000' : L?.color}` }), el('span', {}, n)));
    }
  }
  const noteTextes = el('small', { class: 'hint' });
  const majTextes = () => {
    if (!srcDessin) return;
    const t = srcDessin.data.entities.filter((e) => (e.type === 'text' || e.type === 'dim') && cases.get(e.layer)?.checked).length;
    noteTextes.textContent = t ? `${t} texte(s) ou cote(s) : leurs traits partent, mais les lettres ne sont pas gravées par CNC Studio.` : 'Noir = découpe, autres couleurs = gravure (dans CNC Studio).';
  };
  cases.forEach((cb) => cb.addEventListener('change', majTextes)); majTextes();
  const rCalques = el('div', { class: 'field' }, el('span', {}, 'Calques envoyés'), boxCalques, noteTextes);
  const rTour = field('Axe de révolution', selAxe), rFace = field('Face avant de la pièce (Z0)', selFace), rCoul = field('Couleur des contours (laser)', selCoul), rZ = field('Hauteur de coupe Z (mm)', inZ);
  const sync = () => {
    const s = sources.find((x) => x.k === selSrc.value); f.src = s.k;
    rTour.hidden = s.k !== 'tour'; rFace.hidden = s.k !== 'tour'; rCoul.hidden = !['contours', 'dessus', 'coupe'].includes(s.k); rZ.hidden = s.k !== 'coupe'; rCalques.hidden = s.k !== 'dessin';
    if (s.axe) selAxe.value = s.axe;
    if (s.k === 'coupe' && inZ.value === '') inZ.value = String(+((s.zmin + s.zmax) / 2).toFixed(3));
    if (s.k === 'coupe') rZ.querySelector('span').textContent = `Hauteur de coupe Z (${+s.zmin.toFixed(2)} à ${+s.zmax.toFixed(2)} mm)`;
    selPoste.value = s.poste === 'tour' || s.k === 'tour' ? 'tour' : s.k === 'gcode' || s.k === 'projet' ? 'fraiseuse' : (cfg.poste && cfg.poste !== 'tour' ? cfg.poste : 'auto');
    selPoste.disabled = s.k === 'tour' || s.k === 'projet';
  };
  selSrc.value = f.src; selSrc.addEventListener('change', sync); sync();
  const lire = () => Object.assign(cfg, { adr: inAdr.value.trim() || '127.0.0.1:8686', pin: inPin.value.trim(), poste: selPoste.value });
  // Windows : adresse lue dans les réglages de CNC Studio, et lancement de CNC Studio s'il est fermé.
  const lancer = el('button', { class: 'act', hidden: true }, 'Lancer CNC Studio');
  if (D?.cncEtat) {
    D.cncEtat().then(async (e) => {
      if (e.adresse && (!cfg.adr || cfg.adr === CNC_LINK_DEFAULTS.adr)) inAdr.value = e.adresse.replace(/^http:\/\//, '');
      lire();
      try { const i = await cncInfo(cfg); statut.textContent = `Connecté : CNC Studio ${i.version} sur « ${i.nom} » · réception ${i.reception ? 'active' : 'DÉSACTIVÉE (Réglages → Supervision et réception)'}.`; }
      catch (x) { statut.textContent = x.message; lancer.hidden = !e.programme; }
    }).catch(() => {});
    lancer.onclick = async () => {
      try {
        await D.cncLancer();
        lancer.hidden = true;
        statut.textContent = 'Démarrage de CNC Studio…';
        for (let k = 0; k < 30; k++) {
          await new Promise((r) => setTimeout(r, 1000));
          try { const i = await cncInfo(lire()); statut.textContent = `Connecté : CNC Studio ${i.version} sur « ${i.nom} ».`; return; } catch (x) { /* pas encore prêt */ }
        }
        statut.textContent = 'CNC Studio ne répond toujours pas : vérifiez Réglages → Supervision et réception.';
      } catch (x) { toast(x.message, true); }
    };
  }
  openDialog({
    title: 'Envoyer vers CNC Studio',
    wide: true,
    body: el('div', {},
      el('p', { class: 'hint' }, 'Le dessin ou le programme est chargé dans CNC Studio, prêt à vérifier : rien ne part vers la machine sans votre action dans CNC Studio.'),
      field('Contenu', selSrc), field('Poste de CNC Studio', selPoste, 'Automatique : laser ou fraiseuse selon le poste ouvert, tour pour un profil.'),
      rTour, rFace, rCoul, rZ, rCalques,
      field('Adresse de CNC Studio', inAdr), field('Code PIN', inPin), statut, lancer),
    buttons: [
      { label: 'Fermer', action: closeDialog },
      { label: 'Tester la liaison', action: async () => {
        lire(); statut.textContent = 'Connexion…';
        try { const i = await cncInfo(cfg); statut.textContent = `Connecté : CNC Studio ${i.version} sur « ${i.nom} » · réception ${i.reception ? 'active' : 'DÉSACTIVÉE (Réglages → Supervision et réception)'}.`; saveCncConfig(cfg); }
        catch (e) { statut.textContent = 'Échec : ' + e.message; }
      } },
      { label: 'Envoyer', primary: true, action: async () => {
        lire();
        const s = sources.find((x) => x.k === selSrc.value);
        Object.assign(f, { axe: selAxe.value, face: selFace.value, couleur: selCoul.value, z: parseFloat(String(inZ.value).replace(',', '.')) || 0, calques: [...cases].filter(([, cb]) => cb.checked).map(([n]) => n) });
        statut.textContent = 'Envoi…';
        try {
          const p = s.make(f);
          const r = await cncSend(cfg, { ...p, poste: s.k === 'tour' ? 'tour' : s.k === 'projet' ? 'fraiseuse' : selPoste.value, options: { origine: s.k === 'projet' ? 'fichier' : 'coin' } });
          saveCncConfig(cfg); closeDialog();
          toast((r.message || `Envoyé à CNC Studio (${baseUrl(cfg.adr)})`) + (p.notes?.length ? ' — ' + p.notes.join(' ') : ''));
        } catch (e) { statut.textContent = 'Envoi impossible : ' + e.message; }
      } },
    ],
  });
}

// ---------- Menu contextuel (clic droit, appui long) ----------
function showContextMenu(x, y, title, groups) {
  let m = $('#ctxMenu');
  if (!m) { m = el('div', { id: 'ctxMenu', class: 'ctx' }); document.body.append(m); }
  m.innerHTML = '';
  if (title) m.append(el('div', { class: 'ctx-title' }, title));
  groups.filter((g) => g && g.length).forEach((g, i) => {
    if (i) m.append(el('div', { class: 'ctx-sep' }));
    for (const it of g) {
      if (!it) continue;
      m.append(el('button', { class: 'ctx-item' + (it.danger ? ' danger' : ''), disabled: it.disabled, onclick: () => { m.hidden = true; it.action(); } },
        el('span', { class: 'ico', html: icon(it.ic || 'info') }), el('span', {}, it.label), it.key ? el('kbd', {}, it.key) : null));
    }
  });
  m.hidden = false;
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + 'px';
}

function contextMenuFor(id, x, y) {
  if (state.editing) return;
  if (id != null && !state.sels.includes(id)) select(id);
  const ids = state.sels.length ? state.sels : [];
  const o = ids.length === 1 ? doc.get(ids[0]) : null;
  const multi = ids.length > 1;
  const extra = solid?.active() ? solid.contextGroups(ids, state.face, x, y) : [];
  const viewItems = [
    { ic: 'iso', label: 'Vue isométrique', action: () => viewer.setView('iso') }, { ic: 'front', label: 'Vue de face', action: () => viewer.setView('front') },
    { ic: 'top', label: 'Vue de dessus', action: () => viewer.setView('top') }, { ic: 'fit', label: 'Tout afficher', action: () => viewer.fit() },
  ];
  if (!ids.length) {
    const hidden = doc.objects.filter((x2) => !x2.visible && x2.type !== 'Sketcher::Sketch');
    showContextMenu(x, y, doc.data.name, [...extra, viewItems,
      [{ ic: 'undo', label: 'Annuler', key: 'Ctrl+Z', disabled: !doc.undoStack.length, action: () => $('#btnUndo').click() }, { ic: 'redo', label: 'Rétablir', key: 'Ctrl+Y', disabled: !doc.redoStack.length, action: () => $('#btnRedo').click() }],
      [{ ic: 'box', label: 'Nouveau cube', action: () => create('Part::Box', primitiveAtFace('Part::Box')) }, { ic: 'cylinder', label: 'Nouveau cylindre', action: () => create('Part::Cylinder', primitiveAtFace('Part::Cylinder')) }, { ic: 'newsketch', label: 'Nouvelle esquisse', action: newSketch }, { ic: 'meshimp', label: 'Importer un maillage…', action: importMesh }],
      hidden.length ? [{ ic: 'eye', label: `Tout réafficher (${hidden.length})`, action: () => { doc.checkpoint(); hidden.forEach((h) => { h.visible = true; }); refresh(); } }] : null,
    ]);
    return;
  }
  const solids = ids.filter((i) => doc.cache.get(displayIdOf(i))?.shape);
  const edit = o ? [
    o.type === 'Sketcher::Sketch' ? { ic: 'editsketch', label: 'Éditer l\'esquisse', action: () => openSketch(o.id) }
      : o.type === 'Draft::Drawing' ? { ic: 'editsketch', label: 'Éditer le dessin', action: () => window.fcDraft?.open(o.id) }
        : SCHEMAS[o.type]?.length ? { ic: 'editsketch', label: 'Modifier…', action: () => editObject(o.id) } : null,
    { ic: 'info', label: 'Propriétés', action: () => { setTab('props'); if (!state.panelOpen) $('#panelToggle').click(); } },
    { ic: 'info', label: 'Renommer…', action: async () => { const n = await askText('Renommer', o.name); if (n) { doc.checkpoint(); o.name = n; refresh(); } } },
  ] : [];
  const vis = ids.every((i) => doc.get(i)?.visible);
  showContextMenu(x, y, o ? o.name : `${ids.length} objets sélectionnés`, [
    ...extra,
    edit,
    [{ ic: vis ? 'eyeoff' : 'eye', label: vis ? 'Masquer' : 'Afficher', action: () => { doc.checkpoint(); ids.forEach((i) => { const t = doc.get(i); if (t) t.visible = !vis; }); refresh(); } },
      { ic: 'duplicate', label: 'Dupliquer', action: duplicateSelected }, { ic: 'decompose', label: 'Décomposer', disabled: !solids.length && !ids.some((i) => doc.cache.get(i)?.mesh), action: decomposeSelected }],
    [{ ic: 'move', label: 'Déplacer', action: () => setGizmo('translate') }, { ic: 'rotate', label: 'Tourner', action: () => setGizmo('rotate') }, { ic: 'stretch', label: 'Étirer', action: () => setGizmo('scale') },
      { ic: 'align', label: 'Aligner…', action: alignDialog }, { ic: 'thickness', label: 'Épaisseur…', action: thicknessDialog }],
    multi ? [{ ic: 'union', label: 'Union', action: () => partBoolean('fuse') }, { ic: 'cut', label: 'Soustraire (le premier moins les autres)', action: () => partBoolean('cut') },
      { ic: 'common', label: 'Intersection', action: () => partBoolean('common') }, { ic: 'xor', label: 'Différence symétrique', action: () => partBoolean('xor') },
      ids.length === 2 ? { ic: 'tenon', label: 'Tenon-mortaise', action: tenonMortiseTool } : null] : [{ ic: 'thread', label: 'Trou taraudé ici', disabled: !solids.length || !state.face?.isFace, action: threadTool }],
    window.fcCam ? window.fcCam.menuItems(ids) : null,
    window.fcDraft ? window.fcDraft.menuItems(ids) : null,
    [{ ic: 'cut', label: 'Exporter en STL…', disabled: !solids.length, action: () => exportMesh('stl') }, { ic: 'meshimp', label: 'Exporter en GLB…', action: () => exportMesh('glb') }],
    [{ ic: 'trash', label: 'Supprimer', key: 'Suppr', danger: true, action: deleteSelection }],
  ]);
}

function sketchContextMenu(x, y) {
  const ed = editor;
  showContextMenu(x, y, doc.get(state.editing)?.name, [
    ed.draft ? [{ ic: 'check', label: 'Terminer le tracé', action: () => { ed.finishDraft(); ed.render(); } }] : null,
    [{ ic: 'select', label: 'Sélection', action: () => { ed.setTool('select'); buildToolbar(); } }, { ic: 'polyline', label: 'Ligne', action: () => { ed.setTool('line'); buildToolbar(); } },
      { ic: 'rect', label: 'Rectangle', action: () => { ed.setTool('rect'); buildToolbar(); } }, { ic: 'circle', label: 'Cercle', action: () => { ed.setTool('circle'); buildToolbar(); } }],
    ed.sel.size ? [{ ic: 'coincident', label: 'Coïncident', action: () => ed.applyConstraint('coincident') }, { ic: 'horizontal', label: 'Horizontal', action: () => ed.applyConstraint('horizontal') },
      { ic: 'vertical', label: 'Vertical', action: () => ed.applyConstraint('vertical') }, { ic: 'distance', label: 'Distance', action: () => ed.applyConstraint('distance') },
      { ic: 'construction', label: 'Construction', action: () => ed.toggleConstruction() }, { ic: 'trash', label: 'Supprimer', key: 'Suppr', danger: true, action: () => ed.deleteSelection() }] : null,
    [{ ic: 'fit', label: 'Ajuster la vue', action: () => ed.fit() }, { ic: 'close', label: 'Fermer l\'esquisse', action: () => leaveSketch() }],
  ]);
}

// ---------- Moteur exact (OpenCascade, version Windows) ----------
let occLoading = null;
function occAvailable() { return !!(D?.occWasm) || location.protocol.startsWith('http'); }
function loadOcc() {
  if (doc.occ) return Promise.resolve(doc.occ);
  if (settings.occ === false) return Promise.resolve(null);
  if (occLoading) return occLoading;
  occLoading = (async () => {
    let bytes = null;
    if (D?.occWasm) bytes = await D.occWasm();
    else if (location.protocol.startsWith('http')) { try { const r = await fetch('occ/replicad_single.wasm'); if (r.ok) bytes = new Uint8Array(await r.arrayBuffer()); } catch (e) { /* absent */ } }
    if (!bytes) return null;
    if (!window.FCLOcc) {
      await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'occ/occ-engine.js'; sc.onload = res; sc.onerror = () => rej(new Error('occ-engine.js introuvable')); document.head.append(sc); });
    }
    const eng = await window.FCLOcc.init(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    doc.setOcc(eng);
    state.occReady = true;
    refresh();
    return eng;
  })().catch((e) => { console.warn('Moteur exact indisponible', e); toast('Moteur exact indisponible : ' + e.message, true); occLoading = null; return null; });
  return occLoading;
}

async function importStep(name, buffer, { into = false } = {}) {
  const eng = await loadOcc();
  if (!eng) { toast('Lecture STEP : moteur exact OpenCascade nécessaire (version Windows de FreeCAD Lite).', true); return; }
  try {
    toast('Lecture du fichier STEP…');
    const shape = await eng.fromSTEP(new Uint8Array(buffer));
    const b = shape.boundingBox.bounds;
    const m = eng.mesh(shape, Math.max(0.005, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) * 4e-4));
    eng.free(shape);
    const base = name.replace(/\.[^.]+$/, '');
    leaveSketch(false);
    if (!into) { doc.checkpoint(); const undo = doc.undoStack.slice(); doc.load({ version: 1, name: base, nextId: 1, objects: [], activeBody: null }); doc.undoStack = undo; state.filePath = null; }
    else doc.checkpoint();
    const { key, b64 } = packPart({ pos: m.pos, idx: m.idx });
    doc.addBlob(key, b64);
    const o = doc.add('Mesh::Import', { blob: key, up: 'Z', scale: 1, origin: 'file', weld: 0.0001, simplify: 0 }, base.replace(/\s+/g, '_').slice(0, 40));
    setSelection([o.id]);
    refresh(true);
    toast(`${name} : pièce STEP importée (${(m.idx.length / 3).toLocaleString('fr-FR')} triangles), utilisable dans les booléens, l'usinage et la mise en plan.`);
  } catch (e) { toast('STEP illisible : ' + e.message, true); }
}

async function exportStep() {
  const eng = await loadOcc();
  if (!eng) { toast('Export STEP : moteur exact OpenCascade nécessaire (version Windows de FreeCAD Lite).', true); return; }
  const shapes = doc.displayShapes();
  const sel = state.sel != null && shapes.some((x) => x.id === displayIdOf(state.sel)) ? shapes.filter((x) => x.id === displayIdOf(state.sel)) : shapes;
  const list = [], skipped = [];
  for (const s0 of sel) {
    try { list.push({ shape: doc.occShapeOf(s0.id), name: s0.name }); } catch (e) { skipped.push(e.message); }
  }
  if (!list.length) { toast('Rien à exporter en STEP' + (skipped.length ? ' : ' + skipped[0] : ''), true); return; }
  try {
    const bytes = await eng.toSTEP(list);
    await saveFile(safeName() + '.step', 'application/step', bytes);
    if (skipped.length) toast(`STEP enregistré ; non exportés : ${skipped.join(' ; ')}`, true);
  } catch (e) { toast('Export STEP impossible : ' + e.message, true); }
}

// ---------- Configuration ----------
function configDialog() {
  const pointerFine = !!D || window.matchMedia?.('(any-pointer: fine)').matches || !window.matchMedia?.('(pointer: coarse)').matches;
  const seg2 = (opts, key) => seg(opts, settings[key], (v) => { settings[key] = v; saveSettings(); });
  const body = el('div', {},
    el('h4', {}, 'Au démarrage'),
    seg2([['last', 'Reprendre le dernier projet'], ['empty', 'Document vide'], ['example', 'Exemple']], 'startup'),
    el('p', { class: 'hint' }, 'Le dernier projet est rouvert tel que vous l\'avez laissé, même non enregistré, avec son fichier.'),
    D ? el('h4', {}, 'À la fermeture de la fenêtre') : null,
    D ? seg2([['ask', 'Demander s\'il faut enregistrer'], ['auto', 'Enregistrer dans son fichier'], ['none', 'Ne rien demander']], 'closeSave') : null,
    D ? el('p', { class: 'hint' }, 'Dans tous les cas, le travail en cours est sauvegardé et sera rouvert au prochain lancement.') : null,
    pointerFine ? el('h4', {}, 'Souris') : null,
    pointerFine ? seg2([['right', 'Droitier : clic gauche'], ['left', 'Gaucher : clic droit']], 'hand') : null,
    pointerFine ? el('h4', {}, 'Bouton droit glissé (gauche pour un gaucher)') : null,
    pointerFine ? seg2([[true, 'Sélection par cadre'], [false, 'Déplacer la vue']], 'boxSel') : null,
    pointerFine ? el('p', { class: 'hint' }, 'Droitier : bouton gauche pour sélectionner et tourner la vue ; bouton droit : clic = menu contextuel, glisser = cadre de sélection (vers la droite : objets entièrement dans le cadre ; vers la gauche : objets touchés). Maj ou Ctrl + clic : ajouter ou retirer un objet de la sélection ; Maj ou Ctrl en relâchant le cadre : ajouter à la sélection. Arborescence : Ctrl + clic ajoute, Maj + clic prend toute la plage. Déplacer la vue : bouton du milieu, ou Maj + glisser. Molette : zoom. Gaucher : boutons gauche et droit inversés.') : null,
    !pointerFine ? el('p', { class: 'hint' }, 'Au doigt : un appui long sur une pièce ou une ligne de l\'arborescence ouvre le menu contextuel.') : null,
    occAvailable() ? el('h4', {}, 'Moteur exact (OpenCascade)') : null,
    occAvailable() ? seg2([[true, 'Activé'], [false, 'Désactivé']], 'occ') : null,
    occAvailable() ? el('p', { class: 'hint' }, `Congés, chanfreins et coques exacts sur toute arête ou face, import et export STEP. ${doc.occ ? 'État : chargé.' : 'État : non chargé (le changement s\'applique au prochain lancement).'} Désactivé : méthodes maillées (arêtes droites et circulaires, coque approchée).`) : null,
    D?.cncEtat ? el('h4', {}, 'CNC Studio') : null,
    D?.cncEtat ? cncConfigBlock() : null,
    D ? el('div', { class: 'actions tight' },
      el('button', { class: 'act', onclick: () => { closeDialog(); updateDialog({ el, openDialog, closeDialog, toast }); } }, 'Mise à jour…'),
      el('button', { class: 'act', onclick: async () => { const r = await D.shortcut(); toast(r.ok ? 'Raccourci créé sur le Bureau.' : (r.msg || 'Création du raccourci impossible.'), !r.ok); } }, 'Raccourci sur le Bureau'),
      el('button', { class: 'act', onclick: () => D.openDataDir() }, 'Dossier des données')) : null,
  );
  openDialog({ title: 'Configuration', body, wide: true, buttons: [{ label: 'Fermer', primary: true, action: closeDialog }] });
}

// ---------- Fermeture (Windows) : sauvegarde, puis demande d'enregistrement si besoin ----------
async function onDesktopClose() {
  D.fermetureAck();
  closeDialog();
  await flushSave();
  if (isDirty()) {
    const mode = settings.closeSave;
    if (mode === 'auto' && state.filePath) {
      if (!(await saveDocument(false))) { D.fermer(false); return; }
    } else if (mode !== 'none') {
      const choix = await new Promise((resolve) => {
        let done = false;
        const fin = (v) => { if (!done) { done = true; closeDialog(); resolve(v); } };
        openDialog({
          title: 'Enregistrer les modifications ?',
          body: el('p', {}, `« ${doc.data.name} » a été modifié${state.filePath ? ' depuis son dernier enregistrement' : ' et n\'a jamais été enregistré dans un fichier'}. Le travail en cours est de toute façon conservé et sera rouvert au prochain lancement.`),
          buttons: [{ label: 'Annuler', action: () => fin('cancel') }, { label: 'Ne pas enregistrer', action: () => fin('no') }, { label: 'Enregistrer', primary: true, action: () => fin('save') }],
          onClose: () => fin('cancel'),
        });
      });
      if (choix === 'cancel') { D.fermer(false); return; }
      if (choix === 'save' && !(await saveDocument(false))) { D.fermer(false); return; }
    }
  }
  await flushSave();
  D.fermer(true);
}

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
    onPick: (hit, { add = false, x, y } = {}) => {
      if (solid?.onPick(hit, { add, x, y })) return;
      if (!hit) { if (!state.multi && !add) state.face = null; select(null, { fromView: true, toggle: add }); return; }
      state.face = hit;
      select(hit.id, { fromView: true, toggle: add });
    },
    onBox: (ids, { add }) => selectMany(ids, { add }),
    onContext: (hit, x, y) => {
      if (hit) state.face = hit;
      contextMenuFor(hit ? hit.id : null, x, y);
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
    takeExpr: () => { const e = lastExpr; lastExpr = null; return e; },
    status: () => { updateSketchStatus(); },
    selectionChanged: () => renderProps(),
    contextMenu: (x, y) => sketchContextMenu(x, y),
  });

  draft = new DraftUI({
    doc, el, openDialog, closeDialog, showContextMenu, saveFile,
    toast: (m, bad) => draft.log(m),
    pickDXF: (id) => importDXF(id),
    onClose: () => closeDrawing(),
    onChange: () => { autosave(); updateTitle(); updateUndo(); },
    hand: () => settings.hand,
    boxSel: () => settings.boxSel,
  });
  window.fcDraft = { open: openDrawing, menuItems: draftMenuItems, ui: draft };
  solid = createSolidUI({
    doc, state, el, toast, refresh, select, selectMany, setSelection, renderTree, renderProps, updateStatus, buildToolbar, updateSketchStatus,
    openSketch, leaveSketch, openDrawing, openDialog, closeDialog, askText, showContextMenu, contextMenuFor, typeIcon, displayIdOf, buildForm,
    exportMesh, importMesh, importDXF, threadTool, tenonMortiseTool, alignDialog, newDrawingDialog, viewsDialog, camOp, camSimulate, camExport, cncDialog,
    deleteSelection, create, setGizmo, duplicateSelected, setWorkbench, saveDocument, openFile, configDialog, showHelp, primitiveAtFace, meshOf, autosave,
    openStep: () => (D ? desktopPick('step', { into: true }) : pickFile('.step,.stp', { into: true })),
    sketchOffset, sketchProject, sketchCorner, loadOcc, exportStep, importStep, newDrawing, saveFile, cncDialogFor: (id) => cncDialog(id),
    isPickable: (o) => o.type !== 'App::Group' && !doc.isOff(o.id) && (is2D(o) || !doc.consumed(o.id)),
    viewer: () => viewer, editor: () => editor,
  });
  window.fcCam = { menuItems: camMenuItems };
  applySettings();
  $('#btnMenu').onclick = openMenu;
  document.addEventListener('pointerdown', (e) => { const m = $('#ctxMenu'); if (m && !m.hidden && !m.contains(e.target)) m.hidden = true; }, true);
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
    if (state.drafting) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveDocument(e.shiftKey); } return; }
    // Atelier Conception : raccourcis (S recherche, E extrusion, H perçage, L/R/C/D en esquisse, Ctrl+1…8 vues…).
    if (solid?.active()) {
      const tag = e.target.tagName;
      const menuOpen = !$('#menu').hidden || ($('#ctxMenu') && !$('#ctxMenu').hidden) || !!dialogClose;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        if (!menuOpen && e.target.closest?.('#featPanel') && (e.key === 'Escape' || e.key === 'Enter') && solid.key(e)) e.preventDefault();
        return;
      }
      if (!menuOpen && solid.key(e)) { e.preventDefault(); return; }
    }
    if (e.target.tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('#btnUndo').click(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveDocument(e.shiftKey); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); openFile(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); $('#btnRedo').click(); }
    if (e.key === 'Delete' && state.editing) editor.deleteSelection();
    else if (e.key === 'Delete' && !dialogClose && !state.drafting) deleteSelection();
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
  if (restored && settings.startup === 'last') {
    // On reprend le dernier projet tel qu'il était (même non enregistré), avec son fichier.
    try {
      const ses = JSON.parse(localStorage.getItem('fclite.session') || '{}');
      state.filePath = ses.filePath || null;
      savedHash = ses.savedHash ?? null;
      if (ses.wb) state.wb = ses.wb;
    } catch (e) { /* */ }
  } else if (restored && settings.startup === 'empty') { doc.load({ version: 1, name: 'Sans nom', nextId: 1, objects: [], activeBody: null }); restored = 'empty'; }
  if (!restored || settings.startup === 'example') { doc.load(exampleFlange()); state.wb = 'partdesign'; }
  if (savedHash == null) state.markSaved = true;
  if (state.wb === 'conception') solid.enter();
  buildToolbar();
  setTab('tree');
  refresh(true);
  viewer.setView('iso');
  $('#splash').remove();
  window.fcReady = true;
  if (pendingExternal) { const [n, b] = pendingExternal; pendingExternal = null; handleFile(n, b); }
  // Moteur exact chargé en arrière-plan (Windows) : il sert dès qu'un congé, un chanfrein, une coque ou un STEP apparaît.
  if (D?.occWasm && settings.occ !== false) setTimeout(() => loadOcc(), 1500);
  // Glisser-déposer un fichier sur la fenêtre.
  document.addEventListener('dragover', (e) => { e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    const path = D && D.pathForFile ? D.pathForFile(f) : null;
    f.arrayBuffer().then((b) => handleFile(f.name, b, { path, into: e.shiftKey })).catch(() => toast('Lecture du fichier impossible', true));
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  window.addEventListener('pagehide', () => { flushSave(); });
  if (D) {
    D.on('fermeture', () => onDesktopClose());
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
window.fcApp = { doc, state, select, selectMany, refresh, exampleFlange, loadOcc, exportStep, importStep, openSketch, leaveSketch, setWorkbench, get editor() { return editor; }, get viewer() { return viewer; }, get draft() { return draft; }, get solid() { return solid; }, newSketch, create, openDrawing, newDrawing, layoutViewsFor, camOp, camExport, handleFile, cncDialog };

boot();
