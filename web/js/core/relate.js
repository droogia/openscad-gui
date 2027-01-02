// "Make parametric" (v005.0): an object made of plain numbers, as STL rebuild leaves it,
// becomes one whose numbers have names and depend on each other:
//   - the sizes of its main solid are parameters (body_x, body_y, body_z);
//   - places are written from its middle when a piece is centred, else from its nearest
//     edge (body_y / 2 - hole_from_end);
//   - cuts that go through follow the thickness; pockets have a depth;
//   - the same number for the same kind of thing is one parameter;
//   - pieces mirrored about the middle, or repeated evenly, become a loop;
//   - outlines that are equal, also turned or upside down, share one profile;
//   - pieces that the user says belong together (a hook, an opening…) move with one number
//     (v005.1): they go in groups with that place, and their own places are inside it. What
//     is mirrored or repeated is found by together.js. When it has an axis of rotation, its
//     places are measured from that axis;
//   - measures of a feature that are almost the same are pointed out (near), and become one
//     when the user says so (same). Only this changes the shape.
// Only plain numbers are touched, and nothing moves: relate() works on a copy, and
// sameSolid() tells whether the two draw the same.

import * as G from './geometry.js';
import * as M from './model.js';
import { num, parse, print, references } from './expr.js';
import { numbered, oneWord, validateName } from './params.js';
import { knownProfile, placement } from './rebuild.js';
import { together } from './together.js';

const EPS = 2e-3;
const tidy = (v, d = 4) => +v.toFixed(d) + 0;
const near = (a, b, t = EPS) => Math.abs(a - b) <= t;
const isNum = (e) => !!e && e.t === 'num';
const AX = ['x', 'y', 'z'];

const half = (t) => (Number.isFinite(+t) ? String(tidy(+t / 2)) : `${t} / 2`);

/** Text of c + rest, c a number (none when 0). */
const plus = (a, b) => (Number.isFinite(+a) && Number.isFinite(+b) ? String(tidy(+a + +b)) : a === '0' || a === '' ? b : b.startsWith('-') ? `${a} - ${b.slice(1)}` : `${a} + ${b}`);
const minus = (a, b) => (Number.isFinite(+a) && Number.isFinite(+b) ? String(tidy(+a - +b)) : a === '0' || a === '' ? `-${b}` : `${a} - ${b}`);
const add0 = (a, v) => { v = tidy(v); return Number.isFinite(+a) ? String(tidy(+a + v)) : v === 0 ? a : v < 0 ? `${a} - ${-v}` : `${a} + ${v}`; };

// ---------------------------------------------------------------- what a piece is

/** Local axis under each world axis, with its sign: [{ j, s }×3], or null when it is not square. */
function axesOf(r) {
  if (!r.every((a) => near(a / 90, Math.round(a / 90), 1e-6))) return null;
  const m = G.rotationXYZ(r.map((a) => Math.round(a / 90) * 90)), out = [];
  for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) if (Math.abs(m[j * 4 + k]) > 0.5) out[k] = { j, s: Math.sign(m[j * 4 + k]) };
  return out;
}

/**
 * A primitive with plain sizes: { kind, dims: { 0..2: slot }, all: other slots, ext: local
 * [from, to] ×3, mid: [is it centred on its origin?] ×3 }. A slot: { get, set, v }.
 */
function pieceOf(p, n) {
  const val = (e) => M.valueOf(p, e), S = Object.fromEntries(M.slots(n).map((s) => [s.key, s])), slot = (k) => ({ get: S[k].get, set: S[k].set, v: val(S[k].get()) });
  const like = n.type === 'libcall' ? M.likeNode(n) : n;
  if (!like || n.condition) return null;
  const lib = n.type === 'libcall';
  if (like.type === 'cube') {
    const key = (j) => (lib ? `arg.${n.like?.map?.size || 'size'}.${j}` : `size.${AX[j]}`), v = like.size.map(val);
    const dims = {};
    for (let j = 0; j < 3; j++) if (S[key(j)]) dims[j] = { ...slot(key(j)), what: 'side' };
    return { kind: 'box', dims, all: [], ext: v.map((x) => (like.center ? [-x / 2, x / 2] : [0, x])), mid: [0, 1, 2].map(() => !!like.center) };
  }
  if (like.type === 'cylinder') {
    const d = lib ? (n.args.d !== undefined ? 'arg.d' : 'arg.r') : 'r', h = lib ? 'arg.h' : 'h';
    const R = like.taper ? Math.max(val(like.r1), val(like.r2)) / (like.diameter ? 2 : 1) : val(like.r) / (like.diameter ? 2 : 1), H = val(like.h);
    const all = like.taper ? (lib ? [] : [['r1', 'bottom'], ['r2', 'top']].map(([k, w]) => ({ ...slot(k), what: n.diameter ? `d_${w}` : `r_${w}` }))) : S[d] ? [{ ...slot(d), what: (lib ? d === 'arg.d' : n.diameter) ? 'd' : 'r' }] : [];
    return { kind: 'round', dims: S[h] ? { 2: { ...slot(h), what: 'side' } } : {}, all, ext: [[-R, R], [-R, R], like.center ? [-H / 2, H / 2] : [0, H]], mid: [true, true, !!like.center] };
  }
  if (like.type === 'sphere') {
    const R = val(like.r) / (like.diameter ? 2 : 1);
    return { kind: 'ball', dims: {}, all: lib ? [] : [{ ...slot('r'), what: n.diameter ? 'd' : 'r' }], ext: [0, 1, 2].map(() => [-R, R]), mid: [true, true, true] };
  }
  if (n.type === 'torus') {
    const R = val(n.r) + val(n.r2), q = val(n.r2);
    return { kind: 'ball', dims: {}, all: [{ ...slot('r'), what: 'ring_r' }, { ...slot('r2'), what: 'tube_r' }], ext: [[-R, R], [-R, R], [-q, q]], mid: [true, true, true] };
  }
  if ((n.type === 'prism' || n.type === 'revolve') && !n.choice && !n.twist && !n.scaleTop && !n.offset) {
    const pr = n.profile ? M.findProfile(p, n.profile) : { points: n.points };
    if (!pr) return null;
    const P = pr.points.map((q) => [val(q[0]), val(q[1])]), b = [0, 1].map((k) => [Math.min(...P.map((q) => q[k])), Math.max(...P.map((q) => q[k]))]);
    if (n.type === 'revolve') { const r = b[0][1]; return { kind: 'ball', dims: {}, all: [], ext: [[-r, r], [-r, r], b[1]], mid: [true, true, false] }; }
    const H = val(n.h);
    return { kind: 'outline', dims: { 2: { ...slot('h'), what: 'side' } }, all: [], ext: [...b, n.center ? [-H / 2, H / 2] : [0, H]], mid: [near(b[0][0], -b[0][1]), near(b[1][0], -b[1][1]), !!n.center] };
  }
  return null;
}

/** The number in a place like 3, or 3 + i * pitch: { get, set, v } or null. */
function constantOf(list, k) {
  const e = list[k];
  if (isNum(e)) return { v: e.v, set: (t) => { list[k] = parse(t); } };
  if (e.t === 'bin' && (e.op === '+' || e.op === '-') && isNum(e.a)) return { v: e.a.v, set: (t) => { const q = parse(t); list[k] = { ...e, a: q }; } };
  return null;
}

/**
 * The pieces below `top` that only unions, differences, groups and loops hold, without
 * turning them: [{ node, chain, cut, list, piece, axes, lo, hi }] (lo, hi in the axes of top).
 */
function piecesOf(p, top) {
  const out = [], zero = (l) => l.every((e) => isNum(e) && e.v === 0);
  const rec = (n, chain, cut, list) => {
    if (!n.visible || (n.modifier && n.modifier !== '#') || n.condition) return;
    if (n.children) {
      if (n.type === 'for') { if (!zero(n.rotate) && n.children.length) { rec(n.children[0], [...chain, n, null], cut, n.children); return; } } else if (!['union', 'difference', 'group'].includes(n.type) || (n !== top && !(zero(n.translate) && zero(n.rotate)))) return;
      if (n.type === 'for') { n.children.forEach((c, i) => rec(c, i ? [...chain, n, null] : [...chain, n], cut, n.children)); return; }
      n.children.forEach((c, i) => rec(c, chain, n.type === 'difference' && i ? !cut : cut, n.children));
      return;
    }
    const piece = pieceOf(p, n);
    if (!piece || !n.rotate.every((e) => isNum(e))) return;
    const axes = axesOf(n.rotate.map((e) => e.v));
    const x = { node: n, chain: [...chain.filter(Boolean), n], loose: !chain.includes(null) && !!axes, cut, list, piece, axes };
    out.push(x);
  };
  rec(top, [], false, null);
  return out;
}

