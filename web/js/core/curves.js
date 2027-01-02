// Curves of profiles (v003.0): points that are smooth (the outline passes through them on
// a curve) or rounded (a corner turned into an arc of radius r). OpenSCAD has no curves:
// the outline is "baked" into short straight segments, written as plain points, while a
// `// @gui profile` comment keeps the control points so that the file can be read back.
//
// A kind is stored as the third element of a control point: [x, y] corner, [x, y, 's']
// smooth, [x, y, 'r2.5'] rounded with radius 2.5, [x, y, 'r=7 + d / 2'] (v005.1) with a radius
// that is an expression; its coordinates may be expressions too. bake() takes numbers: the
// expressions are computed before (controlNumbers in model.js). No DOM.

import { num, parse, print } from './expr.js';

export const DEFAULT_RES = { step: 0.5, angle: 10 };

/** 's' → { smooth }, 'r2.5' → { r: 2.5 }, 'r=a + 1' → { r: true, expr: 'a + 1' }, anything else → null (a corner). */
export function parseKind(k) {
  if (k === 's') return { smooth: true };
  if (/^r=./.test(k || '')) return { r: true, expr: k.slice(2) };
  const m = /^r([\d.]+(?:e-?\d+)?)$/.exec(k || '');
  return m && Number(m[1]) > 0 ? { r: Number(m[1]) } : null;
}

export const kindText = (k) => {
  const p = parseKind(k);
  return !p ? 'corner' : p.smooth ? 'smooth' : p.expr ? `round ${p.expr}` : `round ${+p.r.toFixed(6)}`;
};

/** The radius of a kind as an expression (null: not round), and the kind for a radius. */
export const kindRadius = (k) => { const p = parseKind(k); return !p || !p.r ? null : p.expr ? parse(p.expr) : num(p.r); };
export const roundKind = (e) => (e.t === 'num' ? `r${+e.v.toFixed(6)}` : `r=${print(e)}`);

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => { const l = len(a); return l ? [a[0] / l, a[1] / l] : [0, 0]; };
const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };

/** A point of the centripetal Catmull-Rom segment P1 → P2 (u from 0 to 1). */
function catmullRom(P0, P1, P2, P3, u) {
  const tj = (ti, a, b) => ti + Math.max(Math.sqrt(len(sub(b, a))), 1e-6);
  const t0 = 0, t1 = tj(t0, P0, P1), t2 = tj(t1, P1, P2), t3 = tj(t2, P2, P3);
  const t = t1 + (t2 - t1) * u;
  const L = (a, b, ta, tb) => add(mul(a, (tb - t) / (tb - ta)), mul(b, (t - ta) / (tb - ta)));
  const A1 = L(P0, P1, t0, t1), A2 = L(P1, P2, t1, t2), A3 = L(P2, P3, t2, t3);
  const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
  return L(B1, B2, t1, t2);
}

/** The points drawn so far, without repeating one. */
function pen() {
  const out = [];
  const push = (q) => {
    const v = [r3(q[0]), r3(q[1])];
    const last = out[out.length - 1];
    if (!last || last[0] !== v[0] || last[1] !== v[1]) out.push(v);
  };
  return { out, push };
}

/**
 * The rounds of control points as they fit: { fillet: [{ r, t (from the corner to where the arc
 * begins), theta, u, v } | null], smooth(i), curved(i) (is edge i → i + 1 a curve?), at(i) }.
 */
