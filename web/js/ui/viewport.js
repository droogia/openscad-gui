// Interaction preview (spec §9.1, §17.3). Geometry and matrices come from
// core/geometry.js, the same code the tests compare with OpenSCAD.

import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/controls/OrbitControls.js';
import { TransformControls } from '../../vendor/three/controls/TransformControls.js';
import * as G from '../core/geometry.js';
import { meshKey } from '../core/meshkey.js';
import { ViewCube } from './viewcube.js';

const STYLE = {
  solid: { color: 0xb7c3c8, opacity: 1, edge: 0x27302c },
  subtract: { color: 0xff4040, opacity: 0.28, edge: 0xff6060 },
  intersect: { color: 0x3ec8ff, opacity: 0.35, edge: 0x5fd4ff },
  template: { color: 0x7fa8ff, opacity: 0.3, edge: 0x9dbcff },   // % import: an STL to rebuild over
  placeholder: { color: 0x8a8a8a, opacity: 0.35, edge: 0xb0b0b0 },
  part: { color: 0xc8d0d4, opacity: 0.18, edge: 0x7f8a8f },   // inside a hull / minkowski
  highlight: { color: 0xb050ff, opacity: 1, edge: 0xd9a6ff },     // # modifier
  highlightGhost: { color: 0xb050ff, opacity: 0.35, edge: 0xd9a6ff }, // # on a part inside a boolean / hull
};
const SELECTED_EDGE = 0x39ff14;

/** How opaque the ghosts (the parts a difference subtracts) are: 0 (not shown) – 0.9. */
export function setGhostOpacity(v) {
  STYLE.subtract.opacity = Number.isFinite(+v) ? Math.min(0.9, Math.max(0, +v)) : 0.28;
}

/** Their colour ('#rrggbb'); the edges are a little lighter. */
export function setGhostColor(hex) {
  const c = /^#[0-9a-f]{6}$/i.test(hex || '') ? parseInt(hex.slice(1), 16) : 0xff4040;
  STYLE.subtract.color = c;
  STYLE.subtract.edge = [16, 8, 0].reduce((s, k) => { const v = (c >> k) & 255; return s | (Math.round(v + (255 - v) * 0.1675) << k); }, 0);
}

/** A computed boolean has 32-bit coordinates: this much below the bed is on the bed. */
const BED_EPS = 1e-3;

/** A small mark on the screen: a thin circle with an X. */
export function crossMark(g, [x, y, w], color, r = 5) {
  if (w <= 0) return;
  const k = r * 0.62;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.moveTo(x - k, y - k); g.lineTo(x + k, y + k);
  g.moveTo(x - k, y + k); g.lineTo(x + k, y - k);
  // a dark rim keeps it readable on the pale solids
  g.lineWidth = 3.4; g.strokeStyle = 'rgba(10, 14, 12, .75)'; g.stroke();
  g.lineWidth = 1.4; g.strokeStyle = color; g.stroke();
}

/** Part of the model as drawn: not a ghost, nor a part shown by the result of its boolean. */
const isSolid = (o) => o.userData.ghost !== 'face' && o.userData.ghost !== 'template' && o.material.colorWrite !== false;

/** The edges fade with the faces and disappear with them. */
const ghostEdge = (o) => Math.min(0.8, o < 0.1 ? o * 3 : 0.2 + o);

let OVERHANG = 0xff8c1a;
/** The colour of the overhangs ('#rrggbb'). */
export function setOverhangColor(hex) {
  OVERHANG = /^#[0-9a-f]{6}$/i.test(hex || '') ? parseInt(hex.slice(1), 16) : 0xff8c1a;
}

/**
 * Overhangs: a colour per vertex (the geometry is not indexed: three per triangle), the
 * base colour or orange where the face looks down more steeply than `angle` degrees from
 * the vertical (faces lying on the bed, Z ≈ 0, excepted). `m`: the mesh's world matrix.
 */
function overhangColors(geom, m, base, angle) {
  const pos = geom.getAttribute('position').array;
  const out = new Float32Array(pos.length);
  const b = new THREE.Color(base), o = new THREE.Color(OVERHANG);
  const limit = Math.sin((Math.min(Math.max(angle, 0), 89.9) * Math.PI) / 180);
  const flip = G.det3(m) < 0 ? -1 : 1;
  for (let i = 0; i < pos.length; i += 9) {
    const p = [0, 3, 6].map((k) => G.applyPoint(m, [pos[i + k], pos[i + k + 1], pos[i + k + 2]]));
    const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]), v = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    const down = (-nz * flip) / len;
    const onBed = p.every((q) => Math.abs(q[2]) < 0.02);
    const c = down > limit && !onBed ? o : b;
    for (let k = 0; k < 3; k++) { out[i + k * 3] = c.r; out[i + k * 3 + 1] = c.g; out[i + k * 3 + 2] = c.b; }
  }
  geom.setAttribute('color', new THREE.Float32BufferAttribute(out, 3));
}

/** The OpenSCAD color() of an object or of a container around it, as a three.js color (or null). */
function colorOf(info) {
  for (let x = info; x; x = x.up) {
    const t = x.node && x.node.color;
    if (!t) continue;
    const s = /^\s*"([^"]+)"/.exec(t);
    if (s) {
      const name = s[1].trim().toLowerCase();
      if (!name.startsWith('#') && !(name in THREE.Color.NAMES)) return null;
      try { return new THREE.Color().setStyle(name, THREE.SRGBColorSpace); } catch { return null; }
    }
    const v = /^\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(t);
    if (v) return new THREE.Color().setRGB(+v[1], +v[2], +v[3], THREE.SRGBColorSpace);
    return null;
  }
  return null;
}

const VIEWS = {
  iso: [1, -1, 0.8],
  top: [0, -0.0001, 1],
  bottom: [0, -0.0001, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
};

const m4 = (a) => new THREE.Matrix4().fromArray(a);
const DEG = Math.PI / 180;
const NO_EDGES = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3));