/** Where a piece is along world axis k: { lo, hi } (of its first place in a loop), and the number that says so. */
function spanOf(x, k) {
  const { j, s } = x.axes[k], [a, b] = x.piece.ext[j];
  let at = 0, slot = null, bad = false;
  for (const n of x.chain) {
    const c = constantOf(n.translate, k);
    if (!c) { if (references(n.translate[k]).size && !(n.type === 'for')) bad = true; if (n.type === 'for') { const e = n.translate[k]; if (!(e.t === 'bin' && ['*', '/'].includes(e.op))) bad = true; else x.spread = { ...(x.spread || {}), [k]: true }; } continue; }
    at += c.v;
    if (c.v !== 0 && slot && slot.v !== 0) bad = true; // two numbers for one place
    if (!slot || c.v !== 0) slot = c;
  }
  return { lo: at + (s > 0 ? a : -b), hi: at + (s > 0 ? b : -a), slot: bad ? null : slot, s, j };
}

// ---------------------------------------------------------------- holes of the main outline

/** The holes in the outline of the main solid become cuts of their own: they can be placed, shared, repeated. */
function splitHoles(p, top, body) {
  const n = body.node, pr = n.type === 'prism' && n.profile ? M.findProfile(p, n.profile) : null;
  if (!pr || !pr.holes?.length || n.choice || n.twist || n.scaleTop || n.offset || n.center || !isNum(n.h) || ![...n.translate, ...n.rotate].every(isNum) || M.profileUsers(p, pr.name).nodes.length > 1) return 0;
  if (!pr.holes.every((x) => x.points.every((q) => isNum(q[0]) && isNum(q[1])))) return 0;
  const m = G.nodeMatrix(n.translate.map((e) => e.v), n.rotate.map((e) => e.v)), holes = pr.holes;
  delete pr.holes;
  const D = M.wrap(p, [n.id], 'difference');
  D.name = `${n.name} with its holes`;
  for (const x of holes) {
    const low = [0, 1].map((k) => Math.min(...x.points.map((q) => q[k].v)));
    const q = M.addProfile(p, M.freeName(p, 'cut_outline'), x.points.map((v) => [num(tidy(v[0].v - low[0])), num(tidy(v[1].v - low[1])), ...(v[2] ? [v[2]] : [])]));
    if (x.res || pr.res) q.res = { ...(x.res || pr.res) };
    const c = M.makeNode(p, 'prism');
    delete c.points;
    Object.assign(c, { name: 'Cut outline', profile: q.name, center: false, h: num(tidy(n.h.v + 2)), rotate: n.rotate.map((e) => ({ ...e })), translate: G.applyPoint(m, [low[0], low[1], -1]).map((v) => num(tidy(v))) });
    D.children.push(c);
  }
  return holes.length;
}

// ---------------------------------------------------------------- equal outlines

/** One profile for outlines that are the same, also turned or mirrored. Returns how many went. */
function mergeProfiles(p, top) {
  let gone = 0;
  const used = [...M.walk([top])].map(({ node }) => node).filter((n) => n.type === 'prism' && n.profile && !n.choice && !n.twist && !n.scaleTop && !n.offset && !n.center && isNum(n.h) && [...n.translate, ...n.rotate].every(isNum));
  const names = [...new Set(used.map((n) => n.profile))];
  for (const name of names) {
    const pr = M.findProfile(p, name), i = (p.profiles || []).indexOf(pr);
    if (!pr || i < 1) continue;
    const plain = (l) => l.every((q) => isNum(q[0]) && isNum(q[1])), val = (l) => l.map((q) => [q[0].v, q[1].v, ...(q[2] ? [q[2]] : [])]);
    if (![pr.points, ...(pr.holes || []).map((h) => h.points)].every(plain)) continue;
    const users = used.filter((n) => n.profile === name);
    if (users.length !== M.profileUsers(p, name).nodes.length) continue;
    const low = [0, 1].map((k) => Math.min(...pr.points.map((q) => q[k].v)));
    const back = (l) => val(l).map((q) => [q[0] - low[0], q[1] - low[1], ...q.slice(2)]);
    let all = true;
    const done = users.map((n) => {
      const k = knownProfile({ ...p, profiles: p.profiles.slice(0, i) }, { shape: 'prism', X: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], zero: low, lo: 0, h: n.h.v, points: back(pr.points), holes: (pr.holes || []).map((h) => back(h.points)) });
      if (!k) { all = false; return null; }
      const m = G.multiply(G.nodeMatrix(n.translate.map((e) => e.v), n.rotate.map((e) => e.v)), placement(k.pr).world);
      return () => { n.profile = k.profile.name; n.translate = [m[12], m[13], m[14]].map((v) => num(tidy(v))); n.rotate = G.eulerFromMatrix(m).map((v) => num(tidy(v, 3) === -180 ? 180 : tidy(v, 3))); };
    });
    if (!all) continue;
    done.forEach((f) => f());
    if (!M.profileUsers(p, name).nodes.length && !M.profileUsers(p, name).inFile) M.deleteProfile(p, name);
    gone++;
  }
  return gone;
}

// ---------------------------------------------------------------- loops

/** What makes two pieces the same but for their place. */
const alikeKey = (n) => JSON.stringify(n, (k, v) => (['id', 'name', 'locked', 'note'].includes(k) ? undefined : k === 'translate' && v === n.translate ? undefined : v));

/**
 * Pieces of one list that are alike become loops: mirrored about the middle `mid` of the
 * body, evenly in a row, or two next to each other. Returns the loops:
 * [{ node, k, type: 'pair' | 'row' | 'close', v, n, first }] and leaves plain numbers in them.
 */
function makeLoops(p, top, body, mids, notes, only = () => true) {
  const loops = new Map();
  for (let pass = 0; pass < 6; pass++) {
    const all = piecesOf(p, top).filter((x) => x.loose && x.node.id !== body?.node.id && only(x));
    // the outermost node of each piece that this function may repeat
    const items = all.map((x) => ({ x, n: x.chain[0] })).filter(({ x, n }) => n.translate.every(isNum) || loops.has(n.id));
    const lists = new Map();
    for (const it of items) {
      const l = listOf(p, it.n.id);
      if (!l || (l.parent?.type === 'difference' && l.index === 0)) continue;
      it.parent = l.list;
      const key = `${l.parent ? l.parent.id : 0}|${alikeKey(it.n)}`;
      if (!lists.has(key)) lists.set(key, []);
      if (!lists.get(key).some((q) => q.n === it.n)) lists.get(key).push(it);
    }
    let did = false;
    const at = (it) => [0, 1, 2].map((k) => (isNum(it.n.translate[k]) ? it.n.translate[k].v : null));
    const best = [];
    for (const group of lists.values()) {
      if (group.length < 2) continue;
      for (let k = 0; k < 3; k++) {
        const lines = new Map();
        for (const it of group) {
          const t = at(it);
          if (t[k] === null) continue;
          const key = t.map((v, q) => (q === k ? '' : v === null ? print(it.n.translate[q]) : Math.round(v * 500))).join();
          if (!lines.has(key)) lines.set(key, []);
          lines.get(key).push({ it, v: t[k], c: (({ lo, hi }) => (lo + hi) / 2)(spanOf(it.x, k)), size: (({ lo, hi }) => hi - lo)(spanOf(it.x, k)) });
        }
        for (const line of lines.values()) {
          if (line.length < 2) continue;
          line.sort((a, b) => a.v - b.v);
          const n = line.length, gap = (line[n - 1].v - line[0].v) / (n - 1);
          if (gap < 0.05) continue; // (one on the other)
          if (n > 2 && line.every((q, i) => near(q.v, line[0].v + i * gap, 0.011))) { best.push({ k, type: 'row', of: line, gap, rank: 100 + n }); continue; }
          for (const a of line) { const b = line.find((q) => q.v > a.v && near(q.c - mids[k], mids[k] - a.c, 0.011)); if (b && b.v - a.v > 0.05) best.push({ k, type: 'pair', of: [a, b], gap: b.v - a.v, rank: 50 }); }
          for (let i = 0; i + 1 < n; i++) if (line[i + 1].v - line[i].v > 0.05 && line[i + 1].v - line[i].v < 3 * line[i].size) best.push({ k, type: 'close', of: [line[i], line[i + 1]], gap: line[i + 1].v - line[i].v, rank: 40 - (line[i + 1].v - line[i].v) / 1e4 });
        }
      }
    }
    const taken = new Set();
    for (const b of best.sort((x, y) => y.rank - x.rank)) {
      const nodes = b.of.map((q) => q.it.n);
      if (nodes.some((n) => taken.has(n.id))) continue;
      nodes.forEach((n) => taken.add(n.id));
      const [first, ...others] = nodes, own = b.of[0].v - b.of[0].c, n = nodes.length;
      const [L] = M.wrapLoops(p, [first.id], 1, 'ijk'.slice(0, 3), 'xyz');
      const inside = (q) => [...M.walk([q])].map(({ node }) => node).filter((q2) => !q2.children).map((q2) => q2.id), mine = inside(first);
      for (const o of others) inside(o).forEach((g, i) => { if (mine[i] !== undefined) notes.gone[mine[i]] = [...(notes.gone[mine[i]] || []), g, ...(notes.gone[g] || [])]; });
      M.remove(p, others.map((q) => q.id));
      const mean = b.of.reduce((s, q) => s + q.c, 0) / n, mid = near(mean, mids[b.k], 0.011) ? mids[b.k] : mean;
      Object.assign(L, { name: `${first.name} × ${n}`, translate: [num(0), num(0), num(0)], rotate: [num(0), num(0), num(0)] });
      // the piece keeps the way from its middle to its origin, the loop has the places
      for (let q = 0; q < 3; q++) if (q !== b.k && isNum(first.translate[q])) { L.translate[q] = first.translate[q]; first.translate[q] = num(0); }
      first.translate[b.k] = num(tidy(own));
      const odd = n % 2, half = (n - 1) / 2;
      if (n === 2) Object.assign(L, { mode: 'range', start: num(-1), end: num(1), step: num(2) });
      else if (odd) Object.assign(L, { mode: 'range', start: num(-half), end: num(half), step: num(1) });
      else Object.assign(L, { mode: 'range', start: num(0), end: num(n - 1), step: num(1) });
      const base = tidy(odd || n === 2 ? mid : mean - half * b.gap), step = n === 2 ? tidy(b.gap / 2) : tidy(b.gap);
      L.translate[b.k] = parse(base ? `${base} + ${L.variable} * ${step}` : `${L.variable} * ${step}`);
      loops.set(L.id, { node: L, piece: first, own: tidy(own), k: b.k, type: b.type, n, v: step, base, centred: near(mean, mids[b.k], 0.011), size: b.of[0].size });
      notes.loops += 1; notes.merged += n - 1;
      did = true;
    }
    if (!did) break;
  }
  return loops;
}