export function roundings(ctrl, warnings = [], reduced = []) {
  const n = ctrl.length;
  const P = ctrl.map((c) => [c[0], c[1]]);
  const K = ctrl.map((c) => parseKind(c[2]));
  const smooth = (i) => !!(K[(i + n) % n] && K[(i + n) % n].smooth);
  const curved = (i) => smooth(i) || smooth(i + 1); // segment i: point i → point i + 1
  const at = (i) => P[(i + n) % n];
  // the tangent lengths of rounded corners, limited by the edges they sit on
  const fillet = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (!K[i] || !K[i].r) continue;
    if (curved(i - 1) || curved(i)) { warnings.push(`point ${i + 1}: a rounded corner needs straight edges on both sides (a smooth neighbour makes them curves): left sharp`); continue; }
    const u = norm(sub(at(i - 1), P[i])), v = norm(sub(at(i + 1), P[i]));
    const cos = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]));
    const theta = Math.acos(cos); // the angle between the two edges
    if (theta < 1e-6 || Math.PI - theta < 1e-6) continue; // no corner to round
    fillet[i] = { u, v, theta, r: K[i].r };
  }
  for (let i = 0; i < n; i++) {
    const f = fillet[i];
    if (!f) continue;
    // an edge shared with another rounded corner gives each half of it
    const room = (j, other) => len(sub(at(j), P[i])) * (fillet[(j + n) % n] ? 0.5 : 1) * (other ? 1 : 1);
    const avail = Math.min(room(i - 1), room(i + 1));
    let t = f.r / Math.tan(f.theta / 2);
    if (t > avail * (1 + 1e-6) + 1e-6) { // stored numbers have 6 decimals
      const r = avail * Math.tan(f.theta / 2);
      // not an error: the largest radius that fits is used (v004.0: a note, with a fix)
      if (t > avail + 0.003) reduced.push({ i, r: f.r, used: r }); // (points hold 3 decimals: less is no reason to tell)
      f.r = r;
      t = avail;
    }
    f.t = t;
  }
  return { fillet, smooth, curved, at };
}

/**
 * Bake a closed outline of control points [[x, y, kind?], …] (numbers) into plain points.
 * res = { step: longest segment (mm), angle: largest turn per segment (degrees) }.
 * Returns { points: [[x, y], …] (3 decimals), warnings: [text] }.
 */
export function bake(ctrl, res = DEFAULT_RES) {
  const n = ctrl.length;
  const P = ctrl.map((c) => [c[0], c[1]]);
  const K = ctrl.map((c) => parseKind(c[2]));
  const step = Math.max(Number(res.step) || DEFAULT_RES.step, 0.01);
  const maxTurn = (Math.min(Math.max(Number(res.angle) || DEFAULT_RES.angle, 0.5), 90) * Math.PI) / 180;
  const warnings = [];
  const reduced = []; // rounds too large for their edges: [{ i, r (asked), used }]
  const { fillet, smooth, curved, at, out, push } = { ...roundings(ctrl, warnings, reduced), ...pen() };

  for (let i = 0; i < n; i++) {
    const f = fillet[i];
    if (f && f.t > 1e-9) {
      // the arc from the edge coming in to the edge going out
      const T1 = add(P[i], mul(f.u, f.t)), T2 = add(P[i], mul(f.v, f.t));
      const bis = norm(add(f.u, f.v));
      const C = add(P[i], mul(bis, f.r / Math.sin(f.theta / 2)));
      const a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]);
      let d = Math.atan2(T2[1] - C[1], T2[0] - C[0]) - a1;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      const k = Math.max(1, Math.ceil(Math.max(Math.abs(d) / maxTurn, (f.r * Math.abs(d)) / step)));
      for (let s = 0; s <= k; s++) { const a = a1 + (d * s) / k; push([C[0] + f.r * Math.cos(a), C[1] + f.r * Math.sin(a)]); }
    } else {
      push(P[i]);
    }
    if (!curved(i)) continue;
    // a smooth point is passed through; a corner end leaves along the chord
    const P1 = P[i], P2 = at(i + 1);
    const P0 = smooth(i) ? at(i - 1) : sub(mul(P1, 2), P2);
    const P3 = smooth(i + 1) ? at(i + 2) : sub(mul(P2, 2), P1);
    // how many pieces: by length and by turning
    const PROBE = 64;
    const probe = [], cum = [0];
    for (let s = 0; s <= PROBE; s++) probe.push(catmullRom(P0, P1, P2, P3, s / PROBE));
    let L = 0, turn = 0;
    for (let s = 1; s < probe.length; s++) {
      L += len(sub(probe[s], probe[s - 1]));
      cum.push(L);
      if (s > 1) {
        const a = sub(probe[s - 1], probe[s - 2]), b = sub(probe[s], probe[s - 1]);
        turn += Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]));
      }
    }
    const k = Math.min(Math.max(Math.ceil((L / step) * 1.02), Math.ceil(turn / maxTurn), 1), 1000);
    // pieces of equal length along the curve
    for (let s = 1, j = 1; s < k; s++) {
      const want = (L * s) / k;
      while (j < PROBE && cum[j] < want) j++;
      const u = (j - 1 + (want - cum[j - 1]) / Math.max(cum[j] - cum[j - 1], 1e-12)) / PROBE;
      push(catmullRom(P0, P1, P2, P3, u));
    }
  }
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return { points: out, warnings, reduced };
}