export class Viewport {
  constructor(el, { onPick, onGizmoEnd, onFaceSnap, onAxisSnap, onBoxSelect }) {
    this.el = el;
    this.onPick = onPick;
    this.onGizmoEnd = onGizmoEnd;
    this.onFaceSnap = onFaceSnap;
    this.onAxisSnap = onAxisSnap;
    this.onBoxSelect = onBoxSelect || (() => {});
    this.shapes = new Map(); // mesh key → { flat, edges, used }: geometry shared by equal meshes and kept between updates
    this.holders = new Map(); // node id → displayed group (primitives)
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.localClippingEnabled = true;
    this.section = null; // { axis, flip, pos, plane }
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setClearColor(0x161a18);
    el.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404848, 1.6));
    this.headlight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.headlight.position.set(0.3, 0.6, 1);

    this.persp = new THREE.PerspectiveCamera(22.5, 1, 0.1, 20000); // OpenSCAD's field of view
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -20000, 20000);
    for (const c of [this.persp, this.ortho]) { c.up.set(0, 0, 1); c.add(this.headlight.clone()); this.scene.add(c); }
    this.camera = this.persp;
    this.camera.position.set(120, -120, 100);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.render());

    this.models = new THREE.Group();
    this.scene.add(this.models);
    this.grid = makeGrid();
    this.scene.add(this.grid);
    this.scene.add(makeAxes(40));

    this.legend = document.createElement('div');
    this.legend.className = 'axis-legend';
    this.legend.innerHTML = '<b>X</b> <b>Y</b> <b>Z</b>';
    el.appendChild(this.legend);

    this.raycaster = new THREE.Raycaster();
    let down = null;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => { down = this.overGizmo() ? null : { x: e.clientX, y: e.clientY }; });
    dom.addEventListener('pointerup', (e) => {
      if (!down || !(e.button === 0 || (e.button === 2 && this.measureState))) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved < 4) { if (e.button === 0 && this.choosing && this.choosing()) this.pick(e); else if (this.measureState) this.measureClick(e); else if (this.snapState) this.faceSnapClick(e); else this.pick(e); }
    });

    // Shift + drag: box selection (left to right: objects inside; right to left: objects touched)
    el.addEventListener('pointerdown', (e) => {
      if (!e.shiftKey || e.button !== 0 || e.target !== dom || this.snapState || this.measureState || this.overGizmo()) return;
      e.stopPropagation(); // not a pan
      e.preventDefault();
      down = null;
      const r = dom.getBoundingClientRect();
      const box = document.createElement('div');
      box.className = 'box-select';
      el.appendChild(box);
      const start = [e.clientX - r.left, e.clientY - r.top];
      let end = start;
      const draw = () => {
        const [x0, x1] = [Math.min(start[0], end[0]), Math.max(start[0], end[0])];
        const [y0, y1] = [Math.min(start[1], end[1]), Math.max(start[1], end[1])];
        Object.assign(box.style, { left: `${x0 + dom.offsetLeft}px`, top: `${y0 + dom.offsetTop}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
        box.classList.toggle('crossing', end[0] < start[0]);
      };
      const move = (ev) => { end = [ev.clientX - r.left, ev.clientY - r.top]; draw(); };
      const up = (ev) => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        box.remove();
        if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 4) { this.pick(ev); return; } // a Shift+click
        this.onBoxSelect({
          x0: Math.min(start[0], end[0]), x1: Math.max(start[0], end[0]), y0: Math.min(start[1], end[1]), y1: Math.max(start[1], end[1]),
          crossing: end[0] < start[0], additive: ev.ctrlKey || ev.metaKey,
        });
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      draw();
    }, true);

    this.readout = document.createElement('div');
    this.readout.className = 'gizmo-readout';
    el.appendChild(this.readout);
    this.setupGizmos();
    this.setupFaceSnap();
    this.setupMeasure();
    this.viewcube = new ViewCube(el, this);

    // double-click: go one level into the selected group
    dom.addEventListener('dblclick', (e) => { if (!this.snapState && !this.measureState && !this.overGizmo() && !(this.choosing && this.choosing())) this.pick(e, true); });

    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.setView('iso', 260);
  }

  resize() {
    const w = Math.max(this.el.clientWidth, 1), h = Math.max(this.el.clientHeight, 1);
    if (this.el.clientWidth > 10 && this.el.clientHeight > 10) this.lastSize = [this.el.clientWidth, this.el.clientHeight];
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrtho();
    this.render();
  }

  updateOrtho() {
    const w = Math.max(this.el.clientWidth, 1), h = Math.max(this.el.clientHeight, 1);
    const dist = this.camera.position.distanceTo(this.controls.target);
    const half = dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    this.ortho.top = half; this.ortho.bottom = -half;
    this.ortho.left = -half * w / h; this.ortho.right = half * w / h;
    this.ortho.updateProjectionMatrix();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
    if (this.viewcube) this.viewcube.render();
    this.paintOverlay();
  }

  /** The view as a PNG data: URL (drawn now: the canvas keeps no image between frames). */
  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  /** Rebuild the displayed objects from an evaluated scene. */
  /** The ghosts' transparency changed: their materials, without rebuilding the scene. */
  refreshGhosts() {
    const o = STYLE.subtract.opacity;
    this.models.traverse((x) => {
      if (x.userData.ghost === 'face') x.material.opacity = o;
      if (x.userData.ghost === 'edge') x.material.opacity = ghostEdge(o);
    });
    this.render(); // the view is drawn on demand: show it now, not at the next interaction
  }

  update(evaluated, selection, gizmo = null) {
    this.holders.clear();
    // the old objects are freed after the new ones are drawn: a shader program whose last
    // material goes away would have to be compiled again
    const old = [...this.models.children];
    this.models.clear();
    for (const s of this.shapes.values()) s.used = false;
    const selected = new Set();
    // a selected container highlights everything inside it
    for (const [id, info] of evaluated.nodes) {
      if (selection.includes(id)) {
        const stack = [info.node];
        while (stack.length) { const n = stack.pop(); selected.add(n.id); if (n.children) stack.push(...n.children); }
      }
    }
    // real booleans: the result of each difference / intersection is drawn as one solid;
    // the solid parts inside stay (invisible) for picking, snapping and measuring
    // isolate (H): only the chosen objects and what is inside them
    const iso = this.isolate && this.isolate.size ? this.isolate : null;
    const shown = (info) => {
      if (!iso) return true;
      for (let u = info; u; u = u.up) if (iso.has(u.node.id) || (u.chain || []).some((c) => iso.has(c))) return true;
      return false;
    };
    const covered = new Set();
    for (const [root, res] of evaluated.csg || []) {
      if (res.error || !res.mesh || !shown(root)) continue;
      for (const m of res.members) if (m.role !== 'subtract') covered.add(m);
      const sel = selected.has(root.node.id) || (root.chain || []).some((c) => selected.has(c));
      this.models.add(this.resultHolder(root, res.mesh, sel, res.frame));
    }
    // every instance (loops repeat their children); holders keeps the first one of each
    // object, the template that gizmos preview
    for (const info of evaluated.instances) {
      if (!info.mesh || !info.visible || !shown(info)) continue;
      const id = info.node.id;
      // OpenSCAD modifiers: # highlight (violet), % background (pale dashed edges only)
      let modifier = null;
      for (let u = info; u; u = u.up) if (u.node.modifier) { modifier = u.node.modifier; if (modifier === '%') break; }
      const highlight = modifier === '#' && !info.placeholder;
      // an imported STL with %: the template of the Rebuild tool, see-through
      const template = info.node.type === 'import' && info.node.modifier === '%' && !info.placeholder;
      const background = modifier === '%' && !template;
      const hidden = covered.has(info) && !highlight;
      const style = template ? STYLE.template : info.placeholder ? STYLE.placeholder : highlight ? (covered.has(info) || (info.role && info.role !== 'solid') ? STYLE.highlightGhost : STYLE.highlight) : hidden ? STYLE.solid : STYLE[info.role] || STYLE.solid;
      const sel = selected.has(id) || (info.chain || []).some((c) => selected.has(c));
      const shape = this.shapeOf(info.mesh);
      let flat = shape.flat;
      const transparent = style.opacity < 1;
      const tint = style === STYLE.solid && !hidden ? colorOf(info) : null;
      const mat = new THREE.MeshStandardMaterial({
        color: tint || style.color, roughness: 0.75, metalness: 0.05, flatShading: true,
        transparent, opacity: style.opacity, depthWrite: !transparent, side: THREE.DoubleSide,
        emissive: sel ? 0x2f8a1c : 0x000000, emissiveIntensity: sel ? 0.55 : 1,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        clippingPlanes: this.clipPlanes(),
      });
      if (template) { mat.polygonOffsetFactor = 2; mat.polygonOffsetUnits = 2; } // what is rebuilt shows in front of it
      if (hidden || background) { mat.colorWrite = false; mat.depthWrite = false; } // drawn by the boolean result / only its edges
      else if (this.overhang && this.overhang.on && !this.rebuilding && !transparent) {
        flat = this.overhangShape(shape, info.world, mat.color.getHex());
        mat.vertexColors = true;
        mat.color.set(0xffffff);
      }
      const mesh = new THREE.Mesh(flat, mat);
      mesh.userData.id = id;
      mesh.renderOrder = transparent ? 2 : 0;
      const outlined = !hidden || sel; // a selected part inside a boolean shows its outline
      const edges = new THREE.LineSegments(
        outlined ? this.edgesOf(shape) : NO_EDGES,
        new THREE.LineBasicMaterial({ color: sel ? SELECTED_EDGE : style.edge, transparent: transparent && !sel, opacity: sel ? 1 : style === STYLE.subtract ? ghostEdge(style.opacity) : 0.8, clippingPlanes: this.clipPlanes() }),
      );
      if (style === STYLE.subtract) { mesh.userData.ghost = 'face'; if (!sel) edges.userData.ghost = 'edge'; }
      if (template) { mesh.userData.ghost = 'template'; mesh.renderOrder = 1; }
      if (background && !sel) {
        edges.material.dispose();
        edges.material = new THREE.LineDashedMaterial({ color: 0xc8d0d4, dashSize: 1.2, gapSize: 0.8, transparent: true, opacity: 0.5, clippingPlanes: this.clipPlanes() });
        edges.computeLineDistances();
      }
      const holder = new THREE.Group();
      if (template && !sel) {
        const lines = new THREE.LineSegments(edges.geometry, new THREE.LineBasicMaterial({ color: style.edge, transparent: true, opacity: 0.22, depthTest: false, clippingPlanes: this.clipPlanes() }));
        lines.renderOrder = 4;
        holder.add(lines);
      }
      if (sel) {
        // the selected object's edges also show through whatever is in front of it
        const ghost = new THREE.LineSegments(edges.geometry, new THREE.LineBasicMaterial({
          color: SELECTED_EDGE, transparent: true, opacity: 0.35, depthTest: false, clippingPlanes: this.clipPlanes(),
        }));
        ghost.renderOrder = 5;
        holder.add(ghost);
      }
      holder.matrixAutoUpdate = false;
      holder.matrix.fromArray(info.world);
      holder.add(mesh);
      if (outlined) holder.add(edges);
      if (info.node.type === 'text') holder.add(textLabel(info));
      holder.userData.world = info.world;
      holder.userData.mesh = info.mesh;
      if (!info.placeholder && !background) holder.userData.part = { mesh: info.mesh, world: info.world, template: template ? id : null };
      holder.userData.id = id;
      holder.userData.chain = info.chain || [];
      holder.userData.node = info.node;
      if (!this.holders.has(id)) this.holders.set(id, holder);
      this.models.add(holder);
    }
    this.setGizmoTarget(this.snapState || this.measureState || (this.choosing && this.choosing()) ? null : gizmo);
    this.checkBed();
    this.render();
    const shared = new Set();
    for (const s of this.shapes.values()) { shared.add(s.flat); if (s.edges) shared.add(s.edges); }
    for (const o of old) o.traverse((x) => { if (x.geometry && x.geometry !== NO_EDGES && !shared.has(x.geometry)) x.geometry.dispose(); if (x.material) x.material.dispose(); });
    for (const [k, s] of this.shapes) if (!s.used) { s.flat.dispose(); if (s.edges) s.edges.dispose(); this.shapes.delete(k); }
  }

  /** The triangles of a mesh ready to draw, shared by every equal mesh. */
  shapeOf(m) {
    const key = meshKey(m);
    let s = this.shapes.get(key);
    if (!s) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
      geom.setIndex(m.indices);
      const flat = geom.toNonIndexed();
      flat.computeVertexNormals();
      geom.dispose();
      s = { flat, edges: null, used: true };
      this.shapes.set(key, s);
    }
    s.used = true;
    return s;
  }

  edgesOf(shape) {
    if (!shape.edges) shape.edges = new THREE.EdgesGeometry(shape.flat, 25);
    return shape.edges;
  }

  /** The overhang colours depend on how the part is turned: a geometry of its own. */
  overhangShape(shape, world, color) {
    const flat = shape.flat.clone();
    overhangColors(flat, world, color, this.overhang.angle);
    return flat;
  }

  /** The solid result of a boolean, placed by `frame`; not pickable itself. */
  resultHolder(root, m, sel, frame) {
    const shape = this.shapeOf(m);
    let flat = shape.flat;
    const mat = new THREE.MeshStandardMaterial({
      color: colorOf(root) || STYLE.solid.color, roughness: 0.75, metalness: 0.05, flatShading: true, side: THREE.DoubleSide,
      emissive: sel ? 0x2f8a1c : 0x000000, emissiveIntensity: sel ? 0.55 : 1,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, clippingPlanes: this.clipPlanes(),
    });
    if (this.overhang && this.overhang.on && !this.rebuilding) { // (they only confuse over a template)
      flat = this.overhangShape(shape, frame, mat.color.getHex());
      mat.vertexColors = true;
      mat.color.set(0xffffff);
    }
    const mesh = new THREE.Mesh(flat, mat);
    mesh.raycast = () => {}; // clicks reach the parts inside
    const edges = new THREE.LineSegments(this.edgesOf(shape),
      new THREE.LineBasicMaterial({ color: sel ? SELECTED_EDGE : STYLE.solid.edge, clippingPlanes: this.clipPlanes() }));
    edges.raycast = () => {};
    const holder = new THREE.Group();
    holder.add(mesh, edges);
    holder.matrixAutoUpdate = false;
    holder.matrix.fromArray(frame);
    holder.userData.result = root.node.id;
    holder.userData.part = { mesh: m, world: frame };
    return holder;
  }

  pick(e, drill = false) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes = [];
    // (ghosts at transparency 0 are not there to click)
    this.models.traverse((o) => { if (o.isMesh && o.userData.ghost !== 'template' && !(o.userData.ghost === 'face' && o.material.opacity === 0)) meshes.push(o); });
    const hits = this.raycaster.intersectObjects(meshes, false);
    // prefer solid objects over translucent ghosts in front of them
    // (choosing pieces one by one, also the cuts: whatever is in front)
    const hit = (this.choosing && this.choosing() ? hits[0] : hits.find((h) => !h.object.material.transparent)) || hits[0];
    this.onPick(hit ? hit.object.userData.id : null, e.ctrlKey || e.shiftKey || e.metaKey, drill, hit ? hit.object.parent.userData.chain : []);
  }

  /** A world point in canvas pixels. */
  toScreen(p) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3(...p).project(this.camera);
    return [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height, v.z];
  }

  /** The box of what is drawn; `solid`: of the model alone, without ghosts and parts inside a boolean. */
  bounds(solid = false) {
    const box = new THREE.Box3();
    this.models.updateMatrixWorld(true);
    this.models.traverse((o) => { if (o.isMesh && (!solid || isSolid(o))) box.expandByObject(o); });
    return box;
  }

  /** Look from a direction [x, y, z] (each −1, 0 or 1), keeping the distance; animated. */
  setViewDir(d, ms = 380) {
    let v = new THREE.Vector3(...d);
    if (v.lengthSq() === 0) return;
    // straight down or up: a hair off the axis so that Y stays up on the screen
    if (d[0] === 0 && d[1] === 0) v = new THREE.Vector3(0, -0.0001, d[2]);
    v.normalize();
    const target = this.controls.target.clone();
    const dist = this.camera.position.distanceTo(target);
    const from = this.camera.position.clone().sub(target).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(from, v);
    const t0 = performance.now();
    const id = (this.anim = (this.anim || 0) + 1);
    const step = (now) => {
      if (id !== this.anim) return; // a newer view request took over
      const t = ms > 0 ? Math.min(1, (now - t0) / ms) : 1;
      const e = t * t * (3 - 2 * t);
      const q = new THREE.Quaternion().slerp(turn, e);
      const dir = t < 1 ? from.clone().applyQuaternion(q) : v;
      this.camera.position.copy(target).addScaledVector(dir, dist);
      this.camera.lookAt(target);
      this.controls.update();
      this.render();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** 1 or -1 when the view looks straight down or up, else 0. */
  get straight() {
    const d = this.camera.position.clone().sub(this.controls.target).normalize();
    return Math.abs(d.z) > 0.99999 ? Math.sign(d.z) : 0;
  }

  /** The view from above or below turns a quarter, clockwise on the screen (v005.1). */
  quarterTurn(ms = 380) {
    const z = this.straight;
    if (!z) return;
    const target = this.controls.target.clone(), dist = this.camera.position.distanceTo(target);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion), a0 = Math.atan2(up.y, up.x), Q = Math.PI / 2;
    // (to the next side of the model: a view that stood askew is straight again)
    const a1 = z * (Math.round((z * a0) / Q) * Q + Q);
    const t0 = performance.now(), id = (this.anim = (this.anim || 0) + 1);
    const step = (now) => {
      if (id !== this.anim) return;
      const t = ms > 0 ? Math.min(1, (now - t0) / ms) : 1, a = a0 + (a1 - a0) * t * t * (3 - 2 * t);
      // a hair off the axis, on the side that puts this direction up
      this.camera.position.copy(target).addScaledVector(new THREE.Vector3(-z * 1e-4 * Math.cos(a), -z * 1e-4 * Math.sin(a), z).normalize(), dist);
      this.camera.lookAt(target);
      this.controls.update();
      this.render();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  setView(name, dist = null) {
    const dir = new THREE.Vector3(...VIEWS[name]).normalize();
    const box = this.bounds();
    const target = box.isEmpty() ? new THREE.Vector3(0, 0, 0) : box.getCenter(new THREE.Vector3());
    const size = box.isEmpty() ? 60 : box.getSize(new THREE.Vector3()).length();
    const d = dist ?? Math.max(size * 2.6, 50);
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, d);
    this.ortho.zoom = 1;
    this.updateOrtho();
    this.ortho.updateProjectionMatrix();
    this.controls.update();
    this.render();
  }

  fit() {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const box = this.bounds();
    if (box.isEmpty()) return;
    const target = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, Math.max(size * 2.6, 50));
    this.ortho.zoom = 1;
    this.updateOrtho();
    this.controls.update();
    this.render();
  }

  toggleProjection() {
    const from = this.camera, to = from === this.persp ? this.ortho : this.persp;
    to.position.copy(from.position);
    to.quaternion.copy(from.quaternion);
    if (to === this.ortho) { this.ortho.zoom = 1; this.updateOrtho(); }
    else {
      // keep the apparent size: move the perspective camera to match the ortho zoom
      const dir = from.position.clone().sub(this.controls.target);
      to.position.copy(this.controls.target).addScaledVector(dir, 1 / (this.ortho.zoom || 1));
    }
    this.camera = to;
    this.controls.object = to;
    for (const tc of this.allGizmos()) tc.camera = to;
    this.controls.update();
    this.render();
    return to === this.ortho ? 'ortho' : 'persp';
  }

  get isOrtho() { return this.camera === this.ortho; }

  setGrid(on) { this.grid.visible = on; this.render(); }

  // ---------------------------------------------------------------- section view
  //
  // A display cut: everything on one side of a plane across X, Y or Z is hidden. The
  // model is not changed. A slider in the corner moves the plane.

  clipPlanes() { return this.section ? [this.section.plane] : []; }

  setSection(axis, flip = false) {
    if (axis === null || axis === undefined) {
      this.section = null;
    } else {
      const box = this.bounds();
      const lo = box.isEmpty() ? -50 : box.min.getComponent(axis) - 1;
      const hi = box.isEmpty() ? 50 : box.max.getComponent(axis) + 1;
      const keep = this.section && this.section.axis === axis;
      const pos = keep ? this.section.pos : (lo + hi) / 2;
      const f = keep ? (flip ? !this.section.flip : this.section.flip) : false;
      const n = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0).multiplyScalar(f ? 1 : -1);
      // the plane keeps the points where n·p + c ≥ 0
      this.section = { axis, flip: f, pos, lo: Math.min(lo, pos), hi: Math.max(hi, pos), plane: new THREE.Plane(n, f ? -pos : pos) };
    }
    this.updateSectionUi();
    for (const g of [this.models, this.marks]) if (g) g.traverse((o) => { if (o.material) { o.material.clippingPlanes = this.clipPlanes(); o.material.needsUpdate = true; } });
    this.render();
  }

  setSectionPos(pos) {
    const s = this.section;
    if (!s) return;
    s.pos = pos;
    s.plane.constant = s.flip ? -pos : pos;
    this.render();
  }

  updateSectionUi() {
    if (!this.sectionUi) {
      this.sectionUi = document.createElement('div');
      this.sectionUi.className = 'section-ui';
      this.el.appendChild(this.sectionUi);
    }
    const s = this.section, ui = this.sectionUi;
    ui.hidden = !s;
    if (!s) return;
    ui.replaceChildren();
    const A = 'XYZ'[s.axis];
    const label = document.createElement('span');
    const range = document.createElement('input');
    range.type = 'range';
    range.min = s.lo; range.max = s.hi; range.step = (s.hi - s.lo) / 400; range.value = s.pos;
    const show = () => { label.textContent = `Section ${A} = ${(+range.value).toFixed(2)}${s.flip ? '  (other side)' : ''}`; };
    range.addEventListener('input', () => { this.setSectionPos(+range.value); show(); });
    show();
    const flipBtn = document.createElement('button');
    flipBtn.textContent = '⇄';
    flipBtn.title = 'Keep the other side';
    flipBtn.onclick = () => this.setSection(s.axis, true);
    const off = document.createElement('button');
    off.textContent = '✕';
    off.title = 'No section';
    off.onclick = () => this.setSection(null);
    ui.append(label, range, flipBtn, off);
  }

  /** 'cm' or 'in': only the drawing. */
  setGridUnit(u) {
    const steps = GRIDS[u] || GRIDS.cm, now = this.grid.material.uniforms.steps.value;
    if (now.x === steps[0]) return;
    now.set(...steps);
    this.render();
  }

  // ---------------------------------------------------------------- gizmos (spec §5.2)
  //
  // Move: one TransformControls whose axes are the parent's axes, so each arrow
  // changes exactly one translate value.
  // Rotate: three single-ring controls arranged as a gimbal for OpenSCAD's
  // rotate([x, y, z]) = Rz·Ry·Rx: the X ring turns about the object's own X axis, the
  // Y ring about the axis after the Z rotation, the Z ring about the parent's Z axis.
  // Each ring changes exactly one angle, so the code stays readable.

  setupGizmos() {
    const make = (mode, axis = null) => {
      const tc = new TransformControls(this.camera, this.renderer.domElement);
      tc.setMode(mode);
      tc.setSpace('local');
      tc.size = 1.05;
      if (axis !== null) { tc.showX = axis === 0; tc.showY = axis === 1; tc.showZ = axis === 2; }
      tc.userData = { axis };
      const proxy = new THREE.Object3D();
      this.scene.add(proxy);
      tc.attach(proxy);
      tc.proxy = proxy;
      toneGizmo(tc);
      tc.enabled = false;
      tc.getHelper().visible = false;
      this.scene.add(tc.getHelper());
      tc.addEventListener('change', () => this.render());
      tc.addEventListener('dragging-changed', (e) => this.gizmoDragging(tc, e.value));
      tc.addEventListener('objectChange', () => this.gizmoMoved(tc));
      return tc;
    };
    this.tcMove = make('translate');
    this.tcRotate = [0, 1, 2].map((a) => make('rotate', a));
    // Where two rings are under the pointer (they cross, and a ring seen edge-on lies
    // over the others), the ring whose centre line is closest to the pointer takes it.
    const dom = this.renderer.domElement;
    this.pointerNdc = new THREE.Vector2();
    dom.addEventListener('pointermove', (e) => {
      const r = dom.getBoundingClientRect();
      this.pointerNdc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    });
    let suspended = [];
    dom.addEventListener('pointerdown', () => {
      const hit = this.tcRotate.filter((tc) => tc.enabled && tc.axis);
      if (hit.length < 2) return;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const miss = (tc) => {
        const handle = tc._gizmo.picker.rotate.children.find((c) => c.name === tc.axis);
        const x = handle && this.raycaster.intersectObject(handle, false)[0];
        if (!x) return Infinity;
        // the ring of axis k is a torus of radius 0.5 around that axis of the handle
        const q = handle.worldToLocal(x.point.clone()).toArray();
        const k = tc.userData.axis;
        const radial = Math.hypot(q[(k + 1) % 3], q[(k + 2) % 3]) - 0.5;
        // rings cross each other: near a crossing, the ring facing the camera wins
        const axisDir = new THREE.Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(tc.proxy.quaternion);
        const facing = Math.abs(axisDir.dot(this.raycaster.ray.direction));
        return Math.hypot(radial, q[k]) - 0.1 * facing;
      };
      hit.sort((a, b) => miss(a) - miss(b));
      suspended = hit.slice(1);
      for (const tc of suspended) tc.enabled = false;
    }, { capture: true });
    window.addEventListener('pointerup', () => {
      for (const tc of suspended) tc.enabled = tc.getHelper().visible && !this.drag;
      suspended = [];
    });
    this.gizmoMode = 'move';
    this.snap = { on: true, move: 1, rotate: 15 };
    this.target = null;
    this.drag = null;
  }

  allGizmos() { return [this.tcMove, ...this.tcRotate]; }

  overGizmo() { return this.allGizmos().some((tc) => tc.enabled && tc.axis); }

  setGizmoMode(mode) { this.gizmoMode = mode; this.setGizmoTarget(this.target); this.render(); }

  setSnap(snap) {
    this.snap = { ...this.snap, ...snap };
    for (const tc of this.tcRotate) tc.rotationSnap = this.snap.on ? this.snap.rotate * DEG : null;
  }

  /**
   * target = { id, ids (the subtree), t: [3 numbers], r: [3 numbers], numT: [3 bools],
   *            world, parent } or null.
   */
  setGizmoTarget(target) {
    if (this.drag) return;
    this.target = target;
    const active = target ? (this.gizmoMode === 'move' ? [this.tcMove] : this.gizmoMode === 'rotate' && !target.multi ? this.tcRotate : []) : [];
    for (const tc of this.allGizmos()) {
      const on = active.includes(tc);
      tc.enabled = on;
      tc.getHelper().visible = on;
    }
    if (!target) return;
    const origin = new THREE.Vector3().setFromMatrixPosition(m4(target.world));
    // rotation part only (a parent may scale or mirror)
    const rot = (a) => { const q = new THREE.Quaternion(); m4(a).decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };
    const qParent = rot(target.parent);
    const [rx, ry, rz] = target.r;
    this.tcMove.proxy.position.copy(target.pivot ? new THREE.Vector3(...target.pivot) : origin);
    this.tcMove.proxy.quaternion.copy(qParent);
    const frames = [
      G.multiply(target.parent, G.rotationXYZ([rx, ry, rz])),   // X ring: the object's own axes
      G.multiply(target.parent, G.rotationXYZ([0, 0, rz])),     // Y ring: after the Z rotation
      target.parent,                                            // Z ring: the parent's axes
    ];
    this.tcRotate.forEach((tc, k) => {
      tc.proxy.position.copy(origin);
      tc.proxy.quaternion.copy(rot(frames[k]));
    });
  }

  gizmoDragging(tc, on) {
    this.controls.enabled = !on;
    if (on) {
      for (const other of this.allGizmos()) if (other !== tc) other.enabled = false;
      this.drag = {
        tc,
        start: tc.proxy.position.clone(),
        q: tc.proxy.quaternion.clone(),
        deltas: [],
      };
      if (tc !== this.tcMove) {
        const k = tc.userData.axis;
        this.drag.n = new THREE.Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(tc.proxy.quaternion).normalize();
        this.drag.v0 = this.ringVector(this.drag);
        this.drag.prev = 0;
        this.drag.total = 0;
      }
      return;
    }
    const drag = this.drag;
    this.drag = null;
    this.readout.style.display = 'none';
    for (const tc2 of this.allGizmos()) tc2.enabled = tc2.getHelper().visible;
    if (drag && drag.deltas.length && this.target) this.onGizmoEnd(this.target.id, drag.deltas);
    else this.setGizmoTarget(this.target);
    this.render();
  }

  gizmoMoved(tc) {
    const d = this.drag, t = this.target;
    if (!d || !t) return;
    let newT = [...t.t], newR = [...t.r];
    const fmt = (v) => String(+v.toFixed(3));
    if (tc === this.tcMove) {
      // movement in the parent's axes
      const w = tc.proxy.position.clone().sub(d.start);
      const raw = G.applyDir(G.invert(t.parent), [w.x, w.y, w.z]);
      const step = this.snap.move;
      const delta = raw.map((r, k) => {
        if (Math.abs(r) < 1e-6) return 0;
        if (!this.snap.on) return Math.round(r * 1000) / 1000;
        // a plain number lands on the grid; an expression moves by whole steps
        if (t.numT[k]) return Math.round((t.t[k] + r) / step) * step - t.t[k];
        return Math.round(r / step) * step;
      });
      newT = t.t.map((v, k) => v + delta[k]);
      d.deltas = delta.map((v, k) => ({ key: `translate.${'xyz'[k]}`, delta: v })).filter((x) => Math.abs(x.delta) > 1e-9);
      // show the snapped position
      const snappedW = G.applyDir(t.parent, delta);
      tc.proxy.position.copy(d.start).add(new THREE.Vector3(...snappedW));
      this.showReadout(d.deltas.length ? d.deltas.map((x) => `${x.key.slice(-1).toUpperCase()} ${x.delta > 0 ? '+' : ''}${fmt(x.delta)}`).join('   ') : 'no move');
    } else {
      const k = tc.userData.axis;
      // follow the pointer around the ring; for a ring seen nearly edge-on use the
      // drag distance along it (TransformControls' own angle)
      let rad = tc.rotationAngle;
      const v = d.v0 ? this.ringVector(d) : null;
      if (v) {
        const a = Math.atan2(d.n.dot(new THREE.Vector3().crossVectors(d.v0, v)), d.v0.dot(v));
        let step = a - d.prev;
        if (step > Math.PI) step -= 2 * Math.PI;
        if (step < -Math.PI) step += 2 * Math.PI;
        d.total += step;
        d.prev = a;
        rad = d.total;
      }
      let deg = rad / DEG;
      deg = this.snap.on ? Math.round(deg / this.snap.rotate) * this.snap.rotate : Math.round(deg * 100) / 100;
      newR[k] += deg;
      d.deltas = Math.abs(deg) > 1e-9 ? [{ key: `rotate.${'xyz'[k]}`, delta: deg }] : [];
      this.showReadout(`rotate ${'XYZ'[k]} ${deg > 0 ? '+' : ''}${fmt(deg)}°`);
    }
    // preview: move the displayed meshes of the subtree
    const before = G.multiply(t.parent, G.nodeMatrix(t.t, t.r));
    const after = G.multiply(t.parent, G.nodeMatrix(newT, newR));
    const c = G.multiply(after, G.invert(before));
    for (const id of t.ids) {
      const h = this.holders.get(id);
      if (h) h.matrix.fromArray(G.multiply(c, h.userData.world));
    }
    this.render();
  }

  /** Pointer position on the plane of the dragged ring, relative to its centre. */
  ringVector(d) {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.dot(d.n)) < 0.2) return null;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(d.n, d.start);
    const p = ray.intersectPlane(plane, new THREE.Vector3());
    return p ? p.sub(d.start) : null;
  }

  // ---------------------------------------------------------------- measuring, picking a point
  //
  // The measure tool itself is ui/measure.js, which sets `this.measure` to { hover(),
  // click(right), stop(), paint(g) }. Here: its canvas over the view (marks of a constant
  // size on the screen), and what is under the pointer on the solids as they are drawn.
  // startPointPick (Origin at a point) picks one point of the objects, corners snapping.

  setupMeasure() {
    this.measureState = null; // { pick? }
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'view-overlay';
    this.el.appendChild(this.overlay);
    const dom = this.renderer.domElement;
    let waiting = false;
    dom.addEventListener('pointermove', (e) => {
      if (!this.measureState || e.buttons || waiting) return; // not while the view is turned
      waiting = true;
      requestAnimationFrame(() => { waiting = false; if (this.measureState) this.measureHover(); });
    });
    dom.addEventListener('pointerleave', () => { if (this.measureState) { this.hoverPoint = null; if (this.measure) this.measure.leave(); this.paintOverlay(); } });
  }

  startMeasure() {
    this.stopMeasure(); // another tool of clicks
    this.stopFaceSnap();
    this.measureState = {};
    this.setGizmoTarget(null);
    this.renderer.domElement.style.cursor = 'crosshair';
    this.render();
  }

  stopMeasure() {
    if (!this.measureState) return;
    this.measureState = null;
    this.hoverPoint = null;
    if (this.measure) this.measure.stop();
    this.renderer.domElement.style.cursor = '';
    this.readout.style.display = 'none';
    this.render();
  }

  /** World → canvas pixels, for many points: (p) => [x, y, w], w ≤ 0 behind the eye. */
  projector() {
    this.camera.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).elements;
    const W = this.el.clientWidth / 2, H = this.el.clientHeight / 2;
    return (p) => {
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
      return w > 1e-6 ? [(x / w + 1) * W, (1 - y / w) * H, w] : [0, 0, w];
    };
  }

  paintOverlay() {
    const c = this.overlay;
    if (!c) return;
    const k = window.devicePixelRatio || 1, w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    const px = this.projector();
    if (this.measure) this.measure.paint(g, px);
    if (this.hoverPoint) crossMark(g, px(this.hoverPoint.point), this.hoverPoint.corner ? '#39ff14' : '#ffc04d');
  }

  /** The pointer in canvas pixels. */
  pointerPx() {
    return [(this.pointerNdc.x + 1) / 2 * this.el.clientWidth, (1 - this.pointerNdc.y) / 2 * this.el.clientHeight];
  }

  /**
   * The solids as drawn (a cut object is its result) hit at canvas pixels x, y, nearest
   * first: [{ part: { mesh, world }, tri, point, t }]. Not the ghosts, nor what the
   * section view cuts away. `template`: only the template with this id.
   */
  solidsAt(x, y, template = null) {
    const ndc = new THREE.Vector2((x / this.el.clientWidth) * 2 - 1, 1 - (y / this.el.clientHeight) * 2);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = [];
    this.models.updateMatrixWorld(true);
    this.models.traverse((o) => {
      const part = o.isMesh && o.parent.userData.part;
      if (!part || (template != null ? part.template !== template : !isSolid(o) && part.template == null)) return;
      THREE.Mesh.prototype.raycast.call(o, this.raycaster, hits); // a result has no raycast of its own
    });
    return hits.filter((q) => !this.section || this.section.plane.distanceToPoint(q.point) >= -1e-6)
      .sort((a, b) => a.distance - b.distance)
      .map((q) => ({ part: q.object.parent.userData.part, tri: q.faceIndex, point: q.point.toArray(), t: q.distance }));
  }

  /** Can this world point be seen? (nothing solid in front of it, and not cut away) */
  isSeen(p, px = this.projector()) {
    if (this.section && this.section.plane.distanceToPoint(new THREE.Vector3(...p)) < -1e-6) return false;
    const [x, y, w] = px(p);
    if (w <= 0) return false;
    const hit = this.solidsAt(x, y)[0];
    if (!hit) return true;
    const ray = this.raycaster.ray, t = new THREE.Vector3(...p).sub(ray.origin).dot(ray.direction);
    return hit.t > t - Math.max(1e-3, this.pixelSize(p) * 3);
  }

  /** How visible the templates are: 0 – 0.9. */
  setTemplateOpacity(v) {
    STYLE.template.opacity = v;
    this.models.traverse((o) => { if (o.userData.ghost === 'template') o.material.opacity = v; });
    this.render();
  }

  /** What differs from the template: { missing, extra: triangles as a flat list }, or null. */
  setMarks(marks) {
    if (this.marks) { this.scene.remove(this.marks); this.marks.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); this.marks = null; }
    if (marks) {
      this.marks = new THREE.Group();
      for (const [list, color] of [[marks.missing, 0x2f7dff], [marks.extra, 0xff3fc8]]) {
        if (!list.length) continue;
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
        const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, clippingPlanes: this.clipPlanes() }));
        mesh.renderOrder = 3;
        mesh.userData.extra = list === marks.extra;
        this.marks.add(mesh);
      }
      this.scene.add(this.marks);
    }
    this.render();
  }

  /** The place too much (pink) under a point of the screen: { point, n: outward, t } or null. */
  extraAt(x, y) {
    const mesh = this.marks?.children.find((o) => o.userData.extra);
    if (!mesh) return null;
    this.raycaster.setFromCamera(new THREE.Vector2((x / this.el.clientWidth) * 2 - 1, 1 - (y / this.el.clientHeight) * 2), this.camera);
    const hit = this.raycaster.intersectObject(mesh, false).find((q) => !this.section || this.section.plane.distanceToPoint(q.point) >= -1e-6);
    return hit ? { point: hit.point.toArray(), n: hit.face.normal.toArray(), t: hit.distance } : null;
  }

  /** The size of a screen pixel at a world point, in mm. */
  pixelSize(p) {
    if (this.isOrtho) return (this.ortho.top - this.ortho.bottom) / this.ortho.zoom / this.el.clientHeight;
    return 2 * this.camera.position.distanceTo(new THREE.Vector3(...p)) * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)) / this.el.clientHeight;
  }

  /** The point under the pointer: { point:[x,y,z], corner: bool } or null. */
  measurePoint() {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const meshes = [];
    this.models.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    const holder = hit.object.parent;
    const mesh = holder.userData.mesh, m = holder.userData.world;
    const px = this.projector(), ptr = this.pointerPx();
    let best = null, bestD = 12;
    const P = mesh.positions;
    for (let i = 0; i < P.length; i += 3) {
      const w = G.applyPoint(m, [P[i], P[i + 1], P[i + 2]]);
      const sp = px(w);
      const d = Math.hypot(sp[0] - ptr[0], sp[1] - ptr[1]);
      if (d < bestD) { bestD = d; best = w; }
    }
    return { point: best || hit.point.toArray(), corner: !!best };
  }

  measureHover() {
    if (this.measureState.pick) this.hoverPoint = this.measurePoint();
    else if (this.measure) this.measure.hover();
    this.paintOverlay();
  }

  /** Pick one point (corners snap), then call `done(point)`. */
  startPointPick(prompt, done) {
    this.startMeasure();
    this.measureState.pick = done;
    this.showReadout(prompt);
  }

  measureClick(e) {
    const done = this.measureState.pick;
    if (!done) { if (this.measure) this.measure.click(e); return; }
    if (e.button !== 0) return;
    const q = this.measurePoint();
    if (!q) return;
    this.stopMeasure();
    done(q.point);
  }

  // ---------------------------------------------------------------- face snapping (spec §7.2)
  //
  // Click a face of the selected object, then a face of another object: the first one
  // moves so that the two faces lie on the same plane (orientation is kept).

  setupFaceSnap() {
    this.snapState = null;
    this.faceHighlight = new THREE.Group();
    this.scene.add(this.faceHighlight);
    this.renderer.domElement.addEventListener('pointermove', () => { if (this.snapState) this.faceSnapHover(); });
  }

  /** Start: `ids` = the subtree of the object that will move; mode 'face' or 'axis'. */
  /**
   * Start: `ids` = the subtree of the object that will move; mode 'face' or 'axis'.
   * For axis snap, `box` = { id, min, max } of the selected object: its three centre lines
   * are offered as axes too.
   */
  startFaceSnap(ids, mode = 'face', box = null) {
    this.stopMeasure();
    this.snapState = { ids: new Set(ids), first: null, mode, medians: null };
    this.setGizmoTarget(null);
    this.renderer.domElement.style.cursor = 'crosshair';
    if (mode === 'axis' && box) {
      const point = box.min.map((v, k) => (v + box.max[k]) / 2);
      const size = box.max.map((v, k) => v - box.min[k]);
      this.snapState.medians = [0, 1, 2].map((k) => {
        const dir = [0, 0, 0];
        dir[k] = 1;
        return { id: box.id, median: 'XYZ'[k], axis: { point, dir, half: Math.max(size[k] / 2, 2), own: false } };
      });
      this.drawMedians();
    }
    this.showReadout(mode === 'axis'
      ? 'Axis snap: click one of the dashed centre lines of the selected object, or a round part of it (its own axis), or a face (the axis through that part’s centre) — Esc to cancel'
      : mode === 'flat' ? 'Lay flat: click the face of the selected object that should rest on the bed (Esc to cancel)'
        : 'Face snap: click a face of the selected object (Esc to cancel)');
    this.render();
  }

  /** The centre lines of the selected object, faint, in the axis colours. */
  drawMedians(hot = null) {
    const st = this.snapState;
    for (const o of [...this.faceHighlight.children]) if (o.userData.median) { this.faceHighlight.remove(o); o.geometry?.dispose(); }
    if (!st || !st.medians || st.first) return;
    st.medians.forEach((m, k) => {
      const color = [0xff5555, 0x55dd55, 0x5599ff][k];
      const a = m.axis.point.map((v, j) => v - m.axis.dir[j] * m.axis.half * 1.25);
      const b = m.axis.point.map((v, j) => v + m.axis.dir[j] * m.axis.half * 1.25);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3));
      const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color, dashSize: 1.5, gapSize: 1, depthTest: false, transparent: true, opacity: hot === k ? 1 : 0.55 }));
      line.computeLineDistances();
      line.renderOrder = 12;
      line.userData = { median: true, first: true };
      this.faceHighlight.add(line);
    });
  }

  /** The centre line (0, 1, 2) within 14 px of the pointer, or null. */
  medianUnderPointer() {
    const st = this.snapState;
    if (!st || !st.medians || st.first) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = (p) => { const v = new THREE.Vector3(...p).project(this.camera); return [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]; };
    const q = [(this.pointerNdc.x + 1) / 2 * r.width, (1 - this.pointerNdc.y) / 2 * r.height];
    let best = null, bestD = 14;
    st.medians.forEach((m, k) => {
      const a = px(m.axis.point.map((v, j) => v - m.axis.dir[j] * m.axis.half * 1.25));
      const b = px(m.axis.point.map((v, j) => v + m.axis.dir[j] * m.axis.half * 1.25));
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / len2)) : 0;
      const d = Math.hypot(q[0] - (a[0] + t * dx), q[1] - (a[1] + t * dy));
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  }

  stopFaceSnap() {
    if (!this.snapState) return;
    this.snapState = null;
    this.clearFaces();
    this.renderer.domElement.style.cursor = '';
    this.readout.style.display = 'none';
    this.render();
  }

  /** The planar face under the pointer: { id, face } or null. */
  faceUnderPointer() {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const meshes = [];
    this.models.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const hits = this.raycaster.intersectObjects(meshes, false);
    const st = this.snapState;
    const mine = (h) => st.ids.has(h.object.parent.userData.id) || (h.object.parent.userData.chain || []).some((c) => st.ids.has(c));
    const want = (h) => (st.first ? !mine(h) : mine(h));
    const hit = hits.find(want);
    if (!hit) return null;
    const holder = hit.object.parent;
    const face = G.planarFace(holder.userData.mesh, hit.faceIndex, holder.userData.world);
    const out = { id: holder.userData.id, face };
    if (st.mode === 'axis') out.axis = axisOf(holder, face);
    return out;
  }

  clearFaces(keepFirst = false) {
    for (const o of [...this.faceHighlight.children]) {
      if (keepFirst && o.userData.first) continue;
      this.faceHighlight.remove(o);
      o.geometry.dispose();
      o.material.dispose();
    }
  }

  drawFace(id, face, color, first = false) {
    const holder = this.holders.get(id);
    const mesh = holder.userData.mesh, m = holder.userData.world;
    const pts = [];
    const lift = face.normal.map((v) => v * 0.02);
    for (const t of face.tris) {
      for (let k = 0; k < 3; k++) {
        const i = mesh.indices[t * 3 + k] * 3;
        const p = G.applyPoint(m, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
        pts.push(p[0] + lift[0], p[1] + lift[1], p[2] + lift[2]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false }));
    o.renderOrder = 10;
    o.userData.first = first;
    this.faceHighlight.add(o);
  }

  faceSnapHover() {
    const st = this.snapState;
    this.clearFaces(true);
    const med = st.mode === 'axis' ? this.medianUnderPointer() : null;
    if (st.mode === 'axis' && !st.first) this.drawMedians(med);
    if (med !== null) {
      this.drawAxis(st.medians[med].axis, 0x39ff14);
      this.render();
      return;
    }
    const f = this.faceUnderPointer();
    if (st.mode === 'axis') {
      if (f) {
        const ok = !st.first || G.parallelAxes(st.first.axis.dir, f.axis.dir, this.snapTolerance || 3);
        this.drawAxis(f.axis, ok ? 0x39ff14 : 0xff5050);
      }
      this.render();
      return;
    }
    if (f) {
      let ok = true;
      if (st.first) {
        try { G.faceSnapDelta(st.first.face, f.face, { tolDeg: this.snapTolerance || 3 }); } catch { ok = false; }
      }
      this.drawFace(f.id, f.face, ok ? 0x39ff14 : 0xff5050);
    }
    this.render();
  }

  faceSnapClick() {
    const st = this.snapState;
    const med = st.mode === 'axis' ? this.medianUnderPointer() : null;
    const f = med !== null ? st.medians[med] : this.faceUnderPointer();
    if (!f) return;
    if (st.mode === 'flat') {
      this.stopFaceSnap();
      this.onFaceSnap(f, null, 'flat');
      return;
    }
    if (!st.first && st.mode === 'axis') {
      st.first = f;
      this.clearFaces();
      this.drawAxis(f.axis, 0xffa040, true);
      this.showReadout('Axis snap: now click the object whose axis it should share (green: parallel), or press X, Y or Z for the axis through the origin');
      this.render();
      return;
    }
    if (!st.first) {
      st.first = f;
      this.clearFaces();
      this.drawFace(f.id, f.face, 0xffa040, true);
      this.showReadout('Face snap: now click the face to put it against (green: parallel)');
      this.render();
      return;
    }
    const first = st.first;
    const mode = st.mode;
    this.stopFaceSnap();
    if (mode === 'axis') this.onAxisSnap(first, f);
    else this.onFaceSnap(first, f);
  }

  /** Axis snap onto the X, Y or Z axis through the origin (k = 0, 1, 2). */
  axisSnapToOrigin(k) {
    const st = this.snapState;
    if (!st || st.mode !== 'axis' || !st.first) return false;
    const first = st.first;
    const dir = [0, 0, 0];
    dir[k] = 1;
    this.stopFaceSnap();
    this.onAxisSnap(first, { id: null, origin: 'XYZ'[k], axis: { point: [0, 0, 0], dir, half: first.axis.half } });
    return true;
  }

  /** The printer's build volume: outline on the bed (centred on the origin) and its box. */
  setBed(bed) {
    if (this.bed) { this.scene.remove(this.bed); this.bed.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); }); this.bed = null; }
    if (!bed || !bed.show) { this.render(); return; }
    const [x, y, z] = [bed.x / 2, bed.y / 2, bed.z];
    const round = !!bed.round, rr = (bed.d || 200) / 2;
    const g = new THREE.Group();
    const line = (pts, mat) => {
      const geom = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)));
      const l = new THREE.LineSegments(geom, mat);
      if (mat.isLineDashedMaterial) l.computeLineDistances();
      return l;
    };
    this.bedMat = new THREE.LineBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.9 });
    const top = new THREE.LineDashedMaterial({ color: 0xffb347, dashSize: 6, gapSize: 6, transparent: true, opacity: 0.35 });
    if (round) {
      // a delta printer: a circle on the bed, the same at the top, and four uprights
      const n = 96, circle = (zz) => {
        const pts = [];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI;
          pts.push([rr * Math.cos(a), rr * Math.sin(a), zz], [rr * Math.cos(b), rr * Math.sin(b), zz]);
        }
        return pts;
      };
      g.add(line(circle(0), this.bedMat));
      g.add(line([...circle(z), [rr, 0, 0], [rr, 0, z], [-rr, 0, 0], [-rr, 0, z], [0, rr, 0], [0, rr, z], [0, -rr, 0], [0, -rr, z]], top));
    } else {
      g.add(line([[-x, -y, 0], [x, -y, 0], [x, -y, 0], [x, y, 0], [x, y, 0], [-x, y, 0], [-x, y, 0], [-x, -y, 0]], this.bedMat));
      g.add(line([[-x, -y, 0], [-x, -y, z], [x, -y, 0], [x, -y, z], [x, y, 0], [x, y, z], [-x, y, 0], [-x, y, z],
        [-x, -y, z], [x, -y, z], [x, -y, z], [x, y, z], [x, y, z], [-x, y, z], [-x, y, z], [-x, -y, z]], top));
    }
    g.userData.size = [bed.x, bed.y, bed.z];
    g.userData.radius = round ? rr : null;
    this.bed = g;
    this.scene.add(g);
    this.checkBed();
    this.render();
  }

  /** Red bed outline when the model does not fit. */
  checkBed() {
    if (!this.bed) return;
    const [sx, sy, sz] = this.bed.userData.size;
    const b = this.bounds(true);
    const r = this.bed.userData.radius;
    if (r != null) {
      // round bed: every point within the radius (the bounding box would be too strict)
      let far = 0;
      const v = new THREE.Vector3();
      if (!b.isEmpty() && (Math.max(b.max.x, -b.min.x) ** 2 + Math.max(b.max.y, -b.min.y) ** 2 > r * r)) {
        this.models.traverse((o) => {
          if (!o.isMesh || !isSolid(o) || far > r * r) return;
          const P = o.geometry.attributes.position;
          for (let i = 0; i < P.count; i++) {
            v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
            far = Math.max(far, v.x * v.x + v.y * v.y);
          }
        });
      }
      const fits = b.isEmpty() || (far <= r * r + BED_EPS && b.min.z >= -BED_EPS && b.max.z <= sz + BED_EPS);
      this.bedMat.color.set(fits ? 0xffb347 : 0xff4040);
      this.bedFits = fits;
      return;
    }
    const fits = b.isEmpty() || (b.min.x >= -sx / 2 - BED_EPS && b.max.x <= sx / 2 + BED_EPS && b.min.y >= -sy / 2 - BED_EPS && b.max.y <= sy / 2 + BED_EPS && b.min.z >= -BED_EPS && b.max.z <= sz + BED_EPS);
    this.bedMat.color.set(fits ? 0xffb347 : 0xff4040);
    this.bedFits = fits;
  }

  /** An axis as a line through the part, a little longer than it. */
  drawAxis(axis, color, first = false) {
    const a = axis.point.map((v, k) => v - axis.dir[k] * axis.half * 1.3);
    const b = axis.point.map((v, k) => v + axis.dir[k] * axis.half * 1.3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3));
    const o = new THREE.Line(g, new THREE.LineDashedMaterial({ color, dashSize: 2, gapSize: 1, depthTest: false }));
    o.computeLineDistances();
    o.renderOrder = 11;
    o.userData.first = first;
    this.faceHighlight.add(o);
    // and a small ring around it, to make it easy to see
    const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.max(axis.half * 0.15, 0.8), Math.max(axis.half * 0.012, 0.08), 8, 40),
      new THREE.MeshBasicMaterial({ color, depthTest: false }));
    ring.position.set(...axis.point);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...axis.dir));
    ring.renderOrder = 11;
    ring.userData.first = first;
    this.faceHighlight.add(ring);
  }

  showReadout(text) {
    this.readout.textContent = text;
    this.readout.style.display = 'block';
  }

  /** Camera for an OpenSCAD render: eye, center, and the image size. */
  cameraForOpenscad() {
    const c = this.controls.target, p = this.camera.position.clone();
    if (this.isOrtho) {
      // OpenSCAD scales orthographic views by the eye distance
      p.sub(c).multiplyScalar(1 / (this.ortho.zoom || 1)).add(c);
    }
    return {
      eye: [p.x, p.y, p.z], center: [c.x, c.y, c.z], ortho: this.isOrtho,
      // the viewport is hidden while another tab is shown: use its last size
      width: this.el.clientWidth > 10 ? this.el.clientWidth : (this.lastSize || [1400, 900])[0],
      height: this.el.clientHeight > 10 ? this.el.clientHeight : (this.lastSize || [1400, 900])[1],
    };
  }
}

/** The text written on the top of a text object's box (the viewport has no fonts). */
function textLabel(info) {
  const b = G.meshBounds(info.mesh);
  const w = b.max[0] - b.min[0], hgt = b.max[1] - b.min[1];
  const c = document.createElement('canvas');
  c.width = Math.min(2048, Math.max(64, Math.round(256 * (w / hgt))));
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e8eef0';
  g.font = '200px "Liberation Sans", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(info.node.text, c.width / 2, c.height / 2 + 10, c.width * 0.98);
  const tex = new THREE.CanvasTexture(c);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color: 0x30383c }));
  plane.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.max[2] + 0.02);
  plane.raycast = () => {}; // not pickable: clicks and face snapping go to the box
  return plane;
}

/**
 * Calmer gizmo colours: muted axis colours, a bit transparent, a soft highlight; the
 * ring pickers are made thicker so that the rings are easier to grab.
 */
function toneGizmo(tc) {
  const g = tc._gizmo;
  const map = { ff0000: 0xc86a6a, '00ff00': 0x6fbf6a, '0000ff': 0x6f8fd6, ffff00: 0xd6cc72 };
  const seen = new Set();
  g.traverse((o) => {
    const m = o.material;
    if (!m || seen.has(m) || !m.color) return;
    seen.add(m);
    const hex = m.color.getHexString();
    if (map[hex] !== undefined) m.color.setHex(map[hex]);
    if (m.opacity === 1) m.opacity = 0.8;
    else if (m.opacity === 0.5) m.opacity = 0.3;
  });
  g.materialLib.active.color.setHex(0xe8e48a);
  // same orientations as TransformControls' own pickers (they are baked into the geometry)
  const turn = { X: [0, -Math.PI / 2, -Math.PI / 2], Y: [Math.PI / 2, 0, 0], Z: [0, 0, -Math.PI / 2] };
  for (const c of g.picker.rotate.children) {
    if (turn[c.name]) {
      const geo = new THREE.TorusGeometry(0.5, 0.17, 4, 32);
      geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn[c.name])));
      c.geometry.dispose();
      c.geometry = geo;
    }
  }
}

// the lines of the grid, in mm: far apart (for a view from afar), main, half or quarter, finest
const GRIDS = { cm: [100, 10, 5, 1], in: [304.8, 25.4, 25.4 / 4, 25.4 / 16] };

/**
 * The grid (v005.1), drawn by a shader: each line is one pixel wide at any distance, and each
 * set of lines fades out where they would be too close together on the screen.
 */
function makeGrid() {
  const material = new THREE.ShaderMaterial({
    uniforms: { steps: { value: new THREE.Vector4(...GRIDS.cm) }, dpr: { value: window.devicePixelRatio || 1 } },
    vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 p; uniform vec4 steps; uniform float dpr;
      // how much of this pixel lines every s mm cover; they fade between a and b pixels apart
      float lines(float s, float a, float b) {
        vec2 c = p / s, w = max(fwidth(c), 1e-9), d = abs(fract(c - 0.5) - 0.5) / w;
        vec2 l = (1.0 - min(d, 1.0)) * smoothstep(a, b, 1.0 / (w * dpr));
        return max(l.x, l.y);
      }
      void main() {
        float v = max(max(lines(steps.x, 3.0, 8.0) * 0.62, lines(steps.y, 5.0, 14.0) * 0.5), max(lines(steps.z, 7.0, 18.0) * 0.24, lines(steps.w, 7.0, 16.0) * 0.13));
        v *= 1.0 - smoothstep(300.0, 500.0, length(p));
        if (v < 0.004) discard;
        gl_FragColor = vec4(0.52, 0.74, 0.58, v);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), material);
  g.renderOrder = -1;
  return g;
}

function makeAxes(len) {
  const g = new THREE.Group();
  const mk = (to, color) => {
    const geom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(...to)]);
    g.add(new THREE.Line(geom, new THREE.LineBasicMaterial({ color, depthTest: false })));
  };
  mk([len, 0, 0], 0xff5050);
  mk([0, len, 0], 0x50e050);
  mk([0, 0, len], 0x5a8cff);
  g.renderOrder = 5;
  return g;
}

/**
 * The axis of a clicked part: round primitives (cylinder, regular prism, torus, revolved
 * profile, library shapes like a cylinder) have their own Z axis; for anything else it is
 * the line through the centre of the part's box, across the clicked face.
 * Returns { point, dir, half, own }.
 */
function axisOf(holder, face) {
  const n = holder.userData.node, m = holder.userData.world, mesh = holder.userData.mesh;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const p = G.applyPoint(m, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  const centre = lo.map((v, k) => (v + hi[k]) / 2);
  const half = Math.max(...hi.map((v, k) => v - lo[k])) / 2 || 5;
  const round = ['cylinder', 'torus', 'revolve'].includes(n.type) || (n.type === 'libcall' && n.like && n.like.type === 'cylinder');
  const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  if (round) {
    const dir = unit(G.applyDir(m, [0, 0, 1]));
    const o = G.applyPoint(m, [0, 0, 0]);
    // the point of the axis nearest the box centre
    const t = centre.reduce((s, v, k) => s + (v - o[k]) * dir[k], 0);
    return { point: o.map((v, k) => v + dir[k] * t), dir, half, own: true };
  }
  return { point: centre, dir: unit(face.normal), half, own: false };
}