/** Move all of a list by D, in the plain numbers of its pieces; false (and nothing done) when they are not plain. */
function shift(list, D) {
  const todo = [], still = (n) => [...n.translate, ...n.rotate].every((e) => isNum(e) && e.v === 0);
  const rec = (n) => {
    if (n.children && n.type !== 'for' && ['union', 'difference', 'intersection', 'group', 'hull'].includes(n.type) && still(n)) return n.children.every(rec);
    return D.every((d, k) => {
      if (!d) return true;
      if (isNum(n.translate[k])) { todo.push(() => { n.translate[k] = num(tidy(n.translate[k].v + d)); }); return true; }
      if (n.type !== 'for') return false;
      const c = constantOf(n.translate, k);
      todo.push(() => { if (c) c.set(String(tidy(c.v + d))); else n.translate[k] = parse(`${tidy(d)} + ${print(n.translate[k])}`); });
      return true;
    });
  };
  if (!list.every(rec)) return false;
  todo.forEach((t) => t());
  return true;
}

function listOf(p, id) { try { return M.find(p, id); } catch { return null; } }

// ---------------------------------------------------------------- the parameters

const WORDS = { box: ['block', 'pocket'], round: ['boss', 'hole'], ball: ['ball', 'hollow'], outline: ['block', 'cut'] };

/** A name for the parameters of a piece: from the name it was given, else what it is. */
function baseOf(x) {
  const t = x.node.name.replace(/[\d.×]+/g, ' ').trim().toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '');
  const plain = /^(cube|cylinder|sphere|torus|prism|revolved|revolve|library_shape|outline|cut_outline|turned_part|rounded_cube|rounded_cylinder|regular_prism|)$/;
  return plain.test(t) ? WORDS[x.piece.kind][x.cut ? 1 : 0] : t;
}

/**
 * Relate the numbers of the object `id` of project `p0` to each other, in a copy.
 * opts: { names: { key: name }, skip: Set of keys, loops, profiles, centre: the main solid to the
 * middle of the bed, with everything, groups: [{ name, ids: nodes that belong together }], scene:
 * the sources of evaluateScene, same: [{ ids, name, value }] measures to make one, tol: how near
 * (mm) measures are pointed out }. A group may have axis: false (measure from its largest piece) or
 * true, and middle: true (a number of its own also where it is in the middle). Returns
 * { project, id, pieces: [{ key, ids, base, cut, text, params: [name] }], params: [{ name, value,
 * uses }], groups: [{ name, key, copies, axis: null | { on, text }, middle: could it have one? } or
 * { name, problem }], near: [{ of: the group, ids, list: [{ name, value, uses }] }], one: [{ of, ids, name,
 * value, was }], exact: the project before measures were made one, start: the project apart() compares the result with, notes: { holes: of the main outline
 * made cuts, loops, merged, profiles, moved: [x, y, z] | null } } or null when there is nothing to relate.
 */
