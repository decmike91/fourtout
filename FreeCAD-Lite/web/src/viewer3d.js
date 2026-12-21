// Vue 3D : Three.js, Z vers le haut (comme FreeCAD), rendu à la demande.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const COL_SHAPE = 0xcccccc;
const COL_SEL = 0x1cad1c;
const COL_EDGE = 0x1a1a1a;
const COL_SKETCH = 0xffffff;
const COL_CONSTR = 0x3366ff;

export class Viewer3D {
  constructor(canvas, { onPick, onContext, onBox } = {}) {
    this.canvas = canvas;
    this.onPick = onPick;
    this.onContext = onContext;
    this.onBox = onBox;
    this.hand = 'right';
    this.boxSel = true;
    this.nav = 'default';   // 'solid' : souris de l'atelier Conception (droit = orbite, milieu = déplacer, gauche = sélection et cadre)
    this.selColor = COL_SEL;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-50, 50, 50, -50, -10000, 10000);
    this.camera.up.set(0, 0, 1);
    this.persp = false;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.render());

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.6));
    this.light = new THREE.DirectionalLight(0xffffff, 1.6);
    this.scene.add(this.light);
    this.scene.add(this.light.target);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.helpers = new THREE.Group();
    this.scene.add(this.helpers);
    this.overlay = new THREE.Group();   // mesure, plan de l'origine sélectionné
    this.scene.add(this.overlay);
    this.buildHelpers(50);

    this.items = new Map(); // id -> {group, mesh, edges, kind}
    this.selected = new Set();
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Line.threshold = 1.5;

    this.installPicking();
    this.installGizmo();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement);
    this.camera.position.set(100, -100, 100);
    this.camera.lookAt(0, 0, 0);
    this.resize();
  }

  buildHelpers(size) {
    this.helpers.clear();
    const grid = new THREE.GridHelper(size * 2, 20, 0x8899aa, 0x8899aa);
    grid.rotation.x = Math.PI / 2;
    grid.material.transparent = true; grid.material.opacity = 0.25; grid.material.depthWrite = false;
    this.helpers.add(grid);
    const axis = (dir, color) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...dir).multiplyScalar(size * 0.4)]);
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: false }));
    };
    this.helpers.add(axis([1, 0, 0], 0xe04040), axis([0, 1, 0], 0x30b030), axis([0, 0, 1], 0x4060ff));
    this.gridSize = size;
  }

  resize() {
    const el = this.canvas.parentElement;
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    const cam = this.camera;
    const halfH = (cam.top - cam.bottom) / 2 || 50;
    const cy = (cam.top + cam.bottom) / 2;
    cam.left = -halfH * w / h; cam.right = halfH * w / h; cam.top = cy + halfH; cam.bottom = cy - halfH;
    cam.updateProjectionMatrix();
    this.render();
  }

  render() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      const cam = this.camera;
      this.light.position.copy(cam.position).add(new THREE.Vector3(0, 0, 1).multiplyScalar(this.size || 50));
      this.light.target.position.copy(this.controls.target);
      this.renderer.render(this.scene, cam);
      this.onView?.(cam);
    });
  }

  clear() {
    for (const it of this.items.values()) this.disposeItem(it);
    this.items.clear();
    this.root.clear();
  }

  disposeItem(it) {
    it.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  }

  // shapes : [{ id, sig, color, open, mesh | getMesh() }] ; sketches : [{ id, segs, constr }].
  // Un solide dont la signature n'a pas changé est réutilisé tel quel (gros modèles).
  setContent(shapes, sketches, paths = []) {
    const old = this.items;
    this.items = new Map();
    this.root.clear();
    const box = new THREE.Box3();
    for (const s of shapes) {
      const prev = old.get(s.id);
      if (prev && prev.kind === 'shape' && s.sig && prev.sig === s.sig) {
        old.delete(s.id);
        prev.group.matrix.identity(); prev.group.matrixAutoUpdate = true;
        this.root.add(prev.group);
        this.items.set(s.id, prev);
        box.union(prev.box);
        continue;
      }
      const { pos, numProp, tri } = s.mesh || s.getMesh();
      const n = pos.length / numProp;
      const p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { p[i * 3] = pos[i * numProp]; p[i * 3 + 1] = pos[i * numProp + 1]; p[i * 3 + 2] = pos[i * numProp + 2]; }
      let geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1));
      const edgesGeo = new THREE.EdgesGeometry(geo, 40);
      geo = toCreasedNormals(geo, Math.PI / 7);
      const base = s.color ? new THREE.Color(s.color).getHex() : COL_SHAPE;
      const mat = new THREE.MeshStandardMaterial({ color: base, metalness: 0.05, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: s.open ? THREE.DoubleSide : THREE.FrontSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.id = s.id;
      const edges = new THREE.LineSegments(edgesGeo, new THREE.LineBasicMaterial({ color: COL_EDGE }));
      const group = new THREE.Group();
      group.add(mesh, edges);
      this.root.add(group);
      geo.computeBoundingBox();
      this.items.set(s.id, { group, mesh, edges, kind: 'shape', base, sig: s.sig, box: geo.boundingBox.clone() });
      box.union(geo.boundingBox);
    }
    for (const it of old.values()) this.disposeItem(it);
    for (const s of sketches) {
      const group = new THREE.Group();
      const mk = (arr, color) => {
        if (!arr || !arr.length) return null;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: true }));
        l.userData.id = s.id; l.userData.baseColor = color;
        group.add(l);
        g.computeBoundingBox(); box.union(g.boundingBox);
        return l;
      };
      const line = mk(s.segs, COL_SKETCH);
      mk(s.constr, COL_CONSTR);
      if (s.fill && s.fill.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(s.fill, 3));
        const face = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x6fb4ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
        face.userData.id = s.id; face.userData.baseColor = 0x6fb4ff; face.userData.isFill = true;
        group.add(face);
      }
      this.root.add(group);
      this.items.set(s.id, { group, line, kind: 'sketch' });
    }
    // Parcours d'outil : avances en orange, déplacements rapides en pointillés rouges.
    for (const pth of paths) {
      const group = new THREE.Group();
      for (const [arr, color, dashed] of [[pth.feed, 0xff9f1c, false], [pth.rapid, 0xd04040, true]]) {
        if (!arr || !arr.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 1.5, gapSize: 1.5, transparent: true, opacity: 0.8 }) : new THREE.LineBasicMaterial({ color });
        const l = new THREE.LineSegments(g, mat);
        if (dashed) l.computeLineDistances();
        l.userData.id = pth.id; l.userData.baseColor = color;
        group.add(l);
        g.computeBoundingBox(); box.union(g.boundingBox);
      }
      this.root.add(group);
      this.items.set(pth.id, { group, kind: 'path' });
    }
    if (this.toolMesh) this.root.add(this.toolMesh);
    if (this.envelope) this.root.add(this.envelope);
    this.contentBox = box.isEmpty() ? null : box;
    const sz = this.contentBox ? Math.max(...this.contentBox.getSize(new THREE.Vector3()).toArray()) : 50;
    const gsize = Math.pow(10, Math.ceil(Math.log10(Math.max(10, sz))));
    if (gsize !== this.gridSize) this.buildHelpers(gsize);
    this.size = sz;
    this.applySelection();
  }

  clearOverlay(tag) {
    for (const o of this.overlay.children.filter((c) => c.userData.tag === tag)) { this.overlay.remove(o); o.traverse((x) => { x.geometry?.dispose(); x.material?.dispose?.(); }); }
  }
  // Arête vive (trait noir) sous le curseur : { id, point, a, b } (repère du monde), ou null.
  edgeHitAt(cx, cy, px = 8) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const scale = (this.camera.top - this.camera.bottom) / this.camera.zoom / (r.height || 1);
    this.raycaster.params.Line.threshold = px * scale;
    const objs = [];
    for (const it of this.items.values()) if (it.kind === 'shape' && it.edges) { it.edges.userData.id = it.mesh.userData.id; objs.push(it.edges); }
    const faces = [...this.items.values()].filter((it) => it.kind === 'shape').map((it) => it.mesh);
    const front = this.raycaster.intersectObjects(faces, false)[0];
    for (const h of this.raycaster.intersectObjects(objs, false)) {
      // Arête cachée derrière une face : ignorée.
      if (front && h.distance > front.distance + 2 * px * scale) continue;
      const pos = h.object.geometry.attributes.position, i = h.index;
      const a = new THREE.Vector3().fromBufferAttribute(pos, i), b = new THREE.Vector3().fromBufferAttribute(pos, i + 1);
      const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, h.point.clone().sub(a).dot(ab) / (ab.lengthSq() || 1)));
      return { id: h.object.userData.id, point: a.clone().addScaledVector(ab, t).toArray(), a: a.toArray(), b: b.toArray() };
    }
    return null;
  }
  // Segments des arêtes vives d'un objet (repère du monde), pour retrouver une arête entière.
  edgeSegments(id) {
    const it = this.items.get(id);
    if (!it?.edges) return [];
    const P = it.edges.geometry.attributes.position, out = [];
    const key = new Map(), kid = (v) => { const k = `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`; if (!key.has(k)) key.set(k, key.size); return key.get(k); };
    for (let i = 0; i < P.count; i += 2) {
      const a = new THREE.Vector3().fromBufferAttribute(P, i), b = new THREE.Vector3().fromBufferAttribute(P, i + 1);
      out.push({ a: a.toArray(), b: b.toArray(), ia: kid(a), ib: kid(b) });
    }
    return out;
  }
  // Arêtes (polylignes) et faces (points) choisies, en orange.
  showPicks(lines = [], marks = []) {
    this.clearOverlay('picks');
    if (lines.length || marks.length) {
      const g = new THREE.Group(); g.userData.tag = 'picks';
      for (const l of lines) {
        const geo = new THREE.BufferGeometry().setFromPoints(l.map((p) => new THREE.Vector3(...p)));
        const ln = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xff9f1c, depthTest: false, linewidth: 3 }));
        ln.renderOrder = 11; g.add(ln);
      }
      const rr = Math.max(0.25, (this.size || 50) / 160);
      for (const p of marks) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(rr, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff9f1c, depthTest: false }));
        m.position.set(...p); m.renderOrder = 11; g.add(m);
      }
      this.overlay.add(g);
    }
    this.render();
  }

  // Points de mesure (et segment entre eux), ou null.
  showMeasure(pts) {
    this.clearOverlay('measure');
    if (pts && pts.length) {
      const g = new THREE.Group(); g.userData.tag = 'measure';
      const r = Math.max(0.3, (this.size || 50) / 120);
      for (const p of pts) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb000, depthTest: false }));
        m.position.set(...p); m.renderOrder = 10; g.add(m);
      }
      if (pts.length === 2) {
        const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color: 0xffb000, depthTest: false }));
        l.renderOrder = 10; g.add(l);
      }
      this.overlay.add(g);
    }
    this.render();
  }
  // Plan de l'origine mis en évidence (matrice du plan), ou null.
  showPlane(matrix, size = 50) {
    this.clearOverlay('plane');
    if (matrix) {
      const g = new THREE.Group(); g.userData.tag = 'plane';
      const s = size * 0.6;
      const q = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({ color: 0x5b9dff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }));
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(s, s)), new THREE.LineBasicMaterial({ color: 0x5b9dff }));
      g.add(q, e);
      g.matrixAutoUpdate = false; g.matrix.copy(matrix);
      this.overlay.add(g);
    }
    this.render();
  }

  // Course de la machine (boîte en pointillés), ou null pour l'effacer.
  showEnvelope(min, max, ok = true) {
    if (this.envelope) { this.root.remove(this.envelope); this.envelope.geometry.dispose(); this.envelope.material.dispose(); this.envelope = null; }
    if (min && max) {
      const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], Math.max(1e-3, max[2] - min[2])));
      g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
      this.envelope = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: ok ? 0x4ade80 : 0xff5a5a, dashSize: 4, gapSize: 3 }));
      this.envelope.computeLineDistances();
      this.root.add(this.envelope);
    }
    this.render();
  }

  // Outil de simulation (fraise) : cylindre posé à la pointe p.
  showTool(p, diameter = 6, length = 30) {
    if (!p) { if (this.toolMesh) { this.root.remove(this.toolMesh); this.toolMesh.geometry.dispose(); this.toolMesh = null; } this.render(); return; }
    if (!this.toolMesh || this.toolMesh.userData.d !== diameter) {
      if (this.toolMesh) { this.root.remove(this.toolMesh); this.toolMesh.geometry.dispose(); }
      const g = new THREE.CylinderGeometry(diameter / 2, diameter / 2, length, 24);
      g.rotateX(Math.PI / 2); g.translate(0, 0, length / 2);
      this.toolMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9fb3c8, metalness: 0.6, roughness: 0.35, transparent: true, opacity: 0.85 }));
      this.toolMesh.userData.d = diameter;
      this.root.add(this.toolMesh);
    }
    if (p.matrix) { this.toolMesh.matrixAutoUpdate = false; this.toolMesh.matrix.fromArray(p.matrix); }
    this.render();
  }

  setSelection(ids) { this.selected = new Set(ids); this.applySelection(); }

  applySelection() {
    for (const [id, it] of this.items) {
      const sel = this.selected.has(id);
      if (it.kind === 'shape') {
        it.mesh.material.color.setHex(sel ? this.selColor : it.base);
        it.edges.material.color.setHex(sel ? (this.selColor === COL_SEL ? 0x0b5e0b : 0x1d4fa8) : COL_EDGE);
      }
      else it.group.children.forEach((l) => l.material.color.setHex(sel ? this.selColor : l.userData.baseColor));
    }
    this.render();
  }

  // Boutons de la souris : droitier (gauche = sélection et rotation, droit = menu et sélection par cadre)
  // ou gaucher (inversé). Bouton du milieu, ou Maj + glisser : déplacer la vue. Sans sélection par cadre
  // (réglage), le bouton droit glissé déplace la vue comme avant. Au doigt : appui court = sélection, appui long = menu.
  setHand(h, boxSel = this.boxSel) {
    this.hand = h === 'left' ? 'left' : 'right';
    this.boxSel = boxSel !== false;
    if (this.nav === 'solid') {
      // Atelier Conception : bouton secondaire glissé = orbite, milieu = déplacer, principal = sélection (cadre en glissant).
      const prim = this.leftMode === 'orbit' ? THREE.MOUSE.ROTATE : this.leftMode === 'pan' ? THREE.MOUSE.PAN : -1;
      this.controls.mouseButtons = this.hand === 'left'
        ? { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: prim }
        : { LEFT: prim, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
      return;
    }
    const sec = this.boxSel ? -1 : THREE.MOUSE.PAN;   // -1 : OrbitControls ne fait rien, le cadre est géré ici
    this.controls.mouseButtons = this.hand === 'left'
      ? { LEFT: sec, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
      : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: sec };
  }

  // Navigation propre à l'atelier Conception ('solid') ou habituelle ('default').
  setNav(mode) {
    this.nav = mode === 'solid' ? 'solid' : 'default';
    this.leftMode = null;
    this.selColor = this.nav === 'solid' ? 0x5b9dff : COL_SEL;
    this.setHand(this.hand, this.boxSel);
    this.applySelection();
  }
  // Bouton principal : null (sélection), 'orbit' ou 'pan' (barre de navigation, utile au pavé tactile).
  setLeftMode(m) { this.leftMode = m || null; this.setHand(this.hand, this.boxSel); }

  zoomBy(f) {
    this.camera.zoom = Math.max(1e-4, Math.min(1e5, this.camera.zoom * f));
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.render();
  }
  // Rotation de la vue autour de la cible : az autour de Z, el autour de l'axe horizontal de l'écran (degrés).
  orbitBy(az, el) {
    const t = this.controls.target, cam = this.camera;
    const off = cam.position.clone().sub(t);
    off.applyAxisAngle(new THREE.Vector3(0, 0, 1), az * Math.PI / 180);
    const right = new THREE.Vector3().crossVectors(off, cam.up).normalize();
    if (right.lengthSq() > 0.5) {
      const o2 = off.clone().applyAxisAngle(right, el * Math.PI / 180);
      if (Math.abs(o2.clone().normalize().z) < 0.9999) off.copy(o2);
    }
    cam.position.copy(t).add(off);
    cam.lookAt(t);
    this.controls.update();
    this.render();
  }
  // Déplacement de la vue d'une fraction de sa largeur / hauteur.
  panBy(fx, fy) {
    const cam = this.camera;
    const w = (cam.right - cam.left) / cam.zoom, h = (cam.top - cam.bottom) / cam.zoom;
    cam.updateMatrixWorld();
    const x = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), y = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const d = x.multiplyScalar(-fx * w).add(y.multiplyScalar(fy * h));
    cam.position.add(d); this.controls.target.add(d);
    this.controls.update();
    this.render();
  }
  // Regarder perpendiculairement à une face (normale vers l'observateur).
  lookAlong(normal, point) {
    const n = new THREE.Vector3(...normal).normalize();
    if (point) this.controls.target.set(...point);
    const t = this.controls.target;
    if (Math.abs(n.z) > 0.999) n.y -= 1e-4;
    this.camera.position.copy(t).addScaledVector(n.normalize(), 1000);
    this.camera.lookAt(t);
    this.controls.update();
    this.render();
  }
  // Vue en coupe : plan normal à X, Y ou Z (null pour l'enlever) ; pos en mm, flip pour garder l'autre côté.
  setSection(axis, pos = 0, flip = false) {
    if (!axis) { this.renderer.clippingPlanes = []; this.section = null; this.render(); return; }
    const n = new THREE.Vector3(axis === 'X' ? 1 : 0, axis === 'Y' ? 1 : 0, axis === 'Z' ? 1 : 0).multiplyScalar(flip ? 1 : -1);
    const plane = new THREE.Plane(n, flip ? -pos : pos);
    this.renderer.clippingPlanes = [plane];
    this.section = { axis, pos, flip };
    this.render();
  }
  // Direction des axes X, Y, Z à l'écran (pour le repère cliquable).
  axesOnScreen() {
    this.camera.updateMatrixWorld();
    const inv = this.camera.matrixWorldInverse;
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => { const v = new THREE.Vector3(...a).transformDirection(inv); return [v.x, -v.y, v.z]; });
  }

  // Cadre de sélection dessiné par-dessus la vue (vers la droite : fenêtre, objets entièrement dedans ;
  // vers la gauche : capture, objets touchés — comme FreeCAD et AutoCAD).
  boxEl() {
    if (!this._box) {
      const b = document.createElement('div');
      b.className = 'selbox';
      b.style.cssText = 'position:fixed;pointer-events:none;z-index:30;display:none;border:1px solid #4aa3ff;background:rgba(74,163,255,.12)';
      document.body.append(b);
      this._box = b;
    }
    return this._box;
  }
  showBox(x0, y0, x1, y1) {
    const b = this.boxEl(), cross = x1 < x0;
    Object.assign(b.style, { display: 'block', left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px',
      borderStyle: cross ? 'dashed' : 'solid', borderColor: cross ? '#5fd38a' : '#4aa3ff', background: cross ? 'rgba(95,211,138,.12)' : 'rgba(74,163,255,.12)' });
  }
  hideBox() { if (this._box) this._box.style.display = 'none'; }

  // Objets dans le cadre (coordonnées écran). crossing = capture (touchés), sinon fenêtre (entièrement dedans).
  idsInBox(x0, y0, x1, y1, crossing) {
    const r = this.canvas.getBoundingClientRect();
    const nx = (x) => ((x - r.left) / r.width) * 2 - 1, ny = (y) => -((y - r.top) / r.height) * 2 + 1;
    const X0 = Math.min(nx(x0), nx(x1)), X1 = Math.max(nx(x0), nx(x1)), Y0 = Math.min(ny(y0), ny(y1)), Y1 = Math.max(ny(y0), ny(y1));
    const inside = (v) => v.x >= X0 && v.x <= X1 && v.y >= Y0 && v.y <= Y1;
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(), out = new Set(), targets = [];
    for (const [id, it] of this.items) {
      if (!it.group.visible || (it.kind === 'path' && !this.boxPaths)) continue;
      const objs = it.kind === 'shape' ? [it.mesh] : it.group.children.filter((o) => o.geometry?.attributes?.position);
      if (it.kind !== 'path') targets.push(...objs);
      let n = 0, dedans = 0;
      for (const o of objs) {
        o.updateMatrixWorld();
        const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 30000));
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(this.camera);
          n++;
          if (inside(v)) { dedans++; if (crossing) break; } else if (!crossing) break;
        }
        if ((crossing && dedans) || (!crossing && dedans < n)) break;
      }
      if (n && (crossing ? dedans > 0 : dedans === n)) out.add(id);
    }
    if (crossing && targets.length) {
      // faces traversées par le cadre sans qu'un sommet n'y soit : grille de rayons
      const scale = (this.camera.top - this.camera.bottom) / this.camera.zoom / (r.height || 1);
      this.raycaster.params.Line.threshold = 6 * scale;
      const N = 8;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        this.raycaster.setFromCamera(new THREE.Vector2(X0 + (X1 - X0) * i / N, Y0 + (Y1 - Y0) * j / N), this.camera);
        for (const h of this.raycaster.intersectObjects(targets, false)) if (h.object.userData.id != null) out.add(h.object.userData.id);
      }
    }
    return [...out];
  }

  installPicking() {
    let down = null, timer = 0;
    const c = this.canvas;
    const secondary = () => (this.hand === 'left' ? 0 : 2);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    let lastMid = 0;
    c.addEventListener('pointerdown', (e) => {
      this.gizmoUsed = false;
      clearTimeout(timer);
      const solid = this.nav === 'solid';
      const primary = this.hand === 'left' ? 2 : 0;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, type: e.pointerType, long: false,
        box: e.pointerType === 'mouse' && !!this.onBox && (solid ? e.button === primary && !this.leftMode : this.boxSel && e.button === secondary()) };
      if (down.box) c.setPointerCapture?.(e.pointerId);
      // Double clic du bouton du milieu : vue d'accueil (atelier Conception).
      if (solid && e.pointerType === 'mouse' && e.button === 1) {
        if (performance.now() - lastMid < 380) { lastMid = 0; this.onHome?.(); } else lastMid = performance.now();
      }
      if (e.pointerType !== 'mouse') {
        const d = down;
        timer = setTimeout(() => { if (down === d && !this.gizmoUsed) { d.long = true; this.contextAt(d.x, d.y); } }, 550);
      } else if (solid && e.button === primary && this.onSelectOther) {
        // Appui long (0,5 s) sans bouger : liste de tout ce qui est sous le curseur.
        const d = down;
        timer = setTimeout(() => { if (down === d && !d.boxing && !this.gizmoUsed) { d.long = true; this.onSelectOther(this.hitsAt(d.x, d.y), d.x, d.y); } }, 500);
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
        clearTimeout(timer);
        if (down.box) { down.boxing = true; this.showBox(down.x, down.y, e.clientX, e.clientY); }
      }
    });
    c.addEventListener('pointercancel', () => { if (down?.box) this.hideBox(); down = null; });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && down?.boxing) { this.hideBox(); down = null; } });
    c.addEventListener('pointerup', (e) => {
      clearTimeout(timer);
      if (!down) return;
      const d = down; down = null;
      if (d.boxing) {
        this.hideBox();
        const ids = this.idsInBox(d.x, d.y, e.clientX, e.clientY, e.clientX < d.x);
        this.onBox(ids, { add: e.shiftKey || e.ctrlKey || e.metaKey, crossing: e.clientX < d.x });
        return;
      }
      if (this.gizmoUsed || d.long) return;
      const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
      if (moved >= 8) return;
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      if (d.type === 'mouse') {
        const primary = this.hand === 'left' ? 2 : 0;
        if (d.button === primary && performance.now() - d.t < 600) this.pickAt(e.clientX, e.clientY, add);
        else if (d.button === secondary()) this.contextAt(e.clientX, e.clientY);
      } else if (performance.now() - d.t < 450) this.pickAt(e.clientX, e.clientY);
    });
  }

  contextAt(cx, cy) { this.onContext?.(this.hitAt(cx, cy), cx, cy); }

  hitAt(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const scale = (this.camera.top - this.camera.bottom) / this.camera.zoom / (r.height || 1);
    this.raycaster.params.Line.threshold = 10 * scale;
    const targets = [];
    for (const it of this.items.values()) {
      if (it.kind === 'shape') targets.push(it.mesh); else if (it.kind !== 'path') targets.push(...it.group.children);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    const sk = hits.find((h) => h.object.isLineSegments);
    const h = sk || hits[0];
    if (!h) return null;
    let normal = null;
    if (h.face) normal = h.face.normal.clone().transformDirection(h.object.matrixWorld).toArray();
    return { id: h.object.userData.id, point: h.point.toArray(), normal, isFace: !!h.face };
  }

  pickAt(cx, cy, add = false) {
    // Atelier Conception : un nouveau clic au même endroit sélectionne l'objet suivant en dessous.
    if (this.nav === 'solid' && !add) {
      const L = this._lastPick;
      if (L && Math.hypot(L.x - cx, L.y - cy) < 4 && performance.now() - L.t < 4000 && L.hits.length > 1) {
        L.i = (L.i + 1) % L.hits.length; L.t = performance.now();
        this.onPick?.(L.hits[L.i], { add, cycled: true, x: cx, y: cy });
        return;
      }
      const hits = this.hitsAt(cx, cy);
      this._lastPick = { x: cx, y: cy, t: performance.now(), hits, i: 0 };
      this.onPick?.(hits[0] || null, { add, x: cx, y: cy });
      return;
    }
    this.onPick?.(this.hitAt(cx, cy), { add, x: cx, y: cy });
  }

  // Tous les objets sous le curseur, du plus proche au plus lointain (un par objet).
  hitsAt(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const scale = (this.camera.top - this.camera.bottom) / this.camera.zoom / (r.height || 1);
    this.raycaster.params.Line.threshold = 10 * scale;
    const targets = [];
    for (const it of this.items.values()) {
      if (it.kind === 'shape') targets.push(it.mesh); else if (it.kind !== 'path') targets.push(...it.group.children);
    }
    const planes = this.renderer.clippingPlanes;
    const out = [];
    for (const h of this.raycaster.intersectObjects(targets, false)) {
      if (planes.length && planes.some((p) => p.distanceToPoint(h.point) < 0)) continue;
      const id = h.object.userData.id;
      if (id == null || out.some((o) => o.id === id)) continue;
      const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld).toArray() : null;
      out.push({ id, point: h.point.toArray(), normal, isFace: !!h.face });
    }
    // Les traits d'esquisse passent devant les faces (comme hitAt).
    out.sort((a, b) => (a.isFace === b.isFace ? 0 : a.isFace ? 1 : -1));
    return out;
  }

  // ---------- Poignée de manipulation (déplacer / tourner / étirer) ----------
  installGizmo() {
    const g = new TransformControls(this.camera, this.canvas);
    g.setSize(1.35);
    g.setSpace('local');
    this.gizmo = g;
    this.pivot = new THREE.Object3D();
    this.scene.add(this.pivot);
    this.scene.add(g.getHelper());
    g.addEventListener('change', () => this.render());
    g.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value;
      if (e.value) { this.gizmoUsed = true; this.pivot.updateMatrix(); this.g0 = this.pivot.matrix.clone(); }
      else this.commitGizmo();
    });
    g.addEventListener('objectChange', () => {
      if (!this.gizmoTarget || !this.g0) return;
      this.pivot.updateMatrix();
      const D = this.pivot.matrix.clone().multiply(this.g0.clone().invert());
      for (const id of this.gizmoTarget.displayIds || []) {
        const it = this.items.get(id);
        if (!it) continue;
        it.group.matrixAutoUpdate = false;
        it.group.matrix.copy(D);
        it.group.matrixWorldNeedsUpdate = true;
      }
      this.render();
    });
  }

  // target : { displayIds, matrix (pivot), mode, onCommit(D) }
  attachGizmo(target) {
    this.gizmoTarget = target;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    target.matrix.decompose(p, q, sc);
    this.pivot.position.copy(p); this.pivot.quaternion.copy(q); this.pivot.scale.set(1, 1, 1);
    this.pivot.updateMatrix();
    this.gizmo.setMode(target.mode);
    this.gizmo.setSpace(target.mode === 'translate' ? 'world' : 'local');
    this.gizmo.attach(this.pivot);
    this.render();
  }

  detachGizmo() { this.gizmoTarget = null; this.gizmo.detach(); this.render(); }

  commitGizmo() {
    const t = this.gizmoTarget;
    if (!t || !this.g0) return;
    this.pivot.updateMatrix();
    const D = this.pivot.matrix.clone().multiply(this.g0.clone().invert());
    this.g0 = null;
    for (const id of t.displayIds || []) {
      const it = this.items.get(id);
      if (it) { it.group.matrix.identity(); it.group.matrixAutoUpdate = true; }
    }
    const id = D.elements.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-9);
    if (!id) t.onCommit(D);
  }

  setView(name) {
    const dirs = {
      iso: [1, -1, 1], front: [0, -1, 0], back: [0, 1, 0], top: [0, -1e-4, 1], bottom: [0, -1e-4, -1], right: [1, 0, 0], left: [-1, 0, 0],
    };
    const d = new THREE.Vector3(...(dirs[name] || dirs.iso)).normalize();
    const t = this.controls.target.clone();
    const dist = 1000;
    this.camera.position.copy(t).addScaledVector(d, dist);
    this.camera.lookAt(t);
    this.controls.update();
    this.fit();
  }

  fit() {
    const box = this.contentBox || new THREE.Box3(new THREE.Vector3(-25, -25, -5), new THREE.Vector3(25, 25, 5));
    const c = box.getCenter(new THREE.Vector3());
    const cam = this.camera;
    const dir = cam.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(c);
    cam.position.copy(c).addScaledVector(dir, 1000);
    cam.lookAt(c);
    cam.updateMatrixWorld();
    // Taille projetée de la boîte.
    const pts = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(new THREE.Vector3(x, y, z));
    const inv = cam.matrixWorldInverse;
    let w = 0, h = 0;
    for (const p of pts) { const q = p.clone().applyMatrix4(inv); w = Math.max(w, Math.abs(q.x)); h = Math.max(h, Math.abs(q.y)); }
    const r = this.canvas.parentElement;
    const aspect = (r.clientWidth || 1) / (r.clientHeight || 1);
    const half = Math.max(h, w / aspect, 1) * 1.25;
    cam.zoom = 1;
    cam.top = half; cam.bottom = -half; cam.left = -half * aspect; cam.right = half * aspect;
    cam.updateProjectionMatrix();
    this.controls.update();
    this.render();
  }

  screenshot() { this.renderer.render(this.scene, this.camera); return this.canvas.toDataURL('image/png'); }
}
