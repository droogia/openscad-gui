// Equal pieces of an imported STL (v005.0): the holes like the one clicked, all the plain
// round holes, and how they repeat: a row, a grid, a ring, a list of places along a line.
// What comes out are the GUI's own loops, with the pitch (and the count) as parameters.

import * as G from './geometry.js';
import * as M from './model.js';
import { num, parse } from './expr.js';
import { oneWord, validateName } from './params.js';
import { holeAt, holeFrom } from './outline.js';
import { sinksOf, coneFrom, sphereFrom } from './formed.js';
import { basisFor, cylinderFrom, nodesFrom, place, placement, snapValue, straight, worldAxis } from './rebuild.js';

const DEG = Math.PI / 180;
const OFF = 0.08; // a place of a pattern can be this far (mm) from where the STL has it
const tidy = (v, d = 3) => +v.toFixed(d) + 0;
const same = (a, b, t = 0.021) => Math.abs(a - b) <= t;

const ROUND = ['cylinder', 'cone', 'sphere']; // (the same however they are turned)

/** A round hole with its countersinks: `sinks` of the proposal; the surfaces of all. */
export function withSinks(R, pr, step = 0.1) {
  const l = sinksOf(R, pr, step);
  return { pr: l.length ? { ...pr, sinks: l.map((x) => ({ ...x.pr, sink: true })) } : pr, on: l.map((x) => x.s) };
}

/** Where the piece is, unrounded where that is known. */
function measuredAt(pr) {
  const t = [...placement(pr).t];
  if (ROUND.includes(pr.shape)) for (const x of pr.numbers) { const k = 'XYZ'.indexOf(x.label); if (x.label.length === 1 && k >= 0) t[k] = x.measured; }
  return t;
}

/** The world axis a piece stands along, or -1. */
export function axisOf(pr) {
  if (ROUND.includes(pr.shape)) return worldAxis(pr.axis);
  if (pr.shape === 'prism') return worldAxis(pr.X[2]);
  return pr.shape === 'cube' && pr.ax.every((a, k) => a[k] > 1 - 1e-9) ? (pr.along ?? 2) : -1;
}

/** Are two pieces the same but for their place (and at the same height)? */
export function alike(a, b) {
  if (a.shape !== b.shape || !!a.cut !== !!b.cut) return false;
  const w = axisOf(a);
  if (w < 0 || axisOf(b) !== w) return false;
  const p = placement(a), q = placement(b);
  if (!same(p.t[w], q.t[w]) || p.r.some((v, k) => !same(v, q.r[k], 0.01))) return false;
  const x = a.sinks || [], y = b.sinks || [];
  if (x.length !== y.length || x.some((s, i) => !alike(s, y[i]))) return false;
  if (a.shape === 'cone') return same(a.d1, b.d1) && same(a.d2, b.d2) && same(a.h, b.h);
  if (a.shape === 'sphere') return same(a.d, b.d);
  if (a.shape === 'cylinder') return same(a.d, b.d) && same(a.h, b.h) && a.sides === b.sides && same(a.turn || 0, b.turn || 0, 0.2) && JSON.stringify(a.rounding || 0) === JSON.stringify(b.rounding || 0);
  if (a.shape === 'cube') return a.hi.every((v, k) => same(v - a.lo[k], b.hi[k] - b.lo[k])) && JSON.stringify(a.rounding?.edges || 0) === JSON.stringify(b.rounding?.edges || 0) && same(a.rounding?.r || 0, b.rounding?.r || 0);
  return same(a.h, b.h) && !a.holes.length && !b.holes.length && a.points.length === b.points.length && a.points.every((x, i) => same(x[0], b.points[i][0]) && same(x[1], b.points[i][1]) && (x[2] || '') === (b.points[i][2] || ''));
}

/** A point on a surface: the middle of its largest triangle. */
function pointOn(R, s) {
  const t = s.tris.reduce((x, y) => (R.A[y] > R.A[x] ? y : x)), v = R.T[t].map((i) => R.V[i]);
  return [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3);
}

