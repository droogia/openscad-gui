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
  const flip = det3(m) < 0 ? -1 : 1; // a mirror reverses the winding
  const nRaw = cross(sub(b, a), sub(c, a));
  const normal = scale(nRaw, flip / len(nRaw));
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
    if (flip * dot(n, normal) / ln < 1 - 1e-6) continue;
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

// ---------------------------------------------------------------- 2D shapes, extrusions, STL

/** Signed area of a 2D polygon (positive: counter-clockwise). */
export function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** Ear-clipping triangulation of a simple polygon: triangles as index triples (CCW). */
export function triangulate(pts) {
  const n = pts.length;
  if (n < 3) return [];
  let idx = [...Array(n).keys()];
  if (polygonArea(pts) < 0) idx.reverse();
  const out = [];
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const inside = (p, a, b, c) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      if (cross(a, b, c) <= 1e-12) continue; // reflex or flat corner
      let ear = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        if (inside(pts[j], a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push([ia, ib, ic]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break; // not a simple polygon: give up on the rest
  }
  if (idx.length === 3) out.push(idx);
  return out;
}

/** linear_extrude(height, center) polygon(pts). */
/**
 * linear_extrude of one polygon. opt (v004.0): { twist (degrees, clockwise seen from
 * above, as OpenSCAD), scale: [x, y] of the top, slices } — the outline is rotated and
 * scaled step by step from the bottom to the top.
 */
export function extrudeMesh(pts, h, center, opt = {}) {
  const z0 = center ? -h / 2 : 0;
  const twist = opt.twist || 0, [sx, sy] = opt.scale || [1, 1];
  const slices = twist || sx !== 1 || sy !== 1 ? Math.max(Math.round(opt.slices || 1), 1) : 1;
  const b = meshBuilder();
  const ccw = polygonArea(pts) >= 0 ? pts : [...pts].reverse();
  const rings = [];
  for (let s = 0; s <= slices; s++) {
    const t = s / slices;
    const a = (-twist * t * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
    const kx = 1 + (sx - 1) * t, ky = 1 + (sy - 1) * t;
    // OpenSCAD turns first, then scales along X and Y
    rings.push(ccw.map(([x, y]) => b.add([(x * c - y * si) * kx, (x * si + y * c) * ky, z0 + h * t])));
  }
  const bot = rings[0], top = rings[slices];
  const tris = triangulate(ccw);
  // a top scaled to nothing is a point: no top face
  if (sx > 0 && sy > 0) for (const [i, j, k] of tris) b.tri(top[i], top[j], top[k]);
  for (const [i, j, k] of tris) b.tri(bot[k], bot[j], bot[i]);
  for (let s = 0; s < slices; s++) {
    const lo = rings[s], hi = rings[s + 1];
    for (let i = 0; i < ccw.length; i++) {
      const j = (i + 1) % ccw.length;
      // OpenSCAD splits each (non-flat) quad along its shorter diagonal
      const P = b.positions, d2 = (u, v) => (P[3 * u] - P[3 * v]) ** 2 + (P[3 * u + 1] - P[3 * v + 1]) ** 2 + (P[3 * u + 2] - P[3 * v + 2]) ** 2;
      if (d2(lo[j], hi[i]) < d2(lo[i], hi[j]) - 1e-9) { b.tri(lo[i], lo[j], hi[i]); b.tri(lo[j], hi[j], hi[i]); } else { b.tri(lo[i], lo[j], hi[j]); b.tri(lo[i], hi[j], hi[i]); }
    }
  }
  return { positions: b.positions, indices: b.indices };
}

/**
 * rotate_extrude(angle) of a profile in the XY plane (x = distance from the axis), as
 * OpenSCAD does it: a full turn starts at 180°, a partial one at 0°; the number of steps
 * follows the largest x.
 */
export function revolveMesh(pts, angle = 360, fn = 0) {
  const maxX = Math.max(...pts.map((q) => q[0]));
  const full = Math.abs(angle) >= 360;
  // OpenSCAD 2021 truncates the step count of a partial turn
  const steps = full ? fragments(maxX, fn) : Math.max(Math.floor((fragments(maxX, fn) * Math.abs(angle)) / 360 + 1e-9), 1);
  const start = full ? 180 : 0;
  const ccw = polygonArea(pts) >= 0 ? pts : [...pts].reverse();
  const b = meshBuilder();
  const rings = [];
  const count = full ? steps : steps + 1;
  for (let s = 0; s < count; s++) {
    const { c, s: sn } = cosSin(start + (s * (full ? 360 : angle)) / steps);
    rings.push(ccw.map(([x, y]) => b.add([x * c, x * sn, y])));
  }
  const m = ccw.length;
  for (let s = 0; s < (full ? steps : steps); s++) {
    const r0 = rings[s], r1 = rings[(s + 1) % rings.length];
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      b.tri(r0[i], r1[i], r1[j]);
      b.tri(r0[i], r1[j], r0[j]);
    }
  }
  if (!full) {
    const tris = triangulate(ccw);
    const first = rings[0], last = rings[rings.length - 1];
    for (const [i, j, k] of tris) { b.tri(first[i], first[j], first[k]); b.tri(last[k], last[j], last[i]); }
  }
  return { positions: b.positions, indices: b.indices };
}

/** A circle as OpenSCAD makes it: n points starting at angle 0. */
export function circlePoints(r, fn = 0, cx = 0, cy = 0) {
  const n = fragments(r, fn);
  return [...Array(n).keys()].map((i) => { const { c, s } = cosSin((360 * i) / n); return [cx + r * c, cy + r * s]; });
}

/** rotate_extrude() translate([R, 0]) circle(r). */
export function torusMesh(R, r, fn = 0) {
  return revolveMesh(circlePoints(r, fn, R, 0), 360, fn);
}

/** STL (ASCII or binary) bytes → mesh. */
export function parseSTL(bytes) {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const isAscii = /^\s*solid/.test(head) && /facet|endsolid/.test(new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096))));
  const positions = [], indices = [];
  if (isAscii) {
    const text = new TextDecoder().decode(bytes);
    for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
      positions.push(+m[1], +m[2], +m[3]);
      indices.push(indices.length);
    }
  } else {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = dv.getUint32(80, true);
    if (84 + n * 50 > bytes.length) throw new Error('not a valid STL file');
    for (let t = 0; t < n; t++) {
      const o = 84 + t * 50 + 12;
      for (let v = 0; v < 3; v++) {
        positions.push(dv.getFloat32(o + v * 12, true), dv.getFloat32(o + v * 12 + 4, true), dv.getFloat32(o + v * 12 + 8, true));
        indices.push(indices.length);
      }
    }
  }
  if (!indices.length) throw new Error('the STL file has no triangles');
  return { positions, indices };
}

