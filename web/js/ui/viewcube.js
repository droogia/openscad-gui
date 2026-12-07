// Navigation cube in the corner of the viewport: it turns with the camera; click a
// face, an edge or a corner to look from there, or drag it to orbit.

import * as THREE from 'three';

const LABELS = ['RIGHT', 'LEFT', 'TOP', 'BOTTOM', 'FRONT', 'BACK']; // BoxGeometry order after the X turn below
const FACE = 0xffffff, FACE_HOVER = 0x8cff70, BG = '#2a342e', TEXT = '#e4eee6', EDGE = 0x6fae5f;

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

    this.raycaster = new THREE.Raycaster();
    this.hover = -1;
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
      const h = hit(e);
      this.setHover(h ? h.face.materialIndex : -1);
      this.canvas.title = h ? 'Click: look from here (faces, edges and corners). Drag: turn the view.' : '';
    });
    this.canvas.addEventListener('pointerup', (e) => {
      const d = down;
      down = null;
      if (!d || d.moved) return;
      const h = hit(e);
      if (!h) return;
      // the hit point tells face, edge or corner: every coordinate near ±1 counts
      const p = h.point;
      const dir = [p.x, p.y, p.z].map((v) => (Math.abs(v) > 0.55 ? Math.sign(v) : 0));
      this.vp.setViewDir(dir);
    });
    this.canvas.addEventListener('pointerleave', () => { if (!down) this.setHover(-1); });
  }

  setHover(i) {
    if (i === this.hover) return;
    this.hover = i;
    this.materials.forEach((m, k) => m.color.setHex(k === i ? FACE_HOVER : FACE));
    this.render();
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
    this.renderer.render(this.scene, this.camera);
  }
}
