// Interaction preview (spec §9.1, §17.3). Geometry and matrices come from
// core/geometry.js, the same code the tests compare with OpenSCAD.

import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/controls/OrbitControls.js';

const STYLE = {
  solid: { color: 0xb7c3c8, opacity: 1, edge: 0x27302c },
  subtract: { color: 0xff4040, opacity: 0.28, edge: 0xff6060 },
  intersect: { color: 0x3ec8ff, opacity: 0.35, edge: 0x5fd4ff },
};
const SELECTED_EDGE = 0x39ff14;

const VIEWS = {
  iso: [1, -1, 0.8],
  top: [0, -0.0001, 1],
  bottom: [0, -0.0001, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
};

export class Viewport {
  constructor(el, { onPick }) {
    this.el = el;
    this.onPick = onPick;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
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
    dom.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    dom.addEventListener('pointerup', (e) => {
      if (!down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved < 4) this.pick(e);
    });

    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.setView('iso', 260);
  }

  resize() {
    const w = Math.max(this.el.clientWidth, 1), h = Math.max(this.el.clientHeight, 1);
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

  render() { this.renderer.render(this.scene, this.camera); }

  /** Rebuild the displayed objects from an evaluated scene. */
  update(evaluated, selection) {
    for (const o of [...this.models.children]) {
      this.models.remove(o);
      o.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
    }
    const selected = new Set();
    // a selected container highlights everything inside it
    for (const [id, info] of evaluated.nodes) {
      if (selection.includes(id)) {
        const stack = [info.node];
        while (stack.length) { const n = stack.pop(); selected.add(n.id); if (n.children) stack.push(...n.children); }
      }
    }
    for (const [id, info] of evaluated.nodes) {
      if (!info.mesh || !info.visible) continue;
      const style = STYLE[info.role] || STYLE.solid;
      const sel = selected.has(id);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(info.mesh.positions, 3));
      geom.setIndex(info.mesh.indices);
      const flat = geom.toNonIndexed();
      flat.computeVertexNormals();
      geom.dispose();
      const transparent = style.opacity < 1;
      const mat = new THREE.MeshStandardMaterial({
        color: style.color, roughness: 0.75, metalness: 0.05, flatShading: true,
        transparent, opacity: style.opacity, depthWrite: !transparent, side: THREE.DoubleSide,
        emissive: sel ? 0x0d3a08 : 0x000000,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(flat, mat);
      mesh.userData.id = id;
      mesh.renderOrder = transparent ? 2 : 0;
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(flat, 25),
        new THREE.LineBasicMaterial({ color: sel ? SELECTED_EDGE : style.edge, transparent: transparent && !sel, opacity: sel ? 1 : 0.8 }),
      );
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.matrix.fromArray(info.world);
      holder.add(mesh, edges);
      this.models.add(holder);
    }
    this.render();
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes = [];
    this.models.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const hits = this.raycaster.intersectObjects(meshes, false);
    // prefer solid objects over translucent ghosts in front of them
    const hit = hits.find((h) => !h.object.material.transparent) || hits[0];
    this.onPick(hit ? hit.object.userData.id : null, e.ctrlKey || e.shiftKey || e.metaKey);
  }

  bounds() {
    const box = new THREE.Box3();
    this.models.updateMatrixWorld(true);
    this.models.traverse((o) => { if (o.isMesh) box.expandByObject(o); });
    return box;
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
    this.controls.update();
    this.render();
    return to === this.ortho ? 'ortho' : 'persp';
  }

  get isOrtho() { return this.camera === this.ortho; }

  setGrid(on) { this.grid.visible = on; this.render(); }

  /** Camera for an OpenSCAD render: eye, center, and the image size. */
  cameraForOpenscad() {
    const c = this.controls.target, p = this.camera.position.clone();
    if (this.isOrtho) {
      // OpenSCAD scales orthographic views by the eye distance
      p.sub(c).multiplyScalar(1 / (this.ortho.zoom || 1)).add(c);
    }
    return {
      eye: [p.x, p.y, p.z], center: [c.x, c.y, c.z], ortho: this.isOrtho,
      width: this.el.clientWidth, height: this.el.clientHeight,
    };
  }
}

function makeGrid() {
  const g = new THREE.Group();
  const minor = new THREE.GridHelper(400, 80, 0x26302a, 0x1f2722);
  const major = new THREE.GridHelper(400, 8, 0x3a4a3e, 0x34433a);
  for (const x of [minor, major]) { x.rotation.x = Math.PI / 2; x.material.depthWrite = false; g.add(x); }
  major.position.z = 0.001;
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
