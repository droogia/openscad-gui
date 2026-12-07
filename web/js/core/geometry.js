// Geometry helpers shared by the viewport and the tests.
//
// Matrices are 16-element arrays in column-major order (the layout of three.js
// Matrix4.elements), so the viewport can copy them without conversion.
// Meshes are { positions: [x,y,z, ...], indices: [a,b,c, ...] } with counter-clockwise
// triangles seen from outside, built with OpenSCAD's own tessellation rules.

const DEG = Math.PI / 180;

export const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function multiply(a, b) {
  const r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
      r[c * 4 + row] = s;
    }
  }
  return r;
}

export function translation([x, y, z]) {
  const m = identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

/**
 * OpenSCAD rotate([x, y, z]): rotate about X, then Y, then Z (matrix Rz · Ry · Rx).
 * In three.js terms this is Euler order 'ZYX'.
 */
export function rotationXYZ([x, y, z]) {
  const rx = axisRotation(0, x), ry = axisRotation(1, y), rz = axisRotation(2, z);
  return multiply(rz, multiply(ry, rx));
}

function axisRotation(axis, deg) {
  const m = identity();
  const { c, s } = cosSin(deg);
  const [i, j] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1];
  m[i * 4 + i] = c; m[j * 4 + i] = -s;
  m[i * 4 + j] = s; m[j * 4 + j] = c;
  return m;
}

/** cos/sin of an angle in degrees, exact for multiples of 90 (as OpenSCAD does). */
export function cosSin(deg) {
  const a = ((deg % 360) + 360) % 360;
  if (a === 0) return { c: 1, s: 0 };
  if (a === 90) return { c: 0, s: 1 };
  if (a === 180) return { c: -1, s: 0 };
  if (a === 270) return { c: 0, s: -1 };
  return { c: Math.cos(deg * DEG), s: Math.sin(deg * DEG) };
}

/** Inverse of a rotation + translation matrix (no scaling). */
export function invertRigid(m) {
  const r = identity();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[j * 4 + i] = m[i * 4 + j];
  const t = [m[12], m[13], m[14]];
  for (let i = 0; i < 3; i++) r[12 + i] = -(r[i] * t[0] + r[4 + i] * t[1] + r[8 + i] * t[2]);
  return r;
}

/** Direction (no translation) through the 3×3 part of a matrix. */
export function applyDir(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
}

/** Local matrix of a node: translate(T) · rotate(R). */
export const nodeMatrix = (t, r) => multiply(translation(t), rotationXYZ(r));

export function applyPoint(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/** Rotation (degrees, OpenSCAD order) from the 3×3 part of a matrix. */
export function eulerFromMatrix(m) {
  // R = Rz·Ry·Rx: m20 = -sin(y)
  const r20 = m[2], r21 = m[6], r22 = m[10], r10 = m[1], r00 = m[0], r01 = m[4], r11 = m[5];
  const y = Math.asin(Math.max(-1, Math.min(1, -r20)));
  let x, z;
  if (Math.abs(r20) < 0.9999999) {
    x = Math.atan2(r21, r22);
    z = Math.atan2(r10, r00);
  } else {
    x = 0;
    z = Math.atan2(-r01, r11);
  }
  return [x / DEG, y / DEG, z / DEG];
}

// ---------------------------------------------------------------- tessellation

export const GRID_FINE = 0.00000095367431640625;

/** OpenSCAD's get_fragments_from_r(). */
export function fragments(r, fn = 0, fs = 2, fa = 12) {
  if (r < GRID_FINE) return 3;
  if (fn > 0) return Math.max(Math.floor(fn), 3);
  return Math.ceil(Math.max(Math.min(360 / fa, (r * 2 * Math.PI) / fs), 5));
}

function circle(r, n, z) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const { c, s } = cosSin((360 * i) / n);
    pts.push([r * c, r * s, z]);
  }
  return pts;
}

function meshBuilder() {
  const positions = [], indices = [];
  const add = (p) => { positions.push(p[0], p[1], p[2]); return positions.length / 3 - 1; };
  const tri = (a, b, c) => indices.push(a, b, c);
  // fan of a convex polygon given as vertex indices in counter-clockwise order
  const fan = (ids) => { for (let i = 1; i + 1 < ids.length; i++) tri(ids[0], ids[i], ids[i + 1]); };
  return { positions, indices, add, tri, fan };
}

export function cubeMesh([sx, sy, sz], center) {
  const o = center ? [-sx / 2, -sy / 2, -sz / 2] : [0, 0, 0];
  const [x0, y0, z0] = o, x1 = x0 + sx, y1 = y0 + sy, z1 = z0 + sz;
  const b = meshBuilder();
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ].map(b.add);
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  for (const q of quads) b.fan(q.map((i) => v[i]));
  return { positions: b.positions, indices: b.indices };
}