export function relate(p0, id, { names = {}, skip = new Set(), loops = true, profiles = true, centre = true, groups = [], scene = {}, same = [], tol = 1 } = {}) {
  const p = JSON.parse(JSON.stringify(p0)), top = M.pathTo(p, id)[0];
  if (!top) return null;
  const notes = { loops: 0, merged: 0, profiles: 0, moved: null, gone: {} }, list0 = p.params.map((q) => q.name);
  // the main solid: the largest
  const volume = (x) => x.piece.ext.reduce((s, [a, b]) => s * (b - a), 1), largest = () => piecesOf(p, M.pathTo(p, id)[0]).filter((x) => x.loose && !x.cut && x.chain.length === 1 && x.piece.kind !== 'ball').reduce((a, b) => (!a || volume(b) > volume(a) * 1.0001 ? b : a), null);
  let body = largest();
  if (!body) return null;
  notes.holes = splitHoles(p, top, body);
  const start = notes.holes ? JSON.parse(JSON.stringify(p)) : p0; // (what the result is compared with)
  if (profiles) notes.profiles = mergeProfiles(p, M.pathTo(p, id)[0]);
  body = largest();
  if (centre) {
    const l = Math.min(...piecesOf(p, top).filter((x) => x.loose && !x.cut).map((x) => spanOf(x, 2).lo)), D = [0, 1].map((k) => { const s = spanOf(body, k); return tidy(-(s.lo + s.hi) / 2); }).concat(tidy(-l));
    if (D.some((v) => Math.abs(v) > EPS) && shift(p.root, D)) { notes.moved = D; body = largest(); }
  }
  const B = [0, 1, 2].map((k) => spanOf(body, k)), mids = B.map((s) => tidy((s.lo + s.hi) / 2, 5));
  const gone = (x) => [x, ...(notes.gone[x] || [])];

  // parameters: the same value for the same kind of thing is one
  const shared = new Map(), params = new Map(), bases = new Map();
  const free = (n) => !validateName(n, M.varList(p)) && !M.loopVars(p).includes(n);
  // names given only where a text needs them: §0§ in it stands for later[0]()
  const later = [], onUse = (get) => { later.push(get); return `§${later.length - 1}§`; }, settle = (t) => t.replace(/§(\d+)§/g, (m, i) => later[+i]());
  let along = [0, 1, 2]; // the axes of the measure being named
  const give = (piece, what, v, kind, share = true) => {
    v = tidy(v);
    const key = `${kind}|${what}|${v}`;
    let name = share ? shared.get(key) : null;
    if (!name) {
      const first = name = `${piece.base}_${oneWord(what)}`;
      for (let i = 2; !free(name); i++) name = numbered(first, i);
      M.addParam(p, name, num(v));
      if (share) shared.set(key, name);
      params.set(name, { name, value: v, uses: 0, id: `${piece.key}|${what}`, what, axes: new Set(), of: new Set() });
    }
    const q = params.get(name);
    q.uses++; q.of.add(piece.of ?? piece.group ?? -1); along.forEach((k) => q.axes.add(k));
    if (!piece.params.includes(name)) piece.params.push(name);
    return name;
  };
  const baseName = (key, want) => {
    if (names[key]) return names[key];
    const ok = (b) => ![...bases.values()].includes(b) && !p.params.some((q) => q.name === b || q.name.startsWith(`${b}_`));
    let b = want;
    for (let i = 2; !ok(b); i++) b = `${want}${i}`;
    return b;
  };
  /** The width of an outline: a name for a number that its points have too. */
  const outlineWidth = (me, k, v, own) => onUse(() => {
    const was = along;
    along = [k];
    const name = give(me, AX[k], v, `outline|${k}${own}`);
    along = was;
    p.params.find((q) => q.name === name).desc = 'Width of an outline: places are measured with it, the outline has its own points';
    params.get(name).outline = true;
    return name;
  });
  const pieces = [];

  // ---- the body
  const main = { key: 'body', ids: [body.node.id], cut: false, params: [], base: '' };
  main.base = baseName('body', 'body');
  bases.set('body', main.base);
  const f = (v) => String(tidy(v, 2));
  main.text = `main solid, ${B.map((s) => f(s.hi - s.lo)).join(' × ')}`;
  pieces.push(main);
  const useBody = !skip.has('body'), size = [null, null, null]; // text of each size
  if (useBody) {
    const pc = body.piece;
    if (pc.kind === 'outline' && [0, 1].every((j) => near(pc.ext[j][0], 0))) stretch(p, body, size, (w, v) => give(main, w, v, 'body', false));
    if (pc.kind === 'round') {
      const w = [0, 1, 2].find((k) => body.axes[k].j === 2), d = pc.all.find((s) => s.what === 'd' || s.what === 'r');
      if (d && isNum(d.get())) { const nm = give(main, d.what, d.v, 'body', false); d.set(parse(nm)); for (let k = 0; k < 3; k++) if (k !== w) size[k] = d.what === 'd' ? nm : `2 * ${nm}`; }
      if (pc.dims[2] && isNum(pc.dims[2].get())) { size[w] = give(main, 'h', pc.dims[2].v, 'body', false); pc.dims[2].set(parse(size[w])); }
    } else {
      for (let k = 0; k < 3; k++) {
        const s = pc.dims[body.axes[k].j];
        if (s && isNum(s.get())) { size[k] = give(main, AX[k], s.v, 'body', false); s.set(parse(size[k])); }
      }
    }
  }
  /** The body along k, as text: its lower face, middle, upper face. */
  const E = B.map((s, k) => {
    const L = tidy(s.lo), S = size[k], m = mids[k];
    if (!S) return { lo: String(L), mid: String(tidy(m)), hi: String(tidy(s.hi)) };
    if (near(m, 0)) return { lo: `-${S} / 2`, mid: '0', hi: `${S} / 2` };
    if (near(s.lo, 0)) return { lo: '0', mid: `${S} / 2`, hi: S };
    return { lo: String(L), mid: `${L} + ${S} / 2`, hi: `${L} + ${S}` };
  });
  if (useBody) B.forEach((s, k) => {
    if (!s.slot || !size[k]) return;
    const m = body.piece.mid[s.j], t = m ? E[k].mid : s.s > 0 ? (near(body.piece.ext[s.j][0], 0) ? E[k].lo : null) : near(body.piece.ext[s.j][0], 0) ? E[k].hi : null;
    if (t !== null) s.slot.set(t);
  });

  // ---- pieces that belong together, then the loops of the others
  const sets = [], kept = new Map(); // node id → its group
  groups.forEach((g, i) => {
    const t = together(p, id, body.node.id, g.ids, new Set(kept.keys()), mids, { scene, copies: loops });
    const s = t.problem ? null : setOf(t, B, mids, g);
    if (!s || s.problem) { sets.push({ name: g.name, i, problem: t.problem || s.problem }); return; }
    for (const k of Object.keys(p)) delete p[k];
    Object.assign(p, t.p);
    Object.assign(s, { name: g.name, i });
    bases.set(`g${i}`, g.name);
    for (const leaf of s.leaves) kept.set(leaf, s);
    for (const [a, l] of s.same) notes.gone[a] = [...new Set(l.flatMap(gone))].filter((q) => q !== a);
    if (loops) for (const [home, h] of s.homes) for (const [a, b] of makeLoops(p, M.pathTo(p, id)[0], null, s.mids.map((m, k) => (h.bound[k] ? mids[k] : m)), notes, (x) => !s.mains.includes(x.node.id) && kept.get(x.node.id) === s && s.home.get(x.node.id) === home)) s.made.set(a, b);
    notes.loops += s.ops.length; notes.merged += s.less;
    sets.push(s);
  });
  // (each group made a new copy of the project: the loops found before are looked up again)
  for (const s of sets) for (const m of s.made?.values() || []) { m.node = M.find(p, m.node.id).node; m.piece = M.find(p, m.piece.id).node; }
  const made = loops ? makeLoops(p, M.pathTo(p, id)[0], body, mids, notes, (x) => !kept.has(x.node.id)) : new Map();

  // ---- the other pieces, those alike together
  const base0 = [0, 1, 2].map((k) => ({ lo: B[k].lo, hi: B[k].hi, mid: mids[k], E: E[k], size: size[k] }));
  relatePieces(piecesOf(p, M.pathTo(p, id)[0]).filter((x) => x.node.id !== body.node.id && !kept.has(x.node.id)), base0, made, (x) => baseOf(x), '');

  // ---- those that belong together: where each of them is, then its pieces inside it
  for (const s of sets) {
    if (s.problem) continue;
    const me = { key: `g${s.i}`, group: s.i, base: s.name, ids: s.leaves.flatMap(gone), cut: false, params: [] }, own = `g${s.i}`;
    pieces.push(me);
    const mine = piecesOf(p, M.pathTo(p, id)[0]).filter((x) => kept.get(x.node.id) === s), mains = [...new Set(s.mains)].map((q) => mine.find((x) => x.node.id === q)).filter(Boolean);
    const T = [null, null, null], turns = [], frame = [...base0], rows = s.ops.filter((o) => o.type === 'row').length, mirrors = s.ops.filter((o) => o.type === 'mirror').length;
    for (const k of [2, 1, 0]) {
      if (s.bound[k]) continue; // (its pieces hold on to the main solid)
      const op = s.ops.find((o) => o.k === k), { lo, mid, hi } = s.at[k], b = base0[k], S = b.size, r = s.ref[k], O = r === 'mid' ? mid : r === 'lo' ? lo : hi, w = sideWord[k];
      const named = (what, v) => { along = [k]; return give(me, what, v, own); }, off = s.middle ? (t) => plus(t, named(`off_${AX[k]}`, 0)) : (t) => t;
      if (op?.type === 'mirror') {
        const away = O - b.mid, edge = (b.hi - b.lo) / 2 - away;
        T[k] = S && s.outer[k] ? (edge < 0 ? plus : minus)(half(S), named(`${edge < 0 ? 'beyond' : 'from'}_${(w || 'from_top').slice(5)}`, Math.abs(edge))) : named(`from_middle${mirrors > 1 ? `_${AX[k]}` : ''}`, away);
        turns.push({ k, mirror: true, at: b.E.mid });
      } else if (op) {
        const last = O + (op.n - 1) * op.gap, a = O - b.lo, z = b.hi - last, x = rows > 1 ? `_${AX[k]}` : '', pitch = named(`pitch${x}`, op.gap), count = named(`count${x}`, op.n);
        const text = s.centred[k] ? ((q) => (v) => plus(q, `${v} * ${pitch}`))(off(b.E.mid))
          : !S ? ((q) => (v) => `${q} + ${v} * ${pitch}`)(named(`at_${AX[k]}`, O))
            : a <= z ? ((q) => (v) => `${q} + ${v} * ${pitch}`)((a < 0 ? minus : plus)(b.E.lo, named(`${a < 0 ? 'beyond' : 'from'}_${(w || 'from_bottom').slice(5)}`, Math.abs(a))))
              : ((q) => (v) => `${q} - ${v} * ${pitch}`)((z < 0 ? plus : minus)(b.E.hi, named(`${z < 0 ? 'beyond' : 'from'}_${(w || 'from_top').slice(5)}`, Math.abs(z))));
        turns.push({ k, text, from: s.centred[k] ? `-(${count} - 1) / 2` : '0', to: s.centred[k] ? `(${count} - 1) / 2` : `${count} - 1` });
      } else if (s.centred[k]) T[k] = off(b.E.mid);
      else if (s.rest[k]) T[k] = b.E[s.rest[k]]; // (it stands on that face)
      else if (!S) T[k] = named(`at_${AX[k]}`, O);
      else {
        const a = O - b.lo, z = b.hi - O, low = Math.abs(a) <= Math.abs(z), d = low ? a : z, word = w || (low ? 'from_bottom' : 'from_top');
        T[k] = (low === d >= 0 ? plus : minus)(low ? b.E.lo : b.E.hi, named(d < 0 ? word.replace('from', 'beyond') : word, Math.abs(d)));
      }
    }
    // the frame of its pieces, along each axis: the piece with the axis of rotation, or the largest
    const ready = new Map();
    for (const x of mains) {
      const big = x.node.id === s.largest, it = { key: `n${x.node.id}`, of: s.i, params: [] };
      it.base = names[it.key] || (big ? s.name : baseName(it.key, `${s.name}_${baseOf(x)}`));
      ready.set(x.node.id, it);
      bases.set(it.key, it.base);
      for (let k = 0; k < 3; k++) {
        if (s.mains[k] !== x.node.id || s.bound[k]) continue;
        const j = x.axes[k].j, dim = x.piece.dims[j], all = x.piece.kind === 'round' && j < 2 && x.piece.all.length === 1 ? x.piece.all[0] : null, on = !skip.has(it.key);
        if (dim && isNum(dim.get()) && on) { along = [k]; dim.set(parse(give(it, wordOf(x, k), dim.v, `${x.piece.kind}|${x.cut}${own}`))); }
        if (all && isNum(all.get()) && on) { along = across(x); all.set(parse(give(it, all.what, all.v, `${x.piece.kind}|${x.cut}`))); }
        s.width[k] = dim && !isNum(dim.get()) ? print(dim.get()) : all && !isNum(all.get()) ? (all.what === 'd' ? print(all.get()) : `2 * ${print(all.get())}`) : null;
      }
    }
    for (let k = 0; k < 3; k++) {
      if (s.bound[k]) continue;
      const O = s.ref[k] === 'mid' ? s.at[k].mid : s.at[k][s.ref[k]], v = { lo: tidy(s.at[k].lo - O), mid: tidy(s.at[k].mid - O), hi: tidy(s.at[k].hi - O) }, x = mains.find((q) => q.node.id === s.mains[k]);
      const W = s.width[k] || (x?.piece.kind === 'outline' && !skip.has(`n${x.node.id}`) ? outlineWidth(ready.get(x.node.id), k, v.hi - v.lo, own) : String(tidy(v.hi - v.lo)));
      s.texts[k] = placeTexts(W, s.ref[k]);
      frame[k] = { ...v, E: s.texts[k], size: s.width[k], inside: true, round: s.round[k] };
    }
    const big = mains.find((x) => x.node.id === s.largest);
    if (big) big.at = s.big; // (where it was read: its places are texts by now)
    const framed = (home) => frame.map((q, k) => (s.homes.get(home).bound[k] ? base0[k] : q));
    for (const x of [...mains].sort((a, b) => (b.node.id === s.largest) - (a.node.id === s.largest))) relatePieces([x], framed(s.home.get(x.node.id)), s.made, null, own, s, ready.get(x.node.id), big);
    for (const home of s.homes.keys()) relatePieces(mine.filter((x) => !mains.includes(x) && s.home.get(x.node.id) === home), framed(home), s.made, (x) => `${s.name}_${baseOf(x)}`, own, null, null, big);
    // the groups: one for the solids, one for the cuts (and one for each other place in the tree)
    const ids = (n) => [...M.walk([n])].map(({ node }) => node.id), inside = (n) => ids(n).some((q) => s.home.has(q)) && !ids(n).includes(body.node.id);
    for (const [home, hm] of s.homes) {
      const f = M.find(p, home).node, own2 = f.children.filter(inside), first = f.type === 'difference' && own2.includes(f.children[0]) ? [f.children[0]] : [];
      for (const l of [first, own2.filter((n) => !first.includes(n))]) {
        if (!l.length) continue;
        const name = hm.cut && l !== first ? `${s.name} cuts` : s.name, own3 = turns.filter((q) => !q.mirror), place = T.map((t, k) => (t && !hm.bound[k] ? parse(t) : num(0)));
        let c = null;
        // (a loop has the place itself; else a group)
        for (const t of own3) {
          const [L] = M.wrapLoops(p, c ? [c.id] : l.map((n) => n.id), 1, 'ijk', 'xyz');
          Object.assign(L, { name: `${name} × ${s.ops.find((o) => o.k === t.k).n}`, mode: 'range', start: parse(t.from), end: parse(t.to), step: num(1), ...(c ? {} : { translate: place }) });
          L.translate[t.k] = parse(t.text(L.variable));
          c = L;
        }
        if (!c) { c = M.wrap(p, l.map((n) => n.id), 'group'); Object.assign(c, { name, locked: false, translate: place }); }
        for (const t of turns.filter((q) => q.mirror)) {
          c = M.wrap(p, [c.id], 'mirror');
          Object.assign(c, { name: `${name}, mirrored`, axis: AX[t.k], keep: true });
          c.translate[t.k] = parse(t.at);
        }
      }
    }
    const n = s.leaves.length, how = [...s.ops.filter((o) => o.type === 'row').map((o) => `${o.n} times along ${AX[o.k].toUpperCase()}`), ...(mirrors ? [`mirrored in ${s.ops.filter((o) => o.type === 'mirror').map((o) => AX[o.k].toUpperCase()).sort().join(' and ')}`] : [])];
    me.text = `${n} piece${n > 1 ? 's' : ''}${how.length ? `, ${how.join(', ')}` : ''}`;
  }
  // (outlines that only the removed copies used)
  for (const name of new Set(sets.flatMap((s) => s.profiles || []))) if (M.findProfile(p, name) && !M.profileUsers(p, name).nodes.length && !M.profileUsers(p, name).inFile) M.deleteProfile(p, name);

  /** Sizes and places of pieces, in `frame` (per axis: the main solid, or the main piece of a group). */
  function relatePieces(list, frame, made, nameOf, own, asMain = null, ready = null, big = null) {
    const sorts = new Map();
    for (const x of list) {
      const { translate, ...own } = x.node; // (what it is, not where)
      void translate;
      const key = `${x.cut}|${alikeKey(own)}`;
      if (!sorts.has(key)) sorts.set(key, []);
      sorts.get(key).push(x);
    }
    for (const l of sorts.values()) {
      const x0 = l[0], key = `n${x0.node.id}`, me = Object.assign(ready || { params: [] }, { key, ids: l.flatMap((x) => gone(x.node.id)), cut: x0.cut, ...(own ? { of: +own.slice(1) } : {}) });
      if (!ready) me.base = baseName(key, nameOf(x0));
      bases.set(key, me.base);
      const e = x0.piece.ext.map(([a, b]) => b - a), round = `${x0.piece.kind}|${x0.cut}`, kind = `${round}${own}`;
      const times = l.reduce((s, x) => s + x.chain.filter((c) => c.type === 'for').reduce((q, c) => q * countOf(p, c), 1), 0);
      me.text = `${x0.node.name}: ${x0.cut ? 'cut' : 'solid'}, ${x0.piece.kind === 'round' || x0.piece.kind === 'ball' ? `Ø ${f(e[0])}${x0.piece.kind === 'round' ? ` × ${f(e[2])}` : ''}` : e.map(f).join(' × ')}${times > 1 ? `, ${times} of them` : ''}`;
      pieces.push(me);
      if (skip.has(key)) continue;
      const sized = new Map(); // node.j → text once written
      for (const x of l) {
        along = x.axes ? across(x) : [0, 1, 2];
        for (const s of x.piece.all) if (isNum(s.get())) s.set(parse(give(me, s.what, s.v, round)));
        const spans = x.loose ? [0, 1, 2].map((k) => spanOf(x, k)) : null;
        for (let k = 0; k < 3; k++) {
          const j = spans ? spans[k].j : k, dim = x.piece.dims[j], open = dim && isNum(dim.get());
          let S = dim && !open && /^[A-Za-z_]\w*$/.test(print(dim.get())) ? print(dim.get()) : null; // text of the size along k
          along = [k];
          const write = (t) => { S = t; dim.set(parse(t)); sized.set(`${x.node.id}.${j}`, t); };
          const word = spans ? wordOf(x, k) : x.piece.kind === 'round' || x.piece.kind === 'outline' ? (x.cut ? 'depth' : 'h') : AX[j];
          if (!spans) { if (open) write(give(me, word, dim.v, kind)); continue; }
          const { lo, hi, slot, s } = spans[k], b = frame[k], total = hi - lo, mid = (lo + hi) / 2, known = b.size, E = b.E, centred = near(mid, b.mid, 0.011), anchored = x.piece.mid[j];
          const loop = x.chain.map((n) => made.get(n.id)).find((q) => q && q.k === k);
          /** Write the place: the text of its lower face, middle and upper face; whichever its origin is. */
          const put = (L, C, H) => {
            if (loop) return; // (in the loop, below)
            if (!slot) return;
            let t = anchored ? C : s > 0 ? (near(x.piece.ext[j][0], 0) ? L : null) : near(x.piece.ext[j][0], 0) ? H : null;
            if (t === null) return;
            if (t === '0' && near(slot.v, 0)) return;
            slot.set(settle(t));
          };
          if (asMain && asMain.mains[k] === x.node.id && !asMain.bound[k]) { // what the others are measured from
            put(asMain.texts[k].lo, asMain.texts[k].mid, asMain.texts[k].hi);
            continue;
          }
          const wide = S || (own && x.piece.kind === 'outline' && !dim ? outlineWidth(me, k, total, own) : null), width = () => S || wide || String(tidy(total)), halfOf = half;
          const under = b.lo - lo, over = hi - b.hi;
          if (loop) {
            // the loop has the places; the pitch, or how far from the edges
            if (open) write(give(me, word, dim.v, kind));
            const c = x.piece.kind === 'round' || x.piece.kind === 'ball', far = loop.v, edge = (b.hi - b.lo) / 2 - far - (c ? 0 : total / 2);
            const L = loop.node, v = L.variable, w = sideWord[k];
            const start = loop.base ? tidy(loop.base) : 0;
            let step, from = start ? String(start) : '';
            if (loop.type !== 'close' && loop.n === 2 && loop.centred && known && w && edge >= 0 && edge < far) step = `(${known} / 2 - ${give(me, w, edge, kind)}${c ? '' : ` - ${halfOf(width())}`})`;
            else if (loop.n === 2) step = `${give(me, `pitch${countLoops(x, made) > 1 ? `_${AX[k]}` : ''}`, 2 * far, kind)} / 2`;
            else {
              const pitch = give(me, `pitch${countLoops(x, made) > 1 ? `_${AX[k]}` : ''}`, far, kind), count = give(me, `count${countLoops(x, made) > 1 ? `_${AX[k]}` : ''}`, loop.n, `${kind}|${k}`);
              step = pitch;
              if (loop.n % 2) { L.start = parse(`-(${count} - 1) / 2`); L.end = parse(`(${count} - 1) / 2`); } else if (loop.centred) { L.start = parse(`-(${count} - 1) / 2`); L.end = parse(`(${count} - 1) / 2`); from = E.mid === '0' ? '' : E.mid; } else L.end = parse(`${count} - 1`);
            }
            if (loop.centred && (loop.n === 2 || loop.n % 2)) from = E.mid === '0' ? '' : E.mid;
            else if (b.round && !loop.centred) { const d = start - b.mid, nm = near(d, 0) ? '0' : give(me, `middle_from_axis_${AX[k]}`, Math.abs(d), kind); from = nm === '0' ? '' : d < 0 ? minus(E.mid, nm) : plus(E.mid, nm); }
            else if (!(loop.centred && loop.n > 2) && start && (known || b.inside)) { const a = start - b.lo, z = b.hi - start, w2 = w || 'from_bottom'; from = a <= z ? plus(E.lo, give(me, `middle_${w2}`, a, kind)) : minus(E.hi, give(me, `middle_${w2}`, z, kind)); }
            const way = from ? `${from} + ${v} * ${step}` : `${v} * ${step}`, side = near(Math.abs(loop.own), total / 2, 0.011) && loop.own;
            L.translate[k] = parse(settle(side && (S || wide) ? (side < 0 ? minus : plus)(way, half(S || wide)) : add0(way, loop.own)));
            loop.piece.translate[k] = num(0);
            continue;
          }
          if (x.spread && x.spread[k]) { if (open) write(give(me, word, dim.v, kind)); continue; } // (a loop there was already, about the middle)
          if (b.round) { // everything from the axis: the middle of round things, the nearest face of others
            const bs = big && big !== x ? big.at[k] : null, bd = bs && big.piece.dims[big.axes[k].j], u = bs ? bs.lo - lo : 0, o = bs ? hi - bs.hi : 0;
            if (open && x.cut && !big?.cut && bd && !isNum(bd.get()) && centred && near(u, o, 0.011) && u > EPS && u < 5) write(add0(print(bd.get()), 2 * u)); // through the largest piece
            else if (open) write(known && near(total, b.hi - b.lo) && centred ? known : give(me, word, dim.v, kind));
            const W = width(), h2 = halfOf(W), c = x.piece.kind === 'ball' || (x.piece.kind === 'round' && j < 2), up = c ? mid > b.mid : Math.abs(lo - b.mid) <= Math.abs(hi - b.mid), d = (c ? mid : up ? lo : hi) - b.mid;
            if (centred) { put(minus(E.mid, h2), E.mid, plus(E.mid, h2)); continue; }
            const nm = near(d, 0) ? '0' : give(me, `from_axis_${AX[k]}`, Math.abs(d), kind), q = nm === '0' ? E.mid : d < 0 ? minus(E.mid, nm) : plus(E.mid, nm);
            if (c) put(minus(q, h2), q, plus(q, h2)); else if (up) put(q, plus(q, h2), plus(q, W)); else put(minus(q, W), minus(q, h2), q);
          } else if (x.cut && open && known && under > EPS && over > EPS && under < 5 && over < 5) { // right through
            write(add0(known, under + over));
            const L = add0(E.lo, -under), H = add0(E.hi, over);
            put(L, near(under, over) ? E.mid : add0(E.mid, (over - under) / 2), H);
          } else if (x.cut && open && known && near(over, 1, 0.011) && under < -EPS) { // open above: a depth
            const d = give(me, 'depth', total - over, `${kind}|depth`);
            write(add0(d, over));
            put(minus(E.hi, d), add0(minus(E.hi, `${d} / 2`), over / 2), add0(E.hi, over));
          } else if (x.cut && open && known && near(under, 1, 0.011) && over < -EPS) { // open below
            const d = give(me, 'depth', total - under, `${kind}|depth`);
            write(add0(d, under));
            put(add0(E.lo, -under), add0(plus(E.lo, `${d} / 2`), -under / 2), plus(E.lo, d));
          } else {
            const flushLo = near(lo, b.lo), flushHi = near(hi, b.hi);
            if (open) write(known && flushLo && flushHi ? known : give(me, word, dim.v, kind));
            const W = width(), h2 = halfOf(W);
            if (!known && !b.inside) continue;
            if (flushLo && flushHi && (known || b.inside)) put(E.lo, E.mid, E.hi);
            else if (near(lo, b.hi)) put(E.hi, plus(E.hi, h2), plus(E.hi, W)); // it stands on that face
            else if (near(hi, b.lo)) put(minus(E.lo, W), minus(E.lo, h2), E.lo);
            else if (centred) put(minus(E.mid, h2), E.mid, plus(E.mid, h2));
            else if (flushLo) put(E.lo, plus(E.lo, h2), plus(E.lo, W));
            else if (flushHi) put(minus(E.hi, W), minus(E.hi, h2), E.hi);
            else {
              // from the nearest edge: the middle of round things, the nearest face of others
              const c = k < 2 && (x.piece.kind === 'round' || x.piece.kind === 'ball') && x.axes[k].j < 2 || x.piece.kind === 'ball';
              const a = (c ? mid : lo) - b.lo, z = b.hi - (c ? mid : hi), low = Math.abs(a) <= Math.abs(z), d = low ? a : z;
              const w = sideWord[k] || (low ? 'from_bottom' : 'from_top');
              const nm = b.inside && near(d, 0) ? '0' : give(me, d < 0 ? w.replace('from', 'beyond') : w, Math.abs(d), kind);
              if (low) { const q = d < 0 ? minus(E.lo, nm) : plus(E.lo, nm); if (c) put(minus(q, h2), q, plus(q, h2)); else put(q, plus(q, h2), plus(q, W)); }
              else { const q = d < 0 ? plus(E.hi, nm) : minus(E.hi, nm); if (c) put(minus(q, h2), q, plus(q, h2)); else put(minus(q, W), minus(q, h2), q); }
            }
          }
        }
      }
    }
  }

  const order = [main, ...pieces.filter((x) => x.group !== undefined).flatMap((g) => [g, ...pieces.filter((x) => x.of === g.group)]), ...pieces.filter((x) => x !== main && x.group === undefined && x.of === undefined)];
  if (!params.size && !notes.loops && !notes.profiles) return null;

  // ---- measures that the user makes one, and those almost the same
  const exact = same.length ? JSON.parse(JSON.stringify(p)) : p, one = [];
  const featureOf = (l) => { const c = [...l[0].of].filter((g) => g >= 0 && l.every((q) => q.of.has(g))); return c.length ? c[0] : null; };
  for (const u of same) {
    const l = u.ids.map((x) => [...params.values()].find((q) => q.id === x)).filter(Boolean);
    if (l.length < 2 || !(u.value > 0) || featureOf(l) === null) continue;
    const of = featureOf(l), old = l.map((q) => q.name);
    const name = old.includes(u.name) || free(u.name) ? u.name : old[0];
    const swap = (e) => { if (!e || typeof e !== 'object') return; if (e.t === 'var' && old.includes(e.name)) e.name = name; for (const v of Object.values(e)) swap(v); };
    swap(p.root); swap(p.profiles);
    const first = p.params.find((q) => q.name === old[0]);
    p.params = p.params.filter((q) => q === first || !old.includes(q.name));
    Object.assign(first, { name, expr: num(tidy(u.value)) });
    if (l.some((q) => !q.outline)) delete first.desc;
    for (const x of pieces) x.params = [...new Set(x.params.map((q) => (old.includes(q) ? name : q)))];
    one.push({ of, ids: u.ids, name, value: tidy(u.value), was: l.map((q) => ({ name: q.name, value: q.value })) });
    for (const q of l) params.delete(q.name);
    params.set(name, { name, value: tidy(u.value), uses: l.reduce((t, q) => t + q.uses, 0), done: true, of: new Set([of]) });
  }
  const fresh = p.params.filter((q) => !list0.includes(q.name)).map((q) => params.get(q.name));
  return { project: p, exact, start, id, pieces: order, params: fresh, notes, one, near: alike([...params.values()].filter((q) => !q.done && !q.outline), featureOf, tol), groups: sets.map((x) => (x.problem ? { name: x.name, problem: x.problem } : { name: x.name, key: `g${x.i}`, copies: x.ops.map((o) => (o.type === 'row' ? o.n : 2)).reduce((a, b) => a * b, 1), axis: x.axis, middle: x.centred.some((c, k) => c && !x.bound[k]) })) };
}