/**
 * Points whose kind breaks the rules (v003.0): a round point needs straight edges, so it
 * cannot sit next to a smooth one. Returns [{ i, why }] (one per round point).
 */
export function kindProblems(ctrl) {
  const n = ctrl.length, out = [];
  for (let i = 0; i < n; i++) {
    const k = parseKind(ctrl[i][2]);
    if (!k || !k.r) continue;
    const s = [i - 1, i + 1].map((j) => (j + n) % n).sort((a, b) => a - b).filter((j) => { const q = parseKind(ctrl[j][2]); return q && q.smooth; });
    if (s.length) out.push({ i, why: `point ${i + 1} is round and point${s.length > 1 ? 's' : ''} ${s.map((j) => j + 1).join(' and ')} next to it ${s.length > 1 ? 'are' : 'is'} smooth: a round point needs straight edges (Fillet adds corner points between them)` });
  }
  return out;
}

/**
 * Fillet (v003.0): each corner point in `idx` gets a corner point on each of its edges,
 * at distance d from it, and becomes round with the radius whose arc ends exactly on them
 * (r = d · tan(α/2), α the angle between the edges). d is cut to half the shorter edge.
 * A point is refused when it is not a corner, or when its edges are in line. The new points sit on the straight lines toward the neighbours, whatever their kind,
 * so a round point between smooth ones gets straight edges. ctrl: [[x, y, kind?], …] numbers. Returns { points, done: [new index of each
 * rounded point], refused: [{ i, why }], cut: [{ i, d }] } (i: original index).
 */
export function filletCorners(ctrl, idx, d) {
  const n = ctrl.length;
  const at = (i) => ctrl[(i + n) % n];
  const plan = new Map(), refused = [], cut = [];
  for (const i of [...new Set(idx)].sort((a, b) => a - b)) {
    const P = ctrl[i];
    if (!P) continue;
    if (parseKind(P[2])) { refused.push({ i, why: `already ${kindText(P[2])}` }); continue; }
    const a = sub(at(i - 1), P), b = sub(at(i + 1), P);
    const la = len(a), lb = len(b);
    if (la < 1e-9 || lb < 1e-9) { refused.push({ i, why: 'it sits on its neighbour' }); continue; }
    const u = norm(a), v = norm(b);
    const theta = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    if (theta < 1e-3 || Math.PI - theta < 1e-3) { refused.push({ i, why: 'its edges are in line: no corner to round' }); continue; }
    const t = Math.min(d, la / 2, lb / 2);
    if (t < d - 1e-9) cut.push({ i, d: +t.toFixed(6) });
    plan.set(i, { u, v, t, r: t * Math.tan(theta / 2) });
  }
  const r6 = (x) => { const y = +x.toFixed(6); return Object.is(y, -0) ? 0 : y; };
  const out = [], done = [], from = []; // from (v005.1): the point each one comes from
  const push = (q, i) => {
    const last = out[out.length - 1];
    // two corners cut to half of the edge they share give the same point once
    if (last && last.length === 2 && q.length === 2 && last[0] === q[0] && last[1] === q[1]) return;
    out.push(q);
    from.push(i);
  };
  for (let i = 0; i < n; i++) {
    const f = plan.get(i), P = ctrl[i];
    if (!f) { push(P.slice(), i); continue; }
    push([r6(P[0] + f.u[0] * f.t), r6(P[1] + f.u[1] * f.t)], i);
    done.push(out.length);
    push([P[0], P[1], `r${r6(f.r)}`], i);
    push([r6(P[0] + f.v[0] * f.t), r6(P[1] + f.v[1] * f.t)], i);
  }
  // the last point added may be the same as the first
  const f0 = out[0], fl = out[out.length - 1];
  if (out.length > 3 && f0.length === 2 && fl.length === 2 && f0[0] === fl[0] && f0[1] === fl[1]) { out.pop(); from.pop(); }
  return { points: out, done, refused, cut, from };
}

