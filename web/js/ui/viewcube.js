// Navigation cube in the corner of the viewport: it turns with the camera; click a
// face, an edge or a corner to look from there, or drag it to orbit.

import * as THREE from 'three';

const LABELS = ['RIGHT', 'LEFT', 'TOP', 'BOTTOM', 'FRONT', 'BACK']; // BoxGeometry order after the X turn below
const FACE = 0xffffff, HOVER = 0x39ff14, IN = 0.55, BG = '#2a342e', TEXT = '#e4eee6', EDGE = 0x6fae5f;

/** Which part of the cube a point is on: every coordinate near ±1 counts. */
const partOf = (p) => [p.x, p.y, p.z].map((v) => (Math.abs(v) > IN ? Math.sign(v) : 0));
/** [0, -1, 1] → front, top */
const nameOf = (d) => [d[1] && (d[1] < 0 ? 'front' : 'back'), d[0] && (d[0] < 0 ? 'left' : 'right'), d[2] && (d[2] < 0 ? 'bottom' : 'top')].filter(Boolean).join(', ');

function labelTexture(text) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = BG;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = TEXT;
  g.font = `bold ${text.length > 5 ? 46 : 54}px "Segoe UI", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 132);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class ViewCube {
  /**
   * @param host     element to put the cube in (positioned)
   * @param viewport the Viewport: camera, controls, setViewDir(), render()
   */
  constructor(host, viewport) {
    this.vp = viewport;
    this.size = 130;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewcube';
    host.appendChild(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setSize(this.size, this.size, false);
    this.canvas.style.width = this.canvas.style.height = `${this.size}px`;

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1.75, 1.75, 1.75, -1.75, 0.1, 20);

    // BoxGeometry is Y-up; turned by +90° about X its +Y face becomes the top (+Z)
    // and its side labels stand upright along Z.
    this.materials = LABELS.map((l) => new THREE.MeshBasicMaterial({ map: labelTexture(l), color: FACE }));
    const box = new THREE.BoxGeometry(2, 2, 2);
    this.cube = new THREE.Mesh(box, this.materials);
    this.cube.rotation.x = Math.PI / 2;
    this.scene.add(this.cube);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: EDGE }));
    edges.rotation.x = Math.PI / 2;
    this.scene.add(edges);
    // small axis tripod at the corner (-1, -1, -1)
    const axis = (to, color) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, -1, -1), new THREE.Vector3(...to)]);
      this.scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
    };
    axis([0.6, -1, -1], 0xff6060);
    axis([-1, 0.6, -1], 0x50e050);
    axis([-1, -1, 0.6], 0x6a9cff);

    // the part under the pointer: the middle of a face, an edge or a corner
    this.lit = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: HOVER, transparent: true, opacity: 0.55, depthWrite: false }));
    this.lit.visible = false;
    this.scene.add(this.lit);

    this.raycaster = new THREE.Raycaster();
    this.hover = '';
    let down = null;
    const ndc = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const hit = (e) => {
      this.raycaster.setFromCamera(ndc(e), this.camera);
      return this.raycaster.intersectObject(this.cube, false)[0] || null;
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!down.moved && Math.hypot(dx, dy) < 3) return;
        down.moved = true;
        this.orbit(dx, dy);
        down.x = e.clientX; down.y = e.clientY;
        return;
      }
      this.mouse = ndc(e);
      this.render();
    });
    this.look = () => {
      let dir = null;
      if (this.mouse && !down) { this.raycaster.setFromCamera(this.mouse, this.camera); const h = this.raycaster.intersectObject(this.cube, false)[0]; if (h) dir = partOf(h.point); }
      this.setHover(dir);
      const title = !dir ? '' : this.turns(dir) ? 'Turn this view a quarter clockwise. Drag: turn the view freely.' : `Look from the ${nameOf(dir)}. Drag: turn the view freely.`;
      if (title !== this.title) this.canvas.title = this.title = title;
      this.canvas.style.cursor = dir ? 'pointer' : 'default';
    };
    this.canvas.addEventListener('pointerup', (e) => {
      const d = down;
      down = null;
      if (!d || d.moved) return;
      const h = hit(e);
      if (!h) return;
      const dir = partOf(h.point);
      if (this.turns(dir)) this.vp.quarterTurn(); else this.vp.setViewDir(dir);
    });
    this.canvas.addEventListener('pointerleave', () => { this.mouse = null; if (!down) this.render(); });
  }

  /** The middle of TOP or BOTTOM while looking straight at it: a click turns the view. */
  turns(dir) { return !dir[0] && !dir[1] && dir[2] === this.vp.straight; }

  setHover(dir) {
    const key = dir ? dir.join() : '';
    if (key === this.hover) return;
    this.hover = key;
    this.lit.visible = !!dir;
    if (dir) {
      // from IN to the surface along the sides it touches, the middle along the others
      const lo = dir.map((v) => (v > 0 ? IN : v < 0 ? -1.02 : -IN)), hi = dir.map((v) => (v > 0 ? 1.02 : v < 0 ? -IN : IN));
      this.lit.position.set(...lo.map((v, k) => (v + hi[k]) / 2));
      this.lit.scale.set(...lo.map((v, k) => hi[k] - v));
    }
  }

  /** Turn the main camera around its target, like dragging in the viewport. */
  orbit(dx, dy) {
    const vp = this.vp, target = vp.controls.target;
    const off = vp.camera.position.clone().sub(target);
    const sph = new THREE.Spherical();
    // Z-up spherical coordinates
    sph.setFromCartesianCoords(off.x, off.z, -off.y);
    sph.theta -= dx * 0.012;
    sph.phi = Math.min(Math.PI - 0.001, Math.max(0.001, sph.phi - dy * 0.012)); // drag down: see more of the top
    const v = new THREE.Vector3().setFromSpherical(sph);
    vp.camera.position.copy(target).add(new THREE.Vector3(v.x, -v.z, v.y));
    vp.camera.lookAt(target);
    vp.controls.update();
    vp.render();
  }

  render() {
    const c = this.vp.camera, t = this.vp.controls.target;
    const dir = c.position.clone().sub(t).normalize();
    this.camera.position.copy(dir).multiplyScalar(8);
    this.camera.quaternion.copy(c.quaternion);
    this.camera.updateMatrixWorld();
    this.look(); // what is under the pointer now, also when the cube turned below it
    this.renderer.render(this.scene, this.camera);
  }
}