/** Every hole of the part (found once): what holeAt() gives. `most`: ms to spend. */
const allOf = new WeakMap();
export function allHoles(R, most = 4000) {
  let got = allOf.get(R);
  if (got) return got;
  const t0 = performance.now(), seen = new Set();
  got = [];
  got.whole = true;
  const top = R.surfaces.reduce((m, s) => Math.max(m, s.area), 0);
  // the small ones first: walls of holes are rarely the largest faces
  for (const s of [...R.surfaces].sort((a, b) => a.area - b.area)) {
    if (s.form || (s.kind === 'flat' && s.area === top)) continue;
    if (performance.now() - t0 > most) { got.whole = false; break; }
    let H = null;
    try { H = holeAt(R, s, pointOn(R, s)); } catch { /* not one */ }
    if (H && !seen.has(H)) { seen.add(H); got.push(H); }
  }
  allOf.set(R, got);
  return got;
}

/**
 * The pieces like `pr` (itself first): [{ pr, on: surfaces }]. `kind`: 'hole' (compared as
 * holes) or 'cylinder' (as round walls, holes or bosses).
 */
export function equals(R, pr, on, kind, step = 0.1, opts = {}) {
  const out = [{ pr, on }];
  if (axisOf(pr) < 0) return out;
  const sunk = (q, s) => { if (!pr.sinks) return [q, s]; const w = withSinks(R, q, step); return [w.pr, [...s, ...w.on]]; };
  const p0 = placement(pr).t, add = (q, s, H) => { if (alike(pr, q)) { const t = placement(q).t; if (!out.some((x) => placement(x.pr).t.every((v, k) => Math.abs(v - (x.pr === pr ? p0[k] : t[k])) < 0.05 && Math.abs(v - t[k]) < 0.05))) out.push({ pr: q, on: s, H }); } };
  if (kind === 'hole') {
    out[0].H = opts.H;
    const size = (l) => { const b = [0, 1].map((k) => l.pts.map((q) => q[k])); return b.map((v) => Math.max(...v) - Math.min(...v)); };
    const mine = opts.H, want = mine && size(mine.loop);
    for (const H of allHoles(R)) {
      if (H === mine || !want || H.w !== mine.w || size(H.loop).some((v, k) => Math.abs(v - want[k]) > 0.3 + 0.02 * want[k])) continue;
      try { add(...sunk(holeFrom(R, H, step, opts), H.on), H); } catch { /* not alike */ }
    }
  } else if (kind === 'cone' || kind === 'sphere') {
    for (const s of R.surfaces) if (s !== on[0] && s.form && s.form.kind === kind && s.form.hole === on[0].form.hole) add((kind === 'cone' ? coneFrom : sphereFrom)(R, s, pr.cut, step), [s]);
  } else {
    for (const s of R.surfaces) {
      if (s === on[0] || s.kind !== 'round' || !s.full || !!s.sides !== !!pr.sides || Math.abs(2 * s.r - pr.d) > 0.3) continue;
      try { add(...sunk(cylinderFrom(R, s, pr.cut, step), [s])); } catch { /* not alike */ }
    }
  }
  return out;
}