/** Rough box for text (the viewport has no fonts): about 0.6 × size per character. */
export function textBox(text, size, h, halign, valign, center) {
  const w = Math.max(1, text.length) * size * 0.6, hh = size;
  const x0 = halign === 'center' ? -w / 2 : halign === 'right' ? -w : 0;
  const y0 = valign === 'center' ? -hh / 2 : valign === 'top' ? -hh : valign === 'bottom' ? 0 : 0;
  const m = cubeMesh([w, hh, h], false);
  const z0 = center ? -h / 2 : 0;
  for (let i = 0; i < m.positions.length; i += 3) { m.positions[i] += x0; m.positions[i + 1] += y0; m.positions[i + 2] += z0; }
  return m;
}

// ---------------------------------------------------------------- general matrices, convex hull

/** Determinant of the 3×3 part (negative for a mirror). */
export function det3(m) {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

/** Inverse of an affine matrix (rotation, scale, mirror, translation). */
export function invert(m) {
  const d = det3(m);
  if (Math.abs(d) < 1e-15) throw new Error('matrix cannot be inverted');
  const r = identity();
  r[0] = (m[5] * m[10] - m[9] * m[6]) / d;
  r[4] = -(m[4] * m[10] - m[8] * m[6]) / d;
  r[8] = (m[4] * m[9] - m[8] * m[5]) / d;
  r[1] = -(m[1] * m[10] - m[9] * m[2]) / d;
  r[5] = (m[0] * m[10] - m[8] * m[2]) / d;
  r[9] = -(m[0] * m[9] - m[8] * m[1]) / d;
  r[2] = (m[1] * m[6] - m[5] * m[2]) / d;
  r[6] = -(m[0] * m[6] - m[4] * m[2]) / d;
  r[10] = (m[0] * m[5] - m[4] * m[1]) / d;
  for (let i = 0; i < 3; i++) r[12 + i] = -(r[i] * m[12] + r[4 + i] * m[13] + r[8 + i] * m[14]);
  return r;
}

export function scaling([x, y, z]) {
  const m = identity();
  m[0] = x; m[5] = y; m[10] = z;
  return m;
}

/** OpenSCAD mirror([1,0,0]) etc.: reflection across the plane through the origin. */
export function mirroring(axis) {
  return scaling([axis === 0 ? -1 : 1, axis === 1 ? -1 : 1, axis === 2 ? -1 : 1]);
}

/**
 * Convex hull of points [[x,y,z], ...] (incremental algorithm). Returns a mesh with
 * outward triangles, or null when the points are flat or too few.
 */
export function convexHull(input) {
  const seen = new Map();
  for (const p of input) seen.set(`${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)},${Math.round(p[2] * 1e6)}`, p);
  const pts = [...seen.values()];
  if (pts.length < 4) return null;
  let scaleSize = 0;
  for (const p of pts) scaleSize = Math.max(scaleSize, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const eps = 1e-9 * Math.max(1, scaleSize);
  // starting tetrahedron from extreme points
  let i0 = 0, i1 = 0;
  for (let i = 1; i < pts.length; i++) { if (pts[i][0] < pts[i0][0]) i0 = i; if (pts[i][0] > pts[i1][0]) i1 = i; }
  if (i0 === i1) i1 = pts.findIndex((p, i) => i !== i0 && len(sub(p, pts[i0])) > eps);
  if (i1 < 0) return null;
  const lineDist = (p) => len(cross(sub(p, pts[i0]), sub(pts[i1], pts[i0])));
  let i2 = -1, best = eps;
  pts.forEach((p, i) => { const d = lineDist(p); if (d > best) { best = d; i2 = i; } });
  if (i2 < 0) return null;
  const n0 = cross(sub(pts[i1], pts[i0]), sub(pts[i2], pts[i0]));
  let i3 = -1;
  best = eps * len(n0);
  pts.forEach((p, i) => { const d = Math.abs(dot(n0, sub(p, pts[i0]))); if (d > best) { best = d; i3 = i; } });
  if (i3 < 0) return null;
  const faces = [];
  const edges = new Map(); // "a,b" → face
  const addFace = (a, b, c) => {
    const n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    const l = len(n);
    const f = { v: [a, b, c], n: scale(n, 1 / l), d: dot(scale(n, 1 / l), pts[a]), alive: true };
    faces.push(f);
    edges.set(`${a},${b}`, f); edges.set(`${b},${c}`, f); edges.set(`${c},${a}`, f);
    return f;
  };
  const centre = scale(add(add(pts[i0], pts[i1]), add(pts[i2], pts[i3])), 0.25);
  const tri = (a, b, c) => {
    const n = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    return dot(n, sub(centre, pts[a])) > 0 ? addFace(a, c, b) : addFace(a, b, c);
  };
  tri(i0, i1, i2); tri(i0, i1, i3); tri(i0, i2, i3); tri(i1, i2, i3);
  const used = new Set([i0, i1, i2, i3]);
  for (let pi = 0; pi < pts.length; pi++) {
    if (used.has(pi)) continue;
    const p = pts[pi];
    const visible = faces.filter((f) => f.alive && dot(f.n, p) - f.d > eps);
    if (!visible.length) continue;
    const vis = new Set(visible);
    const horizon = [];
    for (const f of visible) {
      for (let k = 0; k < 3; k++) {
        const a = f.v[k], b = f.v[(k + 1) % 3];
        const other = edges.get(`${b},${a}`);
        if (!other || !vis.has(other)) horizon.push([a, b]);
      }
    }
    for (const f of visible) {
      f.alive = false;
      for (let k = 0; k < 3; k++) {
        const key = `${f.v[k]},${f.v[(k + 1) % 3]}`;
        if (edges.get(key) === f) edges.delete(key);
      }
    }
    for (const [a, b] of horizon) addFace(a, b, pi);
  }
  const positions = [], indices = [], remap = new Map();
  for (const f of faces) {
    if (!f.alive) continue;
    for (const v of f.v) {
      if (!remap.has(v)) { remap.set(v, positions.length / 3); positions.push(...pts[v]); }
      indices.push(remap.get(v));
    }
  }
  return { positions, indices };
}

/** Vertices of a mesh after a matrix, as [[x,y,z], ...]. */
export function meshPoints(mesh, m = identity()) {
  const out = [];
  for (let i = 0; i < mesh.positions.length; i += 3) out.push(applyPoint(m, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]));
  return out;
}

/** Minkowski sum of convex point sets: hull of all pairwise sums, reduced at each step. */
export function minkowskiHull(sets) {
  let acc = null;
  for (const s of sets) {
    const h = convexHull(s);
    const verts = h ? meshPoints(h) : s;
    if (!acc) { acc = verts; continue; }
    const sums = [];
    for (const a of acc) for (const b of verts) sums.push([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    const hh = convexHull(sums);
    acc = hh ? meshPoints(hh) : sums;
  }
  return acc ? convexHull(acc) : null;
}

/** Are two directions parallel (either way) within `tolDeg` degrees? */
export function parallelAxes(a, b, tolDeg = 3) {
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  const c = Math.abs((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb));
  return c >= Math.cos((tolDeg * Math.PI) / 180) - 1e-12;
}

/**
 * Axis snap: the move that puts axis `a` on axis `b` (both { point, dir }), only across
 * the axes (nothing along them). Throws when the axes are not parallel.
 */
export function axisSnapDelta(a, b, tolDeg = 3) {
  if (!parallelAxes(a.dir, b.dir, tolDeg)) throw new Error('the two axes are not parallel: turn the object first');
  const l = Math.hypot(...b.dir);
  const u = b.dir.map((x) => x / l);
  const d = b.point.map((v, k) => v - a.point[k]);
  const along = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
  return d.map((v, k) => v - along * u[k]);
}

/**
 * The rotation (4×4, column-major) that turns the unit direction `a` onto the unit
 * direction `b`, about the axis perpendicular to both (half a turn when they are opposite).
 */
export function rotationBetween(a, b) {
  const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  a = norm(a); b = norm(b);
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let R; // row-major 3×3
  if (c < -0.9999999) {
    // opposite: half a turn about any axis perpendicular to a
    const ref = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm([a[1] * ref[2] - a[2] * ref[1], a[2] * ref[0] - a[0] * ref[2], a[0] * ref[1] - a[1] * ref[0]]);
    R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => 2 * u[i] * u[j] - (i === j ? 1 : 0)));
  } else {
    const v = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
    const K2 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => K[i][0] * K[0][j] + K[i][1] * K[1][j] + K[i][2] * K[2][j]));
    const f = 1 / (1 + c);
    R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + K[i][j] + K2[i][j] * f));
  }
  const m = identity();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[j * 4 + i] = R[i][j];
  return m;
}