/** What a measure is, to compare it with others: a size, a diameter, a radius, or a place of one sort. */
function sortOf(what) {
  if (/^d(_|$)/.test(what)) return 'd';
  if (/^(ring_|tube_)?r(_|$)/.test(what)) return 'r';
  if (/^(x|y|z|h|depth)$/.test(what)) return 'size';
  return /^(middle_)?(from|beyond)_/.test(what) ? what : null;
}

/** Measures of one feature that are the same sort of thing and nearly equal: at most `tol` mm, and a fifth. */
function alike(params, featureOf, tol) {
  const out = [], used = new Set(), l = params.filter((q) => sortOf(q.what) && q.value > 0.05).sort((a, b) => a.value - b.value);
  const goes = (a, b) => {
    const [s, t] = [sortOf(a.what), sortOf(b.what)], cross = [...a.axes].some((k) => b.axes.has(k));
    return (s === t && (s === 'd' || cross)) || (cross && ((s === 'd' && t === 'size') || (s === 'size' && t === 'd')));
  };
  for (const a of l) {
    if (used.has(a)) continue;
    const g = [a];
    for (const b of l) if (b !== a && !used.has(b) && b.value >= a.value && b.value - a.value <= tol + 1e-6 && b.value - a.value <= 0.2 * b.value && g.every((q) => goes(q, b)) && featureOf([...g, b]) !== null) g.push(b);
    if (g.length < 2) continue;
    g.forEach((q) => used.add(q));
    out.push({ of: featureOf(g), ids: g.map((q) => q.id), list: g.map(({ name, value, uses }) => ({ name, value, uses })) });
  }
  return out;
}

