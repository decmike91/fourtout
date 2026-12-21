// Atelier « Conception » : modélisation paramétrique à la manière de SolidCraft, sur le moteur de FreeCAD Lite.
// Ruban à onglets, navigateur, historique en bas (retour arrière, suppression, édition), panneau de fonction à droite,
// recherche de commandes (S), paramètres nommés et expressions, repère de vue cliquable, souris :
// bouton droit glissé = orbite, milieu = déplacer, molette = zoom vers le curseur, gauche = sélection / cadre,
// appui long = « sélectionner un autre ». Le document est commun à tous les ateliers.
import { icon } from './icons.js';
import {
  LABELS, SCHEMAS, getProp, setProp, faceSupport, newSketchData, placementMatrix, ADDITIVE, SUBTRACTIVE, applyHolePreset, sketchMatrix,
} from './model.js';
import { parseAssign, plainNumber, refsOf, renameRef, validName } from './expr.js';
import { METRIC } from './threads.js';
import { edgeChainAt } from './edgeops.js';
import { flatEntities } from './sheet.js';
import * as DR from './draft.js';
import { Vector3 } from 'three';

const fmtN = (v, d = 3) => { const r = Math.round(v * 10 ** d) / 10 ** d; return (Object.is(r, -0) ? 0 : r).toLocaleString('fr-FR', { maximumFractionDigits: d }); };
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MATERIALS = [['PLA', 1.24], ['PETG', 1.27], ['ABS', 1.04], ['Aluminium', 2.7], ['Acier', 7.85], ['Inox', 8.0], ['Laiton', 8.5], ['Bois (chêne)', 0.75], ['MDF', 0.75]];

