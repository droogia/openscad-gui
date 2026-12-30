// A traced loop (many short sides, a little off) read as what it is meant to be: straight
// lines, arcs, a circle — the fewest that stay within a tolerance (v005.0).

const DEG = Math.PI / 180;

/** The circle nearest to points (least squares): { c, r, off: the largest distance } or null. */
export function circleOf(P) {
  const n = P.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const p of P) { mx += p[0] / n; my += p[1] / n; }
  let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0, zz = 0;
  for (const p of P) { const x = p[0] - mx, y = p[1] - my, z = x * x + y * y; xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z; zz += z; }
  const D = xx * yy - xy * xy;
  if (D < 1e-10 * (xx + yy) ** 2) return null;
  const a = (xz * yy - yz * xy) / D / 2, b = (yz * xx - xz * xy) / D / 2, c = [a + mx, b + my], r = Math.sqrt(zz / n + a * a + b * b);
  let off = 0;
  for (const p of P) off = Math.max(off, Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r));
  return { c, r, off };
}

/** The line nearest to points, from the first to the last: { n: to its right, d, off, len }. */
function lineOf(P) {
  const m = P.length;
  let mx = 0, my = 0;
  for (const p of P) { mx += p[0] / m; my += p[1] / m; }
  let xx = 0, xy = 0, yy = 0;
  for (const p of P) { const x = p[0] - mx, y = p[1] - my; xx += x * x; xy += x * y; yy += y * y; }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  let t = [Math.cos(a), Math.sin(a)];
  const w = [P[m - 1][0] - P[0][0], P[m - 1][1] - P[0][1]];
  if (t[0] * w[0] + t[1] * w[1] < 0) t = [-t[0], -t[1]];
  const n = [t[1], -t[0]], d = n[0] * mx + n[1] * my;
  let off = 0;
  for (const p of P) off = Math.max(off, Math.abs(n[0] * p[0] + n[1] * p[1] - d));
  return { n, d, off, len: Math.hypot(w[0], w[1]) };
}

/** No side longer than `most` (long sides count as much as many short ones), none twice. */
function even(P, most) {
  const out = [];
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / most));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  });
  return out;
}

/** Near-duplicate points out: about `n` of them are kept, evenly along the loop, and all sharp corners. */
function sample(P, n) {
  const N = P.length, total = P.reduce((s, a, i) => s + Math.hypot(P[(i + 1) % N][0] - a[0], P[(i + 1) % N][1] - a[1]), 0), E = even(P, total / n);
  const out = [];
  let run = Infinity;
  E.forEach((p, i) => {
    const a = E[(i + E.length - 1) % E.length], b = E[(i + 1) % E.length], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]];
    run += Math.hypot(u[0], u[1]);
    const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    if (run >= (total / n) * 0.7 || turn > 20 * DEG) { out.push(p); run = 0; }
  });
  return out;
}

/**
 * A closed loop [[x, y]…] → { circle: { c, r } } or { parts: [line { kind, n, d, a, b } |
 * arc { kind, c, r, from, span, a, b }] }, in order; null when it takes too many.
 */
export function fitLoop(P, eps = 0.05) {
  const whole = circleOf(even(P, Math.max(0.05, Math.sqrt(P.length) * 0.02)));
  if (whole && P.length > 8 && whole.off <= Math.max(eps, Math.min(0.15, 0.035 * whole.r))) return { circle: { c: whole.c, r: whole.r } };
  let Q = sample(P, 160);
  if (Q.length < 4) return null;
  // begin in the middle of the longest straight run
  let best = [0, 0, 0];
  const N0 = Q.length;
  for (let i = 0; i < N0; i++) {
    const run = [Q[i]];
    for (let j = 1; j < N0; j++) { run.push(Q[(i + j) % N0]); const l = lineOf(run); if (l.off > eps) break; if (l.len > best[0]) best = [l.len, i, j]; }
  }
  const s0 = (best[1] + Math.floor(best[2] / 2)) % N0;
  Q = [...Q.slice(s0), ...Q.slice(0, s0)];
  Q.push(Q[0]);
  const N = Q.length;
  // the cheapest way through: a line costs 1, an arc a little more
  const cost = new Float64Array(N).fill(Infinity), from = new Int32Array(N), kind = new Array(N);
  cost[0] = 0;
  for (let i = 0; i < N - 1; i++) {
    if (cost[i] === Infinity) continue;
    let bad = 0;
    for (let j = i + 1; j < N && bad < 6; j++) {
      const run = Q.slice(i, j + 1), l = lineOf(run);
      let ok = false;
      if (l.off <= eps) { ok = true; const c = cost[i] + 1 + (0.15 * l.off) / eps; if (c < cost[j]) { cost[j] = c; from[j] = i; kind[j] = { kind: 'line', n: l.n, d: l.d, a: Q[i], b: Q[j] }; } }
      if (j - i >= 3) {
        const q = circleOf(run);
        if (q && q.off <= eps && q.r < 2000) {
          let span = 0, back = false;
          for (let k = i + 1; k <= j; k++) { const u = [Q[k - 1][0] - q.c[0], Q[k - 1][1] - q.c[1]], v = [Q[k][0] - q.c[0], Q[k][1] - q.c[1]], g = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]); if (k > i + 1 && g * span < 0) back = true; span += g; }
          if (!back && Math.abs(span) < 300 * DEG) {
            ok = true;
            const c = cost[i] + 1.3 + (0.15 * q.off) / eps;
            if (Math.abs(span) > 8 * DEG && c < cost[j]) { cost[j] = c; from[j] = i; kind[j] = { kind: 'arc', c: q.c, r: q.r, from: Math.atan2(Q[i][1] - q.c[1], Q[i][0] - q.c[0]), span, a: Q[i], b: Q[j] }; }
          }
        }
      }
      if (ok) bad = 0; else bad++;
    }
  }
  if (cost[N - 1] === Infinity) return null;
  const parts = [];
  for (let j = N - 1; j > 0; j = from[j]) parts.unshift(kind[j]);
  // it began in the middle of a line: both halves are one
  const f = parts[0], l = parts[parts.length - 1];
  if (parts.length > 2 && f.kind === 'line' && l.kind === 'line' && f.n[0] * l.n[0] + f.n[1] * l.n[1] > Math.cos(3 * DEG)) {
    const La = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]), Lb = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
    const run = [l.a, [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2], l.b, f.b].filter((_, i) => i !== 1 || La > Lb), m = lineOf(run);
    parts.pop();
    parts[0] = { kind: 'line', n: m.n, d: m.d, a: l.a, b: f.b };
  }
  // a line that is all but along X or Y is meant to be
  for (const p of parts) {
    if (p.kind !== 'line') continue;
    const k = Math.abs(p.n[0]) > Math.abs(p.n[1]) ? 0 : 1, len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
    if (Math.abs(p.n[1 - k]) * len > 2 * eps || Math.abs(p.n[1 - k]) > Math.sin(4 * DEG)) continue;
    const s = Math.sign(p.n[k]);
    p.n = k ? [0, s] : [s, 0]; p.d = (s * (p.a[k] + p.b[k])) / 2;
  }
  return { parts };
}