/** The world axes across the axis of a round piece. */
const across = (x) => [0, 1, 2].filter((k) => x.piece.kind === 'ball' || x.axes[k].j < 2);
const wordOf = (x, k) => (x.piece.kind === 'round' || x.piece.kind === 'outline' ? (x.cut ? 'depth' : 'h') : AX[k]);

const sideWord = ['from_side', 'from_end', null];

/** Lower face, middle and upper face of something `W` wide, seen from one of them. */
function placeTexts(W, ref) {
  const neg = (t) => (Number.isFinite(+t) ? String(tidy(-t)) : `-${t}`), h = half(W);
  return ref === 'mid' ? { lo: neg(h), mid: '0', hi: h } : ref === 'lo' ? { lo: '0', mid: h, hi: W } : { lo: neg(W), mid: neg(h), hi: '0' };
}

/**
 * The numbers of a group found by together(): which piece is the main one, along which axes the
 * whole has a place of its own (not `bound`: a piece there goes through the main solid, or
 * stands on its faces), and from which point of it (`ref`) that is measured. Its pieces are moved
 * to that point, and the copies removed.
 */
function setOf(t, B, mids, want = {}) {
  const { p, items, orbit, ops, was } = t, topOf = new Map(items.flatMap((it) => [...M.walk([it.node])].map(({ node }) => [node.id, it])));
  const vol = (x) => x.piece.ext.reduce((s, [a, b]) => s * (b - a), { round: 0.785, ball: 0.523 }[x.piece.kind] || 1), root = p.root.find((n) => [...M.walk([n])].some(({ node }) => topOf.has(node.id)));
  const alone = piecesOf(p, root).filter((x) => topOf.get(x.node.id)?.node === x.node && x.loose && x.node.translate.every(isNum));
  const largest = alone.sort((a, b) => (a.cut - b.cut) || (vol(b) - vol(a)))[0] || null, ax = axisOf(alone, vol), turn = ax && (want.axis ?? ax.sure) ? ax : null;
  // along each axis: the piece that the others are measured from
  const by = [0, 1, 2].map((k) => (turn && k !== turn.dir ? turn.x : largest));
  const box = (k) => (by[k] ? spanOf(by[k], k) : { lo: Math.min(...items.map((q) => q.lo[k])), hi: Math.max(...items.map((q) => q.hi[k])) });
  const s = { ops, largest: largest?.node.id ?? null, mains: by.map((x) => x?.node.id ?? null), axis: ax && { on: !!turn, text: ax.text }, middle: !!want.middle, at: [], ref: [], bound: [], centred: [], outer: [], round: [], width: [null, null, null], texts: [], big: [], mids: [], rest: [null, null, null], made: new Map(), homes: new Map() }, D = [0, 0, 0];
  for (const q of items) { if (!s.homes.has(q.parent.id)) s.homes.set(q.parent.id, { cut: q.cut, items: [], bound: [] }); s.homes.get(q.parent.id).items.push(q); }
  for (let k = 0; k < 3; k++) {
    const op = ops.find((o) => o.k === k), { lo, hi } = box(k), mid = (lo + hi) / 2, b = B[k], main = by[k], first = s.homes.get((main ? topOf.get(main.node.id) : items[0]).parent.id), flat = k === 2 && !(turn && turn.dir !== 2);
    // a piece that stands on a face of the main solid, or on the same bed, goes with that face
    if (flat && main && !main.cut && !op) s.rest[k] = near(lo, b.hi) ? 'hi' : near(lo, b.lo) && hi < b.hi - EPS ? 'lo' : null;
    for (const h of s.homes.values()) {
      const over = (q) => q.hi[k] >= b.hi - EPS && q.lo[k] < b.hi - EPS, under = (q) => q.lo[k] <= b.lo + EPS && q.hi[k] > b.lo + EPS;
      h.bound[k] = !op && !(h === first && s.rest[k]) && (flat ? h.items.some((q) => over(q) || under(q)) : h.items.some((q) => over(q) && under(q)));
    }
    if (first.bound[k]) for (const h of s.homes.values()) h.bound[k] = true;
    s.at[k] = { lo, mid, hi };
    s.bound[k] = first.bound[k];
    s.centred[k] = near(op?.type === 'row' ? mid + ((op.n - 1) * op.gap) / 2 : mid, mids[k], 0.011) && op?.type !== 'mirror';
    s.round[k] = !!main && ((main.piece.kind === 'round' && main.axes[k].j < 2) || main.piece.kind === 'ball');
    const c = s.round[k] && (k < 2 || main.piece.kind === 'ball' || !!(turn && turn.dir !== k));
    if (op?.type === 'mirror') { s.outer[k] = Math.abs((b.hi - b.lo) / 2 - ((c ? mid : hi) - mids[k])) <= (c ? mid : lo) - mids[k]; s.ref[k] = c ? 'mid' : s.outer[k] ? 'hi' : 'lo'; }
    else if (s.rest[k]) { s.ref[k] = 'lo'; s.centred[k] = false; } else if (s.centred[k]) s.ref[k] = 'mid';
    else { const far = op ? (op.n - 1) * op.gap : 0; s.ref[k] = c ? 'mid' : Math.abs(lo - b.lo) <= Math.abs(b.hi - hi - far) ? 'lo' : 'hi'; }
    const O = s.ref[k] === 'mid' ? mid : s.at[k][s.ref[k]];
    if (!s.bound[k]) D[k] = tidy(-O);
    if (largest) { const b = spanOf(largest, k); s.big[k] = { lo: b.lo + D[k], hi: b.hi + D[k] }; }
    s.mids[k] = s.bound[k] ? mids[k] : tidy(mid - O);
  }
  if (![...s.homes.values()].every((h) => shift(h.items.map((q) => q.node), D.map((d, k) => (h.bound[k] ? 0 : d))))) return { problem: 'a piece has a place that is not a plain number' };
  const leavesOf = (q) => [...M.walk([q.node])].map(({ node }) => node).filter((n) => !n.children).map((n) => n.id), old = (l) => l.map((x) => [x, was.get(x)]).flat().filter((x) => x !== undefined);
  s.leaves = items.flatMap(leavesOf);
  s.same = items.flatMap((q) => leavesOf(q).map((x, i) => [x, [...orbit.get(q)].flatMap((o) => old([leavesOf(o)[i]].filter((v) => v !== undefined)))]));
  s.home = new Map(items.flatMap((q) => leavesOf(q).map((x) => [x, q.parent.id])));
  const copies = [...new Set([...orbit.values()].flatMap((o) => [...o]))].filter((q) => !items.includes(q));
  s.profiles = copies.flatMap((q) => [...M.walk([q.node])].flatMap(({ node }) => M.nodeProfiles(node)));
  s.less = copies.flatMap(leavesOf).length;
  M.remove(p, copies.map((q) => q.node.id));
  return s;
}