/** All plain round holes along X, Y or Z: [{ pr, on, H }], the largest first. */
export function roundHoles(R, step = 0.1) {
  const out = [];
  for (const H of allHoles(R)) {
    if (H.w < 0) continue;
    let pr;
    const wall = H.on.length === 1 && H.on[0].kind === 'round' && H.on[0].full && !(H.on[0].sides < 7) ? H.on[0] : null; // (six sides: a nut)
    try { pr = wall ? cylinderFrom(R, wall, true, step) : holeFrom(R, H, step); } catch { continue; }
    if (pr.shape !== 'cylinder' || !(pr.d > 0.2) || !(pr.h > 0)) continue;
    if (pr.rounding) pr = { ...pr, rounding: null };
    const w = withSinks(R, pr, step);
    out.push({ pr: w.pr, on: [...H.on, ...w.on], H });
  }
  // a round wall that is not closed all the way (it opens on a curved side) is a hole too
  const had = new Set(out.flatMap((x) => x.on));
  for (const s of R.surfaces) {
    if (s.kind !== 'round' || !s.full || !s.hole || had.has(s) || (s.sides && s.sides < 7) || worldAxis(straight(s.axis)) < 0) continue;
    let pr;
    try { pr = cylinderFrom(R, s, true, step); } catch { continue; }
    if (!(pr.d > 0.2) || !(pr.h > 0)) continue;
    if (pr.rounding) pr = { ...pr, rounding: null };
    const [u, v] = basisFor(pr.axis), near = [];
    for (let k = 0; k < 12; k++) for (const f of [0.1, 0.5, 0.9]) { const a = (k * Math.PI) / 6, r = Math.max(s.r - 0.2, s.r / 2), h = s.lo + (s.hi - s.lo) * f; near.push([0, 1, 2].map((q) => s.c[q] + s.axis[q] * h + (u[q] * Math.cos(a) + v[q] * Math.sin(a)) * r)); }
    const w = withSinks(R, pr, step);
    out.push({ pr: w.pr, on: [s, ...w.on], H: { near, on: [s] } });
  }
  return out.sort((a, b) => b.pr.d - a.pr.d);
}