/**
 * Remove points that are within `tol` of the line through their neighbours, the nearest
 * first, keeping at least 3. `keep(i)` says which points must stay (e.g. those holding
 * expressions). Returns the indices kept.
 */
export function simplify(pts, tol, keep = () => false) {
  let idx = pts.map((_, i) => i);
  const dist = (p, a, b) => {
    const d = sub(b, a), L = d[0] * d[0] + d[1] * d[1];
    if (!L) return len(sub(p, a));
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L));
    return len(sub(p, add(a, mul(d, t))));
  };
  for (;;) {
    if (idx.length <= 3) break;
    let best = -1, bd = tol;
    for (let k = 0; k < idx.length; k++) {
      if (keep(idx[k])) continue;
      const a = pts[idx[(k - 1 + idx.length) % idx.length]], b = pts[idx[(k + 1) % idx.length]];
      const d = dist(pts[idx[k]], a, b);
      if (d <= bd) { bd = d; best = k; }
    }
    if (best < 0) break;
    idx = idx.filter((_, k) => k !== best);
  }
  return idx;
}

// ---------------------------------------------------------------- the @gui comment

// (v005.1: an expression is written in braces: { 42 + deltaX })
const fmtN = (v) => (typeof v === 'object' ? (v.t === 'num' ? fmtN(v.v) : `{${print(v)}}`) : String(+Number(v).toFixed(6)));

/** The comment lines that describe a curved profile (without the leading //). ctrl: numbers or expressions. */
export function guiLines(ctrl, res = DEFAULT_RES) {
  const items = ctrl.map((c) => {
    const p = parseKind(c[2]);
    return `${fmtN(c[0])} ${fmtN(c[1])}${!p ? '' : p.smooth ? ' smooth' : ` round ${fmtN(p.expr ? parse(p.expr) : p.r)}`}`;
  });
  const lines = [`@gui profile  step ${fmtN(res.step)}  angle ${fmtN(res.angle)}`];
  let cur = '';
  items.forEach((it, i) => {
    const piece = `${it}${i < items.length - 1 ? ',' : ''}`;
    if (cur && `@gui points   ${cur} ${piece}`.length > 84) { lines.push(`@gui points   ${cur}`); cur = piece; }
    else cur = cur ? `${cur} ${piece}` : piece;
  });
  if (cur) lines.push(`@gui points   ${cur}`);
  return lines;
}

/**
 * The @gui lines of a comment → { res, ctrl: [[x, y, kind?], …] } (numbers, or expressions), or null
 * when there are none or they cannot be read.
 */