export function createSolidUI(app) {
  const { doc, state, el } = app;
  const S = {
    tab: 'model', panel: null, sketchCancel: null, measure: null, plane: null, playing: 0, folders: { origin: false, bodies: true, sketches: true, features: true, cam: true },
  };
  const active = () => state.wb === 'conception';
  const put = (host, ...k) => host.append(...k.flat().filter((x) => x != null && x !== false));
  const V = () => app.viewer();
  const E = () => app.editor();
  const toast = (m, bad) => app.toast(m, bad);

  // ---------- Éléments de l'interface ----------
  const stage = document.querySelector('#stage');
  const panelEl = el('aside', { id: 'featPanel', class: 'fp', hidden: true });
  const axisEl = el('div', { id: 'axisWidget', hidden: true });
  const navBar = el('div', { id: 'navBar', hidden: true });
  const searchEl = el('div', { id: 'cmdSearch', class: 'modal', hidden: true });
  stage.append(panelEl, axisEl, navBar);
  document.body.append(searchEl);
  const tl = document.querySelector('#timeline');

  // ---------- Commandes ----------
  const sel1 = () => doc.get(state.sel);
  const bodies = () => doc.objects.filter((o) => o.type === 'PartDesign::Body');
  const profileCands = () => doc.objects.filter((o) => o.type === 'Sketcher::Sketch' || ((o.type === 'Draft::Drawing' || o.type === 'Part::Boolean') && doc.cache.get(o.id)?.profile));
  const faceHit = () => (state.face && state.face.isFace && state.face.normal && doc.get(state.face.id) ? state.face : null);
  const notInMesh = (what) => () => toast(`${what} : non disponible, le moteur de FreeCAD Lite travaille sur des solides maillés (pas d'arêtes exactes).`, true);

  const CMDS = {};
  const cmd = (id, label, ic, run, extra = {}) => { CMDS[id] = { id, label, ic, run, ...extra }; };
  // Modèle
  cmd('sketch', 'Nouvelle esquisse', 'newsketch', () => sketchCmd(), { tip: 'Esquisse sur la face cliquée, sur un plan de l\'origine ou un plan au choix' });
  cmd('extrude', 'Extrusion', 'extrude', () => extrudeCmd(), { key: 'E' });
  cmd('revolve', 'Révolution', 'revolve', () => revolveCmd());
  cmd('hole', 'Perçage', 'hole', () => holeCmd(), { key: 'H', tip: 'Cliquez une face plane du corps à l\'endroit du trou, ou choisissez une esquisse de points' });
  cmd('thread', 'Filetage', 'thread', () => app.threadTool());
  cmd('fillet', 'Congé', 'fillet', () => edgeCmd('PartDesign::Fillet'), { key: 'F', tip: 'Puis cliquez les arêtes' });
  cmd('chamfer', 'Chanfrein', 'chamfer', () => edgeCmd('PartDesign::Chamfer'), { tip: 'Puis cliquez les arêtes' });
  cmd('shell', 'Coque', 'shell', () => edgeCmd('PartDesign::Thickness'), { tip: 'Puis cliquez la ou les faces à ouvrir' });
  void notInMesh;
  // Tôlerie
  cmd('sheet_base', 'Plaque de base', 'sheet', () => sheetCmd(), { tip: 'Tôle à partir de l\'esquisse sélectionnée' });
  cmd('sheet_flange', 'Bord tombé', 'flange', () => flangeCmd(), { tip: 'Puis cliquez une arête droite de la tôle' });
  cmd('sheet_flat', 'Mise à plat', 'flat', () => flatCmd('drawing'), { tip: 'Développé en dessin 2D (DXF, laser)' });
  cmd('sheet_dxf', 'Développé DXF', 'dxfout', () => flatCmd('dxf'));
  cmd('sheet_laser', 'Développé vers le laser', 'send', () => flatCmd('laser'), { tip: 'Envoi du développé à CNC Studio' });
  // STEP (moteur exact)
  cmd('step_in', 'Importer un STEP', 'meshimp', () => app.openStep());
  cmd('step_out', 'Exporter en STEP', 'dxfout', () => app.exportStep());
  cmd('combine', 'Combiner', 'union', () => combineCmd());
  cmd('move', 'Déplacer / Copier', 'move', () => app.setGizmo('translate'), { key: 'M', on: () => state.gizmo === 'translate' });
  cmd('rotate', 'Tourner', 'rotate', () => app.setGizmo('rotate'), { on: () => state.gizmo === 'rotate' });
  cmd('copy', 'Copier à côté', 'duplicate', () => app.duplicateSelected());
  cmd('mirror', 'Symétrie', 'mirrored', () => patternCmd('PartDesign::Mirrored'));
  cmd('rectpat', 'Répétition rectangulaire', 'linpat', () => patternCmd('PartDesign::LinearPattern'));
  cmd('circpat', 'Répétition circulaire', 'polpat', () => patternCmd('PartDesign::PolarPattern'));
  cmd('align', 'Aligner', 'align', () => app.alignDialog());
  cmd('params', 'Paramètres', 'params', () => paramsDialog());
  cmd('plane', 'Plan décalé', 'plane', () => planeCmd());
  cmd('body', 'Nouveau corps', 'body', () => { doc.checkpoint(); const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps'); doc.data.activeBody = b.id; state.sel = b.id; app.refresh(); toast('Corps vide créé et activé.'); });
  // Insérer
  for (const [id, type, lab, ic] of [['box', 'Box', 'Boîte', 'box'], ['cylinder', 'Cylinder', 'Cylindre', 'cylinder'], ['sphere', 'Sphere', 'Sphère', 'sphere'], ['cone', 'Cone', 'Cône', 'cone'], ['torus', 'Torus', 'Tore', 'torus']]) {
    cmd('p_' + id, lab, ic, () => app.create('Part::' + type, app.primitiveAtFace('Part::' + type)));
  }
  cmd('importmesh', 'Importer un maillage', 'meshimp', () => app.importMesh());
  cmd('importdxf', 'Importer un DXF', 'dxfin', () => app.importDXF(null));
  cmd('drawing', 'Nouveau dessin 2D', 'newdrawing', () => app.newDrawingDialog());
  cmd('tenon', 'Tenon-mortaise', 'tenon', () => app.tenonMortiseTool());
  // Inspecter
  cmd('measure', 'Mesurer', 'measure', () => measureCmd(), { key: 'I', on: () => !!S.measure });
  cmd('physprops', 'Propriétés physiques', 'info', () => physPanel());
  cmd('interf', 'Interférence', 'common', () => interferenceCmd());
  cmd('section', 'Vue en coupe', 'section', () => sectionPanel(), { on: () => !!V()?.section });
  cmd('appearance', 'Apparence', 'appearance', () => appearancePanel(), { key: 'A' });
  // Fabriquer (autres ateliers)
  cmd('cam_contour', 'Contournage', 'contour', () => camFrom('contour'));
  cmd('cam_pocket', 'Poche', 'pocket2', () => camFrom('pocket'));
  cmd('cam_drill', 'Perçage CNC', 'drill', () => camFrom('drill'));
  cmd('cam_face', 'Surfaçage', 'facing', () => camFrom('face'));
  cmd('cam_sim', 'Simuler', 'play', () => app.camSimulate(camSel()));
  cmd('cam_gcode', 'G-code', 'gcode', () => app.camExport(camSel()));
  cmd('cnc', 'Envoyer vers CNC Studio', 'send', () => app.cncDialog());
  cmd('views', 'Mise en plan', 'views', () => app.viewsDialog());
  cmd('stl', 'Exporter STL', 'dxfout', () => app.exportMesh('stl'));
  cmd('obj', 'Exporter OBJ', 'dxfout', () => app.exportMesh('obj'));
  cmd('glb', 'Exporter GLB', 'dxfout', () => app.exportMesh('glb'));
  // Vue
  cmd('home', 'Accueil', 'home', () => homeView(), { key: 'Origine' });
  cmd('fit', 'Ajuster', 'fit', () => V().fit(), { key: 'F6' });
  for (const [id, lab, k] of [['front', 'Face', 1], ['back', 'Arrière', 2], ['left', 'Gauche', 3], ['right', 'Droite', 4], ['top', 'Dessus', 5], ['bottom', 'Dessous', 6], ['iso', 'Isométrique', 7]]) {
    cmd('v_' + id, lab, ['front', 'top', 'right', 'iso'].includes(id) ? id : 'iso', () => V().setView(id), { key: 'Ctrl+' + k });
  }
  cmd('normal', 'Vue normale', 'front', () => normalView(), { key: 'Ctrl+8' });
  cmd('vis', 'Afficher / masquer', 'eye', () => toggleVis(), { key: 'V' });
  cmd('showall', 'Tout afficher', 'eye', () => { const h = doc.objects.filter((o) => !o.visible && o.type !== 'Sketcher::Sketch'); if (!h.length) return; doc.checkpoint(); h.forEach((o) => { o.visible = true; }); app.refresh(); });
  cmd('orbitmode', 'Orbite au bouton gauche', 'rotate', () => leftMode('orbit'), { on: () => V()?.leftMode === 'orbit' });
  cmd('panmode', 'Déplacer au bouton gauche', 'move', () => leftMode('pan'), { on: () => V()?.leftMode === 'pan' });
  // Esquisse (en cours d'édition)
  const T = (t) => () => { E().setTool(t); app.buildToolbar(); app.updateSketchStatus(); };
  cmd('s_line', 'Ligne', 'polyline', T('line'), { key: 'L', on: () => E()?.tool === 'line' });
  cmd('s_rect', 'Rectangle', 'rect', T('rect'), { key: 'R', on: () => E()?.tool === 'rect' });
  cmd('s_circle', 'Cercle', 'circle', T('circle'), { key: 'C', on: () => E()?.tool === 'circle' });
  cmd('s_arc', 'Arc', 'arc', T('arc'), { on: () => E()?.tool === 'arc' });
  cmd('s_point', 'Point', 'point', T('point'), { on: () => E()?.tool === 'point' });
  cmd('s_select', 'Sélection', 'select', T('select'), { on: () => E()?.tool === 'select' });
  cmd('s_constr', 'Construction', 'construction', () => { E().toggleConstruction(); app.buildToolbar(); app.updateSketchStatus(); updatePalette(); }, { key: 'X', on: () => !!E()?.construction });
  cmd('s_dim', 'Cote', 'distance', () => smartDimension(), { key: 'D' });
  cmd('s_trim', 'Ajuster', 'trim', T('trim'), { key: 'T', on: () => E()?.tool === 'trim', tip: 'Cliquez le morceau à enlever' });
  cmd('s_offset', 'Décaler', 'offset', () => app.sketchOffset(), { key: 'O', tip: 'Copie décalée de la sélection' });
  cmd('s_project', 'Projeter', 'views', () => app.sketchProject(), { key: 'P', tip: 'Contour du solide sous l\'esquisse' });
  cmd('s_fillet', 'Congé de coin', 'fillet', () => app.sketchCorner('fillet'), { tip: 'Sélectionnez le point de coin' });
  cmd('s_chamfer', 'Chanfrein de coin', 'chamfer', () => app.sketchCorner('chamfer'), { tip: 'Sélectionnez le point de coin' });
  for (const [t, lab, ic] of [['coincident', 'Coïncident', 'coincident'], ['pointOnObject', 'Sur objet', 'pointon'], ['horizontal', 'Horizontal', 'horizontal'], ['vertical', 'Vertical', 'vertical'],
    ['parallel', 'Parallèle', 'parallel'], ['perpendicular', 'Perpendiculaire', 'perpendicular'], ['tangent', 'Tangent', 'tangent'], ['equal', 'Égal', 'equal'], ['symmetric', 'Symétrique', 'symmetric'], ['lock', 'Fixe', 'lock'],
    ['distanceX', 'Cote horizontale', 'distx'], ['distanceY', 'Cote verticale', 'disty'], ['radius', 'Cote de rayon', 'radius'], ['diameter', 'Cote de diamètre', 'diameter'], ['angle', 'Cote d\'angle', 'angle']]) {
    cmd('c_' + t, lab, ic, () => E().applyConstraint(t));
  }
  cmd('s_delete', 'Supprimer', 'trash', () => E().deleteSelection(), { key: 'Suppr' });
  cmd('s_fit', 'Ajuster la vue', 'fit', () => E().fit());
  cmd('s_snap', 'Accrochage à la grille', 'grid', () => { E().snapGrid = !E().snapGrid; app.buildToolbar(); updatePalette(); }, { on: () => !!E()?.snapGrid });
  cmd('s_finish', 'Terminer l\'esquisse', 'check', () => finishSketch());
  cmd('s_cancel', 'Annuler l\'esquisse', 'cancel', () => cancelSketch());
  // Ateliers
  for (const [wb, lab] of [['part', 'Part'], ['partdesign', 'Part Design'], ['sketcher', 'Sketcher'], ['draft', 'Dessin (Draft)'], ['cam', 'Usinage (CAM)']]) cmd('wb_' + wb, 'Atelier ' + lab, 'menu', () => app.setWorkbench(wb));
  cmd('save', 'Enregistrer', 'check', () => app.saveDocument(false), { key: 'Ctrl+S' });
  cmd('open', 'Ouvrir…', 'folder', () => app.openFile(), { key: 'Ctrl+O' });
  cmd('undo', 'Annuler', 'undo', () => document.querySelector('#btnUndo').click(), { key: 'Ctrl+Z' });
  cmd('redo', 'Rétablir', 'redo', () => document.querySelector('#btnRedo').click(), { key: 'Ctrl+Y' });
  cmd('delete', 'Supprimer la sélection', 'trash', () => app.deleteSelection(), { key: 'Suppr' });
  cmd('rename', 'Renommer', 'editsketch', () => renameSel(), { key: 'F2' });
  cmd('selall', 'Tout sélectionner', 'multi', () => app.selectMany(doc.objects.filter((o) => app.isPickable(o)).map((o) => o.id)), { key: 'Ctrl+A' });
  cmd('config', 'Configuration…', 'menu', () => app.configDialog());
  cmd('help', 'Aide', 'info', () => app.showHelp());

  const RIBBON = {
    model: [
      ['Esquisse', ['sketch']], ['Créer', ['extrude', 'revolve', 'hole', 'thread'], ['p_box', 'p_cylinder', 'p_sphere', 'p_cone', 'p_torus', 'body']],
      ['Modifier', ['fillet', 'chamfer', 'shell', 'combine']], ['Disposer', ['move', 'mirror', 'rectpat', 'circpat'], ['rotate', 'copy', 'align']],
      ['Configurer', ['params']], ['Construire', ['plane', 'body']],
    ],
    insert: [['Primitives', ['p_box', 'p_cylinder', 'p_sphere', 'p_cone', 'p_torus']], ['Fichiers', ['importmesh', 'importdxf', 'step_in']], ['Assemblage', ['tenon', 'thread']], ['Dessin', ['drawing']]],
    inspect: [['Inspecter', ['measure', 'physprops', 'interf']], ['Affichage', ['section', 'appearance', 'vis']]],
    make: [['Usinage', ['cam_contour', 'cam_pocket', 'cam_drill', 'cam_face']], ['Programme', ['cam_sim', 'cam_gcode', 'cnc']], ['Plans', ['views', 'drawing']], ['Exporter', ['stl', 'step_out'], ['obj', 'glb']]],
    sheet: [['Tôle', ['sheet_base', 'sheet_flange']], ['Développé', ['sheet_flat', 'sheet_dxf', 'sheet_laser']], ['Modifier', ['hole', 'mirror']]],
    view: [['Vue', ['home', 'fit', 'normal']], ['Orientation', ['v_front', 'v_top', 'v_right', 'v_iso'], ['v_back', 'v_left', 'v_bottom']], ['Navigation', ['orbitmode', 'panmode']], ['Visibilité', ['vis', 'showall', 'section']]],
    sketch: [
      ['Créer', ['s_line', 's_rect', 's_circle', 's_arc', 's_point']], ['Modifier', ['s_select', 's_trim', 's_offset', 's_project', 's_fillet', 's_chamfer', 's_constr', 's_delete']],
      ['Contraindre', ['s_dim'], null, ['c_coincident', 'c_horizontal', 'c_vertical', 'c_parallel', 'c_perpendicular', 'c_tangent', 'c_equal', 'c_symmetric', 'c_lock', 'c_pointOnObject', 'c_radius', 'c_angle']],
      ['Vue', ['s_fit', 's_snap']], ['Configurer', ['params']], ['Quitter', ['s_finish', 's_cancel']],
    ],
  };
  const TABS = [['model', 'Modèle'], ['sheet', 'Tôlerie'], ['insert', 'Insérer'], ['inspect', 'Inspecter'], ['make', 'Fabriquer'], ['view', 'Vue']];

  function run(id) {
    const c = CMDS[id];
    if (!c) return;
    if (c.disabled) { c.run(); return; }
    try { c.run(); } catch (e) { console.error(e); toast(e.message, true); }
  }

  // ---------- Ruban ----------
  function ribbon(bar) {
    bar.classList.add('ribbon');
    const editing = !!state.editing;
    const tab = editing ? 'sketch' : S.tab;
    const tabs = el('div', { class: 'rb-tabs' });
    for (const [k, lab] of TABS) tabs.append(el('button', { class: 'rb-tab' + (k === tab ? ' on' : ''), 'data-tab': k, onclick: () => { if (state.editing) return; S.tab = k; app.buildToolbar(); } }, lab));
    if (editing) tabs.append(el('button', { class: 'rb-tab on sketch', 'data-tab': 'sketch' }, 'Esquisse'));
    tabs.append(el('span', { class: 'rb-sp' }), el('button', { class: 'rb-search', title: 'Rechercher une commande (S)', onclick: () => openSearch() },
      el('span', { class: 'ico', html: icon('search') }), el('span', {}, 'Rechercher des commandes'), el('kbd', {}, 'S')));
    const body = el('div', { class: 'rb-body' });
    for (const g of RIBBON[tab]) {
      const [label, big, more, small] = g;
      const items = el('div', { class: 'rb-items' });
      for (const id of big) items.append(bigBtn(id));
      if (small) {
        const grid = el('div', { class: 'rb-small' });
        for (const id of small) grid.append(smallBtn(id));
        items.append(grid);
      }
      const lab = el('button', { class: 'rb-label', onclick: (ev) => { const r = ev.currentTarget.getBoundingClientRect(); groupMenu(label, [...big, ...(more || []), ...(small || [])], r.left, r.bottom); } }, label, more || small ? ' ▾' : '');
      put(body, el('div', { class: 'rb-group' + (label === 'Quitter' ? ' quit' : '') }, items, lab));
    }
    bar.append(tabs, body);
  }
  function bigBtn(id) {
    const c = CMDS[id];
    return el('button', {
      class: 'rb-btn' + (c.on?.() ? ' on' : '') + (c.disabled ? ' dis' : '') + (id === 's_finish' ? ' finish' : ''), 'data-cmd': id,
      title: c.label + (c.key ? ` (${c.key})` : '') + (c.tip ? ' — ' + c.tip : c.disabled ? ' — non disponible sur ce moteur' : ''), onclick: () => run(id),
    }, el('span', { class: 'ico', html: icon(c.ic) }), el('span', { class: 'lab' }, c.label));
  }
  function smallBtn(id) {
    const c = CMDS[id];
    return el('button', { class: 'rb-sbtn', 'data-cmd': id, title: c.label, onclick: () => run(id), html: icon(c.ic) });
  }
  function groupMenu(title, ids, x, y) {
    app.showContextMenu(x, y, title, [ids.map((id) => { const c = CMDS[id]; return { ic: c.ic, label: c.label, key: c.key, disabled: false, action: () => run(id) }; })]);
  }

  // ---------- Recherche de commandes (S) ----------
  function openSearch() {
    searchEl.innerHTML = '';
    const box = el('div', { class: 'cs-box' });
    const inp = el('input', { type: 'search', placeholder: 'Rechercher une commande… (Entrée pour lancer, Échap pour fermer)' });
    const list = el('div', { class: 'cs-list' });
    box.append(inp, list);
    searchEl.append(box);
    searchEl.hidden = false;
    let hits = [], cur = 0;
    const where = (id) => {
      for (const [k, groups] of Object.entries(RIBBON)) for (const g of groups) if ([...g[1], ...(g[2] || []), ...(g[3] || [])].includes(id)) return `${k === 'sketch' ? 'Esquisse' : TABS.find((t) => t[0] === k)?.[1]} › ${g[0]}`;
      return id.startsWith('wb_') ? 'Ateliers' : 'Commandes';
    };
    const draw = () => {
      const q = norm(inp.value).split(/\s+/).filter(Boolean);
      const pool = Object.values(CMDS).filter((c) => (state.editing ? true : !c.id.startsWith('s_') && !c.id.startsWith('c_')));
      hits = pool.filter((c) => q.every((w) => norm(c.label + ' ' + where(c.id) + ' ' + (c.key || '')).includes(w))).slice(0, 40);
      cur = Math.min(cur, Math.max(0, hits.length - 1));
      list.innerHTML = '';
      hits.forEach((c, i) => list.append(el('button', { class: 'cs-item' + (i === cur ? ' on' : '') + (c.disabled ? ' dis' : ''), onclick: () => { close(); run(c.id); } },
        el('span', { class: 'ico', html: icon(c.ic) }), el('span', { class: 'cs-lab' }, c.label), el('small', {}, where(c.id)), c.key ? el('kbd', {}, c.key) : null)));
      if (!hits.length) list.append(el('p', { class: 'hint' }, 'Aucune commande ne correspond.'));
    };
    const close = () => { searchEl.hidden = true; };
    inp.addEventListener('input', () => { cur = 0; draw(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { cur = Math.min(hits.length - 1, cur + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { cur = Math.max(0, cur - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { const c = hits[cur]; close(); if (c) run(c.id); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.preventDefault(); e.stopPropagation(); }
    });
    searchEl.onclick = (e) => { if (e.target === searchEl) close(); };
    draw();
    setTimeout(() => inp.focus(), 0);
  }

  // ---------- Champs de valeur avec expressions ----------
  // Valeur affichée : l'expression si elle existe, sinon le nombre. « nom = 12 » crée le paramètre « nom ».
  function exprInput(o, k, { unit = 'mm', min, int = false, onChange } = {}) {
    const ex = o.exprs?.[k];
    const val = getProp(o, k);
    const inp = el('input', { type: 'text', class: 'expr', inputmode: 'decimal', spellcheck: 'false', value: ex ?? (val == null ? '' : fmtPlain(val)) });
    const info = el('small', { class: 'exprval' });
    const show = () => {
      const err = doc.exprErrs?.get(o.id)?.[k];
      inp.classList.toggle('bad', !!err);
      inp.title = err || (o.exprs?.[k] ? `${o.exprs[k]} = ${fmtN(getProp(o, k))} ${unit}` : '');
      info.textContent = err ? err : o.exprs?.[k] ? `= ${fmtN(getProp(o, k))} ${unit}` : '';
      info.classList.toggle('bad', !!err);
    };
    inp.addEventListener('change', () => {
      const txt = inp.value.trim();
      if (!txt) { inp.value = o.exprs?.[k] ?? fmtPlain(getProp(o, k)); return; }
      const r = commitValue(o, k, txt, { min, int });
      if (r.error) { inp.classList.add('bad'); inp.title = r.error; info.textContent = r.error; info.classList.add('bad'); toast(r.error, true); return; }
      inp.value = o.exprs?.[k] ?? fmtPlain(getProp(o, k));
      onChange?.(k);
      setTimeout(show, 160);
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { inp.dispatchEvent(new Event('change')); } });
    show();
    const wrap = el('div', { class: 'inp exprwrap' }, inp, unit ? el('em', {}, unit) : null);
    return el('div', { class: 'exprcell' }, wrap, info);
  }
  const fmtPlain = (v) => (typeof v === 'number' ? String(+v.toFixed(6)).replace('.', ',') : String(v));

  // Applique un texte saisi : nombre, expression, ou « nom = expression » (paramètre créé ou modifié).
  function commitValue(o, k, txt, { min, int } = {}) {
    const asg = parseAssign(txt);
    let exprText = txt;
    if (asg) {
      if (!validName(asg.name)) return { error: `Nom de paramètre invalide : « ${asg.name} »` };
      const p = doc.params.find((x) => x.name === asg.name);
      if (p) p.expr = asg.expr; else doc.params.push({ name: asg.name, expr: asg.expr, comment: '' });
      exprText = asg.name;
    }
    const num = plainNumber(exprText);
    let v;
    try { v = num ?? doc.evalExpr(exprText); } catch (e) { return { error: e.message }; }
    if (int) v = Math.round(v);
    if (min !== undefined && v < min) return { error: `La valeur doit être au moins ${min}` };
    if (num != null) { if (o.exprs) { delete o.exprs[k]; if (!Object.keys(o.exprs).length) delete o.exprs; } }
    else { o.exprs = o.exprs || {}; o.exprs[k] = exprText; }
    setProp(o, k, v);
    if (asg) toast(`Paramètre « ${asg.name} » = ${asg.expr}`);
    return { ok: true, value: v };
  }

  // ---------- Panneau de fonction (à droite) ----------
  // Aperçu en direct ; Annuler revient exactement à l'état d'avant (création comprise), OK garde le résultat.
  function openPanel({ title, ic, o = null, isNew = false, build, onOk, onCancel, keep = false, noButtons = false }) {
    if (S.panel) acceptPanel();
    if (!keep && !isNew) doc.checkpoint();
    const P = { title, ic, o, isNew, build, onOk, onCancel, base: keep ? -1 : doc.undoStack.length - 1, noButtons };
    S.panel = P;
    renderPanel();
    return P;
  }
  function renderPanel() {
    const P = S.panel;
    if (!P) { panelEl.hidden = true; panelEl.innerHTML = ''; return; }
    panelEl.hidden = false;
    panelEl.innerHTML = '';
    const head = el('div', { class: 'fp-head' }, el('span', { class: 'ico', html: icon(P.ic || 'info') }), el('b', {}, typeof P.title === 'function' ? P.title() : P.title),
      el('button', { class: 'fp-x', title: 'Fermer (Échap)', onclick: () => cancelPanel() }, '✕'));
    const body = el('div', { class: 'fp-body' });
    P.err = el('div', { class: 'fp-err', hidden: true });
    P.build(body, P);
    panelEl.append(head, body, P.err);
    if (!P.noButtons) {
      panelEl.append(el('div', { class: 'fp-foot' },
        el('button', { class: 'fp-cancel', onclick: () => cancelPanel() }, 'Annuler'),
        el('button', { class: 'fp-ok', onclick: () => acceptPanel() }, 'OK')));
    }
    updatePanelError();
    const first = body.querySelector('input.expr');
    if (first && P.isNew && !P.focused) { P.focused = true; setTimeout(() => { first.focus(); first.select(); }, 40); }
  }
  function updatePanelError() {
    const P = S.panel;
    if (!P?.err) return;
    const e = P.o ? doc.cache.get(P.o.id) : null;
    const m = e?.error || (P.o && doc.exprErrs?.get(P.o.id) ? Object.values(doc.exprErrs.get(P.o.id))[0] : '');
    P.err.hidden = !m;
    P.err.textContent = m || '';
  }
  let liveT;
  function live(rerender = false) {
    clearTimeout(liveT);
    liveT = setTimeout(() => { app.refresh(); if (rerender) renderPanel(); else updatePanelError(); }, 90);
  }
  function acceptPanel() {
    const P = S.panel;
    if (!P) return;
    clearTimeout(liveT);
    S.panel = null;
    renderPanel();
    if (P.base >= 0 && !P.isNew && doc.undoStack[P.base] === doc.snapshot()) doc.undoStack.length = P.base;
    P.onOk?.();
    app.refresh();
  }
  function cancelPanel() {
    const P = S.panel;
    if (!P) return;
    clearTimeout(liveT);
    S.panel = null;
    renderPanel();
    if (P.base >= 0 && doc.undoStack[P.base]) {
      doc.data = JSON.parse(doc.undoStack[P.base]);
      doc.undoStack.length = P.base;
      doc.redoStack = [];
      if (!doc.get(state.sel)) app.setSelection([]);
    }
    P.onCancel?.();
    app.refresh();
  }

  // Lignes du panneau.
  const row = (label, ctrl) => el('label', { class: 'fp-row' }, el('span', { class: 'fp-lab' }, label), ctrl);
  function selectCtrl(options, value, onChange) {
    const s = el('select', {}, options.map(([v, t]) => el('option', { value: String(v) }, t)));
    s.value = value == null ? '' : String(value);
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  function segCtrl(options, value, onChange) {
    const w = el('div', { class: 'fp-seg' });
    for (const [v, t] of options) w.append(el('button', { type: 'button', class: v === value ? 'on' : '', onclick: (e) => { e.preventDefault(); onChange(v); } }, t));
    return w;
  }
  function nameCtrl(o) {
    const i = el('input', { type: 'text', value: o.name });
    i.addEventListener('change', () => { const v = i.value.trim(); if (v && v !== o.name) { renameObject(o, v); live(); } });
    return i;
  }
  function bodyCtrl(o, P) {
    const list = bodies().filter((b) => b.id !== P.freshBody || doc.bodyOf(o.id)?.id === b.id);
    return selectCtrl(list.map((b) => [b.id, b.name]), doc.bodyOf(o.id)?.id ?? '', (v) => { moveFeature(o, doc.get(Number(v))); live(true); });
  }

  // ---------- Corps et fonctions ----------
  function newBody() {
    const b = doc.add('PartDesign::Body', { features: [], tip: null }, 'Corps');
    doc.data.activeBody = b.id;
    return b;
  }
  // Ajoute une fonction à un corps, au marqueur de l'historique s'il est en arrière ; la fonction résultante reste la dernière.
  function insertFeature(body, o) {
    const f = body.props.features;
    const i0 = f.indexOf(o.id);
    if (i0 >= 0) f.splice(i0, 1);
    let at = f.length;
    if (doc.data.rollback != null) { const offs = doc.offIds(); for (let i = f.length - 1; i >= 0; i--) if (offs.has(f[i])) at = i; }
    f.splice(at, 0, o.id);
    body.props.tip = f.filter((id) => doc.get(id) && doc.get(id).type !== 'Sketcher::Sketch').pop() ?? null;
    doc.data.activeBody = body.id;
  }
  function removeFromBody(o) {
    for (const b of bodies()) {
      const i = b.props.features.indexOf(o.id);
      if (i < 0) continue;
      b.props.features.splice(i, 1);
      if (b.props.tip === o.id || !b.props.features.includes(b.props.tip)) b.props.tip = b.props.features.filter((id) => doc.get(id)?.type !== 'Sketcher::Sketch').pop() ?? null;
    }
  }
  function moveFeature(o, body) {
    if (!body || doc.bodyOf(o.id)?.id === body.id) return;
    removeFromBody(o);
    insertFeature(body, o);
  }
  // Un objet créé quand le marqueur est en arrière s'insère juste après lui dans l'historique.
  function placeAtMarker(o) {
    const rb = doc.data.rollback;
    if (rb == null) return;
    const objs = doc.data.objects;
    objs.splice(objs.indexOf(o), 1);
    const at = rb === 0 ? objs.findIndex((x) => x.type !== 'App::Group' && x.type !== 'PartDesign::Body') : objs.findIndex((x) => x.id === rb) + 1;
    objs.splice(at < 0 ? objs.length : at, 0, o);
    doc.data.rollback = o.id;
  }
  function addObject(type, props, name) {
    const o = doc.add(type, props, name);
    placeAtMarker(o);
    return o;
  }
  function renameObject(o, name) {
    const old = o.name;
    o.name = doc.uniqueName(name);
    // Les expressions « Ancien.prop » suivent le renommage.
    const fix = (ex) => { for (const r of refsOf(ex)) if (r.startsWith(old + '.')) ex = renameRef(ex, r, o.name + r.slice(old.length)); return ex; };
    for (const p of doc.params) p.expr = fix(p.expr);
    for (const x of doc.objects) if (x.exprs) for (const k of Object.keys(x.exprs)) x.exprs[k] = fix(x.exprs[k]);
  }
  const opOf = (o) => {
    if (o.type === 'PartDesign::Pocket' || o.type === 'PartDesign::Groove') return 'cut';
    if (o.props.op === 'common') return 'common';
    const b = doc.bodyOf(o.id);
    return o._fresh || (b && !hasSolidBefore(b, o)) ? 'new' : 'join';
  };
  const hasSolidBefore = (body, o) => {
    const f = body.props.features;
    const i = f.indexOf(o.id);
    return f.slice(0, i < 0 ? f.length : i).some((id) => { const x = doc.get(id); return x && (ADDITIVE.has(x.type) || x.type === 'PartDesign::Pad') && !doc.isOff(id); });
  };

  // Profil par défaut : esquisse sélectionnée, sinon la dernière esquisse non utilisée.
  function pickProfile() {
    const s = sel1();
    if (s && (s.type === 'Sketcher::Sketch' || ((s.type === 'Draft::Drawing' || s.type === 'Part::Boolean') && doc.cache.get(s.id)?.profile))) return s.id;
    const used = new Set(doc.objects.map((o) => o.props.sketch).filter((x) => x != null));
    const free = doc.objects.filter((o) => o.type === 'Sketcher::Sketch' && !used.has(o.id) && !doc.isOff(o.id) && !doc.cache.get(o.id)?.error);
    return free.length ? free[free.length - 1].id : null;
  }

  // ---------- Extrusion (E) : joindre, couper, intersection ou nouveau corps ----------
  function extrudeCmd() {
    if (state.editing) finishSketch();
    const prof = pickProfile();
    if (prof == null) { toast('Extrusion : sélectionnez une esquisse fermée (profil), ou créez-en une avec Nouvelle esquisse.', true); return; }
    doc.checkpoint();
    const sk = doc.get(prof);
    let body = doc.bodyOf(prof) || doc.get(doc.data.activeBody);
    if (body?.type !== 'PartDesign::Body') body = null;
    const fresh = !body || !doc.cache.get(body.id)?.shape;
    if (fresh && (!body || body.props.features.some((id) => doc.get(id)?.type !== 'Sketcher::Sketch'))) body = newBody();
    const o = addObject('PartDesign::Pad', { sketch: prof, length: 10, mode: 'length', op: 'join' }, 'Extrusion');
    insertFeature(body, o);
    if (!fresh && doc.bodyOf(prof)?.id === body.id) { /* même corps */ }
    sk.visible = false;
    app.setSelection([o.id]);
    app.refresh();
    extrudePanel(o, { isNew: true, freshBody: fresh ? body.id : null });
  }
  function extrudePanel(o, { isNew = false, freshBody = null } = {}) {
    if (freshBody) o._fresh = true;
    const P = openPanel({
      title: () => (isNew ? 'EXTRUSION' : 'MODIFIER L\'EXTRUSION'), ic: 'extrude', o, isNew,
      build: (body, P2) => {
        const op = opOf(o);
        const cut = op === 'cut';
        const p = o.props;
        const through = p.mode === 'through';
        const dir = through ? (P2.dir || 'length') : p.mode;
        put(body, 
          el('div', { class: 'fp-inv' }, el('button', { type: 'button', class: 'fp-btn', onclick: () => { p.reversed = !p.reversed; live(); } }, '⇅ Inverser')),
          row('Profil', selectCtrl(profileCands().map((x) => [x.id, x.name]), p.sketch, (v) => { p.sketch = Number(v); const s = doc.get(p.sketch); if (s) s.visible = false; live(); })),
          row('Nom', nameCtrl(o)),
          row('Direction', selectCtrl([['length', 'Un côté'], ['symmetric', 'Symétrique'], ...(cut ? [] : [['two', 'Deux côtés']])], dir, (v) => { P2.dir = v; if (!through) p.mode = v; live(true); })),
          row('Type de limite', selectCtrl([['dist', 'Distance'], ...(cut || op === 'common' ? [['through', 'À travers tout']] : [])], through ? 'through' : 'dist', (v) => { if (v === 'through') { P2.dir = p.mode; p.mode = 'through'; } else p.mode = P2.dir || 'length'; live(true); })),
          through ? null : row(dir === 'symmetric' ? 'Épaisseur totale' : 'Distance', exprInput(o, 'length', { min: 0.001, onChange: () => live() })),
          !through && dir === 'two' ? row('Distance 2', exprInput(o, 'length2', { min: 0, onChange: () => live() })) : null,
          row('Opération', selectCtrl([['join', 'Joindre'], ['cut', 'Couper'], ['common', 'Intersection'], ['new', 'Nouveau corps']], op, (v) => { setOp(o, v, P2); live(true); })),
          op === 'new' ? null : row('Corps cible', bodyCtrl(o, P2)),
        );
      },
      onCancel: () => {},
    });
    P.freshBody = freshBody;
  }
  function setOp(o, op, P) {
    const cur = opOf(o);
    if (op === cur) return;
    if (op === 'new') {
      const b = newBody();
      moveFeature(o, b);
      P.freshBody = b.id;
      o._fresh = true;
      if (o.type === 'PartDesign::Groove' || o.type === 'PartDesign::Revolution') o.type = 'PartDesign::Revolution';
      else { o.type = 'PartDesign::Pad'; o.props.op = 'join'; if (o.props.mode === 'through') o.props.mode = 'length'; if (o.props.length2 == null) o.props.length2 = 0; }
      return;
    }
    delete o._fresh;
    if (cur === 'new') {
      // Retour dans un corps existant : celui du profil, sinon le premier autre corps qui a un solide.
      const target = [doc.bodyOf(o.props.sketch), doc.get(state.lastBody), ...bodies()].find((b) => b && b.id !== doc.bodyOf(o.id)?.id && doc.cache.get(b.id)?.shape);
      const fresh = doc.bodyOf(o.id);
      if (target) { moveFeature(o, target); if (fresh && !fresh.props.features.length) doc.remove(fresh.id); P.freshBody = null; }
    }
    if (op === 'cut') {
      if (o.type === 'PartDesign::Revolution') o.type = 'PartDesign::Groove';
      else { o.type = 'PartDesign::Pocket'; if (o.props.mode === 'two') o.props.mode = 'length'; }
      delete o.props.op;
    } else {
      if (o.type === 'PartDesign::Groove') o.type = 'PartDesign::Revolution';
      else { o.type = 'PartDesign::Pad'; o.props.op = op === 'common' ? 'common' : 'join'; if (op === 'join' && o.props.mode === 'through') o.props.mode = 'length'; if (o.props.length2 == null) o.props.length2 = 0; }
    }
  }

  // ---------- Révolution ----------
  function revolveCmd() {
    if (state.editing) finishSketch();
    const prof = pickProfile();
    if (prof == null) { toast('Révolution : sélectionnez une esquisse fermée (le profil à faire tourner autour de l\'axe V ou H de l\'esquisse).', true); return; }
    doc.checkpoint();
    let body = doc.bodyOf(prof) || doc.get(doc.data.activeBody);
    if (body?.type !== 'PartDesign::Body') body = null;
    const fresh = !body || !doc.cache.get(body.id)?.shape;
    if (fresh && (!body || body.props.features.some((id) => doc.get(id)?.type !== 'Sketcher::Sketch'))) body = newBody();
    const o = addObject('PartDesign::Revolution', { sketch: prof, axis: 'V', angle: 360 }, 'Révolution');
    insertFeature(body, o);
    doc.get(prof).visible = false;
    app.setSelection([o.id]);
    app.refresh();
    revolvePanel(o, { isNew: true, freshBody: fresh ? body.id : null });
  }
  function revolvePanel(o, { isNew = false, freshBody = null } = {}) {
    if (freshBody) o._fresh = true;
    const P = openPanel({
      title: () => (isNew ? 'RÉVOLUTION' : 'MODIFIER LA RÉVOLUTION'), ic: 'revolve', o, isNew,
      build: (body, P2) => {
        const p = o.props;
        const op = opOf(o);
        put(body, 
          el('div', { class: 'fp-inv' }, el('button', { type: 'button', class: 'fp-btn', onclick: () => { p.reversed = !p.reversed; live(); } }, '⇅ Inverser')),
          row('Profil', selectCtrl(profileCands().filter((x) => x.type === 'Sketcher::Sketch').map((x) => [x.id, x.name]), p.sketch, (v) => { p.sketch = Number(v); live(); })),
          row('Nom', nameCtrl(o)),
          row('Axe', selectCtrl([['V', 'Axe vertical de l\'esquisse'], ['H', 'Axe horizontal de l\'esquisse']], p.axis, (v) => { p.axis = v; live(); })),
          row('Angle', exprInput(o, 'angle', { unit: '°', onChange: () => live() })),
          row('Opération', selectCtrl([['join', 'Joindre'], ['cut', 'Couper'], ['new', 'Nouveau corps']], op, (v) => { setOp(o, v, P2); live(true); })),
          op === 'new' ? null : row('Corps cible', bodyCtrl(o, P2)),
        );
      },
    });
    P.freshBody = freshBody;
  }

  // ---------- Perçage (H) ----------
  function holeCmd() {
    if (state.editing) finishSketch();
    const f = faceHit();
    const s = sel1();
    let posSketch = null, body = null;
    doc.checkpoint();
    if (s?.type === 'Sketcher::Sketch' && s.props.geo.some((g) => g.type === 'point' || g.type === 'circle') && !(f && f.id !== s.id)) {
      posSketch = s;
      body = doc.bodyOf(s.id) || doc.get(doc.data.activeBody);
    } else if (f) {
      const target = doc.get(app.displayIdOf(f.id));
      if (target?.type !== 'PartDesign::Body') { doc.undoStack.pop(); toast('Perçage : cliquez une face d\'un corps (créé par Extrusion ou dans Part Design). Pour une pièce de l\'atelier Part, utilisez Filetage ou Combiner.', true); return; }
      body = target;
      let fp = f.point;
      if (body.props.placement) fp = new Vector3(...fp).applyMatrix4(placementMatrix(body.props.placement).invert()).toArray();
      const { support, exprs } = faceAttach(f, body);
      const local = new Vector3(...fp).applyMatrix4(sketchMatrix(support).invert());
      const data = newSketchData();
      data.points.push({ id: 1, x: +local.x.toFixed(4), y: +local.y.toFixed(4) });
      data.geo.push({ id: 2, type: 'point', p: 1 });
      data.nextId = 3;
      posSketch = addObject('Sketcher::Sketch', { ...data, support }, 'Positions');
      if (exprs) posSketch.exprs = { ...exprs };
      posSketch.visible = false;
      insertFeature(body, posSketch);
    } else {
      doc.undoStack.pop();
      toast('Perçage : cliquez d\'abord une face plane du corps à l\'endroit du trou (ou sélectionnez une esquisse de points), puis H.', true);
      return;
    }
    if (body?.type !== 'PartDesign::Body') { doc.undo(); doc.redoStack.pop(); toast('Perçage : aucun corps à percer.', true); app.refresh(); return; }
    const o = addObject('PartDesign::Hole', { sketch: posSketch.id }, 'Perçage');
    insertFeature(body, o);
    app.setSelection([o.id]);
    app.refresh();
    holePanel(o, { isNew: true });
  }
  function holePanel(o, { isNew = false } = {}) {
    openPanel({
      title: () => (isNew ? 'PERÇAGE' : 'MODIFIER LE PERÇAGE'), ic: 'hole', o, isNew,
      build: (body, P2) => {
        const p = o.props;
        const preset = (k) => (v) => { p[k] = v; applyHolePreset(o); if (o.exprs) for (const x of ['diameter', 'cbDiameter', 'cbDepth', 'csDiameter', 'csAngle']) delete o.exprs[x]; live(true); };
        const sketches = doc.objects.filter((x) => x.type === 'Sketcher::Sketch');
        put(body, 
          row('Positions', selectCtrl(sketches.map((x) => [x.id, x.name]), p.sketch, (v) => { p.sketch = Number(v); live(); })),
          el('div', { class: 'fp-hint' }, `${countCenters(p.sketch)} trou(s) : points et centres de cercles de l'esquisse. Double-cliquez « ${doc.get(p.sketch)?.name || '…'} » pour en ajouter ou les coter.`),
          row('Nom', nameCtrl(o)),
          row('Type', selectCtrl([['simple', 'Simple'], ['clearance', 'Passage de vis'], ['tapped', 'Taraudé']], p.tap, preset('tap'))),
          p.tap !== 'simple' ? row('Vis', selectCtrl(Object.keys(METRIC).map((k) => [k, `${k} (pas ${METRIC[k].p})`]), p.size, preset('size'))) : null,
          p.tap === 'clearance' ? row('Ajustement', selectCtrl([['close', 'Serré'], ['normal', 'Normal'], ['loose', 'Large']], p.fit, preset('fit'))) : null,
          p.tap === 'simple' ? row('Diamètre', exprInput(o, 'diameter', { min: 0.01, onChange: () => live() })) : el('div', { class: 'fp-hint' }, `Diamètre ${p.tap === 'tapped' ? 'nominal du filet' : 'de passage'} : ${fmtN(p.diameter)} mm`),
          row('Forme', selectCtrl([['none', 'Droit'], ['counterbore', 'Lamage'], ['countersink', 'Fraisure']], p.head, preset('head'))),
          p.head === 'counterbore' ? row('Ø lamage', exprInput(o, 'cbDiameter', { min: 0.01, onChange: () => live() })) : null,
          p.head === 'counterbore' ? row('Prof. lamage', exprInput(o, 'cbDepth', { min: 0, onChange: () => live() })) : null,
          p.head === 'countersink' ? row('Ø fraisure', exprInput(o, 'csDiameter', { min: 0.01, onChange: () => live() })) : null,
          p.head === 'countersink' ? row('Angle', exprInput(o, 'csAngle', { unit: '°', min: 10, onChange: () => live() })) : null,
          row('Limite', selectCtrl([['depth', 'Profondeur'], ['through', 'À travers tout']], p.extent, (v) => { p.extent = v; live(true); })),
          p.extent === 'depth' ? row('Profondeur', exprInput(o, 'depth', { min: 0.01, onChange: () => live() })) : null,
          p.tap === 'tapped' ? row('Jeu (impr. 3D)', exprInput(o, 'clearance', { min: 0, onChange: () => live() })) : null,
          p.tap === 'tapped' ? row('Pas à gauche', checkCtrl(p.left, (v) => { p.left = v; live(); })) : null,
          row('Sens', checkCtrl(p.reversed, (v) => { p.reversed = v; live(); }, 'Percer dans l\'autre sens')),
          row('Corps cible', bodyCtrl(o, P2)),
        );
      },
    });
  }
  const countCenters = (sid) => { try { return doc.holeCenters(sid).centers.length; } catch (e) { return 0; } };
  function checkCtrl(v, onChange, label = '') {
    const c = el('input', { type: 'checkbox' });
    c.checked = !!v;
    c.addEventListener('change', () => onChange(c.checked));
    return el('span', { class: 'fp-check' }, c, label);
  }

  // ---------- Répétitions et symétrie ----------
  function patternCmd(type) {
    const s = sel1();
    let body = s ? doc.bodyOf(s.id) || (s.type === 'PartDesign::Body' ? s : null) : doc.get(doc.data.activeBody);
    if (body?.type !== 'PartDesign::Body') body = bodies().length === 1 ? bodies()[0] : null;
    if (!body) { toast('Sélectionnez la fonction à reproduire (dans l\'historique ou le navigateur).', true); return; }
    const isF = (x) => x && (ADDITIVE.has(x.type) || SUBTRACTIVE.has(x.type) || x.type === 'PartDesign::Pad');
    let f = isF(s) && body.props.features.includes(s.id) ? s.id : null;
    if (f == null) f = body.props.features.map((id) => doc.get(id)).filter((x) => isF(x) && !doc.isOff(x.id)).pop()?.id ?? null;
    if (f == null) { toast('Aucune fonction à reproduire dans ce corps.', true); return; }
    doc.checkpoint();
    const o = addObject(type, { feature: f }, { 'PartDesign::Mirrored': 'Symétrie', 'PartDesign::LinearPattern': 'Répétition', 'PartDesign::PolarPattern': 'Répétition_circulaire' }[type]);
    insertFeature(body, o);
    app.setSelection([o.id]);
    app.refresh();
    genericPanel(o, { isNew: true });
  }

  // ---------- Combiner (joindre / couper / intersection de corps) ----------
  function combineCmd() {
    const ids = state.sels.map((id) => app.displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.cache.get(id)?.shape);
    if (ids.length < 2) { toast('Combiner : sélectionnez le corps cible puis le ou les corps outils (Maj ou Ctrl + clic, ou cadre).', true); return; }
    doc.checkpoint();
    const o = addObject('Part::Boolean', { op: 'fuse', base: ids[0], tools: ids.slice(1), shellThickness: 1 }, 'Combinaison');
    app.setSelection([o.id]);
    app.refresh();
    openPanel({
      title: 'COMBINER', ic: 'union', o, isNew: true,
      build: (body) => {
        const p = o.props;
        const cands = doc.objects.filter((x) => x.id !== o.id && doc.cache.get(x.id)?.shape && !doc.bodyOf(x.id) && x.type !== 'Sketcher::Sketch');
        put(body, 
          row('Nom', nameCtrl(o)),
          row('Corps cible', selectCtrl(cands.map((x) => [x.id, x.name]), p.base, (v) => { p.base = Number(v); p.tools = p.tools.filter((t) => t !== p.base); live(true); })),
          el('div', { class: 'fp-row col' }, el('span', { class: 'fp-lab' }, 'Corps outils'), el('div', { class: 'fp-list' }, cands.filter((x) => x.id !== p.base).map((x) => {
            const c = el('input', { type: 'checkbox' });
            c.checked = p.tools.includes(x.id);
            c.addEventListener('change', () => { p.tools = p.tools.filter((t) => t !== x.id); if (c.checked) p.tools.push(x.id); live(); });
            return el('label', { class: 'fp-check' }, c, x.name);
          }))),
          row('Opération', selectCtrl([['fuse', 'Joindre'], ['cut', 'Couper'], ['common', 'Intersection']], p.op, (v) => { p.op = v; live(); })),
        );
      },
    });
  }

  // ---------- Panneau générique (toute autre fonction, tout autre atelier) ----------
  function genericPanel(o, { isNew = false } = {}) {
    openPanel({
      title: () => ((isNew ? '' : 'MODIFIER ') + (LABELS[o.type] || o.type)).toUpperCase(), ic: app.typeIcon(o), o, isNew,
      build: (body) => {
        put(body, row('Nom', nameCtrl(o)));
        put(body, app.buildForm(o, (k) => { live(['shape', 'mode', 'kind', 'size', 'diameter', 'pitch', 'through', 'tap', 'head', 'extent', 'fit'].includes(k)); }));
      },
    });
  }

  // ---------- Congé, chanfrein, coque : choix des arêtes / faces à la souris ----------
  const bodyInv = (body) => (body?.props.placement ? placementMatrix(body.props.placement).invert() : null);
  const toBody = (body, p) => { const m = bodyInv(body); return m ? new Vector3(...p).applyMatrix4(m).toArray() : p.slice(); };
  const toWorld = (body, p) => (body?.props.placement ? new Vector3(...p).applyMatrix4(placementMatrix(body.props.placement)).toArray() : p.slice());
  const dirToBody = (body, n) => { const m = bodyInv(body); return m ? new Vector3(...n).transformDirection(m).toArray() : n.slice(); };
  const rnd = (p) => p.map((v) => +v.toFixed(5));
  function edgeCmd(type) {
    if (state.editing) finishSketch();
    const s = sel1();
    let body = s ? (s.type === 'PartDesign::Body' ? s : doc.bodyOf(s.id)) : null;
    if (!body) { const a = doc.get(doc.data.activeBody); body = a?.type === 'PartDesign::Body' ? a : null; }
    if (!body) body = bodies().filter((b) => doc.cache.get(b.id)?.shape).pop() || null;
    if (!body || !doc.cache.get(body.id)?.shape) { toast('Congé, chanfrein, coque : il faut un corps (créé par Extrusion ou dans Part Design). Pour une pièce de l\'atelier Part, combinez-la d\'abord dans un corps.', true); return; }
    if (S.panel) acceptPanel();
    doc.checkpoint();
    const props = type === 'PartDesign::Thickness' ? { faces: [], thickness: 2 } : type === 'PartDesign::Fillet' ? { edges: [], radius: 2 } : { edges: [], size: 1 };
    const o = addObject(type, props, { 'PartDesign::Fillet': 'Congé', 'PartDesign::Chamfer': 'Chanfrein', 'PartDesign::Thickness': 'Coque' }[type]);
    insertFeature(body, o);
    app.setSelection([o.id]);
    app.refresh();
    edgePanel(o, { isNew: true });
  }
  function showFeaturePicks(o) {
    const body = doc.bodyOf(o.id);
    const v = V();
    const lines = [], marks = [];
    if (o.type === 'PartDesign::Thickness') for (const f of o.props.faces || []) marks.push(toWorld(body, f.p));
    else {
      const segs = body ? v.edgeSegments(body.id) : [];
      for (const p of o.props.edges || []) {
        const w = toWorld(body, p);
        const ch = segs.length ? edgeChainAt(segs, w, Math.max(0.05, (v.size || 50) * 0.01)) : null;
        if (ch) lines.push(ch.pts); else marks.push(w);
      }
    }
    v.showPicks(lines, marks);
  }
  function edgePanel(o, { isNew = false } = {}) {
    const shell = o.type === 'PartDesign::Thickness';
    const label = { 'PartDesign::Fillet': 'CONGÉ', 'PartDesign::Chamfer': 'CHANFREIN', 'PartDesign::Thickness': 'COQUE' }[o.type];
    const P = openPanel({
      title: () => (isNew ? label : 'MODIFIER : ' + label), ic: app.typeIcon(o) || 'fillet', o, isNew,
      build: (body) => {
        const p = o.props;
        const list = shell ? p.faces : p.edges;
        const e = doc.cache.get(o.id);
        put(body,
          el('div', { class: 'fp-hint' }, shell ? 'Cliquez la ou les faces à ouvrir (clic à nouveau : retirer).' : 'Cliquez les arêtes dans la vue (clic à nouveau sur une arête : la retirer).'),
          row(shell ? 'Faces' : 'Arêtes', el('span', { class: 'fp-val' }, `${list.length} choisie${list.length > 1 ? 's' : ''} `, list.length ? el('button', { type: 'button', class: 'fp-btn', onclick: () => { list.length = 0; live(true); } }, 'Vider') : null)),
          row('Nom', nameCtrl(o)),
          shell ? row('Épaisseur', exprInput(o, 'thickness', { min: 0.01, onChange: () => live() }))
            : o.type === 'PartDesign::Fillet' ? row('Rayon', exprInput(o, 'radius', { min: 0.001, onChange: () => live() })) : row('Distance', exprInput(o, 'size', { min: 0.001, onChange: () => live() })),
          el('div', { class: 'fp-hint' }, e?.exact ? 'Calcul exact (moteur OpenCascade).' : doc.occ ? (e?.note || 'Moteur exact chargé.') : 'Calcul maillé : arêtes droites entre deux faces planes et arêtes circulaires ; coque approchée. Le moteur exact (version Windows) prend toutes les arêtes.'),
        );
      },
      onOk: () => { S.pick = null; V().showPicks(); },
      onCancel: () => { S.pick = null; V().showPicks(); },
    });
    void P;
    S.pick = {
      onClick: (hit, x, y) => {
        const body = doc.bodyOf(o.id);
        const p = o.props;
        if (shell) {
          if (!hit?.isFace || !hit.normal) { toast('Cliquez une face de la pièce.'); return; }
          const q = toBody(body, hit.point), n = dirToBody(body, hit.normal);
          const i = p.faces.findIndex((f) => { const d = f.n[0] * n[0] + f.n[1] * n[1] + f.n[2] * n[2]; return d > 0.999 && Math.abs((q[0] - f.p[0]) * n[0] + (q[1] - f.p[1]) * n[1] + (q[2] - f.p[2]) * n[2]) < 1e-3; });
          if (i >= 0) p.faces.splice(i, 1); else p.faces.push({ p: rnd(q), n: rnd(n) });
        } else {
          const eh = V().edgeHitAt(x, y);
          if (!eh) { toast('Cliquez sur une arête (trait noir) de la pièce.'); return; }
          const segs = V().edgeSegments(eh.id);
          const ch = edgeChainAt(segs, eh.point, 1);
          const near = (w) => ch && ch.pts.some((a, k) => k && distSeg(w, ch.pts[k - 1], a) < 0.05 + (V().size || 50) * 2e-3);
          const i = p.edges.findIndex((q) => near(toWorld(body, q)));
          if (i >= 0) p.edges.splice(i, 1); else p.edges.push(rnd(toBody(body, eh.point)));
        }
        live(true);
        setTimeout(() => showFeaturePicks(o), 150);
      },
    };
    showFeaturePicks(o);
  }
  function distSeg(p, a, b) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-30;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / L2));
    return Math.hypot(a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1], a[2] + ab[2] * t - p[2]);
  }

  // ---------- Tôlerie ----------
  function sheetCmd() {
    if (state.editing) finishSketch();
    const prof = pickProfile();
    if (prof == null) { toast('Plaque de base : sélectionnez une esquisse fermée (contour de la tôle), ou créez-en une.', true); return; }
    if (S.panel) acceptPanel();
    doc.checkpoint();
    const o = addObject('Sheet::Metal', { sketch: prof, thickness: 2, radius: 2, k: 0.44, flanges: [] }, 'Tôle');
    doc.get(prof).visible = false;
    app.setSelection([o.id]);
    app.refresh();
    sheetPanel(o, { isNew: true });
  }
  function flangeCmd() {
    const s = sel1();
    const o = s?.type === 'Sheet::Metal' ? s : doc.objects.filter((x) => x.type === 'Sheet::Metal').pop();
    if (!o) { toast('Bord tombé : créez d\'abord une Plaque de base (onglet Tôlerie).', true); return; }
    app.setSelection([o.id]);
    sheetPanel(o);
  }
  const sheetLocal = (o, w) => new Vector3(...w).applyMatrix4(placementMatrix(o.props.placement).multiply(sketchMatrix(doc.get(o.props.sketch)?.props.support)).invert());
  function showSheetPicks(o) {
    const e = doc.cache.get(o.id);
    if (!e?.edges) { V().showPicks(); return; }
    const M = placementMatrix(o.props.placement).multiply(sketchMatrix(doc.get(o.props.sketch)?.props.support));
    const W = (q) => new Vector3(q[0], q[1], 0).applyMatrix4(M).toArray();
    const lines = [];
    for (const f of o.props.flanges || []) { let best = null, bd = Infinity; for (const g of e.edges) { const d = Math.hypot(g.mid[0] - f.mid[0], g.mid[1] - f.mid[1]); if (d < bd) { bd = d; best = g; } } if (best) lines.push([W(best.a), W(best.b)]); }
    V().showPicks(lines, []);
  }
  function sheetPanel(o, { isNew = false } = {}) {
    openPanel({
      title: () => (isNew ? 'TÔLE' : 'MODIFIER LA TÔLE'), ic: 'sheet', o, isNew,
      build: (body) => {
        const p = o.props;
        const e = doc.cache.get(o.id);
        put(body,
          row('Profil', selectCtrl(profileCands().map((x) => [x.id, x.name]), p.sketch, (v) => { p.sketch = Number(v); live(true); })),
          row('Nom', nameCtrl(o)),
          row('Épaisseur', exprInput(o, 'thickness', { min: 0.01, onChange: () => live() })),
          row('Rayon de pliage', exprInput(o, 'radius', { min: 0, onChange: () => live() })),
          row('Coefficient K', exprInput(o, 'k', { unit: '', min: 0, onChange: () => live() })),
          el('div', { class: 'fp-hint' }, 'Bords tombés : cliquez une arête droite de la plaque (à nouveau : retirer).'),
          ...(p.flanges || []).map((f, i) => el('div', { class: 'fp-flange' },
            el('b', {}, `Bord ${i + 1}`),
            row('Longueur droite', numCtrl(f.length ?? 10, (v) => { f.length = v; live(); })),
            row('Angle', numCtrl(f.angle ?? 90, (v) => { f.angle = v; live(); }, '°')),
            row('Sens', selectCtrl([['up', 'Vers le haut'], ['down', 'Vers le bas']], f.up === false ? 'down' : 'up', (v) => { f.up = v === 'up'; live(); })),
            el('button', { type: 'button', class: 'fp-btn', onclick: () => { p.flanges.splice(i, 1); live(true); setTimeout(() => showSheetPicks(o), 150); } }, 'Retirer ce bord'))),
          e?.flat ? el('div', { class: 'fp-hint' }, `Développé : ${fmtN(e.flat.area, 1)} mm² · ${e.flat.bends.length / 2} pli(s).`) : null,
        );
      },
      onOk: () => { S.pick = null; V().showPicks(); },
      onCancel: () => { S.pick = null; V().showPicks(); },
    });
    S.pick = {
      onClick: (hit, x, y) => {
        const eh = V().edgeHitAt(x, y);
        const e = doc.cache.get(o.id);
        if (!eh || eh.id !== o.id || !e?.edges) { toast('Cliquez une arête droite de la plaque.'); return; }
        const q = sheetLocal(o, eh.point);
        let best = null, bd = Infinity;
        for (const g of e.edges) {
          const d = distSeg([q.x, q.y, 0], [...g.a, 0], [...g.b, 0]);
          if (d < bd) { bd = d; best = g; }
        }
        if (!best || bd > Math.max(1, o.props.thickness * 2)) { toast('Ce n\'est pas une arête du contour de la plaque.'); return; }
        const p = o.props;
        const i = p.flanges.findIndex((f) => Math.hypot(f.mid[0] - best.mid[0], f.mid[1] - best.mid[1]) < 1e-6);
        if (i >= 0) p.flanges.splice(i, 1); else p.flanges.push({ mid: best.mid.map((v) => +v.toFixed(5)), length: 10, angle: 90, up: true });
        live(true);
        setTimeout(() => showSheetPicks(o), 150);
      },
    };
    showSheetPicks(o);
  }
  function numCtrl(v, onChange, unit = 'mm') {
    const i = el('input', { type: 'text', class: 'expr', value: String(v).replace('.', ',') });
    i.addEventListener('change', () => { const n = plainNumber(i.value); if (n == null) { i.value = String(v); return; } onChange(n); });
    return el('div', { class: 'inp exprwrap' }, i, el('em', {}, unit));
  }
  function flatCmd(mode) {
    const s = sel1();
    const o = s?.type === 'Sheet::Metal' ? s : doc.objects.filter((x) => x.type === 'Sheet::Metal').pop();
    const e = o && doc.cache.get(o.id);
    if (!e?.flat) { toast('Mise à plat : sélectionnez une tôle (onglet Tôlerie).', true); return; }
    const ents = flatEntities(e.flat);
    if (mode === 'dxf') {
      const data = DR.newDrawingData();
      let id = 1;
      data.entities = ents.map((x) => ({ ...x, id: id++ }));
      data.nextId = id;
      app.saveFile(`${o.name}_developpe.dxf`, 'application/dxf', DR.toDXF(data));
      return;
    }
    const sk = doc.get(o.props.sketch);
    const d = app.newDrawing(ents, { name: o.name + '_développé', support: { ...(sk?.props.support || { mode: 'XY', offset: 0 }) }, hidden: true, open: mode === 'drawing' });
    if (mode === 'laser') app.cncDialogFor(d.id);
    else toast(`Développé créé : « ${d.name} » (lignes de pliage sur le calque Axes).`);
  }

  // Modifier une fonction (double-clic dans l'historique ou le navigateur).
  function edit(id) {
    const o = doc.get(id);
    if (!o) return;
    if (['PartDesign::Fillet', 'PartDesign::Chamfer', 'PartDesign::Thickness'].includes(o.type)) { edgePanel(o); return; }
    if (o.type === 'Sheet::Metal') { sheetPanel(o); return; }
    if (o.type === 'Sketcher::Sketch') { app.openSketch(id); return; }
    if (o.type === 'Draft::Drawing') { app.openDrawing(id); return; }
    if (o.type === 'PartDesign::Pad' || o.type === 'PartDesign::Pocket') { extrudePanel(o); return; }
    if (o.type === 'PartDesign::Revolution' || o.type === 'PartDesign::Groove') { revolvePanel(o); return; }
    if (o.type === 'PartDesign::Hole') { holePanel(o); return; }
    if (o.type === 'PartDesign::Body') { const t = doc.get(o.props.tip); if (t) { edit(t.id); return; } }
    if (SCHEMAS[o.type]?.length) genericPanel(o);
  }

  // ---------- Esquisses ----------
  function sketchCmd() {
    const f = faceHit();
    if (S.plane) { createSketch({ mode: S.plane, offset: 0 }, null); return; }
    if (f && !doc.get(f.id)?.type?.startsWith('Sketcher')) { sketchOnFace(f); return; }
    // Choix du plan : plans de l'origine, ou clic sur une face plane.
    S.pickFace = true;
    openPanel({
      title: 'CRÉER UNE ESQUISSE', ic: 'newsketch', keep: true, noButtons: true,
      build: (body) => {
        const tiles = el('div', { class: 'fp-planes' });
        for (const [m, lab] of [['XY', 'Dessus (XY)'], ['XZ', 'Face (XZ)'], ['YZ', 'Côté (YZ)']]) tiles.append(el('button', { type: 'button', class: 'fp-plane', onclick: () => { S.pickFace = false; S.panel = null; renderPanel(); createSketch({ mode: m, offset: 0 }, null); } }, el('span', { class: 'ico', html: icon('plane') }), lab));
        put(body, el('div', { class: 'fp-hint' }, 'Choisissez un plan de l\'origine, ou cliquez une face plane d\'un solide.'), tiles);
      },
      onCancel: () => { S.pickFace = false; },
    });
  }
  // Plan d'une face cliquée, dans le repère du corps. Si la face est le dessus (ou le dessous) d'une extrusion
  // posée sur un plan de l'origine, l'esquisse est rattachée à ce plan avec un décalage lié à la longueur de
  // l'extrusion : elle suit les changements de cote (comme le suivi des faces de SolidCraft).
  function faceAttach(f, body) {
    let fp = f.point, fn = f.normal;
    if (body?.props.placement) {
      const inv = placementMatrix(body.props.placement).invert();
      fp = new Vector3(...fp).applyMatrix4(inv).toArray();
      fn = new Vector3(...fn).transformDirection(inv).toArray();
    }
    const n = new Vector3(...fn).normalize(), P = new Vector3(...fp);
    if (body) {
      const feats = body.props.features.map((id) => doc.get(id)).filter((o) => o && o.type === 'PartDesign::Pad' && !doc.isOff(o.id)).reverse();
      for (const pad of feats) {
        const sk = doc.get(pad.props.sketch);
        if (sk?.type !== 'Sketcher::Sketch' || !['XY', 'XZ', 'YZ'].includes(sk.props.support?.mode) || pad.props.mode !== 'length') continue;
        const M = sketchMatrix(sk.props.support);
        const skn = new Vector3().setFromMatrixColumn(M, 2);
        const o = new Vector3().setFromMatrixPosition(M);
        const dir = pad.props.reversed ? -1 : 1;
        const top = o.clone().addScaledVector(skn, dir * pad.props.length);
        if (Math.abs(Math.abs(n.dot(skn)) - 1) > 1e-6 || Math.abs(P.clone().sub(top).dot(skn)) > 1e-3) continue;
        const sameSide = n.dot(skn) * dir > 0;
        if (!sameSide) continue;
        const base = sk.props.support.offset || 0;
        const L = pad.props.length;
        // Nouveau plan : même plan de l'origine, normale sortante, décalé jusqu'à la face.
        const sup = { mode: sk.props.support.mode, offset: dir > 0 ? base + L : L - base };
        if (!!sk.props.support.reversed !== (dir < 0)) sup.reversed = true;
        if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(pad.name)) return { support: sup };
        const ref = `${pad.name}.length`;
        const expr = !base ? ref : dir > 0 ? `${fmtPlain(base)} + ${ref}` : `${ref} - ${fmtPlain(base)}`;
        return { support: sup, exprs: { 'support.offset': expr } };
      }
    }
    return { support: faceSupport(fp, fn) };
  }
  function sketchOnFace(f) {
    const target = doc.get(app.displayIdOf(f.id));
    const body = target?.type === 'PartDesign::Body' ? target : null;
    const a = faceAttach(f, body);
    const sk = createSketch(a.support, body, { exprs: a.exprs });
    return sk;
  }
  function createSketch(support, body, { name = 'Esquisse', exprs = null } = {}) {
    if (state.editing) finishSketch();
    const snap = doc.snapshot(), len = doc.undoStack.length;
    doc.checkpoint();
    const o = addObject('Sketcher::Sketch', { ...newSketchData(), support }, name);
    if (exprs) o.exprs = { ...exprs };
    if (body) insertFeature(body, o);
    state.sel = o.id;
    app.refresh();
    S.sketchCancel = { snap, len, id: o.id };
    app.openSketch(o.id);
    return o;
  }
  function onSketchOpen(id) {
    if (!S.sketchCancel || S.sketchCancel.id !== id) S.sketchCancel = { snap: doc.snapshot(), len: doc.undoStack.length, id };
    const ed = E();
    ed.boxSel = false;   // bouton droit glissé = déplacer la vue
    ed.leftBox = true;   // bouton gauche glissé dans le vide = cadre de sélection
    if (S.panel) acceptPanel();
    openPanel({
      title: () => doc.get(state.editing)?.name || 'Esquisse', ic: 'sketch', keep: true, noButtons: true,
      build: (body) => { S.paletteBody = body; fillPalette(body); },
    });
  }
  function fillPalette(body) {
    const ed = E();
    const info = ed.info || {};
    const st = info.ok === false ? ['bad', 'Conflit de contraintes'] : info.dof === 0 ? ['good', 'Entièrement contrainte'] : ['', `Sous-contrainte : ${info.dof} degré(s) de liberté`];
    body.innerHTML = '';
    put(body, 
      el('div', { class: 'fp-state ' + st[0] }, st[1]),
      el('div', { class: 'fp-bar ' + st[0] }, el('i', { style: `width:${info.dof === 0 ? 100 : Math.max(8, 100 - (info.dof || 0) * 6)}%` })),
      row('Accrochage', checkCtrl(ed.snapGrid, (v) => { ed.snapGrid = v; app.buildToolbar(); })),
      row('Mode construction (X)', checkCtrl(ed.construction, () => { ed.toggleConstruction(); app.buildToolbar(); fillPalette(body); })),
      el('div', { class: 'fp-hint' }, 'L ligne · R rectangle · C cercle · D cote · X construction · Échap : outil Sélection. Double-clic sur une cote : la modifier (expressions et paramètres acceptés, ex. « largeur = 60 »).'),
      el('div', { class: 'fp-foot' },
        el('button', { class: 'fp-cancel', onclick: () => cancelSketch() }, 'Annuler'),
        el('button', { class: 'fp-ok', onclick: () => finishSketch() }, 'Terminer l\'esquisse')),
    );
  }
  function updatePalette() { if (state.editing && S.paletteBody && S.panel?.ic === 'sketch') fillPalette(S.paletteBody); }
  function onSketchLeave() {
    if (S.panel?.ic === 'sketch') { S.panel = null; renderPanel(); }
    S.paletteBody = null;
    const ed = E();
    if (ed) { ed.leftBox = false; }
  }
  function finishSketch() {
    if (!state.editing) return;
    const id = state.editing;
    S.sketchCancel = null;
    app.leaveSketch();
    const e = doc.cache.get(id);
    try { doc.sketchProfile(id); toast('Profil fermé : appuyez sur E pour l\'extruder, ou utilisez Révolution.'); } catch (err) { if (!e?.error) toast('Esquisse terminée.'); }
    app.buildToolbar();
  }
  function cancelSketch() {
    if (!state.editing) return;
    const c = S.sketchCancel;
    S.sketchCancel = null;
    app.leaveSketch(false);
    if (c) {
      doc.data = JSON.parse(c.snap);
      doc.undoStack.length = Math.min(doc.undoStack.length, c.len);
      doc.redoStack = [];
      if (!doc.get(state.sel)) app.setSelection([]);
    }
    app.refresh();
    app.buildToolbar();
    toast('Modifications de l\'esquisse annulées.');
  }
  // Cote « intelligente » (D) : selon la sélection, distance, rayon / diamètre ou angle.
  function smartDimension() {
    const ed = E();
    const { pts, geos } = ed.selected();
    const sk = doc.get(state.editing).props;
    const g = geos.map((id) => sk.geo.find((x) => x.id === id)).filter(Boolean);
    if (g.length === 1 && g[0].type === 'circle') return ed.applyConstraint('diameter');
    if (g.length === 1 && g[0].type === 'arc') return ed.applyConstraint('radius');
    if (g.length === 2 && g.every((x) => x.type === 'line')) return ed.applyConstraint('angle');
    if (g.length || pts.length >= 2) return ed.applyConstraint('distance');
    toast('Cote : sélectionnez une ligne, deux points, un cercle ou deux lignes, puis D.', true);
  }

  // ---------- Plan décalé ----------
  function planeCmd() {
    const f = faceHit();
    const o0 = { mode: S.plane || (f ? 'face' : 'XY'), offset: 10, reversed: false };
    const P = { o: { id: -1, props: o0, exprs: {} } };
    openPanel({
      title: 'PLAN DÉCALÉ', ic: 'plane', keep: true,
      build: (body) => {
        put(body, 
          row('Plan de base', selectCtrl([...(f ? [['face', 'Face cliquée']] : []), ['XY', 'Dessus (XY)'], ['XZ', 'Face (XZ)'], ['YZ', 'Côté (YZ)']], o0.mode, (v) => { o0.mode = v; })),
          row('Décalage', exprInput(P.o, 'offset', { min: -1e9 })),
          row('Inverser', checkCtrl(o0.reversed, (v) => { o0.reversed = v; })),
          el('div', { class: 'fp-hint' }, 'OK crée une esquisse sur ce plan décalé et l\'ouvre.'),
        );
      },
      onOk: () => {
        let support, body = null;
        if (o0.mode === 'face' && f) {
          const target = doc.get(app.displayIdOf(f.id));
          body = target?.type === 'PartDesign::Body' ? target : null;
          support = { ...faceSupport(f.point, f.normal), offset: o0.offset };
        } else support = { mode: o0.mode, offset: o0.offset };
        if (o0.reversed) support.reversed = true;
        const sk = createSketch(support, body, { name: 'Esquisse' });
        if (P.o.exprs.offset) { sk.exprs = { 'support.offset': P.o.exprs.offset }; app.refresh(); }
      },
    });
  }

  // ---------- Inspecter ----------
  function measureCmd() {
    if (S.measure) { S.measure = null; V().showMeasure?.(null); if (S.panel?.ic === 'measure') { S.panel = null; renderPanel(); } app.buildToolbar(); return; }
    S.measure = { pts: [] };
    app.buildToolbar();
    openPanel({
      title: 'MESURER', ic: 'measure', keep: true, noButtons: true,
      build: (body) => {
        const m = S.measure;
        if (!m) return;
        const p = m.pts;
        put(body, el('div', { class: 'fp-hint' }, p.length < 2 ? `Cliquez le point ${p.length + 1} sur un solide ou une esquisse.` : 'Cliquez encore pour une nouvelle mesure.'));
        p.forEach((q, i) => put(body, row(`Point ${i + 1}`, el('span', { class: 'fp-val' }, q.map((v) => fmtN(v, 2)).join(' ; ')))));
        if (p.length === 2) {
          const d = p[1].map((v, i) => v - p[0][i]);
          put(body, row('Distance', el('b', { class: 'fp-val big' }, fmtN(Math.hypot(...d)) + ' mm')),
            row('ΔX ΔY ΔZ', el('span', { class: 'fp-val' }, d.map((v) => fmtN(v, 2)).join(' ; '))));
        }
        put(body, el('div', { class: 'fp-foot' }, el('button', { class: 'fp-cancel', onclick: () => measureCmd() }, 'Fermer')));
      },
    });
    toast('Mesurer : cliquez deux points.');
  }
  function onMeasurePick(hit) {
    const m = S.measure;
    if (!m || !hit) return false;
    if (m.pts.length >= 2) m.pts = [];
    m.pts.push(hit.point.map((v) => +v.toFixed(4)));
    V().showMeasure?.(m.pts);
    renderPanel();
    return true;
  }
  function solidStats(shape) {
    const me = app.meshOf(shape);
    const P = me.pos, np = me.numProp, T = me.tri;
    let vol = 0, area = 0, cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * np, b = T[i + 1] * np, c = T[i + 2] * np;
      const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], qx = P[c], qy = P[c + 1], qz = P[c + 2];
      const v = (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6;
      vol += v; cx += v * (ax + bx + qx) / 4; cy += v * (ay + by + qy) / 4; cz += v * (az + bz + qz) / 4;
      const ux = bx - ax, uy = by - ay, uz = bz - az, wx = qx - ax, wy = qy - ay, wz = qz - az;
      area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    }
    const bb = shape.boundingBox();
    return { vol, area, c: vol ? [cx / vol, cy / vol, cz / vol] : [0, 0, 0], size: bb.max.map((v, i) => v - bb.min[i]) };
  }
  function physPanel() {
    const ids = (state.sels.length ? state.sels : doc.displayShapes().map((s) => s.id)).map((id) => app.displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.cache.get(id)?.shape);
    if (!ids.length) { toast('Aucun solide à mesurer.', true); return; }
    let dens = Number(localStorage.getItem('fclite.density') || 1.24);
    openPanel({
      title: 'PROPRIÉTÉS PHYSIQUES', ic: 'info', keep: true, noButtons: true,
      build: (body) => {
        let vol = 0, area = 0, c = [0, 0, 0];
        for (const id of ids) { const s = solidStats(doc.cache.get(id).shape); vol += s.vol; area += s.area; c = c.map((v, i) => v + s.c[i] * s.vol); }
        c = c.map((v) => v / (vol || 1));
        const one = ids.length === 1 ? solidStats(doc.cache.get(ids[0]).shape) : null;
        const mat = selectCtrl(MATERIALS.map(([n, d]) => [d, `${n} (${fmtN(d, 2)} g/cm³)`]), MATERIALS.some((m) => m[1] === dens) ? dens : 1.24, (v) => { dens = Number(v); try { localStorage.setItem('fclite.density', v); } catch (e) { /* */ } renderPanel(); });
        put(body, 
          el('div', { class: 'fp-hint' }, ids.map((id) => doc.get(id).name).join(', ')),
          row('Volume', el('b', { class: 'fp-val' }, `${fmtN(vol, 1)} mm³`)),
          row('Surface', el('span', { class: 'fp-val' }, `${fmtN(area, 1)} mm²`)),
          row('Matière', mat),
          row('Masse', el('b', { class: 'fp-val' }, `${fmtN(vol / 1000 * dens, 2)} g`)),
          row('Centre de gravité', el('span', { class: 'fp-val' }, c.map((v) => fmtN(v, 2)).join(' ; '))),
          one ? row('Encombrement', el('span', { class: 'fp-val' }, one.size.map((v) => fmtN(v, 2)).join(' × ') + ' mm')) : null,
          el('div', { class: 'fp-foot' }, el('button', { class: 'fp-cancel', onclick: () => { S.panel = null; renderPanel(); } }, 'Fermer')),
        );
      },
    });
  }
  function interferenceCmd() {
    const ids = state.sels.map((id) => app.displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.cache.get(id)?.shape);
    if (ids.length < 2) { toast('Interférence : sélectionnez au moins deux corps.', true); return; }
    const out = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = doc.cache.get(ids[i]).shape, b = doc.cache.get(ids[j]).shape;
      const r = a.intersect ? a.intersect(b) : null;
      const v = r ? r.volume() : 0;
      r?.delete?.();
      out.push([doc.get(ids[i]).name, doc.get(ids[j]).name, v]);
    }
    openPanel({
      title: 'INTERFÉRENCE', ic: 'common', keep: true, noButtons: true,
      build: (body) => {
        for (const [a, b, v] of out) put(body, row(`${a} ↔ ${b}`, el('b', { class: 'fp-val' + (v > 1e-6 ? ' bad' : ' good') }, v > 1e-6 ? `${fmtN(v, 2)} mm³` : 'aucune')));
        put(body, el('div', { class: 'fp-foot' }, el('button', { class: 'fp-cancel', onclick: () => { S.panel = null; renderPanel(); } }, 'Fermer')));
      },
    });
  }
  function sectionPanel() {
    const v = V();
    const box = v.contentBox;
    const st = v.section || { axis: 'X', pos: 0, flip: false };
    if (!v.section) {
      const k = { X: 'x', Y: 'y', Z: 'z' }[st.axis];
      st.pos = box ? +(((box.min[k] + box.max[k]) / 2)).toFixed(2) : 0;
      v.setSection(st.axis, st.pos, st.flip);
    }
    openPanel({
      title: 'VUE EN COUPE', ic: 'section', keep: true, noButtons: true,
      build: (body) => {
        const s = v.section || st;
        const k = { X: 'x', Y: 'y', Z: 'z' }[s.axis];
        const lo = box ? box.min[k] - 1 : -50, hi = box ? box.max[k] + 1 : 50;
        const range = el('input', { type: 'range', min: String(lo), max: String(hi), step: String((hi - lo) / 400 || 0.1), value: String(s.pos) });
        const val = el('span', { class: 'fp-val' }, fmtN(s.pos, 2) + ' mm');
        range.addEventListener('input', () => { v.setSection(s.axis, Number(range.value), s.flip); val.textContent = fmtN(Number(range.value), 2) + ' mm'; });
        put(body, 
          row('Plan', segCtrl([['X', 'X'], ['Y', 'Y'], ['Z', 'Z']], s.axis, (a) => { const kk = { X: 'x', Y: 'y', Z: 'z' }[a]; v.setSection(a, box ? (box.min[kk] + box.max[kk]) / 2 : 0, s.flip); renderPanel(); })),
          row('Position', range), row('', val),
          row('Côté', checkCtrl(s.flip, (f) => { v.setSection(s.axis, s.pos, f); }, 'Garder l\'autre moitié')),
          el('div', { class: 'fp-foot' }, el('button', { class: 'fp-cancel', onclick: () => { v.setSection(null); S.panel = null; renderPanel(); app.buildToolbar(); } }, 'Fermer la coupe'),
            el('button', { class: 'fp-ok', onclick: () => { S.panel = null; renderPanel(); app.buildToolbar(); } }, 'Garder')),
        );
      },
    });
    app.buildToolbar();
  }
  function appearancePanel() {
    const ids = state.sels.map((id) => app.displayIdOf(id)).filter((id, i, a) => a.indexOf(id) === i && doc.get(id) && doc.get(id).type !== 'Sketcher::Sketch');
    if (!ids.length) { toast('Apparence : sélectionnez un ou plusieurs corps.', true); return; }
    doc.checkpoint();
    const set = (c) => { for (const id of ids) doc.get(id).props.color = c; live(); };
    openPanel({
      title: 'APPARENCE', ic: 'appearance', keep: true,
      build: (body) => {
        const sw = el('div', { class: 'fp-swatches' });
        for (const c of ['#c8ccd2', '#8f98a6', '#4b5563', '#d6b98c', '#b87333', '#e9c46a', '#e76f51', '#d62828', '#2a9d8f', '#3a86ff', '#7b2cbf', '#111827']) sw.append(el('button', { type: 'button', style: `background:${c}`, title: c, onclick: () => set(c) }));
        const col = el('input', { type: 'color', value: doc.get(ids[0]).props.color || '#cccccc' });
        col.addEventListener('input', () => set(col.value));
        put(body, el('div', { class: 'fp-hint' }, ids.map((id) => doc.get(id).name).join(', ')), sw, row('Couleur', col));
      },
    });
    S.panel.base = doc.undoStack.length - 1;
  }
  function camSel() { return state.sels.filter((i) => doc.get(i)?.type === 'CAM::Op'); }
  function camFrom(kind) {
    const s = sel1();
    let src = null;
    if (s) src = s.type === 'Sketcher::Sketch' || s.type === 'Draft::Drawing' || doc.cache.get(s.id)?.profile ? s.id : app.displayIdOf(s.id);
    app.camOp(kind, src);
  }

  // ---------- Vue ----------
  function homeView() { V().setView('iso'); }
  function normalView() {
    const f = faceHit();
    const o = sel1();
    if (o && (o.type === 'Sketcher::Sketch' || o.type === 'Draft::Drawing')) {
      const m = doc.bodyMatrix(o.id).multiply(sketchMatrix(o.props.support));
      const n = new Vector3().setFromMatrixColumn(m, 2);
      V().lookAlong(n.toArray(), new Vector3().setFromMatrixPosition(m).toArray());
      V().fit();
      return;
    }
    if (f) { V().lookAlong(f.normal, f.point); return; }
    toast('Vue normale : cliquez une face plane ou sélectionnez une esquisse.', true);
  }
  function toggleVis() {
    const ids = state.sels.length ? state.sels : [];
    if (!ids.length) { toast('Rien de sélectionné.', true); return; }
    doc.checkpoint();
    const vis = ids.every((i) => doc.get(i)?.visible);
    ids.forEach((i) => { const o = doc.get(i); if (o) o.visible = !vis; });
    app.refresh();
  }
  function leftMode(m) { const v = V(); v.setLeftMode(v.leftMode === m ? null : m); app.buildToolbar(); renderNavBar(); }
  function renameSel() {
    const o = sel1();
    if (!o) { toast('Sélectionnez l\'élément à renommer.', true); return; }
    app.askText('Renommer', o.name).then((n) => { if (n && n !== o.name) { doc.checkpoint(); renameObject(o, n); app.refresh(); } });
  }

  // ---------- Repère de vue (cliquable) et barre de navigation ----------
  function renderAxis() {
    if (axisEl.hidden) return;
    const v = V();
    const ax = v.axesOnScreen();
    const R = 30, C = 46;
    const items = [];
    const names = ['X', 'Y', 'Z'], cols = ['#e5484d', '#46a758', '#3e63dd'];
    const views = [['right', 'left'], ['back', 'front'], ['top', 'bottom']];
    ax.forEach((a, i) => { items.push({ x: C + a[0] * R, y: C + a[1] * R, z: a[2], pos: true, i }); items.push({ x: C - a[0] * R, y: C - a[1] * R, z: -a[2], pos: false, i }); });
    items.sort((a, b) => a.z - b.z);
    let svg = `<svg viewBox="0 0 92 92" width="92" height="92"><circle cx="46" cy="46" r="44" fill="rgba(20,24,32,.55)" stroke="rgba(255,255,255,.08)"/>`;
    for (const it of items) {
      const c = cols[it.i];
      svg += `<line x1="46" y1="46" x2="${it.x}" y2="${it.y}" stroke="${c}" stroke-width="2.4" opacity="${it.pos ? 1 : 0.55}"/>`;
      svg += it.pos ? `<g class="ax" data-v="${views[it.i][0]}"><circle cx="${it.x}" cy="${it.y}" r="9.5" fill="${c}"/><text x="${it.x}" y="${it.y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${names[it.i]}</text></g>`
        : `<g class="ax" data-v="${views[it.i][1]}"><circle cx="${it.x}" cy="${it.y}" r="6.5" fill="#1b1f27" stroke="${c}" stroke-width="2"/></g>`;
    }
    svg += '<circle cx="46" cy="46" r="3" fill="#cfd6e4"/></svg>';
    axisEl.querySelector('.ax-svg').innerHTML = svg;
  }
  function buildAxis() {
    axisEl.innerHTML = '';
    axisEl.append(
      el('button', { class: 'ax-home', title: 'Vue d\'accueil (Origine)', html: icon('home'), onclick: () => homeView() }),
      el('div', { class: 'ax-svg', onclick: (e) => { const g = e.target.closest('.ax'); if (g) V().setView(g.dataset.v); } }),
      el('button', { class: 'ax-fit', title: 'Ajuster (F6)', html: icon('fit'), onclick: () => V().fit() }),
    );
  }
  function renderNavBar() {
    navBar.innerHTML = '';
    const v = V();
    const B = (ic, title, fn, on) => el('button', { class: on ? 'on' : '', title, html: icon(ic), onclick: fn });
    navBar.append(
      B('rotate', 'Orbite au bouton gauche (sinon : bouton droit glissé)', () => leftMode('orbit'), v?.leftMode === 'orbit'),
      B('move', 'Déplacer au bouton gauche (sinon : bouton du milieu)', () => leftMode('pan'), v?.leftMode === 'pan'),
      B('search', 'Zoom avant (molette : zoom vers le curseur)', () => v.zoomBy(1.25)),
      el('span', { class: 'nb-sep' }),
      B('fit', 'Ajuster (F6)', () => v.fit()), B('front', 'Vue normale (Ctrl+8)', () => normalView()), B('home', 'Accueil', () => homeView()),
      el('span', { class: 'nb-sep' }),
      B('section', 'Vue en coupe', () => sectionPanel(), !!v?.section), B('params', 'Paramètres', () => paramsDialog()),
    );
  }

  // ---------- Historique (barre du bas) ----------
  function renderTimeline() {
    if (!tl || tl.hidden) return;
    const items = doc.historyItems();
    const offs = doc.off || doc.offIds();
    const rb = doc.data.rollback;
    let k = items.length;   // nombre d'étapes avant le marqueur
    if (rb === 0) k = 0; else if (rb != null) { const i = items.findIndex((o) => o.id === rb); if (i >= 0) k = i + 1; }
    S.tlK = k; S.tlN = items.length;
    tl.innerHTML = '';
    const B = (txt, title, fn, dis) => el('button', { class: 'tl-btn', title, disabled: dis, onclick: fn }, txt);
    const track = el('div', { class: 'tl-track' });
    items.forEach((o, i) => {
      if (i === k) track.append(marker());
      const e = doc.cache.get(o.id);
      const cls = ['tl-item'];
      if (state.sels.includes(o.id)) cls.push('sel');
      if (i >= k) cls.push('after');
      if (o.suppressed) cls.push('sup');
      if (e?.error) cls.push('err');
      const b = el('button', {
        class: cls.join(' '), 'data-id': String(o.id), title: `${o.name} — ${LABELS[o.type] || o.type}${o.suppressed ? ' (supprimée)' : i >= k ? ' (après le marqueur)' : ''}${e?.error ? ' : ' + e.error : ''}`, html: icon(app.typeIcon(o)),
        onclick: (ev) => app.select(o.id, { toggle: ev.ctrlKey || ev.metaKey || ev.shiftKey }),
        ondblclick: () => edit(o.id),
        oncontextmenu: (ev) => { ev.preventDefault(); timelineMenu(o, ev.clientX, ev.clientY); },
      });
      track.append(b);
    });
    if (k >= items.length) track.append(marker());
    tl.append(
      el('span', { class: 'tl-title' }, 'Historique'),
      B('⏮', 'Au début', () => setMarker(0), k === 0), B('◀', 'Étape précédente', () => setMarker(k - 1), k === 0),
      B(S.playing ? '⏸' : '▶', 'Rejouer la construction', () => play()), B('▶|', 'Étape suivante', () => setMarker(k + 1), k >= items.length), B('⏭', 'À la fin', () => setMarker(items.length), k >= items.length),
      track,
      el('span', { class: 'tl-count' }, `${k}/${items.length}`),
    );
    const sel = track.querySelector('.tl-item.sel') || track.querySelector('.tl-marker');
    sel?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function marker() {
    const m = el('div', { class: 'tl-marker', title: 'Marqueur : glissez pour revenir en arrière dans la construction' });
    m.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      m.setPointerCapture?.(e.pointerId);
      const move = (ev) => {
        const its = [...tl.querySelectorAll('.tl-item')];
        let k = 0;
        for (const it of its) { const r = it.getBoundingClientRect(); if (ev.clientX > r.left + r.width / 2) k++; }
        if (k !== S.tlK) setMarker(k);
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    return m;
  }
  function setMarker(k) {
    const items = doc.historyItems();
    k = Math.max(0, Math.min(items.length, k));
    if (k >= items.length) delete doc.data.rollback;
    else doc.data.rollback = k === 0 ? 0 : items[k - 1].id;
    app.refresh();
  }
  function play() {
    if (S.playing) { clearInterval(S.playing); S.playing = 0; renderTimeline(); return; }
    let k = 0;
    setMarker(0);
    S.playing = setInterval(() => {
      k++;
      setMarker(k);
      if (k >= doc.historyItems().length) { clearInterval(S.playing); S.playing = 0; renderTimeline(); }
    }, 550);
  }
  function timelineMenu(o, x, y) {
    if (!state.sels.includes(o.id)) app.select(o.id);
    const items = doc.historyItems();
    const i = items.indexOf(o);
    const sk = o.props.sketch != null ? doc.get(o.props.sketch) : null;
    app.showContextMenu(x, y, o.name, [
      [{ ic: 'editsketch', label: 'Modifier la fonction', action: () => edit(o.id) },
        sk ? { ic: 'sketch', label: 'Modifier l\'esquisse du profil', action: () => app.openSketch(sk.id) } : null,
        { ic: 'info', label: 'Renommer', key: 'F2', action: () => renameSel() }],
      [{ ic: o.suppressed ? 'eye' : 'eyeoff', label: o.suppressed ? 'Réactiver l\'étape' : 'Supprimer l\'étape (désactiver)', action: () => { doc.checkpoint(); o.suppressed = !o.suppressed; if (!o.suppressed) delete o.suppressed; app.refresh(); } },
        { ic: 'tip', label: 'Placer le marqueur après', action: () => setMarker(i + 1) },
        { ic: 'tip', label: 'Placer le marqueur avant', action: () => setMarker(i) }],
      [{ ic: 'trash', label: 'Supprimer', key: 'Suppr', danger: true, action: () => app.deleteSelection() }],
    ]);
  }

  // ---------- Navigateur (panneau de gauche) ----------
  function renderNavigator(host) {
    host.innerHTML = '';
    const rows = [];
    const head = el('div', { class: 'nav-doc' }, el('span', { class: 'ico', html: icon('body') }), el('b', {}, doc.data.name || 'Sans nom'));
    host.append(head);
    const pr = el('div', { class: 'tree-row nav-params', onclick: () => paramsDialog() }, el('span', { class: 'ico', html: icon('params') }), el('span', { class: 'name' }, 'Paramètres'), el('span', { class: 'tag' }, String(doc.params.length)));
    host.append(pr);
    const offs = doc.off || new Set();
    const folder = (key, label, list, render) => {
      const open = S.folders[key];
      const r = el('div', { class: 'tree-row nav-folder', onclick: () => { S.folders[key] = !open; renderNavigator(host); } },
        el('span', { class: 'chev' + (open ? ' open' : '') }, '▸'), el('span', { class: 'ico', html: icon('folder') }), el('span', { class: 'name' }, label), el('span', { class: 'tag' }, String(list.length)));
      host.append(r);
      if (open) list.forEach(render);
    };
    folder('origin', 'Origine', [['XY', 'Plan XY (dessus)'], ['XZ', 'Plan XZ (face)'], ['YZ', 'Plan YZ (côté)']], ([m, lab]) => {
      host.append(el('div', {
        class: 'tree-row nav-item' + (S.plane === m ? ' sel' : ''), style: 'padding-left:30px',
        onclick: () => { S.plane = S.plane === m ? null : m; app.select(null); V().showPlane?.(S.plane ? sketchMatrix({ mode: m }) : null, V().gridSize || 50); renderNavigator(host); },
        ondblclick: () => { S.plane = null; V().showPlane?.(null); createSketch({ mode: m, offset: 0 }, null); },
        oncontextmenu: (ev) => { ev.preventDefault(); app.showContextMenu(ev.clientX, ev.clientY, lab, [[{ ic: 'newsketch', label: 'Créer une esquisse', action: () => { S.plane = null; V().showPlane?.(null); createSketch({ mode: m, offset: 0 }, null); } }, { ic: 'plane', label: 'Plan décalé…', action: () => { S.plane = m; planeCmd(); } }]]); },
      }, el('span', { class: 'ico', html: icon('plane') }), el('span', { class: 'name' }, lab)));
    });
    const kind = (o) => {
      if (o.type === 'Sketcher::Sketch' || o.type === 'Draft::Drawing') return 'sketches';
      if (o.type === 'CAM::Op') return 'cam';
      if (o.type === 'PartDesign::Body' || o.type === 'App::Group') return 'bodies';
      if (doc.bodyOf(o.id) || doc.consumed(o.id)) return 'features';
      return 'bodies';
    };
    const groups = { bodies: [], sketches: [], features: [], cam: [] };
    for (const o of doc.objects) { if (doc.groupOf(o.id) && kind(o) === 'bodies') continue; groups[kind(o)].push(o); }
    const item = (o, depth = 1) => {
      const e = doc.cache.get(o.id);
      const isGroup = o.type === 'App::Group';
      const vis = isGroup ? o.props.items.some((id) => doc.get(id)?.visible) : o.visible;
      const r = el('div', {
        class: 'tree-row nav-item' + (state.sels.includes(o.id) ? ' sel' : '') + (offs.has(o.id) || e?.inactive ? ' inactive' : '') + (o.type === 'PartDesign::Body' && doc.data.activeBody === o.id ? ' active' : ''),
        style: `padding-left:${14 + depth * 16}px`, 'data-id': String(o.id),
        onclick: (ev) => {
          S.plane = null; V().showPlane?.(null);
          if (ev.shiftKey && state.sel != null) {
            const ids = rows.map((x) => x.id), a = ids.indexOf(state.sel), b = ids.indexOf(o.id);
            if (a >= 0 && b >= 0) { app.selectMany(a < b ? ids.slice(a, b + 1) : ids.slice(b, a + 1).reverse(), { add: ev.ctrlKey || ev.metaKey, quiet: true }); return; }
          }
          app.select(o.id, { toggle: ev.ctrlKey || ev.metaKey });
        },
        onmousedown: (ev) => { if (ev.shiftKey) ev.preventDefault(); },
        ondblclick: () => (isGroup ? null : edit(o.id)),
        oncontextmenu: (ev) => { ev.preventDefault(); app.contextMenuFor(o.id, ev.clientX, ev.clientY); },
      },
        el('span', { class: 'ico', html: icon(app.typeIcon(o)) }),
        el('span', { class: 'name' }, o.name),
        o.suppressed ? el('span', { class: 'tag' }, 'désactivée') : null,
        e?.error ? el('span', { class: 'tag err', title: e.error, html: icon('warn') }) : null,
        o.type === 'Sketcher::Sketch' && e && !e.error && !e.off ? el('span', { class: 'tag ' + (e.dof === 0 ? 'ok' : '') }, e.dof === 0 ? '✓' : `${e.dof} ddl`) : null,
        o.exprs && Object.keys(o.exprs).length ? el('span', { class: 'tag fx', title: Object.entries(o.exprs).map(([k, v]) => `${k} = ${v}`).join('\n') }, 'ƒx') : null,
        el('button', {
          class: 'eye' + (vis ? '' : ' off'), title: 'Afficher / masquer (V)', html: icon(vis ? 'eye' : 'eyeoff'),
          onclick: (ev) => { ev.stopPropagation(); doc.checkpoint(); if (isGroup) for (const id of o.props.items) { const x = doc.get(id); if (x) x.visible = !vis; } else o.visible = !o.visible; app.refresh(); },
        }));
      rows.push(o);
      host.append(r);
      if (isGroup && o.props.open) for (const c of doc.childrenOf(o)) item(doc.get(c), depth + 1);
    };
    folder('bodies', 'Corps', groups.bodies, (o) => item(o));
    folder('sketches', 'Esquisses', groups.sketches, (o) => item(o));
    folder('features', 'Fonctions', groups.features, (o) => item(o));
    if (groups.cam.length) folder('cam', 'Usinage', groups.cam, (o) => item(o));
    if (!doc.objects.length) host.append(el('p', { class: 'hint' }, 'Commencez par Nouvelle esquisse (onglet Modèle) : cliquez un plan, dessinez un contour fermé, Terminer l\'esquisse, puis Extrusion (E).'));
  }

  // ---------- Paramètres ----------
  function paramsDialog() {
    const body = el('div', { class: 'params' });
    let filter = '';
    const draw = () => {
      doc.applyParams();
      body.innerHTML = '';
      const q = el('input', { type: 'search', placeholder: 'Filtrer par nom, expression ou commentaire…', value: filter });
      q.addEventListener('input', () => { filter = q.value; draw(); const n = body.querySelector('input[type=search]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
      put(body, q, el('h4', {}, 'Paramètres utilisateur'));
      const tab = el('div', { class: 'ptable' });
      tab.append(el('div', { class: 'ph' }, el('span', {}, 'Nom'), el('span', {}, 'Expression'), el('span', {}, 'Valeur'), el('span', {}, 'Commentaire'), el('span', {})));
      const f = norm(filter);
      for (const p of doc.params) {
        if (f && !norm(`${p.name} ${p.expr} ${p.comment || ''}`).includes(f)) continue;
        const nm = el('input', { type: 'text', value: p.name });
        nm.addEventListener('change', () => {
          const v = nm.value.trim();
          if (v === p.name) return;
          if (!validName(v) || doc.params.some((x) => x !== p && x.name === v)) { toast(`Nom invalide ou déjà pris : « ${v} »`, true); nm.value = p.name; return; }
          doc.checkpoint();
          const old = p.name;
          p.name = v;
          for (const x of doc.params) x.expr = renameRef(x.expr, old, v);
          for (const o of doc.objects) {
            if (o.exprs) for (const k of Object.keys(o.exprs)) o.exprs[k] = renameRef(o.exprs[k], old, v);
            if (o.type === 'Sketcher::Sketch') for (const c of o.props.constraints || []) if (c.expr) c.expr = renameRef(c.expr, old, v);
          }
          app.refresh(); draw();
        });
        const ex = el('input', { type: 'text', class: 'expr', value: p.expr });
        ex.addEventListener('change', () => { doc.checkpoint(); p.expr = ex.value.trim() || '0'; app.refresh(); draw(); });
        const cm = el('input', { type: 'text', value: p.comment || '', placeholder: '—' });
        cm.addEventListener('change', () => { p.comment = cm.value; app.autosave?.(); });
        const err = doc.paramErrs?.get(p.name);
        const del = el('button', {
          class: 'pdel', title: 'Supprimer', html: icon('trash'), onclick: () => {
            const users = doc.usersOf(p.name, refsOf);
            if (users.length) { toast(`« ${p.name} » est utilisé par : ${users.join(', ')}`, true); return; }
            doc.checkpoint(); doc.data.params = doc.params.filter((x) => x !== p); app.refresh(); draw();
          },
        });
        tab.append(el('div', { class: 'pr' + (err ? ' bad' : ''), title: p.comment || '' }, nm, ex, el('span', { class: 'pv', title: err || '' }, err ? '⚠ ' + err : fmtN(doc.paramVals.get(p.name) ?? 0)), cm, del));
      }
      if (!doc.params.length) tab.append(el('p', { class: 'hint' }, 'Aucun paramètre. Ajoutez-en ici, ou tapez « nom = valeur » dans n\'importe quel champ de valeur (ex. « epaisseur = 8 »).'));
      put(body, tab, el('div', { class: 'actions' }, el('button', {
        class: 'act primary', onclick: () => {
          doc.checkpoint();
          let i = 1; while (doc.params.some((x) => x.name === 'p' + i)) i++;
          doc.params.push({ name: 'p' + i, expr: '10', comment: '' });
          app.refresh(); draw();
          const ins = body.querySelectorAll('.pr input'); ins[ins.length - 3]?.focus();
        },
      }, '+ Ajouter un paramètre')));
      // Paramètres du modèle : valeurs des fonctions (modifiables, expressions acceptées).
      put(body, el('h4', {}, 'Paramètres du modèle'));
      const mt = el('div', { class: 'ptable model' });
      for (const o of doc.objects) {
        const fields = (SCHEMAS[o.type] || []).filter((x) => x.type === 'num' || x.type === 'int');
        if (!fields.length || o.type === 'CAM::Op' || o.type === 'Mesh::Import') continue;
        for (const fd of fields) {
          if (fd.k.startsWith('support.')) continue;
          const ref = `${o.name}.${fd.k}`;
          if (f && !norm(`${ref} ${o.exprs?.[fd.k] || ''} ${fd.label}`).includes(f)) continue;
          mt.append(el('div', { class: 'pr' }, el('span', { class: 'pn', title: fd.label }, ref), exprInput(o, fd.k, { unit: fd.unit ?? '', min: fd.min, int: fd.type === 'int', onChange: () => { app.refresh(); } }), el('span', { class: 'pv' }, fd.label)));
        }
      }
      if (!mt.children.length) mt.append(el('p', { class: 'hint' }, 'Aucune fonction cotée.'));
      put(body, mt, el('p', { class: 'hint' }, 'Expressions : + − * / ^ %, parenthèses, unités (mm, cm, m, in, ft, deg, rad), fonctions (sin, cos, tan en degrés, sqrt, abs, min, max, round, floor, ceil, if(cond, a, b), lt, gt, eq…), virgule décimale (2,5). On peut aussi utiliser la valeur d\'une fonction : « Extrusion.length / 2 ». Un changement reconstruit toutes les fonctions qui en dépendent.'));
    };
    draw();
    app.openDialog({ title: 'Paramètres', body, wide: true, buttons: [{ label: 'Fermer', primary: true, action: () => app.closeDialog() }] });
  }

  // ---------- Menu contextuel (ajouts de l'atelier) ----------
  function contextGroups(ids, hit, x, y) {
    const o = ids.length === 1 ? doc.get(ids[0]) : null;
    const f = faceHit();
    const feat = o ? (o.type === 'PartDesign::Body' ? doc.get(o.props.tip) : o) : null;
    const sk = feat?.props?.sketch != null ? doc.get(feat.props.sketch) : null;
    return [
      [{ ic: 'select', label: 'Sélectionner un autre…', key: 'Maintenir le clic', action: () => selectOther(V().hitsAt(x, y), x, y) }],
      [f ? { ic: 'newsketch', label: 'Créer une esquisse sur la face', action: () => sketchOnFace(f) } : { ic: 'newsketch', label: 'Nouvelle esquisse', action: () => sketchCmd() },
        { ic: 'extrude', label: 'Extrusion', key: 'E', action: () => extrudeCmd() },
        f ? { ic: 'hole', label: 'Perçage ici', key: 'H', action: () => holeCmd() } : null,
        { ic: 'plane', label: 'Plan décalé', action: () => planeCmd() }],
      [feat && SCHEMAS[feat.type]?.length ? { ic: 'editsketch', label: 'Modifier la fonction', action: () => edit(feat.id) } : null,
        sk ? { ic: 'sketch', label: 'Modifier l\'esquisse du profil', action: () => app.openSketch(sk.id) } : null,
        f || (o && o.type === 'Sketcher::Sketch') ? { ic: 'front', label: 'Vue normale', key: 'Ctrl+8', action: () => normalView() } : null,
        { ic: 'section', label: 'Vue en coupe', action: () => sectionPanel() }],
      [{ ic: 'appearance', label: 'Apparence', key: 'A', action: () => appearancePanel() }, { ic: 'info', label: 'Propriétés physiques', action: () => physPanel() }],
    ];
  }
  // Appui long ou « Sélectionner un autre… » : tout ce qui est sous le curseur.
  function selectOther(hits, x, y) {
    if (!hits.length) { toast('Rien sous le curseur.'); return; }
    app.showContextMenu(x, y, 'Sélectionner…', [hits.map((h) => { const o = doc.get(h.id); return o ? { ic: app.typeIcon(o), label: o.name + ' — ' + (LABELS[o.type] || o.type), action: () => { state.face = h; app.select(h.id); } } : null; })]);
  }

  // ---------- Clavier ----------
  function key(e) {
    if (!active()) return false;
    const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    if (!searchEl.hidden) return false;
    if (k === 'Escape') {
      if (S.measure) { measureCmd(); return true; }
      if (S.panel && S.panel.ic !== 'sketch') { cancelPanel(); return true; }
      if (state.editing) {
        const ed = E();
        if (ed.draft) { ed.finishDraft(); ed.render(); } else if (ed.tool !== 'select') { ed.setTool('select'); app.buildToolbar(); } else { ed.sel.clear(); ed.render(); app.renderProps(); }
        return true;
      }
      if (state.gizmo) { app.setGizmo(state.gizmo); return true; }
      if (state.sels.length) { app.select(null); return true; }
      return true;
    }
    if (k === 'Enter' && S.panel && !S.panel.noButtons && !ctrl && document.activeElement?.tagName !== 'SELECT') { acceptPanel(); return true; }
    if (ctrl && /^[1-8]$/.test(k)) { run(['v_front', 'v_back', 'v_left', 'v_right', 'v_top', 'v_bottom', 'v_iso', 'normal'][Number(k) - 1]); return true; }
    if (ctrl && k.toLowerCase() === 'a' && !state.editing) { run('selall'); return true; }
    if (ctrl && k.toLowerCase() === 'z' && e.shiftKey) { run('redo'); return true; }
    if (ctrl && !e.altKey) {
      if (k.startsWith('Arrow') && !state.editing) { const d = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[k]; V().panBy(d[0], d[1]); return true; }
      return false;
    }
    if (e.altKey) return false;
    if (state.editing) {
      const m = { l: 's_line', r: 's_rect', c: 's_circle', x: 's_constr', d: 's_dim', t: 's_trim', o: 's_offset', p: 's_project', s: null }[k.toLowerCase()];
      if (k.toLowerCase() === 's') { openSearch(); return true; }
      if (m) { run(m); return true; }
      return false;
    }
    if (k === 'Home') { homeView(); return true; }
    if (k === 'End' || k === 'F6') { V().fit(); return true; }
    if (k === 'PageUp' || k === '+') { V().zoomBy(1.25); return true; }
    if (k === 'PageDown' || k === '-') { V().zoomBy(0.8); return true; }
    if (k.startsWith('Arrow')) { const s = e.shiftKey ? 90 : 15; const d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[k]; V().orbitBy(d[0], d[1]); return true; }
    if (k === 'F2') { renameSel(); return true; }
    const map = { s: () => openSearch(), e: 'extrude', h: 'hole', m: 'move', i: 'measure', a: 'appearance', v: 'vis', f: 'fillet', q: null, j: null,
      l: () => sketchAndTool('line'), r: () => sketchAndTool('rect'), c: () => sketchAndTool('circle') };
    const a = map[k.toLowerCase()];
    if (typeof a === 'function') { a(); return true; }
    if (typeof a === 'string') { run(a); return true; }
    return false;
  }
  // Hors esquisse, L / R / C créent une esquisse (face cliquée ou plan de l'origine) et lancent l'outil.
  function sketchAndTool(t) {
    const f = faceHit();
    if (S.plane) createSketch({ mode: S.plane, offset: 0 }, null);
    else if (f) sketchOnFace(f);
    else { createSketch({ mode: 'XY', offset: 0 }, null); toast('Esquisse créée sur le plan XY (cliquez d\'abord une face pour dessiner dessus).'); }
    if (state.editing) { E().setTool(t); app.buildToolbar(); app.updateSketchStatus(); }
  }

  // ---------- Entrée / sortie de l'atelier ----------
  const treeTab = () => document.querySelector('.tabs button[data-tab=tree]');
  function enter() {
    document.body.classList.add('wb-solid');
    if (treeTab()) treeTab().textContent = 'Navigateur';
    tl.hidden = false; axisEl.hidden = false; navBar.hidden = false;
    buildAxis();
    const v = V();
    v.setNav('solid');
    v.onView = () => renderAxis();
    v.onHome = () => homeView();
    v.onSelectOther = (hits, x, y) => selectOther(hits, x, y);
    renderNavBar();
    renderTimeline();
    setTimeout(() => { v.resize(); E()?.resize(); renderAxis(); }, 30);
  }
  function leave() {
    S.pick = null;
    V()?.showPicks?.();
    if (S.panel) { if (S.panel.ic === 'sketch') { S.panel = null; renderPanel(); } else acceptPanel(); }
    if (S.measure) measureCmd();
    document.body.classList.remove('wb-solid');
    if (treeTab()) treeTab().textContent = 'Modèle';
    tl.hidden = true; axisEl.hidden = true; navBar.hidden = true;
    const v = V();
    v.setNav('default');
    v.onView = null; v.onSelectOther = null; v.onHome = null;
    v.setSection(null);
    v.showPlane?.(null);
    S.plane = null;
    const ed = E();
    if (ed) { ed.leftBox = false; }
    document.querySelector('#toolbar').classList.remove('ribbon');
    setTimeout(() => { v.resize(); ed?.resize(); }, 30);
  }

  // Clic dans la vue pendant une commande qui attend une face.
  function onPick(hit, { x, y } = {}) {
    if (!active()) return false;
    if (S.measure) return onMeasurePick(hit);
    if (S.pick && S.panel) { S.pick.onClick(hit, x, y); return true; }
    if (S.pickFace && hit?.isFace && hit.normal && doc.get(hit.id)) { S.pickFace = false; S.panel = null; renderPanel(); state.face = hit; sketchOnFace(hit); return true; }
    if (S.plane) { S.plane = null; V().showPlane?.(null); }
    return false;
  }

  return {
    active, enter, leave, ribbon, renderTimeline, renderNavigator, renderPanel, edit, run, key, onPick, contextGroups, exprInput, genericPanel,
    onSketchOpen, onSketchLeave, updatePalette, finishSketch, cancelSketch, openSearch, paramsDialog, commitValue, get panel() { return S.panel; }, acceptPanel, cancelPanel, setMarker, CMDS, S,
  };
}
