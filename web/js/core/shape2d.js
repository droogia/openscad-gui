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
    const m = Manifold.extrude(cs, h, plain ? 0 : Math.max((opt.slices || 1) - 1, 0), -twist, scale, !!center);
    try { return meshOf(m); } finally { m.delete(); }
  } finally { cs.delete(); }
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
