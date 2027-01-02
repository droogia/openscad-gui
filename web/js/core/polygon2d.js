// Plane geometry of outlines (profiles): area, crossing edges, distances. No DOM.

/** Signed area (counter-clockwise positive) of a closed outline [[x, y], …]. */
export function area(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Do the segments ab and cd cross (a proper crossing, or a touch in the middle)? */
export function segmentsCross(a, b, c, d, eps = 1e-9) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  const on = (p, q, r) => Math.abs(cross(p, q, r)) <= eps && Math.min(p[0], q[0]) - eps <= r[0] && r[0] <= Math.max(p[0], q[0]) + eps && Math.min(p[1], q[1]) - eps <= r[1] && r[1] <= Math.max(p[1], q[1]) + eps;
  return on(c, d, a) || on(c, d, b) || on(a, b, c) || on(a, b, d);
}

/**
 * Edges of a closed outline that cross each other: [[i, j], …] where edge i runs from
 * point i to point i + 1. Neighbouring edges (sharing a point) are not compared, also when
 * several points are at that place (a stretch that is at 0).
 */
export function crossings(all) {
  const far = (a, b) => Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9;
  const at = all.map((_, i) => i).filter((i) => far(all[i], all[(i + 1) % all.length])); // the last of them
  const pts = at.map((i) => all[i]), n = pts.length, out = [];
  if (n < 4) return out;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // they share point 0
      if (segmentsCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) out.push([at[i], at[j]]);
    }
  }
  return out;
}

/** Pairs of points at the same place: [[i, j], …]. */
export function duplicates(pts, eps = 1e-9) {
  const out = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    if (Math.abs(pts[i][0] - pts[j][0]) <= eps && Math.abs(pts[i][1] - pts[j][1]) <= eps) out.push([i, j]);
  }
  return out;
}

/** Distance from p to the segment ab, and the parameter t (0..1) of the nearest point. */
export function segmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [a[0] + t * dx, a[1] + t * dy];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), t, q };
}

/** The part of a closed outline at x ≥ x0 (Sutherland–Hodgman): the cut runs along x = x0. */
export function clipRight(pts, x0 = 0) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const ina = a[0] >= x0, inb = b[0] >= x0;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (x0 - a[0]) / (b[0] - a[0]);
      out.push([x0, a[1] + t * (b[1] - a[1])]);
    }
  }
  return out;
}

/**
 * Ramer–Douglas–Peucker on a closed outline: the indices of the points kept, so that every
 * point left out is within `tol` of the simplified outline. Split at the two points
 * farthest apart, so that the closing edge is handled like the others.
 */
export function simplifyClosed(pts, tol) {
  const n = pts.length;
  if (n <= 3) return pts.map((_, i) => i);
  // the point farthest from point 0, then the one farthest from that
  const far = (i0) => { let b = i0, bd = -1; pts.forEach((p, i) => { const d = (p[0] - pts[i0][0]) ** 2 + (p[1] - pts[i0][1]) ** 2; if (d > bd) { bd = d; b = i; } }); return b; };
  const a = far(0), b = far(a);
  const keep = new Uint8Array(n);
  keep[a] = keep[b] = 1;
  const run = (i, j) => {
    // the points from i to j (going round), exclusive
    let best = -1, bd = tol;
    for (let k = (i + 1) % n; k !== j; k = (k + 1) % n) {
      const { d } = segmentDistance(pts[k], pts[i], pts[j]);
      if (d > bd) { bd = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; run(i, best); run(best, j); }
  };
  run(a, b); run(b, a);
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** Is p inside the closed outline pts (even-odd)? (v004.0) */
export function pointInPolygon(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Do two closed outlines cross (an edge of one crosses an edge of the other)? (v004.0) */
export function pathsCross(a, b) {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i], a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) if (segmentsCross(a1, a2, b[j], b[(j + 1) % b.length])) return true;
  }
  return false;
}