export function cylinderMesh(h, r1, r2, center, fn = 0) {
  const n = fragments(Math.max(r1, r2), fn);
  const z0 = center ? -h / 2 : 0, z1 = z0 + h;
  const b = meshBuilder();
  const bottom = r1 > 0 ? circle(r1, n, z0).map(b.add) : null;
  const top = r2 > 0 ? circle(r2, n, z1).map(b.add) : null;
  const apexB = bottom ? null : b.add([0, 0, z0]);
  const apexT = top ? null : b.add([0, 0, z1]);
  if (bottom) b.fan([...bottom].reverse());
  if (top) b.fan(top);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (bottom && top) { b.tri(bottom[i], bottom[j], top[j]); b.tri(bottom[i], top[j], top[i]); }
    else if (bottom) b.tri(bottom[i], bottom[j], apexT);
    else if (top) b.tri(apexB, top[j], top[i]);
  }
  return { positions: b.positions, indices: b.indices };
}

export function sphereMesh(r, fn = 0) {
  const n = fragments(r, fn);
  const rings = Math.floor((n + 1) / 2);
  const b = meshBuilder();
  const ringIds = [];
  for (let i = 0; i < rings; i++) {
    const phi = (180 * (i + 0.5)) / rings;
    const { c, s } = cosSin(phi);
    ringIds.push(circle(r * s, n, r * c).map(b.add));
  }
  b.fan(ringIds[0]); // top cap (ring 0 is the highest)
  b.fan([...ringIds[rings - 1]].reverse());
  for (let k = 0; k + 1 < rings; k++) {
    const up = ringIds[k], lo = ringIds[k + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      b.tri(lo[i], lo[j], up[j]);
      b.tri(lo[i], up[j], up[i]);
    }
  }
  return { positions: b.positions, indices: b.indices };
}

/** Axis-aligned bounding box of a mesh after a matrix: { min:[x,y,z], max:[x,y,z] }. */
export function meshBounds(mesh, m = identity(), into = null) {
  const box = into || { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const q = applyPoint(m, [p[i], p[i + 1], p[i + 2]]);
    for (let k = 0; k < 3; k++) {
      if (q[k] < box.min[k]) box.min[k] = q[k];
      if (q[k] > box.max[k]) box.max[k] = q[k];
    }
  }
  return box;
}

export const emptyBounds = (b) => !b || b.min[0] > b.max[0];

// ---------------------------------------------------------------- face snapping (spec §7.2)

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/**
 * The planar face of a mesh that contains triangle `tri`, in world space (after
 * matrix `m`): every triangle of the mesh on the same plane.
 * Returns { normal, point, centroid, area, tris }.
 */
export function planarFace(mesh, tri, m = identity()) {
  const P = mesh.positions, I = mesh.indices;
  const corner = (t, k) => applyPoint(m, [P[I[t * 3 + k] * 3], P[I[t * 3 + k] * 3 + 1], P[I[t * 3 + k] * 3 + 2]]);
  const triangle = (t) => [corner(t, 0), corner(t, 1), corner(t, 2)];
  const [a, b, c] = triangle(tri);
  const nRaw = cross(sub(b, a), sub(c, a));
  const normal = scale(nRaw, 1 / len(nRaw));
  const d = dot(normal, a);
  let size = 0;
  for (let i = 0; i < P.length; i++) size = Math.max(size, Math.abs(P[i]));
  const eps = 1e-6 * Math.max(1, size);
  const tris = [];
  let area = 0, cen = [0, 0, 0];
  for (let t = 0; t < I.length / 3; t++) {
    const [p, q, r] = triangle(t);
    const n = cross(sub(q, p), sub(r, p));
    const ln = len(n);
    if (ln < 1e-12) continue;
    if (dot(n, normal) / ln < 1 - 1e-6) continue;
    if (Math.abs(dot(normal, p) - d) > eps) continue;
    tris.push(t);
    const ar = ln / 2;
    area += ar;
    cen = add(cen, scale(add(add(p, q), r), ar / 3));
  }
  return { normal, point: a, centroid: scale(cen, 1 / area), area, tris };
}

/**
 * World translation that makes face A (of the object to move) coincide with the plane
 * of face B: facing each other (normals opposite: A rests against B) or flush (same
 * direction). With `center`, A's face centre also moves onto B's. Orientation is kept,
 * so the faces must be parallel within `tolDeg` degrees.
 * Returns { delta, contact: true|false } or throws.
 */
export function faceSnapDelta(A, B, { center = false, tolDeg = 3 } = {}) {
  const c = dot(A.normal, B.normal);
  const angle = (Math.acos(Math.min(1, Math.abs(c))) * 180) / Math.PI;
  if (angle > tolDeg) throw new Error(`the faces are not parallel (${angle.toFixed(1)}° apart); rotate the object first`);
  const v = sub(B.centroid, A.centroid);
  const along = dot(v, B.normal);
  let delta = scale(B.normal, along);
  if (center) delta = add(delta, sub(v, scale(B.normal, along)));
  return { delta: delta.map((x) => (Math.abs(x) < 1e-9 ? 0 : x)), contact: c < 0 };
}
