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
 * point i to point i + 1. Neighbouring edges (sharing a point) are not compared.
 */
export function crossings(pts) {
  const n = pts.length, out = [];
  if (n < 4) return out;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // they share point 0
      if (segmentsCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) out.push([i, j]);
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