/** Points of the hole near its wall (0.2 mm inside it), at three heights: is it cut already? */
export function wallPoints(H) {
  const { pts } = H.loop, N = pts.length, [X, Y, Z] = H.X, out = [], step = Math.max(1, Math.floor(N / 12));
  for (let i = 0; i < N; i += step) {
    const a = pts[i], b = pts[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    // (the loop goes around counterclockwise: its inside is to the left)
    const u = (a[0] + b[0]) / 2 - ((b[1] - a[1]) / l) * 0.2, v = (a[1] + b[1]) / 2 + ((b[0] - a[0]) / l) * 0.2;
    for (const f of [0.1, 0.5, 0.9]) { const h = H.lo + (H.hi - H.lo) * f; out.push([0, 1, 2].map((k) => X[k] * u + Y[k] * v + Z[k] * h)); }
  }
  return out;
}

/** The equal ones together: [[item…]…]. */
export function groups(items) {
  const out = [];
  for (const x of items) { const g = out.find((l) => alike(l[0].pr, x.pr)); if (g) g.push(x); else out.push([x]); }
  return out;
}

// ---------------------------------------------------------------- how they repeat

/** n places in a row from their mean and pitch: [-1 : 2 : 1]·pitch/2, [-1 : 1]·pitch, or 0 … n − 1. */
function row(v, step, pitch0 = null) { // v: rising coordinates, evenly spaced
  const n = v.length, pitch = pitch0 ?? snapValue((v[n - 1] - v[0]) / (n - 1), step);
  let mid = v.reduce((s, x) => s + x, 0) / n;
  mid = Math.abs(mid) < OFF / 2 ? 0 : snapValue(mid, step, 0.03);
  const first = tidy(mid - (pitch * (n - 1)) / 2);
  return { n, pitch, mid, first, at: v.map((_, i) => first + i * pitch) };
}

/**
 * The ways `items` (equal pieces) repeat that include the first one, the fullest first:
 * { type: 'row' | 'grid' | 'ring' | 'list', on: indexes, … , at: the places it gives }.
 */
export function patterns(items, step = 0.1) {
  const N = items.length, w = N > 1 ? axisOf(items[0].pr) : -1;
  if (w < 0 || N > 400) return [];
  const [a, b] = w === 2 ? [0, 1] : w === 1 ? [0, 2] : [1, 2], P = items.map((x) => measuredAt(x.pr)), Q = P.map((p) => [p[a], p[b]]), z = placement(items[0].pr).t[w];
  const out = [], full = (u, v) => { const t = [0, 0, 0]; t[a] = u; t[b] = v; t[w] = z; return t; };
  const near = (u, v, lim = OFF * 2) => { let best = -1, d = lim; Q.forEach((q, i) => { const e = Math.hypot(q[0] - u, q[1] - v); if (e < d) { d = e; best = i; } }); return best; };
  const put = (o) => {
    if (new Set(o.on).size !== o.on.length || !o.on.includes(0) || o.at.length !== o.on.length) return;
    o.off = Math.max(...o.at.map((t, i) => Math.hypot(t[a] - Q[o.on[i]][0], t[b] - Q[o.on[i]][1])));
    if (o.off > OFF + 1e-9) return;
    const key = [...o.on].sort((x, y) => x - y).join();
    if (!out.some((x) => x.type === o.type && x.key === key)) out.push({ ...o, key, w, a, b, z, n: o.on.length });
  };
  /** The run through piece 0 with this pitch: indexes in order. */
  const run = (from, du, dv) => {
    const l = [from];
    for (const s of [1, -1]) for (let k = 1; k <= N; k++) { const i = near(Q[from][0] + s * k * du, Q[from][1] + s * k * dv, 0.1 + 0.02 * Math.min(k, 10)); if (i < 0 || l.includes(i)) break; if (s > 0) l.push(i); else l.unshift(i); }
    return l;
  };
  const level = (l, k) => { const v = l.map((i) => Q[i][k]); const m = (Math.min(...v) + Math.max(...v)) / 2; return Math.abs(m) < 0.03 ? 0 : snapValue(m, step, 0.03); };

  // rows, along the axes first
  const steps = [];
  for (let i = 1; i < N; i++) {
    const d = [Q[i][0] - Q[0][0], Q[i][1] - Q[0][1]], k = Math.abs(d[1]) <= 2 * OFF ? 0 : Math.abs(d[0]) <= 2 * OFF ? 1 : -1;
    if (k >= 0) d[1 - k] = 0;
    const l = run(0, d[0], d[1]);
    if (k >= 0) {
      steps.push([k, Math.abs(d[k])]);
      l.sort((x, y) => Q[x][k] - Q[y][k]);
      const r = row(l.map((x) => Q[x][k]), step), c = level(l, 1 - k);
      put({ type: 'row', dir: k, on: l, r, c, at: r.at.map((v) => (k ? full(c, v) : full(v, c))) });
    } else if (l.length > 2) {
      const n = l.length, p = [0, 1].map((q) => snapValue((Q[l[n - 1]][q] - Q[l[0]][q]) / (n - 1), step)), f = [0, 1].map((q) => snapValue(l.reduce((s, x, j) => s + Q[x][q] - j * p[q], 0) / n, step, 0.03));
      put({ type: 'slant', on: l, p, f, at: l.map((_, j) => full(f[0] + j * p[0], f[1] + j * p[1])) });
    }
  }
  // grids: a pitch along each axis, every place taken
  const du = [...new Set(steps.filter((x) => !x[0]).map((x) => tidy(x[1], 1)))], dv = [...new Set(steps.filter((x) => x[0]).map((x) => tidy(x[1], 1)))];
  for (const x of du.slice(0, 40)) for (const y of dv.slice(0, 40)) {
    let U = run(0, x, 0), V = run(0, 0, y);
    const cell = (i, j) => near(Q[i][0], Q[j][1], 0.2);
    while (U.length > 1 && V.length > 1) { // a hole missing: without its row or its column
      const bad = new Map();
      for (const i of U) for (const j of V) if (cell(i, j) < 0) { if (i) bad.set(`u${i}`, (bad.get(`u${i}`) || 0) + 1 / V.length); if (j) bad.set(`v${j}`, (bad.get(`v${j}`) || 0) + 1 / U.length); }
      if (!bad.size) break;
      const [k] = [...bad].reduce((p, q) => (q[1] > p[1] ? q : p)), at = +k.slice(1), L = k[0] === 'u' ? U : V, c = L.indexOf(0), e = L.indexOf(at);
      const cut = e < c ? L.slice(e + 1) : L.slice(0, e);
      if (k[0] === 'u') U = cut; else V = cut;
    }
    if (U.length < 2 || V.length < 2) continue;
    U.sort((i, j) => Q[i][0] - Q[j][0]); V.sort((i, j) => Q[i][1] - Q[j][1]);
    const on = V.flatMap((j) => U.map((i) => cell(i, j))), mean = (l) => l.reduce((s, v) => s + v, 0) / l.length;
    const ru = row(U.map((_, i) => mean(V.map((__, j) => Q[on[j * U.length + i]][0]))), step), rv = row(V.map((_, j) => mean(U.map((__, i) => Q[on[j * U.length + i]][1]))), step);
    put({ type: 'grid', on, ru, rv, at: rv.at.flatMap((v) => ru.at.map((u) => full(u, v))) });
  }
  // a ring: at equal angles all around; only what looks the same when turned
  if (ROUND.includes(items[0].pr.shape) && !items[0].pr.sides && N > 2 && N <= 80) {
    const seen = new Set();
    for (let i = 1; i < N; i++) for (let j = i + 1; j < N; j++) {
      const [ax, ay] = Q[0], [bx, by] = [Q[i][0] - ax, Q[i][1] - ay], [cx, cy] = [Q[j][0] - ax, Q[j][1] - ay], D = 2 * (bx * cy - by * cx);
      if (Math.abs(D) < 1e-3) continue;
      const u = ax + (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / D, v = ay + (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / D, r = Math.hypot(ax - u, ay - v);
      const key = `${u.toFixed(1)},${v.toFixed(1)},${r.toFixed(1)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const l = Q.map((q, k) => [k, Math.hypot(q[0] - u, q[1] - v), Math.atan2(q[1] - v, q[0] - u) / DEG]).filter((q) => Math.abs(q[1] - r) < 0.15), a0 = l.find((q) => q[0] === 0)[2];
      for (let n = l.length; n > 2; n--) {
        const step0 = 360 / n, on = [];
        let start = ((a0 % step0) + step0) % step0;
        if (step0 - start < 0.05) start = 0;
        start = tidy(Math.abs(start - Math.round(start)) < 0.15 ? Math.round(start) : start, 2);
        for (let k = 0; k < n; k++) { const q = near(u + r * Math.cos((start + k * step0) * DEG), v + r * Math.sin((start + k * step0) * DEG), 0.2); if (q < 0) break; on.push(q); }
        if (on.length !== n) continue;
        const c = [u, v].map((x) => (Math.abs(x) < OFF / 2 ? 0 : snapValue(x, step, 0.03))), d = snapValue(2 * r, step, 0.05);
        put({ type: 'ring', on, c, d, start, at: on.map((_, k) => full(c[0] + (d / 2) * Math.cos((start + k * step0) * DEG), c[1] + (d / 2) * Math.sin((start + k * step0) * DEG))) });
        break;
      }
    }
  }
  // on a line, unevenly: the places as a list
  for (const k of [0, 1]) {
    let l = Q.map((q, i) => i).filter((i) => Math.abs(Q[i][1 - k] - Q[0][1 - k]) <= 2 * OFF);
    while (l.length > 2 && Math.max(...l.map((i) => Q[i][1 - k])) - Math.min(...l.map((i) => Q[i][1 - k])) > 1.6 * OFF) { const m = l.reduce((s, i) => s + Q[i][1 - k], 0) / l.length; const far = l.filter(Boolean).reduce((x, y) => (Math.abs(Q[y][1 - k] - m) > Math.abs(Q[x][1 - k] - m) ? y : x)); l = l.filter((i) => i !== far); }
    if (l.length < 3) continue;
    l.sort((i, j) => Q[i][k] - Q[j][k]);
    const c = level(l, 1 - k), v = l.map((i) => snapValue(Q[i][k], step, 0.03));
    put({ type: 'list', dir: k, on: l, values: v, c, at: v.map((x) => (k ? full(c, x) : full(x, c))) });
  }
  // the most pieces first; as many: the plainer way (an even row before a list)
  const rank = { row: 0, grid: 1, ring: 2, slant: 3, list: 4 };
  const all = out.sort((x, y) => y.n - x.n || rank[x.type] - rank[y.type]);
  // (of a longer uneven row, not every pair that is in it)
  const pairs = (x) => x.n === 2 && all.some((y) => y.type === 'list' && y.on.includes(x.on[0]) && y.on.includes(x.on[1]));
  return all.filter((x) => !pairs(x)).filter((x, i, all) => !all.slice(0, i).some((y) => (x.type === y.type || x.type === 'list') && x.on.every((q) => y.on.includes(q)) && (x.type !== 'grid' || y.type === 'grid')));
}

/** What a pattern is, in words. */
export function describe(p) {
  const A = ['X', 'Y', 'Z'], f = (v) => String(tidy(v, 2));
  if (p.type === 'row') return `${p.n} along ${A[[p.a, p.b][p.dir]]}, pitch ${f(p.r.pitch)}`;
  if (p.type === 'slant') return `${p.n} in a slanting row, ${f(p.p[0])} and ${f(p.p[1])} apart`;
  if (p.type === 'grid') return `${p.ru.n} × ${p.rv.n} grid, pitch ${f(p.ru.pitch)} and ${f(p.rv.pitch)}`;
  if (p.type === 'ring') return `${p.n} in a ring, Ø ${f(p.d)}`;
  return `${p.n} along ${A[[p.a, p.b][p.dir]]}, uneven`;
}

/** All of them, as few loops as possible: [{ items, pattern | null }]. */
export function arrange(items, step = 0.1) {
  const out = [];
  let left = [...items];
  while (left.length) {
    let best = null;
    if (left.length <= 60) for (let i = 0; i < left.length; i++) { // (whichever piece it goes through)
      const l = [left[i], ...left.filter((_, j) => j !== i)], [p] = patterns(l, step);
      if (p && (!best || p.n > best.p.n)) best = { p, l };
      if (best && best.p.n === left.length) break;
    } else { const [p] = patterns(left, step); if (p) best = { p, l: left }; }
    if (!best) { if (left.length > 60) { out.push({ items: [left[0]], pattern: null }); left = left.slice(1); continue; } for (const x of left) out.push({ items: [x], pattern: null }); break; }
    const mine = best.p.on.map((i) => best.l[i]);
    out.push({ items: mine, pattern: best.p });
    left = left.filter((x) => !mine.includes(x));
  }
  return out;
}

// ---------------------------------------------------------------- the loops

/** A name whose parameters (name_pitch…) are all free. */
export function freeBase(p, want = 'holes') {
  const taken = (b) => ['pitch', 'pitch_x', 'pitch_y', 'pitch_z', 'count', 'count_x', 'count_y', 'count_z', 'circle'].some((x) => validateName(`${b}_${oneWord(x)}`, M.varList(p)));
  for (let i = 1; ; i++) { const b = i === 1 ? want : `${want}_${i}`; if (!taken(b)) return b; }
}

/**
 * Put the piece `pr` with the body as the loop(s) of `pat`; { made, top }: the loop, the
 * body. `opts`: of nodeFrom(), with `base`: the first part of the names of the parameters;
 * `frame`: the axes of the list it goes to; `after`: see place().
 */
export function placePattern(p, pr, pat, body, { base = 'holes', frame = G.identity(), after = false, ...opts } = {}) {
  const [[child], ...more] = nodesFrom(p, pr, opts), { w, a, b, z } = pat, A = 'xyz', E = (t) => parse(t);
  let top = place(p, child, body, pr.cut, after);
  M.find(p, child.id).list.push(...more.map(([n]) => n));
  const letters = pat.type === 'list' ? A[[a, b][pat.dir]] : 'ij', two = pat.type === 'grid';
  const loops = M.wrapLoops(p, [child.id, ...more.map(([n]) => n.id)], two ? 2 : 1, letters, 'zyx');
  const param = (word, v) => { const name = `${base}_${oneWord(word)}`; M.addParam(p, name, num(tidy(v, 4))); return name; };
  const plus = (c, t) => (c ? `${tidy(c, 4)} + ${t}` : t);
  const zeros = () => [num(0), num(0), num(0)], range = (L, s, e, st = 1) => Object.assign(L, { mode: 'range', start: num(s), end: typeof e === 'string' ? E(e) : num(e), step: num(st) });
  /** One loop over a row; returns the expression of the place. */
  const along = (L, r, tail) => {
    const v = L.variable, pitch = param(`pitch${tail}`, r.pitch);
    if (r.n === 2) { range(L, -1, 1, 2); return E(plus(r.mid, `${v} * ${pitch} / 2`)); }
    if (r.n === 3) { range(L, -1, 1); return E(plus(r.mid, `${v} * ${pitch}`)); }
    range(L, 0, `${param(`count${tail}`, r.n)} - 1`);
    return E(plus(r.first, `${v} * ${pitch}`));
  };
  const t0 = placement(pr).t;
  // (a profile used turned: its corner is elsewhere)
  child.translate = child.translate.map((v, k) => num(tidy(v.v - t0[k], 4)));
  for (const [n, x] of more) n.translate = placement(x).t.map((v, k) => num(tidy(v - t0[k], 4)));
  for (const L of loops) { L.translate = zeros(); L.rotate = zeros(); }
  const inner = loops[loops.length - 1], outer = loops[0], plain = inner.translate;
  if (pat.type === 'ring') {
    const v = inner.variable, count = param('count', pat.n), circle = param('circle', pat.d);
    range(inner, 0, `${count} - 1`);
    plain[a] = num(tidy(pat.c[0], 4)); plain[b] = num(tidy(pat.c[1], 4)); plain[w] = num(tidy(z, 4));
    // (turning about Y goes from Z to X: the other way round for the plane X, Z)
    inner.rotate[w] = E(w === 1 ? `${pat.start ? `${tidy(-pat.start, 2)} ` : ''}-${v} * 360 / ${count}` : plus(pat.start, `${v} * 360 / ${count}`));
    for (const n of [child, ...more.map(([x]) => x)]) n.translate[a] = E(`${circle} / 2`);
  } else {
    plain[w] = num(tidy(z, 4));
    if (pat.type === 'row') { const k = [a, b][pat.dir]; plain[k] = along(inner, pat.r, ''); plain[[a, b][1 - pat.dir]] = num(tidy(pat.c, 4)); }
    else if (pat.type === 'slant') {
      range(inner, 0, `${param('count', pat.n)} - 1`);
      [a, b].forEach((k, q) => { plain[k] = E(plus(pat.f[q], `${inner.variable} * ${param(`pitch_${A[k]}`, pat.p[q])}`)); });
    } else if (pat.type === 'grid') { plain[a] = along(inner, pat.ru, `_${A[a]}`); outer.translate[b] = along(outer, pat.rv, `_${A[b]}`); }
    else { Object.assign(inner, { mode: 'list', values: pat.values.map((v) => num(tidy(v, 4))) }); const k = [a, b][pat.dir]; plain[k] = E(inner.variable); plain[[a, b][1 - pat.dir]] = num(tidy(pat.c, 4)); }
  }
  outer.name = `${child.name} × ${pat.n}`;
  let made = outer;
  if (!frame.every((v, k) => Math.abs(v - G.identity()[k]) < 1e-9)) { // the body has axes of its own
    made = M.wrap(p, [outer.id], 'group');
    const m = G.invert(frame);
    made.translate = [m[12], m[13], m[14]].map((v) => num(tidy(v, 4)));
    made.rotate = G.eulerFromMatrix(m).map((v) => num(tidy(v, 3)));
    made.name = outer.name;
  }
  if (top === child) top = made;
  return { made, top };
}

