// 2D shapes with more than one outline (v004.0): offset (round, sharp, chamfer) and the
// extrusions of what comes out of it — several outlines, or an outline with holes — done
// with Manifold's CrossSection (passed in: the WASM module). No DOM.

const JOIN = { r: 'Round', delta: 'Miter', chamfer: 'Square' };

/** Plain arrays of [x, y] from a CrossSection, the outer ones counter-clockwise. */
const contoursOf = (cs) => cs.toPolygons().map((c) => c.map((p) => [p[0], p[1]]));

/**
 * OpenSCAD's offset(): mode 'r' (round corners), 'delta' (sharp corners) or 'chamfer'
 * (delta with the corners cut), by d (negative: inwards). contours: [[[x, y], …], …]
 * (several closed outlines; holes go the other way round). frags(r): the number of
 * fragments of a circle of radius r ($fn / $fa / $fs). Returns the contours.
 */
export function offsetContours(wasm, contours, mode, d, frags = () => 32) {
  const { CrossSection } = wasm;
  const own = [];
  const keep = (x) => { own.push(x); return x; };
  try {
    const cs = keep(new CrossSection(contours, 'EvenOdd'));
    // round all (v004.0): offset(r = -d) offset(r = 2 * d) — every corner rounded by d
    if (mode === 'round') {
      const a = keep(cs.offset(2 * d, 'Round', 2, Math.max(frags(Math.abs(2 * d)), 3)));
      return contoursOf(keep(a.offset(-d, 'Round', 2, Math.max(frags(Math.abs(d)), 3))));
    }
    const segs = mode === 'r' ? Math.max(frags(Math.abs(d)), 3) : 4;
    // OpenSCAD's delta keeps sharp corners however sharp (a large miter limit)
    const out = keep(cs.offset(d, JOIN[mode] || 'Round', mode === 'delta' ? 1e6 : 2, segs));
    return contoursOf(out);
  } finally { for (const x of own) x.delete(); }
}

/** Manifold's mesh as { positions, indices } (flat arrays). */
function meshOf(m) {
  const mesh = m.getMesh();
  const n = mesh.numProp;
  const positions = [];
  for (let i = 0; i < mesh.vertProperties.length; i += n) positions.push(mesh.vertProperties[i], mesh.vertProperties[i + 1], mesh.vertProperties[i + 2]);
  return { positions, indices: Array.from(mesh.triVerts) };
}

/** linear_extrude of several contours: opt { twist (clockwise, as OpenSCAD), scale: [x, y], slices }. */
export function extrudeContours(wasm, contours, h, center, opt = {}) {
  const { CrossSection, Manifold } = wasm;
  const cs = new CrossSection(contours, 'EvenOdd');
  try {
    const twist = opt.twist || 0, scale = opt.scale || [1, 1];
    const plain = !twist && scale[0] === 1 && scale[1] === 1;
    if (plain) {
      const m = Manifold.extrude(cs, h, 0, 0, [1, 1], !!center);
      try { return meshOf(m); } finally { m.delete(); }
    }
    // twisted / scaled: built here, with the side diagonals OpenSCAD uses (Manifold splits
    // the non-flat quads the other way, which changes the volume of a coarse twist)
    return twistedMesh(wasm, cs.toPolygons(), h, center, twist, scale, Math.max(Math.round(opt.slices || 1), 1));
  } finally { cs.delete(); }
}

const d2 = (P, a, b) => (P[3 * a] - P[3 * b]) ** 2 + (P[3 * a + 1] - P[3 * b + 1]) ** 2 + (P[3 * a + 2] - P[3 * b + 2]) ** 2;

function twistedMesh(wasm, loops, h, center, twist, [sx, sy], slices) {
  const P = [], I = [];
  const z0 = center ? -h / 2 : 0;
  const add = (x, y, z) => (P.push(x, y, z), P.length / 3 - 1);
  const rings = [];
  for (let s = 0; s <= slices; s++) {
    const t = s / slices, a = (-twist * t * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
    const kx = 1 + (sx - 1) * t, ky = 1 + (sy - 1) * t;
    rings.push(loops.map((l) => l.map(([x, y]) => add((x * c - y * si) * kx, (x * si + y * c) * ky, z0 + h * t))));
  }
  // caps: the triangles index all loops' points in order
  const flatBot = rings[0].flat(), flatTop = rings[slices].flat();
  const tris = wasm.triangulate(loops, 1e-9);
  for (const [i, j, k] of tris) I.push(flatBot[k], flatBot[j], flatBot[i]);
  if (sx > 0 && sy > 0) for (const [i, j, k] of tris) I.push(flatTop[i], flatTop[j], flatTop[k]);
  for (let s = 0; s < slices; s++) {
    for (let L = 0; L < loops.length; L++) {
      const lo = rings[s][L], hi = rings[s + 1][L], n = lo.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        // OpenSCAD splits each (non-flat) quad along its shorter diagonal
        if (d2(P, lo[j], hi[i]) < d2(P, lo[i], hi[j]) - 1e-9) I.push(lo[i], lo[j], hi[i], lo[j], hi[j], hi[i]);
        else I.push(lo[i], lo[j], hi[j], lo[i], hi[j], hi[i]);
      }
    }
  }
  return { positions: Float32Array.from(P), indices: Uint32Array.from(I) };
}

/**
 * rotate_extrude of several contours (x ≥ 0), as OpenSCAD: a full turn starts at 180°;
 * the number of steps follows the largest x.
 */
export function revolveContours(wasm, contours, angle = 360, frags = () => 32) {
  const { CrossSection, Manifold } = wasm;
  const maxX = Math.max(...contours.flat().map((p) => p[0]));
  const full = Math.abs(angle) >= 360;
  const all = Math.max(frags(maxX), 3);
  const steps = full ? all : Math.max(Math.floor((all * Math.abs(angle)) / 360 + 1e-9), 1);
  const cs = new CrossSection(contours, 'EvenOdd');
  try {
    // Manifold's revolve turns the XY outline (x: radius, y: height) around Y and puts Y
    // on Z; segments for a full turn
    const m0 = Manifold.revolve(cs, full ? steps : Math.round((steps * 360) / Math.abs(angle)), full ? 360 : Math.abs(angle));
    const m = full ? m0.rotate([0, 0, 180]) : m0;
    try { return meshOf(m); } finally { if (m !== m0) m.delete(); m0.delete(); }
  } finally { cs.delete(); }
}

/**
 * The 2D shape of an imported drawing (v004.0), as OpenSCAD makes it: each element filled
 * by its fill rule (SVG; a DXF is one element, even-odd), then all of them united.
 * elems: [{ loops: [[[x, y], …], …], rule: 'NonZero' | 'EvenOdd' }]. Returns the contours.
 */
export function drawingContours(wasm, elems) {
  const { CrossSection } = wasm;
  const parts = elems.filter((e) => e.loops.length).map((e) => new CrossSection(e.loops, e.rule === 'EvenOdd' ? 'EvenOdd' : 'NonZero'));
  if (!parts.length) return [];
  try {
    if (parts.length === 1) return contoursOf(parts[0]);
    const u = CrossSection.union(parts);
    try { return contoursOf(u); } finally { u.delete(); }
  } finally { for (const x of parts) x.delete(); }
}