/**
 * OpenSCAD's surface() of a picture (v004.0): each pixel a point at x = column,
 * y = h − 1 − row, z = grey × 100 (grey 0..1, rows from the top; invert, as OpenSCAD
 * 2021: z = 100 / 255 − grey × 100),
 * each cell 4 triangles meeting at the mean of its corners, closed by sides and a bottom 1
 * below the lowest point. center: x and y about 0.
 */
export function heightMapMesh(w, h, grey, invert = false, center = false) {
  const b = meshBuilder();
  const z = (i, j) => {
    const g = grey[j * w + i];
    return invert ? -g * 100 + 100 / 255 : g * 100;
  };
  const ox = center ? (w - 1) / 2 : 0, oy = center ? (h - 1) / 2 : 0;
  const X = (i) => i - ox, Y = (j) => h - 1 - j - oy;
  let lo = Infinity;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) lo = Math.min(lo, z(i, j));
  const base = lo - 1;
  const top = new Int32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) top[j * w + i] = b.add([X(i), Y(j), z(i, j)]);
  for (let j = 0; j + 1 < h; j++) {
    for (let i = 0; i + 1 < w; i++) {
      // corners: a top-left, b top-right, c bottom-right, d bottom-left (y up: row j above j+1)
      const a = top[j * w + i], bb = top[j * w + i + 1], c = top[(j + 1) * w + i + 1], d = top[(j + 1) * w + i];
      const m = b.add([X(i) + 0.5, Y(j) - 0.5, (z(i, j) + z(i + 1, j) + z(i + 1, j + 1) + z(i, j + 1)) / 4]);
      b.tri(a, d, m); b.tri(d, c, m); b.tri(c, bb, m); b.tri(bb, a, m);
    }
  }
  // the sides and the bottom
  const ring = [];
  for (let i = 0; i < w; i++) ring.push([i, h - 1]);
  for (let j = h - 2; j >= 0; j--) ring.push([w - 1, j]);
  for (let i = w - 2; i >= 0; i--) ring.push([i, 0]);
  for (let j = 1; j < h - 1; j++) ring.push([0, j]);
  const low = ring.map(([i, j]) => b.add([X(i), Y(j), base]));
  for (let k = 0; k < ring.length; k++) {
    const k2 = (k + 1) % ring.length;
    const [i1, j1] = ring[k], [i2, j2] = ring[k2];
    const t1 = top[j1 * w + i1], t2 = top[j2 * w + i2];
    b.tri(t1, low[k], low[k2]); b.tri(t1, low[k2], t2);
  }
  const c0 = b.add([X(0) + (w - 1) / 2, Y(h - 1) + (h - 1) / 2, base]);
  for (let k = 0; k < ring.length; k++) b.tri(low[(k + 1) % ring.length], low[k], c0);
  return { positions: b.positions, indices: b.indices };
}