/**
 * The axis of rotation of a feature: that of its round pieces. Solids before cuts, then the axis
 * that most pieces share, then the largest. { x: a piece on it, dir, text, sure: no other piece
 * says as much } or null.
 */
function axisOf(alone, vol) {
  const l = [];
  for (const x of alone) {
    if (!(x.piece.kind === 'round' || (x.piece.kind === 'ball' && !x.piece.mid[2]) || x.node.type === 'torus')) continue;
    const dir = [0, 1, 2].find((k) => x.axes[k].j === 2), at = [0, 1, 2].filter((k) => k !== dir).map((k) => { const { lo, hi } = spanOf(x, k); return (lo + hi) / 2; });
    const g = l.find((q) => q.dir === dir && q.at.every((v, i) => near(v, at[i], 0.011)));
    if (g) g.of.push(x); else l.push({ dir, at, of: [x] });
  }
  if (!l.length) return null;
  for (const g of l) { g.of.sort((a, b) => (a.cut - b.cut) || (vol(b) - vol(a))); g.rank = [g.of[0].cut ? 0 : 1, g.of.length, tidy(vol(g.of[0]), 1)]; }
  const over = (a, b) => { const i = a.rank.findIndex((v, k) => v !== b.rank[k]); return i < 0 ? 0 : b.rank[i] - a.rank[i]; };
  l.sort(over);
  const [g] = l, x = g.of[0];
  return { x, dir: g.dir, text: `${x.node.name}, Ø ${tidy(x.piece.ext[0][1] - x.piece.ext[0][0], 2)}`, sure: l.length < 2 || over(g, l[1]) !== 0 };
}