export function readGuiLines(lines) {
  const head = lines.map((l) => /^@gui\s+profile\b(.*)$/.exec(l.trim())).find(Boolean);
  const pts = lines.map((l) => /^@gui\s+points\b(.*)$/.exec(l.trim())).filter(Boolean).map((m) => m[1]).join(' ');
  if (!head || !pts.trim()) return null;
  const res = { ...DEFAULT_RES };
  const st = /\bstep\s+([\d.]+)/.exec(head[1]), an = /\bangle\s+([\d.]+)/.exec(head[1]);
  if (st) res.step = Number(st[1]);
  if (an) res.angle = Number(an[1]);
  const ctrl = [];
  const V = String.raw`(-?[\d.]+(?:e-?\d+)?|\{[^{}]*\})`, ITEM = new RegExp(String.raw`^${V}\s+${V}(?:\s+(smooth|round\s+${V}))?$`);
  const value = (x) => { if (x[0] !== '{') return Number(x); const e = parse(x.slice(1, -1)); return e.t === 'num' ? e.v : e; };
  // (a comma inside braces belongs to the expression)
  for (const item of (pts.match(/(?:\{[^{}]*\}|[^,{}])+/g) || []).map((x) => x.trim()).filter(Boolean)) {
    const m = ITEM.exec(item);
    if (!m) return null;
    let pt;
    try {
      pt = [value(m[1]), value(m[2])];
      if (m[3] === 'smooth') pt.push('s');
      else if (m[4]) { const r = value(m[4]); pt.push(typeof r === 'object' ? roundKind(r) : `r${m[4]}`); }
    } catch { return null; }
    if (!pt.slice(0, 2).every((v) => typeof v === 'object' || Number.isFinite(v))) return null;
    ctrl.push(pt);
  }
  return ctrl.length >= 3 ? { res, ctrl } : null;
}

/** Do two lists of plain points agree (to the 3 decimals they are written with)? */
export function samePoints(a, b) {
  return a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i][0]) < 6e-4 && Math.abs(p[1] - b[i][1]) < 6e-4);
}

// ---------------------------------------------------------------- fitting a traced outline (v003.0)

import { simplifyClosed, segmentDistance } from './polygon2d.js';

/**
 * Control points for a dense closed outline (a trace): smooth points, with corners where it
 * turns sharply (and, with `axis`, at the points on x = 0, so that the cut along the Z axis
 * stays straight), added where the curve strays, until every traced point is within `tol`
 * of the baked curve (or `maxPoints` is reached). Returns [[x, y, 's'?], …].
 */
export function fitSmooth(dense, tol, { axis = false, res = DEFAULT_RES, corner = 40, maxPoints = 400 } = {}) {
  const n = dense.length;
  if (n < 4) return dense.map((p) => [p[0], p[1]]);
  let idx = simplifyClosed(dense, tol * 1.5);
  const onAxis = (p) => axis && Math.abs(p[0]) < 1e-6;
  const kindAt = (k, ids) => {
    const p = dense[ids[k]], a = dense[ids[(k - 1 + ids.length) % ids.length]], b = dense[ids[(k + 1) % ids.length]];
    if (onAxis(p)) return null;
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]];
    const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) * 180 / Math.PI;
    return turn > corner ? null : 's';
  };
  const build = (ids) => ids.map((i, k) => { const kd = kindAt(k, ids); return kd ? [dense[i][0], dense[i][1], kd] : [dense[i][0], dense[i][1]]; });
  const step = Math.max(1, Math.floor(n / 1500)); // the traced points checked
  for (let round = 0; round < 80 && idx.length < maxPoints; round++) {
    const ctrl = build(idx);
    const curve = bake(ctrl, res).points;
    // the traced point farthest from the curve
    let worst = -1, wd = tol;
    for (let j = 0; j < n; j += step) {
      let d = Infinity;
      for (let s = 0; s < curve.length && d > wd; s++) d = Math.min(d, segmentDistance(dense[j], curve[s], curve[(s + 1) % curve.length]).d);
      if (d > wd) { wd = d; worst = j; }
    }
    if (worst < 0) return ctrl;
    if (idx.includes(worst)) break;
    idx = [...idx, worst].sort((a, b) => a - b);
  }
  return build(idx);
}
