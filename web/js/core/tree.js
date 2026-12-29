// A search tree over triangles (v004.4): the nearest distance, what a line meets, inside or
// outside. Flat arrays and plain numbers: it is asked tens of thousands of times.

export class Tree {
  /** `list`: [[a, b, c]…]; `most`: triangles longer than this are split (long thin ones would fill every box). */
  constructor(list, most = Infinity) {
    const X = [], own = [];
    const put = (ax, ay, az, bx, by, bz, cx, cy, cz, i) => {
      const ab = (bx - ax) ** 2 + (by - ay) ** 2 + (bz - az) ** 2, bc = (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2, ca = (ax - cx) ** 2 + (ay - cy) ** 2 + (az - cz) ** 2;
      const l = Math.max(ab, bc, ca);
      if (!(l > most * most)) { X.push(ax, ay, az, bx, by, bz, cx, cy, cz); own.push(i); return; }
      if (l === ab) { const x = (ax + bx) / 2, y = (ay + by) / 2, z = (az + bz) / 2; put(ax, ay, az, x, y, z, cx, cy, cz, i); put(x, y, z, bx, by, bz, cx, cy, cz, i); }
      else if (l === bc) { const x = (cx + bx) / 2, y = (cy + by) / 2, z = (cz + bz) / 2; put(ax, ay, az, bx, by, bz, x, y, z, i); put(ax, ay, az, x, y, z, cx, cy, cz, i); }
      else { const x = (ax + cx) / 2, y = (ay + cy) / 2, z = (az + cz) / 2; put(ax, ay, az, bx, by, bz, x, y, z, i); put(x, y, z, bx, by, bz, cx, cy, cz, i); }
    };
    for (let i = 0; i < list.length; i++) { const [a, b, c] = list[i]; put(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], i); }
    const n = own.length;
    this.n = n;
    const mid = new Float64Array(n * 3), order = new Uint32Array(n);
    for (let i = 0; i < n; i++) { order[i] = i; for (let k = 0; k < 3; k++) mid[i * 3 + k] = X[i * 9 + k] + X[i * 9 + 3 + k] + X[i * 9 + 6 + k]; }
    // nodes: a box, and where its triangles are (count > 0) or its second child is (the first follows it)
    const B = [], L = [];
    const build = (from, to) => {
      const at = L.length / 2;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], ml = [Infinity, Infinity, Infinity], mh = [-Infinity, -Infinity, -Infinity];
      for (let q = from; q < to; q++) {
        const i = order[q];
        for (let k = 0; k < 3; k++) {
          for (let v = 0; v < 9; v += 3) { const x = X[i * 9 + v + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
          const m = mid[i * 3 + k]; if (m < ml[k]) ml[k] = m; if (m > mh[k]) mh[k] = m;
        }
      }
      B.push(lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]);
      L.push(0, 0);
      let k = 0;
      for (let j = 1; j < 3; j++) if (mh[j] - ml[j] > mh[k] - ml[k]) k = j;
      if (to - from <= 4 || !(mh[k] > ml[k])) { L[at * 2] = from; L[at * 2 + 1] = to - from; return; }
      // half on each side of the middle; by count when that would leave one side (nearly) empty
      const cut = (ml[k] + mh[k]) / 2;
      let i = from, j = to - 1;
      while (i <= j) { if (mid[order[i] * 3 + k] < cut) i++; else { const t = order[i]; order[i] = order[j]; order[j] = t; j--; } }
      if (i - from < (to - from) / 16 || to - i < (to - from) / 16) { order.subarray(from, to).sort((a, b) => mid[a * 3 + k] - mid[b * 3 + k]); i = (from + to) >> 1; }
      build(from, i);
      L[at * 2] = L.length / 2;
      build(i, to);
    };
    if (n) build(0, n);
    this.box = Float64Array.from(B);
    this.link = Int32Array.from(L);
    this.own = Int32Array.from(order, (i) => own[i]);
    this.x = new Float64Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) this.x[i * 9 + k] = X[order[i] * 9 + k];
    this.stack = new Int32Array(256);
    this.gaps = new Float64Array(256);
  }

  /** The distance from p to the nearest triangle; any that is not above `enough` will do. */
  distance(p, enough = 0) {
    if (!this.n) return Infinity;
    const px = p[0], py = p[1], pz = p[2], { box, link, stack, gaps, x } = this, stop = enough * enough;
    const gap = (i) => {
      const b = i * 6, u = px < box[b] ? box[b] - px : px > box[b + 3] ? px - box[b + 3] : 0, v = py < box[b + 1] ? box[b + 1] - py : py > box[b + 4] ? py - box[b + 4] : 0, w = pz < box[b + 2] ? box[b + 2] - pz : pz > box[b + 5] ? pz - box[b + 5] : 0;
      return u * u + v * v + w * w;
    };
    let best = Infinity, top = 0;
    stack[0] = 0; gaps[0] = 0; top = 1;
    while (top) {
      top--;
      if (gaps[top] >= best) continue;
      const i = stack[top], count = link[i * 2 + 1];
      if (count) {
        for (let q = link[i * 2] * 9, e = q + count * 9; q < e; q += 9) {
          const d = near2(px, py, pz, x, q);
          if (d < best) { best = d; if (d <= stop) return Math.sqrt(d); }
        }
        continue;
      }
      const a = i + 1, b = link[i * 2], ga = gap(a), gb = gap(b);
      if (ga <= gb) { stack[top] = b; gaps[top++] = gb; stack[top] = a; gaps[top++] = ga; } else { stack[top] = a; gaps[top++] = ga; stack[top] = b; gaps[top++] = gb; }
    }
    return Math.sqrt(best);
  }

  /** Where the line from p along d meets it: [{ t, out, tri }]; out: it leaves the solid; `first`: only the nearest. */
  shoot(p, d, first = false) {
    const hits = [], { box, link, stack, x } = this;
    if (!this.n) return hits;
    let best = Infinity, top = 1;
    stack[0] = 0;
    while (top) {
      const i = stack[--top], b = i * 6;
      let t0 = 0, t1 = best, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        if (Math.abs(d[k]) < 1e-12) { if (p[k] < box[b + k] - 1e-9 || p[k] > box[b + 3 + k] + 1e-9) ok = false; continue; }
        let u = (box[b + k] - 1e-9 - p[k]) / d[k], v = (box[b + 3 + k] + 1e-9 - p[k]) / d[k];
        if (u > v) { const w = u; u = v; v = w; }
        if (u > t0) t0 = u; if (v < t1) t1 = v;
        if (t0 > t1) ok = false;
      }
      if (!ok) continue;
      const count = link[i * 2 + 1];
      if (!count) { stack[top++] = link[i * 2]; stack[top++] = i + 1; continue; }
      for (let j = link[i * 2]; j < link[i * 2] + count; j++) {
        const q = j * 9, ax = x[q], ay = x[q + 1], az = x[q + 2], ex = x[q + 3] - ax, ey = x[q + 4] - ay, ez = x[q + 5] - az, fx = x[q + 6] - ax, fy = x[q + 7] - ay, fz = x[q + 8] - az;
        const hx = d[1] * fz - d[2] * fy, hy = d[2] * fx - d[0] * fz, hz = d[0] * fy - d[1] * fx, a = ex * hx + ey * hy + ez * hz;
        if (Math.abs(a) < 1e-14) continue;
        const sx = p[0] - ax, sy = p[1] - ay, sz = p[2] - az, u = (sx * hx + sy * hy + sz * hz) / a;
        if (u < -1e-12 || u > 1 + 1e-12) continue;
        const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (d[0] * qx + d[1] * qy + d[2] * qz) / a;
        if (v < -1e-12 || u + v > 1 + 1e-12) continue;
        const t = (fx * qx + fy * qy + fz * qz) / a;
        if (t <= 1e-9 || t >= best) continue;
        const h = { t, out: a < 0, tri: this.own[j] };
        if (first) { best = t; hits[0] = h; } else hits.push(h);
      }
    }
    return hits.sort((a, b) => a.t - b.t);
  }

  /** Is p in the solid? (two of three lines agree, for files with small faults) */
  inside(p) {
    if (!this.n) return false;
    for (let k = 0; k < 3; k++) if (p[k] < this.box[k] || p[k] > this.box[k + 3]) return false;
    let yes = 0;
    for (let i = 0; i < 3; i++) { const h = this.shoot(p, WAYS[i], true)[0]; if (h && h.out) yes++; if (yes === 2) return true; if (yes + 2 - i < 2) return false; }
    return false;
  }
}

const WAYS = [[0.3642, 0.4811, 0.7974], [-0.6123, 0.3331, 0.7171], [0.2117, -0.8307, 0.5149]];

/** The square of the distance from a point to the triangle at x[q…]. */
function near2(px, py, pz, x, q) {
  const ax = x[q], ay = x[q + 1], az = x[q + 2], bx = x[q + 3], by = x[q + 4], bz = x[q + 5], cx = x[q + 6], cy = x[q + 7], cz = x[q + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;
  const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3), u = apx - v * abx, w = apy - v * aby, z = apz - v * abz; return u * u + w * w + z * z; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const v = d2 / (d2 - d6), u = apx - v * acx, w = apy - v * acy, z = apz - v * acz; return u * u + w * w + z * z; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const v = (d4 - d3) / (d4 - d3 + (d5 - d6)), u = bpx - v * (cx - bx), w = bpy - v * (cy - by), z = bpz - v * (cz - bz); return u * u + w * w + z * z; }
  const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx, h = apx * nx + apy * ny + apz * nz;
  return (h * h) / (nx * nx + ny * ny + nz * nz);
}