const countLoops = (x, made) => x.chain.filter((n) => made.has(n.id)).length;
function countOf(p, L) { try { return M.loopValues(L, (e) => M.valueOf(p, e)).length || 1; } catch { return 1; } }

/** The outline of the body follows its size: what is beyond the middle is written from the far side. */
function stretch(p, body, size, give) {
  const n = body.node, pr = M.findProfile(p, n.profile);
  if (!pr || pr.holes?.length || M.profileUsers(p, pr.name).nodes.length > 1 || pr.points.some(M.isParametric)) return;
  let round = null;
  if (M.isCurved(pr)) { // (with plain numbers: see above)
    const v = pr.points.map((q) => [q[0].v, q[1].v]), r = [...new Set(pr.points.map((q) => q[2] || ''))];
    const square = v.length === 4 && v.every((q, i) => { const b = v[(i + 1) % 4]; return near(q[0], b[0]) !== near(q[1], b[1]); });
    if (square && r.length === 1 && /^r[\d.]+$/.test(r[0])) { round = +r[0].slice(1); pr.points = pr.points.map((q) => [q[0], q[1]]); delete pr.res; } else M.bakeCurves(p, pr.name);
  }
  if (pr.points.length > 200) return;
  const e = [0, 1].map((k) => body.piece.ext[k]);
  // the world axis of the outline's own x and y
  const w = [0, 1].map((j) => [0, 1, 2].find((k) => body.axes[k].j === j)), W = e.map(([, b]) => b);
  const away = (v, k) => tidy(v > W[k] / 2 ? W[k] - v : v), corner = new Map();
  for (const q of pr.points) for (const k of [0, 1]) { const a = away(q[k].v, k); if (a > 0 && a < 0.45 * W[k]) corner.set(a, (corner.get(a) || 0) + 1); }
  const [c] = [...corner].sort((a, b) => b[1] - a[1]), cut = c && c[1] >= 6 ? c[0] : null; // the same at all corners
  const names = [0, 1].map((k) => size[w[k]] || (size[w[k]] = give(['x', 'y', 'z'][w[k]], W[k]))), nc = round ? give('corner', round) : cut ? give('corner', cut) : null;
  if (round) { // a plain rectangle, smaller by the radius, and offset(r = …)
    n.offset = { mode: 'r', v: parse(nc) };
    pr.points = pr.points.map((q) => [0, 1].map((k) => parse(q[k].v < W[k] / 2 ? nc : `${names[k]} - ${nc}`)));
    return;
  }
  for (const q of pr.points) for (const k of [0, 1]) {
    const v = q[k].v, a = away(v, k), t = a === 0 ? '' : a === cut ? nc : String(a);
    if (near(v, W[k] / 2)) q[k] = parse(`${names[k]} / 2`);
    else if (v > W[k] / 2) q[k] = parse(t ? `${names[k]} - ${t}` : names[k]);
    else if (a === cut) q[k] = parse(nc);
  }
}

// ---------------------------------------------------------------- the same solid?

/** What says where a piece is: its box, the middle of its surface, and (last) its area. */
function print3(i) {
  const P = i.mesh.positions, I = i.mesh.indices, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], m = [0, 0, 0], V = [];
  let area = 0;
  for (let k = 0; k < P.length; k += 3) { const v = G.applyPoint(i.world, [P[k], P[k + 1], P[k + 2]]); V.push(v); for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], v[a]); hi[a] = Math.max(hi[a], v[a]); } }
  const n = I ? I.length : V.length, at = (k) => V[I ? I[k] : k];
  for (let k = 0; k < n; k += 3) {
    const [a, b, c] = [at(k), at(k + 1), at(k + 2)], u = b.map((v, q) => v - a[q]), w = c.map((v, q) => v - a[q]);
    const s = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    area += s;
    for (let q = 0; q < 3; q++) m[q] += (s * (a[q] + b[q] + c[q])) / 3;
  }
  return { role: i.role, v: [...lo, ...hi, ...m.map((x) => x / (area || 1))], area };
}

/** Do two projects draw the same pieces in the same places? The largest difference (mm), or Infinity. */
export function apart(p, q, opts = {}, moved = null) {
  const read = (x) => { const s = M.evaluateScene(x, opts); return { bad: s.errors.length, l: s.instances.filter((i) => i.mesh && i.visible && i.node.modifier !== '%').map(print3) }; };
  const a = read(p), b = read(q);
  if (moved) for (const x of a.l) x.v = x.v.map((v, k) => v + moved[k % 3]);
  if (b.bad > a.bad || a.l.length !== b.l.length) return Infinity;
  let worst = 0;
  const left = [...b.l];
  for (const x of a.l) {
    let best = -1, d = Infinity;
    left.forEach((y, i) => { if (y.role !== x.role || Math.abs(y.area - x.area) > 0.01 * x.area) return; const e = Math.max(...x.v.map((v, k) => Math.abs(v - y.v[k]))); if (e < d) { d = e; best = i; } });
    if (best < 0) return Infinity;
    left.splice(best, 1);
    worst = Math.max(worst, d);
  }
  return worst;
}
