// Scene graph: the master copy of a project (spec §3).
//
// project = {
//   format, params: [{ name, expr, kind }], fn: Expr|null (global $fn),
//   nextId, nextOffset, counters: { type: n }, root: [node, ...]
// }
// node = { id, type, name, visible, translate: [Expr×3], rotate: [Expr×3], ...type fields }
//   cube:      size: [Expr×3], center
//   cylinder:  h, r, r1, r2, diameter (values are diameters), taper (r1/r2 used), center, fn
//   sphere:    r, diameter, fn
//   group | union | difference | intersection: children: [node, ...]
//              (difference: first child = base, the others are subtracted)
//   prism | revolve: points: [[Expr, Expr], ...] (inline), or profile: name of a
//              project profile (then no points of its own)
// project.profiles = [{ name, points: [[Expr, Expr, kind?], ...], note?, res? }]: named
//   lists of 2D points, written as `name = [[x, y], ...];` and used as polygon(name). A
//   point's kind ('s' smooth, 'r2' rounded) makes curves (core/curves.js): the file then
//   holds the baked points and a // @gui profile comment with the control points.
// project.pictures = { 'profile:name' | 'node:id': { id, w, h, mm, x, y, … } }: the
//   reference pictures of the profile editor (their pixels are kept outside the project,
//   by id); a picture follows its profile when it is renamed, deleted or made.

import { num, variable, bin, isNum, references, rename, evaluate, truthy, ExprError, RESERVED, IDENT, parse, print } from './expr.js';
import { validateName, namePrefix, numbered, evaluateParams, lookupIn, dependencyOrder } from './params.js';
import * as G from './geometry.js';
import * as C from './curves.js';
import * as S2 from './shape2d.js';

export const FORMAT = 4; // 2 (v002.2): parameter groups and sets, global $fa / $fs, conditions; 3 (v003.0): profiles; 4 (v004.0): twist, top scale, slices, offset
/** Project formats this version reads (format 2 has no profiles: they are simply absent). */
export const FORMATS_READ = [2, 3, 4];
export const PRIMITIVES = ['cube', 'cylinder', 'sphere', 'torus', 'prism', 'revolve', 'text', 'import', 'drawing', 'surface', 'libcall', 'code'];
export const CONTAINERS = ['group', 'union', 'difference', 'intersection', 'for', 'hull', 'minkowski', 'mirror', 'scale', 'resize'];
/** Containers whose type can be switched in the properties (they have no fields of their own). */
export const SWITCHABLE = ['group', 'union', 'difference', 'intersection', 'hull', 'minkowski'];
export const LOOP_LIMIT = 500; // iterations drawn per loop
export const TYPE_LABEL = {
  cube: 'Cube', cylinder: 'Cylinder', sphere: 'Sphere', torus: 'Torus', prism: 'Prism', revolve: 'Revolved',
  text: 'Text', import: 'Imported STL', drawing: 'Extruded drawing', surface: 'Height map', libcall: 'Library shape', code: 'Code', group: 'Group',
  union: 'Union', difference: 'Difference', intersection: 'Intersection', for: 'For',
  hull: 'Hull', minkowski: 'Minkowski', mirror: 'Mirror', scale: 'Scale', resize: 'Resize', module: 'Shape', instance: 'Linked copy',
};

const zero3 = () => [num(0), num(0), num(0)];

/** A project started from the GUI (v003.0): $fn 120, $fa 3, $fs 0.5. */
export function guiNewProject() {
  return Object.assign(newProject(), { fn: num(120), fa: num(3), fs: num(0.5) });
}

export function newProject() {
  return { format: FORMAT, params: [], fn: num(64), nextId: 1, nextOffset: 1, counters: {}, root: [], modules: [], sets: [], activeSet: null, profiles: [], pictures: {} };
}

function nextName(p, type) {
  p.counters[type] = (p.counters[type] || 0) + 1;
  return `${TYPE_LABEL[type]} ${p.counters[type]}`;
}

export function makeNode(p, type) {
  const n = { id: p.nextId++, type, name: nextName(p, type), visible: true, translate: zero3(), rotate: zero3() };
  switch (type) {
    case 'cube': Object.assign(n, { size: [num(10), num(10), num(10)], center: true }); break;
    case 'cylinder': Object.assign(n, { h: num(10), r: num(5), r1: num(5), r2: num(3), diameter: false, taper: false, center: true, fn: null }); break;
    case 'sphere': Object.assign(n, { r: num(5), diameter: false, fn: null }); break;
    // rotate_extrude() translate([r, 0]) circle(r = r2)
    case 'torus': Object.assign(n, { r: num(15), r2: num(4), fn: null }); break;
    // linear_extrude(height = h, center, twist, scale, slices) offset(…) polygon(points)
    // twist, slices: Expr or null (OpenSCAD's default); scaleTop: null, or [Expr, Expr | null]
    // (one factor, or X and Y); offset: null or { mode: 'r' | 'delta' | 'chamfer', v: Expr }
    case 'prism': Object.assign(n, { h: num(10), center: true, twist: null, scaleTop: null, slices: null, offset: null, points: [[0, 0], [20, 0], [0, 15]].map(([x, y]) => [num(x), num(y)]) }); break;
    // rotate_extrude(angle) polygon(points): x = distance from the Z axis, y = height
    case 'revolve': Object.assign(n, { angle: num(360), fn: null, offset: null, points: [[5, 0], [15, 0], [15, 3], [8, 3], [8, 20], [5, 20]].map(([x, y]) => [num(x), num(y)]) }); break;
    // linear_extrude(height = h, center) text(text, size, font, halign, valign)
    case 'text': Object.assign(n, { text: 'Text', size: num(10), h: num(2), font: 'Liberation Sans', halign: 'center', valign: 'center', center: true }); break;
    // import(file): a path relative to the .scad file, or absolute
    // scale: factors along X, Y, Z (uniform: the same expression three times)
    case 'import': Object.assign(n, { file: '', scale: [num(1), num(1), num(1)], uniform: true }); break;
    // a module of an include file: module(name = value, …); args hold the OpenSCAD text
    // of each argument given (any OpenSCAD value: numbers, vectors, strings…);
    // extrude: height for a 2D module (linear_extrude), or null
    case 'libcall': Object.assign(n, { module: '', file: '', args: {}, extrude: null, center: true }); break;
    // OpenSCAD code kept as it is (from an opened file): drawn by OpenSCAD
    case 'code': Object.assign(n, { code: 'cube(10);' }); break;
    // mirror([1, 0, 0]) across the plane through the origin; keep: also the original
    case 'mirror': Object.assign(n, { axis: 'x', keep: true, children: [] }); break;
    case 'scale': Object.assign(n, { factor: [num(1), num(1), num(1)], children: [] }); break;
    // resize(newsize, auto) (v004.0): a size per axis (0: kept, or proportional with auto)
    // v004.0: linear_extrude(…) [offset(…)] import("logo.svg") — the file stays linked
    case 'drawing': Object.assign(n, { file: '', h: num(2), center: false, twist: null, scaleTop: null, slices: null, offset: null }); break;
    // v004.0: scale([sx / (w - 1), sy / (h - 1), depth / 100]) surface(file, center, invert)
    // size: [Expr, Expr] mm (null: a pixel per mm), depth: Expr (the height of white), px:
    // the picture's [w, h] in pixels (from the file)
    case 'surface': Object.assign(n, { file: '', size: null, depth: num(3), invert: false, center: false, px: null }); break;
    case 'resize': Object.assign(n, { size: [num(0), num(0), num(0)], auto: [false, false, false], children: [] }); break;
    case 'for':
      // a loop: `variable` takes the values of the range [start : step : end], or of the
      // pair [-value, value]; translate/rotate are applied in every iteration (they may
      // use the variable); the children are the template
      Object.assign(n, { variable: 'i', mode: 'range', start: num(-1), end: num(1), step: num(1), value: num(10), children: [] });
      break;
    // a linked copy of a project shape (module: the shape's id)
    case 'instance': n.module = null; break;
    default: n.children = [];
  }
  // a locked group moves only as a whole: its parts cannot be moved or turned on their own
  if (n.children) n.locked = type === 'group';
  return n;
}

/** Is this container locked? (Groups are, unless unticked; operations are not, unless ticked.) */
export function isLocked(n) {
  if (!n || !n.children || n.type === 'module') return false;
  return n.locked ?? n.type === 'group';
}

/** The outermost locked container around node `id` (not the node itself), or null. */
export function lockedBy(p, id) {
  const path = pathTo(p, id);
  return path.slice(0, -1).find(isLocked) || null;
}

// ---------------------------------------------------------------- tree access

export function* walk(list, parent = null) {
  for (const n of list) {
    yield { node: n, parent };
    if (n.children) yield* walk(n.children, n);
  }
}

/** Every tree of the project: the scene, then the shape definitions (modules). */
export const trees = (p) => [...p.root, ...(p.modules || [])];

export function find(p, id) {
  const search = (list, parent) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { node: list[i], parent, list, index: i };
      if (list[i].children) { const r = search(list[i].children, list[i]); if (r) return r; }
    }
    return null;
  };
  return search(p.root, null) || search(p.modules || [], null);
}

/** Path of nodes from the root to `id` (inclusive). */
export function pathTo(p, id) {
  const out = [];
  const rec = (list) => {
    for (const n of list) {
      out.push(n);
      if (n.id === id) return true;
      if (n.children && rec(n.children)) return true;
      out.pop();
    }
    return false;
  };
  return rec(p.root) || rec(p.modules || []) ? out : [];
}

/** Every expression slot of a node: { key, get(), set(e) }. */
export function slots(n) {
  const out = [];
  const add = (key, obj, k) => out.push({ key, get: () => obj[k], set: (e) => { obj[k] = e; } });
  ['x', 'y', 'z'].forEach((a, i) => add(`translate.${a}`, n.translate, i));
  ['x', 'y', 'z'].forEach((a, i) => add(`rotate.${a}`, n.rotate, i));
  if (n.type === 'cube') ['x', 'y', 'z'].forEach((a, i) => add(`size.${a}`, n.size, i));
  if (n.type === 'cylinder') ['h', 'r', 'r1', 'r2'].forEach((k) => add(k, n, k));
  if (n.type === 'sphere') add('r', n, 'r');
  if (n.type === 'torus') ['r', 'r2'].forEach((k) => add(k, n, k));
  if (n.type === 'prism' || n.type === 'drawing') {
    add('h', n, 'h');
    if (n.twist) add('twist', n, 'twist');
    if (n.slices) add('slices', n, 'slices');
    if (n.scaleTop) ['x', 'y'].forEach((a, i) => { if (n.scaleTop[i]) add(`scaleTop.${a}`, n.scaleTop, i); });
  }
  if (n.type === 'revolve') add('angle', n, 'angle');
  if ((n.type === 'prism' || n.type === 'revolve' || n.type === 'drawing') && n.offset) add('offset', n.offset, 'v');
  if (n.type === 'text') ['size', 'h'].forEach((k) => add(k, n, k));
  if (n.type === 'libcall' && n.extrude) add('extrude', n, 'extrude');
  if (n.type === 'import' && n.scale) ['x', 'y', 'z'].slice(0, n.uniform !== false ? 1 : 3).forEach((a, i) => add(`scale.${a}`, n.scale, i));
  if (n.type === 'libcall') {
    // arguments that are expressions (or vectors of expressions) can be edited like any value
    for (const k of Object.keys(n.args)) {
      const parts = argParts(n.args[k]);
      if (!parts) continue;
      parts.exprs.forEach((_, i) => out.push({
        key: parts.vec ? `arg.${k}.${i}` : `arg.${k}`,
        get: () => (argParts(n.args[k]) || parts).exprs[i],
        set: (e) => {
          const cur = argParts(n.args[k]) || parts;
          cur.exprs[i] = e;
          n.args[k] = cur.vec ? `[${cur.exprs.map((x) => print(x)).join(', ')}]` : print(e);
        },
      }));
    }
  }
  if (n.points) n.points.forEach((pt, i) => { add(`pt.${i}.x`, pt, 0); add(`pt.${i}.y`, pt, 1); });
  if (['cylinder', 'sphere', 'torus', 'revolve'].includes(n.type)) for (const k of ['fn', 'fa', 'fs']) if (n[k]) add(k, n, k);
  if (n.type === 'for') ['start', 'end', 'step', 'value'].forEach((k) => add(k, n, k));
  if (n.type === 'for' && n.values) n.values.forEach((_, i) => add(`values.${i}`, n.values, i));
  if (n.condition) add('condition', n, 'condition');
  if (n.type === 'scale') ['x', 'y', 'z'].forEach((a, i) => add(`scale.${a}`, n.factor, i));
  if (n.type === 'resize') ['x', 'y', 'z'].forEach((a, i) => add(`resize.${a}`, n.size, i));
  if (n.type === 'drawing') {
    add('h', n, 'h');
    if (n.twist) add('twist', n, 'twist');
    if (n.slices) add('slices', n, 'slices');
    if (n.scaleTop) ['x', 'y'].forEach((a, i) => { if (n.scaleTop[i]) add(`scaleTop.${a}`, n.scaleTop, i); });
    if (n.offset) add('offset', n.offset, 'v');
  }
  if (n.type === 'surface') {
    if (n.size) ['x', 'y'].forEach((a, i) => add(`surface.${a}`, n.size, i));
    add('depth', n, 'depth');
  }
  return out;
}

/** Slots that are actually written to the .scad file (inactive cylinder radii excluded). */
export function activeSlots(n) {
  return slots(n).filter((s) => {
    if (n.type === 'cylinder') return n.taper ? s.key !== 'r' : s.key !== 'r1' && s.key !== 'r2';
    if (n.type === 'for') {
      if (n.mode === 'list') return !['start', 'end', 'step', 'value'].includes(s.key);
      if (s.key.startsWith('values.')) return false;
      return n.mode === 'pair' ? !['start', 'end', 'step'].includes(s.key) : s.key !== 'value';
    }
    return true;
  });
}

// ---------------------------------------------------------------- loop variables

/** Every loop variable name in the project. */
export function loopVars(p) {
  return [...walk(trees(p))].filter(({ node }) => node.type === 'for').map(({ node }) => node.variable);
}

/** Names taken by parameters or loop variables. */
export function takenNames(p) {
  return new Set([...p.params.map((q) => q.name), ...(p.profiles || []).map((x) => x.name), ...loopVars(p)]);
}

/** Every top-level variable of the project (parameters and profiles): { name } items for validateName. */
// a profile's holes (v004.0) are lists of their own in the file: their names are taken too
export const varList = (p) => [...p.params, ...(p.profiles || []), ...(p.profiles || []).flatMap((pr) => (pr.holes || []).map((_, k) => ({ name: holeName(pr, k) })))];

/**
 * A free loop variable name: i, j, k, m, n, … — not a parameter and not the variable
 * of a loop around or inside `forNode` (when given). Separate loops can all use i.
 */
export function loopVarName(p, forNode = null) {
  const taken = new Set(varList(p).map((q) => q.name));
  if (forNode) for (const v of nestedLoopVars(p, forNode)) taken.add(v);
  for (const v of ['i', 'j', 'k', 'm', 'n', 'u', 'v', 'w']) if (!taken.has(v)) return v;
  for (let x = 2; ; x++) if (!taken.has(`i${x}`)) return `i${x}`;
}

/** Variables of the loops around and inside a loop node (not its own). */
function nestedLoopVars(p, forNode) {
  const around = pathTo(p, forNode.id).slice(0, -1).filter((n) => n.type === 'for').map((n) => n.variable);
  const inside = [...walk(forNode.children || [])].filter(({ node }) => node.type === 'for').map(({ node }) => node.variable);
  return [...around, ...inside];
}

/**
 * Loop variables visible from a value of node `id`: those of the enclosing loops and,
 * for the translate/rotate of a loop itself, its own variable (they are applied in each
 * iteration). The range of a loop does not see its own variable.
 */
export function scopeOf(p, id, key = 'translate.x') {
  const path = pathTo(p, id);
  const vars = path.slice(0, -1).filter((n) => n.type === 'for').map((n) => n.variable);
  const self = path[path.length - 1];
  if (self && self.type === 'for' && /^(translate|rotate)\./.test(key)) vars.push(self.variable);
  return vars;
}

export function renameLoopVar(p, id, to) {
  const f = find(p, id);
  const from = f.node.variable;
  if (from === to) return;
  const err = validateName(to, [...varList(p), ...nestedLoopVars(p, f.node).map((name) => ({ name }))]);
  if (err) throw new ExprError(err);
  f.node.variable = to;
  for (const s of slots(f.node)) if (/^(translate|rotate)\./.test(s.key)) s.set(rename(s.get(), from, to));
  for (const ch of f.node.children) {
    for (const { node } of walk([ch])) {
      for (const s of slots(node)) s.set(rename(s.get(), from, to));
      if (node.type === 'libcall') for (const k of Object.keys(node.args)) node.args[k] = renameRaw(node.args[k], from, to);
    }
  }
}

/** Names used in OpenSCAD text (outside strings): for library-shape arguments. */
export function rawRefs(text) {
  const out = new Set();
  const noStrings = String(text).replace(/"(?:[^"\\]|\\.)*"/g, '""');
  for (const m of noStrings.matchAll(/[A-Za-z_$][A-Za-z0-9_]*/g)) out.add(m[0]);
  return out;
}

/** Rename a name in OpenSCAD text, leaving strings alone. */
export function renameRaw(text, from, to) {
  return String(text).split(/("(?:[^"\\]|\\.)*")/).map((part, i) => (i % 2 ? part : part.replace(new RegExp(`(?<![\\w$])${from.replace(/[$]/g, '\\$')}(?![\\w])`, 'g'), to))).join('');
}

/**
 * A library-shape argument as expressions: { vec: false, exprs: [e] } for a value,
 * { vec: true, exprs } for a vector of values, null for anything else (strings, booleans,
 * nested lists, …), which stays plain OpenSCAD text.
 */
export function argParts(text) {
  if (text === undefined || text === null) return null;
  const t = String(text).trim();
  if (!t || /^(true|false|undef)$/.test(t) || t.includes('"')) return null;
  try {
    if (t.startsWith('[') && t.endsWith(']')) {
      const inner = t.slice(1, -1);
      if (/[[\]]/.test(inner) || inner.includes(':')) return null;
      const exprs = splitTop(inner).map((x) => parse(x));
      return exprs.length ? { vec: true, exprs } : null;
    }
    return { vec: false, exprs: [parse(t)] };
  } catch {
    return null;
  }
}

/** Split at the commas outside brackets. */
function splitTop(text) {
  const out = [];
  let depth = 0, cur = '';
  for (const c of text) {
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** An argument of a library shape: given, or the module's default (text or null). */
export function argText(n, name) {
  if (n.args[name] !== undefined && String(n.args[name]).trim() !== '') return n.args[name];
  return n.like && n.like.defaults ? n.like.defaults[name] ?? null : null;
}

/**
 * The primitive a library shape behaves like (@gui like), as a pseudo node with the
 * fields of that primitive, or null when its arguments are not plain values.
 */
export function likeNode(n) {
  if (n.type !== 'libcall' || !n.like) return null;
  const { type, map = {} } = n.like;
  const a = (k) => argParts(argText(n, map[k] || k));
  const one = (k) => { const x = a(k); return x && !x.vec ? x.exprs[0] : null; };
  const flag = (k) => String(argText(n, map[k] || k) ?? 'false').trim() === 'true';
  const half = (e) => bin('/', e, num(2));
  const base = { type, translate: n.translate, rotate: n.rotate, fn: null, diameter: false };
  if (type === 'cube') {
    const s = a('size');
    if (!s) return null;
    const size = s.vec ? s.exprs : [s.exprs[0], s.exprs[0], s.exprs[0]];
    return size.length === 3 ? { ...base, size, center: flag('center') } : null;
  }
  const radius = (rk, dk) => (one(dk) ? half(one(dk)) : one(rk));
  if (type === 'sphere') {
    const r = radius('r', 'd');
    return r ? { ...base, r } : null;
  }
  if (type === 'cylinder') {
    const h = one('h');
    const r = radius('r', 'd');
    const r1 = radius('r1', 'd1') || r, r2 = radius('r2', 'd2') || r;
    if (!h || !r1 || !r2) return null;
    const taper = print(r1) !== print(r2);
    return { ...base, h, r: r1, r1, r2, taper, center: flag('center') };
  }
  return null;
}

/** Every name a node uses: its expressions and, for library shapes, its arguments. */
export function nodeRefs(n) {
  const out = new Set();
  for (const s of activeSlots(n)) for (const r of references(s.get())) out.add(r);
  if (n.type === 'libcall') for (const v of Object.values(n.args)) for (const r of rawRefs(v)) out.add(r);
  if (n.type === 'code') for (const r of rawRefs(n.code)) out.add(r);
  if (n.color) for (const r of rawRefs(n.color)) out.add(r);
  if (n.profile) out.add(n.profile);
  // a profile chosen by a parameter (v004.0): the parameter and every profile it can pick
  if (n.choice) { out.add(n.choice.param); for (const c of n.choice.cases) out.add(c.profile); }
  return out;
}

// ---------------------------------------------------------------- profile chosen by a parameter
//
// v004.0: a prism / revolved profile can take its profile from a text parameter:
// n.profile is the default (the else), n.choice = { param, cases: [{ value, profile }] } the
// others; written as polygon(param == "a" ? pa : param == "b" ? pb : default).

/** Every profile a node can use: [default, …cases] (or [] without a profile). */
export const nodeProfiles = (n) => (n.profile ? [n.profile, ...(n.choice ? n.choice.cases.map((c) => c.profile) : [])] : []);

/** The profile a node uses now (the parameter's value, active set included); null: own points. */
export function activeProfile(p, n, evaluated = null) {
  if (!n.profile) return null;
  if (!n.choice) return n.profile;
  try {
    // a text value: evaluate() itself (the evaluator of numbers refuses text)
    const v = evaluate(variable(n.choice.param), lookupIn(evaluated || evaluateParams(effectiveParams(p))));
    const hit = n.choice.cases.find((c) => c.value === v || String(c.value) === String(v));
    return hit ? hit.profile : n.profile;
  } catch { return n.profile; }
}

/** The expression written in polygon(…) for a choice. */
export function choiceExpr(n) {
  let e = variable(n.profile);
  for (const c of [...n.choice.cases].reverse()) {
    const v = typeof c.value === 'number' ? num(c.value) : { t: 'str', v: String(c.value) };
    e = { t: 'cond', c: bin('==', variable(n.choice.param), v), a: variable(c.profile), b: e };
  }
  return e;
}

/** The text parameter that chooses the profile (null: none). */
export function setChoice(p, id, param) {
  const n = find(p, id).node;
  if (!param) { delete n.choice; return; }
  if (!n.profile) throw new Error('choose a profile first: it is the one used for the other values');
  n.choice = { param, cases: n.choice && n.choice.param === param ? n.choice.cases : [] };
}

/** For the value `value` of the parameter, the profile `profile` (null: the default one). */
export function setChoiceCase(p, id, value, profile) {
  const n = find(p, id).node;
  if (!n.choice) return;
  n.choice.cases = n.choice.cases.filter((c) => c.value !== value);
  if (profile && profile !== n.profile) n.choice.cases.push({ value, profile });
}

/** polygon(…) of a choice → { profile, choice }, or null (not a chain of param == value ? name : …). */
export function readChoice(e, isProfile) {
  const cases = [];
  let param = null;
  while (e && e.t === 'cond') {
    const c = e.c;
    if (!(c.t === 'bin' && c.op === '==' && c.a.t === 'var' && (c.b.t === 'str' || c.b.t === 'num') && e.a.t === 'var' && isProfile(e.a.name))) return null;
    if (param && c.a.name !== param) return null;
    param = c.a.name;
    cases.push({ value: c.b.v, profile: e.a.name });
    e = e.b;
  }
  if (!param || !e || e.t !== 'var' || !isProfile(e.name)) return null;
  return { profile: e.name, choice: { param, cases } };
}

// ---------------------------------------------------------------- parameters

/** Where a parameter is used: { nodes: [{node, keys}], params: [names], global: bool }. */
export function usages(p, name) {
  const nodes = [];
  for (const { node } of walk(trees(p))) {
    const keys = activeSlots(node).filter((s) => references(s.get()).has(name)).map((s) => s.key);
    if (node.type === 'libcall') for (const [k, v] of Object.entries(node.args)) if (!argParts(v) && rawRefs(v).has(name)) keys.push(`arg.${k}`);
    if (node.type === 'code' && rawRefs(node.code).has(name)) keys.push('code');
    if (node.color && rawRefs(node.color).has(name)) keys.push('color');
    if (keys.length) nodes.push({ node, keys });
  }
  const params = p.params.filter((q) => references(q.expr).has(name)).map((q) => q.name);
  const global = ['fn', 'fa', 'fs'].some((k) => p[k] && references(p[k]).has(name));
  const profiles = (p.profiles || []).filter((pr) => profileRefs(pr).has(name)).map((pr) => pr.name);
  return { nodes, params, profiles, global, count: nodes.reduce((s, u) => s + u.keys.length, 0) + params.length + profiles.length + (global ? 1 : 0) };
}

export function addParam(p, name, expr, kind = 'user') {
  const err = validateName(name, varList(p)) || (loopVars(p).includes(name) ? `'${name}' is a loop variable` : null);
  if (err) throw new ExprError(err);
  const prm = { name, expr, kind };
  p.params.push(prm);
  return prm;
}

/** A parameter's new name in the points of a profile, its holes and the radii. */
function renameInProfile(pr, from, to) {
  for (const list of [pr.points, ...(pr.holes || []).map((x) => x.points)]) for (const pt of list) {
    pt[0] = rename(pt[0], from, to); pt[1] = rename(pt[1], from, to);
    if (C.parseKind(pt[2])?.expr) pt[2] = C.roundKind(rename(C.kindRadius(pt[2]), from, to));
  }
}

export function renameParam(p, from, to) {
  if (from === to) return;
  const err = validateName(to, varList(p), from) || (loopVars(p).includes(to) ? `'${to}' is a loop variable` : null);
  if (err) throw new ExprError(err);
  for (const q of p.params) {
    q.expr = rename(q.expr, from, to);
    if (q.name === from) { q.name = to; q.kind = 'user'; }
  }
  for (const k of ['fn', 'fa', 'fs']) if (p[k]) p[k] = rename(p[k], from, to);
  for (const pr of p.profiles || []) renameInProfile(pr, from, to);
  // the opened file's own definitions, and its modules (unless the name is one of their arguments in use)
  if (p.defs) p.defs = renameRaw(p.defs, from, to);
  if (p.localLib && ![...walk(trees(p))].some(({ node }) => node.type === 'libcall' && from in node.args)) p.localLib = renameRaw(p.localLib, from, to);
  // the parameter sets name it too
  for (const set of p.sets || []) {
    if (from in set.values) { set.values[to] = set.values[from]; delete set.values[from]; }
  }
  for (const { node } of walk(trees(p))) {
    for (const s of slots(node)) s.set(rename(s.get(), from, to));
    if (node.type === 'libcall') for (const k of Object.keys(node.args)) node.args[k] = renameRaw(node.args[k], from, to);
    if (node.type === 'code') node.code = renameRaw(node.code, from, to);
    if (node.color) node.color = renameRaw(node.color, from, to);
    if (node.choice && node.choice.param === from) node.choice.param = to;
  }
}

/** Rename every parameter of `names` that begins with `from`: box_width, box_depth → case_width, case_depth. */
export function renamePrefix(p, names, from, to) {
  if (from === to) return;
  const all = new Set(varList(p).map((q) => q.name).filter((n) => !names.includes(n)));
  const pairs = names.map((n) => [n, to + n.slice(from.length)]);
  for (const [, n] of pairs) {
    const err = validateName(n, []) || (all.has(n) ? `'${n}' already exists` : loopVars(p).includes(n) ? `'${n}' is a loop variable` : null);
    if (err) throw new ExprError(err);
  }
  // through names nobody has: a new name may be the old name of another one
  pairs.forEach(([n], k) => renameParam(p, n, `tmp_${k}_rename_prefix`));
  pairs.forEach(([, n], k) => renameParam(p, `tmp_${k}_rename_prefix`, n));
}

export function deleteParam(p, name) {
  if (usages(p, name).count) throw new ExprError(`'${name}' is still used`);
  p.params = p.params.filter((q) => q.name !== name);
  for (const set of p.sets || []) delete set.values[name];
}

// ---------------------------------------------------------------- parameter sets
//
// OpenSCAD's Customizer keeps named sets of values in name.json next to name.scad:
// { "parameterSets": { "Set": { "width": "40", "part": "lid", "$fn": "100" } } }.
// A set's values replace the parameters' values (and the global $fn / $fa / $fs) while it
// is selected; the .scad keeps its own defaults.

/** A set's text for a parameter → an Expr (a parameter holding text keeps the text as it is). */
export function setValueExpr(p, name, text) {
  const q = p.params.find((x) => x.name === name);
  if (q && q.expr.t === 'str') return { t: 'str', v: String(text) };
  try { return parse(String(text)); } catch { return { t: 'str', v: String(text) }; }
}

/** An Expr → the text a set stores (text without quotes, as OpenSCAD writes it). */
export const setValueText = (e) => (e.t === 'str' ? e.v : print(e));

/** Plain values a set can hold: a number, a text, true / false. */
export const isPlainValue = (e) => ['num', 'str', 'bool'].includes(e.t);

export const activeSet = (p) => (p.activeSet && (p.sets || []).find((x) => x.name === p.activeSet)) || null;

/** The parameters with the values of the selected set (copies; the project is unchanged). */
export function effectiveParams(p) {
  const set = activeSet(p);
  if (!set) return p.params;
  return p.params.map((q) => (q.name in set.values ? { ...q, expr: setValueExpr(p, q.name, set.values[q.name]) } : q));
}

/** The global $fn / $fa / $fs ('fn', 'fa', 'fs') with the selected set's value. */
export function effectiveGlobal(p, k) {
  const set = activeSet(p);
  const key = `$${k}`;
  if (set && key in set.values) { try { return parse(String(set.values[key])); } catch { /* the project's own */ } }
  return p[k] || null;
}

/** A copy of the project with the selected set's values as its defaults (for OpenSCAD runs). */
export function withSet(p) {
  if (!activeSet(p)) return p;
  const q = JSON.parse(JSON.stringify(p));
  q.params = effectiveParams(p).map((x) => JSON.parse(JSON.stringify(x)));
  for (const k of ['fn', 'fa', 'fs']) q[k] = effectiveGlobal(p, k);
  q.activeSet = null;
  return q;
}

/** The values a new set starts with: every parameter with a plain value, and $fn / $fa / $fs. */
export function currentSetValues(p) {
  const out = {};
  for (const q of effectiveParams(p)) if (isPlainValue(q.expr)) out[q.name] = setValueText(q.expr);
  for (const k of ['fn', 'fa', 'fs']) {
    const e = effectiveGlobal(p, k);
    if (e && isPlainValue(e)) out[`$${k}`] = setValueText(e);
  }
  return out;
}

/** OpenSCAD's parameter-set file (name.json) → the project's sets. */
export function readSetsFile(text) {
  const d = JSON.parse(text);
  const sets = d && d.parameterSets && typeof d.parameterSets === 'object' ? d.parameterSets : {};
  // numbers as OpenSCAD writes them (0.59999999999999998) are tidied (0.6): the same value
  const tidy = (v) => {
    const t = String(v);
    if (!/^-?\d+\.\d{10,}$/.test(t)) return t;
    const short = String(+Number(t).toFixed(9));
    return Math.abs(Number(short) - Number(t)) < 1e-12 ? short : t;
  };
  return Object.entries(sets).map(([name, values]) => ({ name, values: Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k, tidy(v)])) }));
}

/** The project's sets → OpenSCAD's parameter-set file. */
export function writeSetsFile(p) {
  const parameterSets = {};
  for (const set of p.sets || []) parameterSets[set.name] = { ...set.values };
  return `${JSON.stringify({ fileFormatVersion: '1', parameterSets }, null, 4)}\n`;
}

// ---------------------------------------------------------------- profiles
//
// A profile is a named list of 2D points: `name = [[x, y], ...];` in the .scad (after the
// parameters), used by prisms and revolved profiles as polygon(name). Its values are
// expressions of parameters (top level: no loop variables).

export const findProfile = (p, name) => (p.profiles || []).find((x) => x.name === name) || null;

/** The points of a prism / revolved profile: its own, or its profile's (baked when it has curves; null: missing). */
export function nodePoints(p, n, ev = evaluator(p)) {
  if (n.profile) {
    const pr = findProfile(p, n.profile);
    if (!pr) return null;
    if (isCurved(pr)) { try { return bakedProfile(pr, ev).points.map(([x, y]) => [num(x), num(y)]); } catch { return null; } }
    return pr.points;
  }
  return n.points || null;
}

/** Does the profile have smooth or rounded points (in its outline or a hole)? */
export const isCurved = (pr) => !!pr && [pr.points, ...(pr.holes || []).map((x) => x.points)].some((l) => l.some((pt) => C.parseKind(pt[2])));

// ---- holes (v004.0): pr.holes = [{ points }], each a closed outline inside the profile's
// outline, written as name_hole1, name_hole2, … and cut out with difference()

/** The name of hole k (from 0) of a profile in the file. */
export const holeName = (pr, k) => `${pr.name}_hole${k + 1}`;

const plainValue = (e) => { if (e.t !== 'num') throw new ExprError(`'${print(e)}' is not a plain number`); return e.v; };

/**
 * The points of a path with curves as numbers, for bake(): [[x, y, kind?], …]. A radius that
 * comes out as 0 or less leaves the corner sharp (v005.1: they may be expressions).
 */
export function controlNumbers(pts, ev = plainValue) {
  return pts.map((pt, i) => {
    try {
      const k = C.parseKind(pt[2]), out = [ev(pt[0]), ev(pt[1])];
      if (!k) return out;
      if (k.smooth || !k.expr) return [...out, pt[2]];
      const r = +ev(parse(k.expr)).toFixed(6);
      return r > 0 ? [...out, `r${r}`] : out;
    } catch (e) { throw new ExprError(`point ${i + 1}: ${e.message}`); }
  });
}

/** Does a point hold an expression (in its coordinates, or its radius)? */
export const isParametric = (pt) => pt[0].t !== 'num' || pt[1].t !== 'num' || !!C.parseKind(pt[2])?.expr;

/**
 * Every path of a profile as numbers: [outline, hole1, …], each [[x, y], …] (curves
 * baked). ev: the evaluator for expressions. Throws on a value that cannot be computed.
 */
export function profilePaths(pr, ev) {
  const one = (pts) => {
    if (pts.some((pt) => C.parseKind(pt[2]))) return C.bake(controlNumbers(pts, ev), pr.res || C.DEFAULT_RES).points;
    return pts.map((pt) => [ev(pt[0]), ev(pt[1])]);
  };
  return [pr.points, ...(pr.holes || []).map((x) => x.points)].map(one);
}

/**
 * The baked outline of a profile with curves: { points: [[x, y]] (numbers), warnings }, or
 * null without curves. ev: the evaluator for expressions. Throws ExprError when a control point
 * cannot be computed.
 */
export function bakedProfile(pr, ev = plainValue) {
  if (!isCurved(pr)) return null;
  return C.bake(controlNumbers(pr.points, ev), pr.res || C.DEFAULT_RES);
}

/** The kind of point i of a profile: null (corner), 's' (smooth), 'r<radius>' (rounded). */
export function setPointKind(p, name, i, kind, path = 0) {
  const pr = findProfile(p, name);
  // path (v004.0): 0 the outline, k hole k
  const list = pr && (path ? pr.holes && pr.holes[path - 1] && pr.holes[path - 1].points : pr.points);
  if (!list || !list[i]) throw new Error('no such point');
  if (kind) {
    if (!C.parseKind(kind)) throw new ExprError(`'${kind}' is not a kind of point`);
    C.kindRadius(kind); // (throws when its expression cannot be read)
    list[i][2] = kind;
  } else list[i].length = 2;
  if (!isCurved(pr)) delete pr.res;
  else if (!pr.res) pr.res = { ...C.DEFAULT_RES };
}

/** A profile's curves become plain points (the baked outline). */
export function bakeCurves(p, name) {
  const pr = findProfile(p, name);
  if (!isCurved(pr)) return;
  const res = pr.res || C.DEFAULT_RES, ev = evaluator(p);
  const bakeList = (pts) => (pts.some((pt) => C.parseKind(pt[2])) ? C.bake(controlNumbers(pts, ev), res).points.map(([x, y]) => [num(x), num(y)]) : pts.map((pt) => pt.slice(0, 2)));
  pr.points = bakeList(pr.points);
  for (const hole of pr.holes || []) hole.points = bakeList(hole.points);
  delete pr.res;
}

/** The names a profile's points use. */
export function profileRefs(pr) {
  const out = new Set();
  for (const l of [pr.points, ...(pr.holes || []).map((x) => x.points)]) for (const pt of l) for (const e of [pt[0], pt[1], C.kindRadius(pt[2])]) if (e) for (const r of references(e)) out.add(r);
  return out;
}

/** Expression slots of a profile's points: { key: 'pt.i.x' | 'pt.i.y', get, set }. */
export function profileSlots(pr) {
  const out = [];
  pr.points.forEach((pt, i) => [0, 1].forEach((k) => out.push({ key: `pt.${i}.${'xy'[k]}`, get: () => pt[k], set: (e) => { pt[k] = e; } })));
  (pr.holes || []).forEach((hole, h) => hole.points.forEach((pt, i) => [0, 1].forEach((k) => out.push({ key: `hole.${h}.pt.${i}.${'xy'[k]}`, get: () => pt[k], set: (e) => { pt[k] = e; } }))));
  return out;
}

/** What uses a profile: objects (polygon(name), and code or library shapes naming it), the file's definitions. */
export function profileUsers(p, name) {
  const nodes = [];
  for (const { node } of walk(trees(p))) {
    if (node.profile === name || (node.choice && node.choice.cases.some((c) => c.profile === name))) nodes.push(node);
    else if (node.type === 'code' && rawRefs(node.code).has(name)) nodes.push(node);
    else if (node.type === 'libcall' && Object.values(node.args).some((v) => rawRefs(v).has(name))) nodes.push(node);
  }
  const text = [p.defs, p.localLib].filter((t) => t && t.trim()).join('\n');
  const inFile = !!text && rawRefs(text).has(name);
  return { nodes, inFile, count: nodes.length + (inFile ? 1 : 0) };
}

/** null when `name` can be given to a profile (as for a parameter: they share OpenSCAD's names). */
export function validateProfileName(p, name, except = null) {
  return validateName(name, varList(p), except) || (loopVars(p).includes(name) ? `'${name}' is a loop variable` : null);
}

export function addProfile(p, name, points, note = '') {
  const err = validateProfileName(p, name);
  if (err) throw new ExprError(err);
  if (!p.profiles) p.profiles = [];
  const pr = { name, points };
  if (note) pr.note = note;
  p.profiles.push(pr);
  return pr;
}

export function renameProfile(p, from, to) {
  if (from === to) return;
  const err = validateProfileName(p, to, from);
  if (err) throw new ExprError(err);
  const pr = findProfile(p, from);
  // the holes' names follow (name_hole1, …)
  const pairs = [[from, to], ...(pr.holes || []).map((_, k) => [`${from}_hole${k + 1}`, `${to}_hole${k + 1}`])];
  pr.name = to;
  movePicture(p, `profile:${from}`, `profile:${to}`);
  for (const [a, b] of pairs) {
    for (const { node } of walk(trees(p))) {
      if (node.profile === a) node.profile = b;
      if (node.choice) for (const c of node.choice.cases) if (c.profile === a) c.profile = b;
      if (node.type === 'libcall') for (const k of Object.keys(node.args)) node.args[k] = renameRaw(node.args[k], a, b);
      if (node.type === 'code') node.code = renameRaw(node.code, a, b);
    }
    if (p.defs) p.defs = renameRaw(p.defs, a, b);
    if (p.localLib) p.localLib = renameRaw(p.localLib, a, b);
  }
}

/** The parameters a profile's name groups: clip → clip_dX, clip_dY. */
export const profileParams = (p, name) => p.params.filter((q) => namePrefix(q.name) === name).map((q) => q.name);

/**
 * A copy of a profile (outline, holes, curves). how: 'shared': the same parameters; 'own':
 * new ones with the same values, in the group of the new profile (clip_dX or dX → lid_dX);
 * 'plain': the numbers of now.
 */
export function copyProfile(p, from, to, how = 'shared') {
  const src = findProfile(p, from), c = JSON.parse(JSON.stringify(src)), ev = evaluator(p);
  const pr = addProfile(p, to, c.points, c.note || '');
  if (c.holes) pr.holes = c.holes;
  if (c.res) pr.res = c.res;
  if (how === 'own') {
    const names = new Map();
    for (const q of p.params.filter((x) => profileRefs(src).has(x.name))) names.set(q.name, freeName({ ...p, params: [...p.params, ...[...names.values()].map((name) => ({ name, expr: num(0) }))] }, `${to}_${namePrefix(q.name) ? q.name.slice(namePrefix(q.name).length + 1) : q.name}`));
    // (through names nobody has: a new name may be another old one)
    const made = [...names].map(([a, b]) => ({ ...JSON.parse(JSON.stringify(p.params.find((x) => x.name === a))), name: b }));
    for (const [a, b] of names) renameInProfile(pr, a, `tmp_copy_${b}`);
    for (const [, b] of names) renameInProfile(pr, `tmp_copy_${b}`, b);
    for (const q of made) {
      for (const [a, b] of names) q.expr = rename(q.expr, a, `tmp_copy_${b}`);
      for (const [, b] of names) q.expr = rename(q.expr, `tmp_copy_${b}`, b);
      p.params.push(q);
      // the parameter sets hold it too
      const was = [...names].find(([, b]) => b === q.name)[0];
      for (const set of p.sets || []) if (was in set.values) set.values[q.name] = set.values[was];
    }
  } else if (how === 'plain') {
    for (const l of [pr.points, ...(pr.holes || []).map((x) => x.points)]) for (const pt of l) {
      pt[0] = num(+ev(pt[0]).toFixed(6)); pt[1] = num(+ev(pt[1]).toFixed(6));
      const r = C.kindRadius(pt[2]);
      if (r && !isNum(r)) { const v = ev(r); if (v > 0) pt[2] = `r${+v.toFixed(6)}`; else pt.length = 2; }
    }
  }
  return pr;
}

export function deleteProfile(p, name) {
  if (profileUsers(p, name).count) throw new ExprError(`the profile '${name}' is still used`);
  p.profiles = p.profiles.filter((x) => x.name !== name);
  if (p.pictures) delete p.pictures[`profile:${name}`];
}

/** The reference picture of one key goes to another (profile renamed, made from an object). */
function movePicture(p, from, to) {
  if (!p.pictures || !p.pictures[from] || from === to) return;
  p.pictures[to] = p.pictures[from];
  delete p.pictures[from];
}

/** The inline points of a prism / revolved profile become the profile `name`, which it then uses. */
export function makeProfile(p, id, name) {
  const n = find(p, id).node;
  if (!n.points) throw new Error(`“${n.name}” has no points of its own`);
  addProfile(p, name, n.points);
  delete n.points;
  n.profile = name;
  movePicture(p, `node:${id}`, `profile:${name}`);
}

/** A prism / revolved profile gets its own copy of its profile's points. */
export function makeInline(p, id) {
  const n = find(p, id).node;
  const pr = n.profile ? findProfile(p, n.profile) : null;
  if (!pr) throw new Error(`“${n.name}” does not use a profile`);
  if (pr.holes && pr.holes.length) throw new Error(`the profile ${pr.name} has holes: an object’s own points are one outline, so it stays a profile`);
  delete n.choice;
  // curves: the object gets the baked outline (its own points have no curves)
  n.points = isCurved(pr) ? bakedProfile(pr, evaluator(p)).points.map(([x, y]) => [num(x), num(y)]) : JSON.parse(JSON.stringify(pr.points)).map((pt) => pt.slice(0, 2));
  delete n.profile;
}

/** A prism / revolved profile uses the profile `name` (null: back to its own points, a copy of the profile's). */
export function useProfile(p, id, name) {
  const n = find(p, id).node;
  if (name === null) { if (n.profile) makeInline(p, id); return; }
  if (!findProfile(p, name)) throw new Error(`the profile '${name}' does not exist`);
  delete n.points;
  n.profile = name;
}

/**
 * Points typed or pasted: OpenSCAD text (`[[0, 29.6], [2.8, 33], …]`, optionally after
 * `name =`, with a closing `;`) or two columns, one point per line (separated by spaces, a
 * tab, a comma or a semicolon; a header line of words is skipped). Values may be
 * expressions in the OpenSCAD form. Returns [[Expr, Expr], …]; throws ExprError.
 */
export function parsePointList(text) {
  let t = String(text).trim().replace(/;\s*$/, '').replace(/^[A-Za-z_$][\w$]*\s*=\s*/, '').trim();
  const pts = [];
  if (t.startsWith('[')) {
    if (!t.endsWith(']')) throw new ExprError('the list must end with ]');
    for (const q of splitTop(t.slice(1, -1)).map((x) => x.trim()).filter(Boolean)) {
      if (!q.startsWith('[') || !q.endsWith(']')) throw new ExprError(`“${q}” is not a point [x, y]`);
      const xy = splitTop(q.slice(1, -1));
      if (xy.length !== 2) throw new ExprError(`“${q}” is not a point [x, y]`);
      pts.push(xy.map((x) => parse(x.trim())));
    }
  } else {
    for (const line of t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      const parts = line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.includes(',') ? line.split(',') : line.split(/\s+/);
      // with a tab or ; between the columns, 1,5 is a decimal comma (spreadsheets in many languages)
      const cells = parts.map((x) => x.trim()).filter(Boolean).map((c) => (/[\t;]/.test(line) && /^-?\d+,\d+$/.test(c) ? c.replace(',', '.') : c));
      if (!pts.length && cells.every((c) => /^[A-Za-z_ ]+$/.test(c))) continue; // a header
      if (cells.length !== 2) throw new ExprError(`“${line}”: two values per line, x and y`);
      pts.push(cells.map((x) => parse(x)));
    }
  }
  for (const pt of pts) if (pt.some((e) => e.t === 'str' || e.t === 'bool')) throw new ExprError('points hold numbers or expressions');
  if (pts.length < 3) throw new ExprError('a profile needs at least 3 points');
  return pts;
}

/** A free name: base, base2, … (or base001, with digits). */
export function freeName(p, base, digits = 0) {
  for (let i = 1; ; i++) {
    const name = digits ? `${base}${String(i).padStart(digits, '0')}` : (i === 1 ? base : numbered(base, i));
    if (!validateName(name, varList(p))) return name;
  }
}

// ---------------------------------------------------------------- moves and offsets (decision §5)

/**
 * Change one value of a node by `delta`. `key` is a slot key: 'translate.x',
 * 'rotate.z', 'size.y', 'h', 'r', 'r1', 'r2'.
 * `policy` decides what happens when the trailing offset parameter is shared:
 *   null  → nothing is changed, returns { ask: { offset, clients } }
 *   'all' → the shared offset changes (every client moves)
 *   'this'→ a new offset is added for this value only
 * Returns { changed: true, offset?: name } otherwise.
 */
export function nudge(p, id, key, delta, policy = null) {
  const node = find(p, id).node;
  const slot = slots(node).find((s) => s.key === key);
  if (!slot) throw new Error(`no value '${key}'`);
  const e = slot.get();
  if (delta === 0) return { changed: false };
  // angles stay within ±360 (375 → 15, −375 → −15)
  const wrap = key.startsWith('rotate.') ? wrapAngle : (v) => v;
  if (isNum(e)) { slot.set(num(wrap(e.v + delta))); return { changed: true }; }

  const tail = trailingOffset(p, e);
  if (tail) {
    const u = usages(p, tail.name);
    if (u.count > 1 && policy === null) {
      return { ask: { offset: tail.name, clients: u.nodes.map((x) => x.node.name).concat(u.params) } };
    }
    if (u.count === 1 || policy === 'all') {
      const v = wrap(tail.expr.v + delta);
      if (Math.abs(v) < 1e-9 && tail.kind === 'offset' && u.count === 1) {
        slot.set(e.a); // drop "+ offsetNNN" and the parameter
        p.params = p.params.filter((q) => q !== tail);
      } else {
        tail.expr = num(v);
      }
      return { changed: true, offset: tail.name };
    }
  }
  const name = newOffsetName(p);
  p.params.push({ name, expr: num(delta), kind: 'offset' });
  slot.set(bin('+', e, variable(name)));
  return { changed: true, offset: name };
}

/** An angle reduced modulo 360, keeping its sign: 375 → 15, −375 → −15, 360 → 0. */
export function wrapAngle(v) {
  const w = v % 360;
  return Math.abs(w) < 1e-9 ? 0 : w;
}

/** Value keys that are sizes: they must stay positive (r1/r2 of a cone may be 0). */
export const SIZE_KEYS = new Set(['size.x', 'size.y', 'size.z', 'h', 'r', 'r1', 'r2', 'size', 'scale.x', 'scale.y', 'scale.z']);

function trailingOffset(p, e) {
  if (e.t !== 'bin' || e.op !== '+' || e.b.t !== 'var') return null;
  const prm = p.params.find((q) => q.name === e.b.name);
  return prm && isNum(prm.expr) ? prm : null;
}

function newOffsetName(p) {
  for (;;) {
    const name = `offset_${String(p.nextOffset++).padStart(3, '0')}`;
    if (!validateName(name, varList(p))) return name;
  }
}

// ---------------------------------------------------------------- structure editing

/**
 * Where a new object goes, given the selected one: into a selected Group or Union, else
 * right after the selection — but never into a difference, intersection, hull,
 * minkowski, loop, mirror or scale, where it would be subtracted, repeated or changed:
 * then after that operation, in the first plain list above it.
 */
export function insert(p, node, afterId = null) {
  const f = afterId != null ? find(p, afterId) : null;
  if (f && (f.node.type === 'group' || f.node.type === 'union')) {
    f.node.children.push(node);
    return node;
  }
  const at = placeAfter(p, afterId);
  at.list.splice(at.index, 0, node);
  return node;
}

/** The list and index right after `afterId`, out of differences, loops and the like. */
export function placeAfter(p, afterId) {
  let f = afterId != null ? find(p, afterId) : null;
  while (f && f.parent && !['group', 'union', 'module'].includes(f.parent.type)) f = find(p, f.parent.id);
  if (f && f.node.type !== 'module') return { list: f.list, index: f.index + 1 };
  return { list: p.root, index: p.root.length };
}

export function remove(p, ids) {
  const set = new Set(ids);
  const prune = (list) => list.filter((n) => !set.has(n.id)).map((n) => (n.children ? (n.children = prune(n.children), n) : n));
  p.root = prune(p.root);
  if (p.modules) p.modules = prune(p.modules);
}

/** Selected ids reduced to those not inside another selected node. */
export function topmost(p, ids) {
  const set = new Set(ids);
  return ids.filter((id) => !pathTo(p, id).slice(0, -1).some((a) => set.has(a.id)));
}

/** "Plate" → "Plate (2)", "Plate (2)" → "Plate (3)": the first number not yet used. */
export function copyName(p, name) {
  const base = name.replace(/\s*\(\d+\)$/, '');
  const used = new Set([...walk(trees(p))].map(({ node }) => node.name));
  for (let i = 2; ; i++) if (!used.has(`${base} (${i})`)) return `${base} (${i})`;
}

/** a + b as an expression, without "+ 0" and without "+ -5". */
export function addExpr(a, b) {
  if (isNum(b) && b.v === 0) return a;
  if (isNum(a) && a.v === 0) return b;
  if (isNum(a) && isNum(b)) return num(a.v + b.v);
  if (isNum(b) && b.v < 0) return bin('-', a, num(-b.v));
  return bin('+', a, b);
}

/**
 * Duplicate the selected objects (each with all its children), right after each
 * original. `move` = [Expr×3] is added to the copies' translation, or replaces it when
 * `absolute` is true. Returns the ids of the copies.
 */
export function duplicate(p, ids, move = null, absolute = false) {
  const out = [];
  for (const id of topmost(p, ids)) {
    const f = find(p, id);
    const copy = JSON.parse(JSON.stringify(f.node));
    for (const { node } of walk([copy])) node.id = p.nextId++;
    copy.name = copyName(p, f.node.name);
    if (move) copy.translate = absolute ? move.map((e) => JSON.parse(JSON.stringify(e))) : copy.translate.map((e, i) => addExpr(e, move[i]));
    f.list.splice(f.index + 1, 0, copy);
    out.push(copy.id);
  }
  return out;
}

// ---------------------------------------------------------------- linked copies (modules)

/** A free module name from an object name: "Corner bracket" → corner_bracket. */
export function moduleName(p, base) {
  let slug = String(base).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'shape';
  if (/^\d/.test(slug)) slug = `shape_${slug}`;
  const taken = new Set((p.modules || []).map((m) => m.name));
  let name = slug;
  for (let k = 2; taken.has(name) || RESERVED.has(name); k++) name = `${slug}_${k}`;
  return name;
}

export function validateModuleName(p, name, exceptId = null) {
  if (!IDENT.test(name)) return 'a name must start with a letter or _ and contain only letters, digits and _';
  if (RESERVED.has(name)) return `'${name}' is an OpenSCAD keyword or built-in name`;
  if ((p.modules || []).some((m) => m.name === name && m.id !== exceptId)) return `a shape called '${name}' already exists`;
  return null;
}

export const instancesOf = (p, moduleId) => [...walk(trees(p))].filter(({ node }) => node.type === 'instance' && node.module === moduleId).map(({ node }) => node);

/**
 * Linked copies of the selected objects. An object that is not yet a linked copy
 * becomes one: its content moves into a new shape (module) and it is replaced by a
 * linked copy with its translation and rotation. Then one more copy of each is added,
 * moved by `move` (or placed at it with `absolute`). Returns the ids of the new copies.
 */
export function linkedCopy(p, ids, move = null, absolute = false) {
  if (!p.modules) p.modules = [];
  const out = [];
  for (const id of topmost(p, ids)) {
    let f = find(p, id);
    if (pathTo(p, id)[0].type === 'module') throw new Error('make linked copies of objects in the scene, not inside a shape');
    let inst = f.node;
    if (inst.type !== 'instance') {
      const x = inst;
      const def = { id: p.nextId++, type: 'module', name: moduleName(p, x.name), visible: true, translate: zero3(), rotate: zero3(), children: [] };
      inst = { id: p.nextId++, type: 'instance', name: x.name, visible: x.visible, translate: x.translate, rotate: x.rotate, module: def.id };
      x.translate = zero3();
      x.rotate = zero3();
      x.visible = true;
      def.children = [x];
      p.modules.push(def);
      f.list.splice(f.index, 1, inst);
      f = find(p, inst.id);
    }
    const copy = JSON.parse(JSON.stringify(inst));
    copy.id = p.nextId++;
    copy.name = copyName(p, inst.name);
    if (move) copy.translate = absolute ? move.map((e) => JSON.parse(JSON.stringify(e))) : copy.translate.map((e, i) => addExpr(e, move[i]));
    f.list.splice(f.index + 1, 0, copy);
    out.push(copy.id);
  }
  return out;
}

/** Replace a linked copy by an independent copy of its shape. */
export function makeIndependent(p, id) {
  const f = find(p, id);
  const inst = f.node;
  const def = (p.modules || []).find((m) => m.id === inst.module);
  if (!def) throw new Error('the shape of this linked copy does not exist');
  const kids = JSON.parse(JSON.stringify(def.children));
  for (const { node } of walk(kids)) node.id = p.nextId++;
  const zero = (v) => v.every((e) => isNum(e) && e.v === 0);
  let repl;
  if (kids.length === 1 && zero(kids[0].translate) && zero(kids[0].rotate)) {
    repl = kids[0];
    repl.translate = inst.translate;
    repl.rotate = inst.rotate;
  } else {
    repl = makeNode(p, 'group');
    repl.translate = inst.translate;
    repl.rotate = inst.rotate;
    repl.children = kids;
  }
  repl.name = inst.name;
  repl.visible = inst.visible;
  f.list.splice(f.index, 1, repl);
  return repl;
}

export function deleteModule(p, moduleId) {
  if (instancesOf(p, moduleId).length) throw new Error('the shape still has linked copies');
  p.modules = p.modules.filter((m) => m.id !== moduleId);
}

/** True when all ids share the same parent list. */
export function siblings(p, ids) {
  const lists = ids.map((id) => find(p, id)?.list);
  return lists.length > 0 && lists.every((l) => l && l === lists[0]);
}

/** Wrap sibling nodes (kept in tree order) into a new container. */
export function wrap(p, ids, type) {
  if (!siblings(p, ids)) throw new Error('select objects that are in the same group');
  const first = find(p, ids[0]);
  const list = first.list;
  const chosen = list.filter((n) => ids.includes(n.id));
  const at = list.indexOf(chosen[0]);
  const c = makeNode(p, type);
  c.children = chosen;
  for (const n of chosen) list.splice(list.indexOf(n), 1);
  list.splice(at, 0, c);
  if (type === 'for') c.variable = loopVarName(p, c);
  return c;
}

/** The variables of nested loops, from the outermost: k, j, i ('zyx') or i, j, k ('xyz'). */
export function loopNames(depth, letters = 'ijk', order = 'zyx') {
  const v = [...letters].slice(0, depth);
  return order === 'xyz' ? v : v.reverse();
}

/**
 * Wrap sibling nodes into `depth` nested loops (v004.3), with the variables of `loopNames`
 * (a name already taken: the next free one). Returns the loops, outermost first.
 */
export function wrapLoops(p, ids, depth = 1, letters = 'ijk', order = 'zyx') {
  const loops = [wrap(p, ids, 'for')];
  while (loops.length < depth) loops.unshift(wrap(p, [loops[0].id], 'for'));
  const names = loops.map((L) => L.name).reverse(); // numbered from the outside too
  loops.forEach((L, k) => { L.name = names[k]; L.variable = null; });
  const taken = new Set([...varList(p).map((q) => q.name), ...nestedLoopVars(p, loops[0]), ...nestedLoopVars(p, loops[loops.length - 1])]);
  const want = loopNames(depth, letters, order);
  loops.forEach((L, k) => { if (!taken.has(want[k])) L.variable = want[k]; });
  for (const L of loops) if (!L.variable) L.variable = loopVarName(p, L);
  return loops;
}

/**
 * Replace a container by its children. If the container has a transform it is pushed
 * into the children; then the children's values become numbers (returns warn=true).
 */
export function unwrap(p, id) {
  const f = find(p, id);
  const c = f.node;
  if (c.type === 'mirror' || c.type === 'scale' || c.type === 'resize') {
    throw new Error(`a ${c.type} cannot be ungrouped: its effect would be lost`);
  }
  if (c.type === 'for') {
    const uses = [...walk(c.children)].some(({ node }) => slots(node).some((s) => references(s.get()).has(c.variable)));
    if (uses) throw new Error(`the objects inside use the loop variable ${c.variable}: remove those uses first`);
    const loopT = [...c.translate, ...c.rotate].some((e) => !(isNum(e) && e.v === 0));
    if (loopT) throw new Error('the loop has its own translation/rotation: set them to 0 first');
    f.list.splice(f.index, 1, ...c.children);
    return { warn: false };
  }
  let warn = false;
  const hasT = !c.translate.every((e) => isNum(e) && e.v === 0) || !c.rotate.every((e) => isNum(e) && e.v === 0);
  if (hasT) {
    const ev = evaluator(p);
    const mc = G.nodeMatrix(c.translate.map(ev), c.rotate.map(ev));
    for (const ch of c.children) {
      const m = G.multiply(mc, G.nodeMatrix(ch.translate.map(ev), ch.rotate.map(ev)));
      ch.translate = [m[12], m[13], m[14]].map(num);
      ch.rotate = G.eulerFromMatrix(m).map(num);
    }
    warn = true;
  }
  f.list.splice(f.index, 1, ...c.children);
  return { warn };
}

export function move(p, id, dir) {
  const f = find(p, id);
  const j = f.index + dir;
  if (j < 0 || j >= f.list.length) return false;
  [f.list[f.index], f.list[j]] = [f.list[j], f.list[f.index]];
  return true;
}

/** Move a node out of its container, right after it. */
export function moveOut(p, id) {
  const f = find(p, id);
  if (!f.parent) return false;
  const pf = find(p, f.parent.id);
  f.list.splice(f.index, 1);
  pf.list.splice(pf.index + 1, 0, f.node);
  return true;
}

/** True when `id` is `ancestorId` or inside it. */
export function isInside(p, id, ancestorId) {
  return pathTo(p, id).some((n) => n.id === ancestorId);
}

/**
 * Move nodes next to, or into, a target. `where` is 'before', 'after' or 'inside'
 * ('inside' appends to a group or operation). Translations are kept as they are: they
 * are relative to the new parent from now on.
 * `targetId` null with 'inside' moves to the end of the top level.
 */
export function moveTo(p, ids, targetId, where) {
  const moving = topmost(p, ids);
  if (targetId != null && moving.some((id) => isInside(p, targetId, id))) throw new Error('an object cannot be moved into itself');
  // keep tree order
  const order = [...walk(trees(p))].map(({ node }) => node.id);
  moving.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const nodes = moving.map((id) => find(p, id).node);
  for (const id of moving) { const f = find(p, id); f.list.splice(f.index, 1); }
  if (targetId == null) { p.root.push(...nodes); return; }
  const t = find(p, targetId);
  if (where === 'inside') {
    if (!t.node.children) throw new Error(`“${t.node.name}” is not a group or operation`);
    t.node.children.push(...nodes);
  } else {
    t.list.splice(t.index + (where === 'after' ? 1 : 0), 0, ...nodes);
  }
}

/** Move a node into the group or operation just above it (as its last child). */
export function moveIn(p, id) {
  const f = find(p, id);
  const prev = f.list[f.index - 1];
  if (!prev || !prev.children) return false;
  moveTo(p, [id], prev.id, 'inside');
  return true;
}

// ---------------------------------------------------------------- evaluation

/** Number evaluator for this project (throws ExprError); `scope` = loop values. */
export function evaluator(p, evaluated = evaluateParams(effectiveParams(p)), scope = null) {
  const look = lookupIn(evaluated);
  const lookup = scope ? (name) => (name in scope ? scope[name] : look(name)) : look;
  return (e) => {
    const v = evaluate(e, lookup);
    if (typeof v !== 'number') throw new ExprError(`${typeof v === 'string' ? `the text "${v}"` : v} is not a number`);
    if (!Number.isFinite(v)) throw new ExprError('not a finite number');
    return v;
  };
}

/** Any value (number, text, true / false) of an expression, e.g. a condition. */
export function valueOf(p, e, scope = null, evaluated = evaluateParams(effectiveParams(p))) {
  const look = lookupIn(evaluated);
  return evaluate(e, scope ? (name) => (name in scope ? scope[name] : look(name)) : look);
}

/** The values a loop takes. Throws ExprError for a bad range. */
export function loopValues(n, ev) {
  if (n.mode === 'pair') { const v = ev(n.value); return [-v, v]; }
  if (n.mode === 'list') return (n.values || []).map(ev);
  const a = ev(n.start), b = ev(n.end), st = ev(n.step);
  if (!(st > 0)) throw new ExprError('the step must be greater than 0');
  const out = [];
  // OpenSCAD: [start : step : end] includes end when it is reached exactly
  for (let x = a, k = 0; x <= b + 1e-9 * Math.max(1, Math.abs(b)); x = a + ++k * st) {
    out.push(x);
    if (out.length > 100000) break;
  }
  return out;
}

/**
 * Evaluate the whole scene. Every drawn instance (loops repeat their children) is in
 * `instances`; `nodes` maps each node id to its first instance, the template that the
 * properties, gizmos and alignment work with. Each instance has its world matrix,
 * local mesh (primitives), role ('solid' | 'subtract' | 'intersect'), visibility and
 * the loop values in effect (`scope`); `up` is the instance it is inside (null at the top).
 */
/** A child that OpenSCAD counts as an operand of a boolean (not hidden with *, not %). */
export const isOperand = (c) => c.visible && c.modifier !== '%';

export function evaluateScene(p, { importMesh = () => null, libMesh = () => null, wasm = null, fileData = () => null } = {}) {
  const evaluated = evaluateParams(effectiveParams(p));
  const errors = [], seen = new Set();
  const out = new Map(), instances = [];
  const report = (id, key, msg) => {
    const k = `${id}|${key}|${msg}`;
    if (!seen.has(k)) { seen.add(k); errors.push({ id, key, msg }); }
  };
  const global = (k) => {
    const e = effectiveGlobal(p, k);
    if (!e) return 0;
    try { return evaluator(p, evaluated)(e); } catch (err) { report(null, `$${k}`, err.message); return 0; }
  };
  const globalFn = global('fn'), globalFa = global('fa'), globalFs = global('fs');

  const rec = (list, parentM, role, shown, scope, chain = [], depth = 0, up = null) => {
    const ev = evaluator(p, evaluated, scope);
    const val = (node, key, e, fallback = 0) => {
      try { return ev(e); } catch (err) { report(node.id, key, err.message); return fallback; }
    };
    const condition = (n) => {
      if (!n.condition) return true;
      try { return truthy(evaluate(n.condition, scope ? (nm) => (nm in scope ? scope[nm] : lookupIn(evaluated)(nm)) : lookupIn(evaluated))); }
      catch (err) { report(n.id, 'condition', err.message); return true; }
    };
    list.forEach((n) => {
      // a condition (if) that is false: the object is not in the model
      const active = condition(n);
      const inactive = !active || !!(up && up.inactive);
      const visible = shown && n.visible && active;
      if (n.type === 'for') {
        let values = [];
        try { values = loopValues(n, ev); } catch (err) { report(n.id, n.mode === 'pair' ? 'value' : n.mode === 'list' ? 'values' : 'range', err.message); }
        if (values.length > LOOP_LIMIT) {
          report(n.id, 'range', `${values.length} iterations: only the first ${LOOP_LIMIT} are drawn`);
          values = values.slice(0, LOOP_LIMIT);
        }
        if (!values.length) {
          // still give the loop a place, for the gizmo and the properties
          const info = { node: n, t: [0, 0, 0], r: [0, 0, 0], local: G.identity(), world: parentM, parent: parentM, role, visible, inactive, mesh: null, scope, chain, up };
          if (!out.has(n.id)) out.set(n.id, info);
          return;
        }
        values.forEach((v) => {
          const inner = { ...scope, [n.variable]: v };
          const evi = evaluator(p, evaluated, inner);
          const vi = (key, e) => { try { return evi(e); } catch (err) { report(n.id, key, err.message); return 0; } };
          const t = n.translate.map((e, k) => vi(`translate.${'xyz'[k]}`, e));
          const r = n.rotate.map((e, k) => vi(`rotate.${'xyz'[k]}`, e));
          const local = G.nodeMatrix(t, r);
          const world = G.multiply(parentM, local);
          const info = { node: n, t, r, local, world, parent: parentM, role, visible, inactive, mesh: null, scope: inner, chain, up };
          if (!out.has(n.id)) out.set(n.id, info);
          instances.push(info);
          rec(n.children, world, role, visible, inner, chain, depth, info);
        });
        return;
      }
      const t = n.translate.map((e, k) => val(n, `translate.${'xyz'[k]}`, e));
      const r = n.rotate.map((e, k) => val(n, `rotate.${'xyz'[k]}`, e));
      const local = G.nodeMatrix(t, r);
      const world = G.multiply(parentM, local);
      const info = { node: n, t, r, local, world, parent: parentM, role, visible, inactive, mesh: null, scope, chain, up };
      if (n.type === 'instance') {
        // a linked copy: the shape's objects, placed by this node (modules do not see
        // loop variables, so the scope starts empty)
        if (!out.has(n.id)) out.set(n.id, info);
        instances.push(info);
        const def = (p.modules || []).find((m) => m.id === n.module);
        if (!def) { report(n.id, 'module', 'the shape of this linked copy does not exist'); return; }
        if (depth > 12) { report(n.id, 'module', `“${def.name}” contains itself`); return; }
        rec(def.children, world, role, visible, null, [...chain, n.id], depth + 1, info);
        return;
      }
      // facets: $fn of the object, else the global $fn, else from $fa / $fs (as OpenSCAD)
      const facets = (r) => {
        if (n.fn) return val(n, 'fn', n.fn);
        if (globalFn) return globalFn;
        if (!n.fa && !n.fs && !globalFa && !globalFs) return globalFn;
        const fa = n.fa ? val(n, 'fa', n.fa, 12) : globalFa || 12, fs = n.fs ? val(n, 'fs', n.fs, 2) : globalFs || 2;
        return Math.max(Math.ceil(Math.min(360 / Math.max(fa, 0.01), (2 * Math.PI * Math.abs(r)) / Math.max(fs, 0.01))), 5);
      };
      /** linear_extrude's twist, top scale and slices for a shape (as OpenSCAD 2021). */
      const prismOpt = (shape) => {
        const twist = n.twist ? val(n, 'twist', n.twist, 0) : 0;
        const sx = n.scaleTop ? val(n, 'scaleTop.x', n.scaleTop[0], 1) : 1;
        const sy = n.scaleTop ? (n.scaleTop[1] ? val(n, 'scaleTop.y', n.scaleTop[1], 1) : sx) : 1;
        if (sx < 0 || sy < 0) report(n.id, 'scaleTop', 'the top scale cannot be negative');
        const rmax = Math.max(...shape.flat().map(([x, y]) => Math.hypot(x, y)), 1e-6);
        let slices = n.slices ? Math.max(Math.round(val(n, 'slices', n.slices, 1)), 1) : 1;
        if (!n.slices && twist) slices = Math.max(Math.ceil(((facets(rmax) || G.fragments(rmax)) * Math.abs(twist)) / 360 - 1e-9), 1);
        return { twist, scale: [Math.max(sx, 0), Math.max(sy, 0)], slices };
      };
      const placeholder = () => { info.mesh = G.cubeMesh([10, 10, 10], true); info.placeholder = true; };
      if (n.type === 'drawing') {
        // v004.0: an SVG / DXF file, extruded (its shapes: OpenSCAD fills each, then unites them)
        const d = n.file ? fileData(n) : null;
        if (!n.file) { report(n.id, 'file', 'choose an SVG or DXF file'); placeholder(); }
        else if (!d) { placeholder(); info.pending = true; }
        else if (d.error) { report(n.id, 'file', d.error); placeholder(); }
        else if (!wasm) { placeholder(); info.approximate = true; }
        else {
          let shape = [];
          try { shape = S2.drawingContours(wasm, d.elems); } catch (err) { report(n.id, 'file', err.message); }
          if (!shape.length) report(n.id, 'file', 'the drawing has no closed shape');
          if (shape.length && n.offset) {
            const dd = val(n, 'offset', n.offset.v, 0);
            if (dd) {
              try { shape = S2.offsetContours(wasm, shape, n.offset.mode, dd, (r) => facets(r) || G.fragments(r)); } catch (err) { report(n.id, 'offset', err.message); }
              if (!shape.length) report(n.id, 'offset', 'nothing is left of the drawing after this offset');
            }
          }
          if (shape.length) info.mesh = S2.extrudeContours(wasm, shape, Math.max(val(n, 'h', n.h, 1), 1e-6), n.center, prismOpt(shape));
        }
      } else if (n.type === 'surface') {
        // v004.0: a height map from a PNG (OpenSCAD's surface(), scaled to a size)
        const d = n.file ? fileData(n) : null;
        if (!n.file) { report(n.id, 'file', 'choose a PNG picture'); placeholder(); }
        else if (!d) { placeholder(); info.pending = true; }
        else if (d.error) { report(n.id, 'file', d.error); placeholder(); }
        else {
          const m = G.heightMapMesh(d.w, d.h, d.grey, n.invert, n.center);
          // a large picture is shown from a smaller copy (d.full: its real pixels)
          const full = d.full || [d.w, d.h];
          const k = [
            (n.size ? val(n, 'surface.x', n.size[0], 1) : full[0] - 1) / Math.max(d.w - 1, 1),
            (n.size ? val(n, 'surface.y', n.size[1], 1) : full[1] - 1) / Math.max(d.h - 1, 1),
            val(n, 'depth', n.depth, 100) / 100];
          const P = Float32Array.from(m.positions);
          for (let i = 0; i < P.length; i += 3) { P[i] *= k[0]; P[i + 1] *= k[1]; P[i + 2] *= k[2]; }
          info.mesh = { ...m, positions: P };
          if (d.approx) info.approximate = true;
          if (n.px && (n.px[0] !== full[0] || n.px[1] !== full[1])) report(n.id, 'file', `the picture is now ${full[0]} × ${full[1]} pixels (it was ${n.px[0]} × ${n.px[1]}): choose the file again to update the size`);
        }
      } else if (n.type === 'cube') {
        info.mesh = G.cubeMesh(n.size.map((e, k) => val(n, `size.${'xyz'[k]}`, e, 1)), n.center);
      } else if (n.type === 'cylinder') {
        const h = val(n, 'h', n.h, 1);
        const k = n.diameter ? 0.5 : 1;
        const [r1, r2] = n.taper ? [val(n, 'r1', n.r1, 1) * k, val(n, 'r2', n.r2, 1) * k] : [val(n, 'r', n.r, 1) * k, val(n, 'r', n.r, 1) * k];
        const fn = facets(Math.max(r1, r2));
        if (n.regular && !(fn >= 3)) report(n.id, 'fn', 'a regular prism needs 3 sides or more');
        info.mesh = G.cylinderMesh(h, Math.max(r1, 0), Math.max(r2, 0), n.center, fn);
      } else if (n.type === 'sphere') {
        const r = Math.max(val(n, 'r', n.r, 1) * (n.diameter ? 0.5 : 1), 0);
        info.mesh = G.sphereMesh(r, facets(r));
      } else if (n.type === 'torus') {
        const R = val(n, 'r', n.r, 10), r2 = Math.max(val(n, 'r2', n.r2, 1), 1e-6);
        const fn = facets(R + r2);
        if (r2 >= R) report(n.id, 'r2', 'the tube radius must be smaller than the ring radius');
        info.mesh = G.torusMesh(Math.max(R, r2 * 1.001), r2, fn);
      } else if (n.type === 'prism' || n.type === 'revolve') {
        // the profile the node uses now (v004.0: chosen by a parameter)
        const chosen = activeProfile(p, n, evaluated);
        if (n.choice && nodeProfiles(n).some((x) => (findProfile(p, x) || {}).holes?.length)) report(n.id, 'profile', 'a profile with holes cannot be chosen by a parameter (its holes are lists of their own)');
        const prof = chosen ? findProfile(p, chosen) : null;
        let src = prof && isCurved(prof) ? null : nodePoints(p, chosen && chosen !== n.profile ? { ...n, profile: chosen } : n);
        let pts = [];
        if (n.profile && !prof) report(n.id, 'profile', `the profile '${chosen}' does not exist`);
        else if (prof && isCurved(prof)) {
          // curves: the baked outline (plain numbers)
          try {
            const b = bakedProfile(prof, evaluator(p, evaluated));
            for (const w of b.warnings) report(n.id, 'profile', `profile ${prof.name}, ${w}`);
            pts = b.points;
            src = pts;
          } catch (err) { report(n.id, 'profile', `profile ${prof.name}: ${err.message}`); }
        } else if (!src) report(n.id, 'profile', `the profile '${chosen}' does not exist`);
        else if (n.profile) {
          // a profile is evaluated at the top level of the file: no loop variables
          const top = evaluator(p, evaluated);
          const pv = (i, e) => { try { return top(e); } catch (err) { report(n.id, 'profile', `profile ${chosen}, point ${i + 1}: ${err.message}`); return 0; } };
          pts = src.map((pt, i) => [pv(i, pt[0]), pv(i, pt[1])]);
        } else pts = src.map((pt, i) => [val(n, `pt.${i}.x`, pt[0]), val(n, `pt.${i}.y`, pt[1])]);
        if (!src) { /* reported */ }
        else if (pts.length < 3) report(n.id, 'points', 'a polygon needs at least 3 points');
        else if (Math.abs(G.polygonArea(pts)) < 1e-9) report(n.id, 'points', 'the polygon has no area');
        else {
          // offset (v004.0): the outline grows or shrinks (Manifold's CrossSection; without
          // it, the viewport shows the outline as it is)
          let shape = [pts];
          // a profile's holes (v004.0): cut out of the outline
          if (prof && prof.holes && prof.holes.length) {
            try {
              const top = evaluator(p, evaluated);
              const holes = profilePaths(prof, top).slice(1).filter((hp) => hp.length >= 3);
              if (wasm) shape = [pts, ...holes];
              else if (holes.length) info.approximate = true;
            } catch (err) { report(n.id, 'profile', `profile ${prof.name}, hole: ${err.message}`); }
          }
          if (n.offset) {
            const d = val(n, 'offset', n.offset.v, 0);
            if (d && wasm) {
              try {
                shape = S2.offsetContours(wasm, shape, n.offset.mode, d, (r) => facets(r) || G.fragments(r));
                if (!shape.length) report(n.id, 'offset', 'nothing is left of the outline after this offset');
              } catch (err) { report(n.id, 'offset', err.message); }
            } else if (d) info.approximate = true;
          }
          if (!shape.length) { /* reported */ }
          else if (n.type === 'prism') {
            const h = Math.max(val(n, 'h', n.h, 1), 1e-6);
            const twist = n.twist ? val(n, 'twist', n.twist, 0) : 0;
            const sx = n.scaleTop ? val(n, 'scaleTop.x', n.scaleTop[0], 1) : 1;
            const sy = n.scaleTop ? (n.scaleTop[1] ? val(n, 'scaleTop.y', n.scaleTop[1], 1) : sx) : 1;
            if (sx < 0 || sy < 0) report(n.id, 'scaleTop', 'the top scale cannot be negative');
            const rmax = Math.max(...shape.flat().map(([x, y]) => Math.hypot(x, y)), 1e-6);
            // OpenSCAD 2021: slices from the fragments of the largest radius and the twist (rounded up)
            let slices = n.slices ? Math.max(Math.round(val(n, 'slices', n.slices, 1)), 1) : 1;
            if (!n.slices && twist) slices = Math.max(Math.ceil(((facets(rmax) || G.fragments(rmax)) * Math.abs(twist)) / 360 - 1e-9), 1);
            const opt = { twist, scale: [Math.max(sx, 0), Math.max(sy, 0)], slices };
            if (shape.length === 1 && !(prof && prof.holes && prof.holes.length && wasm)) info.mesh = G.extrudeMesh(shape[0], h, n.center, opt);
            else if (wasm) info.mesh = S2.extrudeContours(wasm, shape, h, n.center, opt);
            else info.mesh = G.extrudeMesh(shape[0], h, n.center, opt);
          } else if (shape.flat().some(([x]) => x < -1e-9)) report(n.id, n.offset ? 'offset' : 'points', n.offset ? 'with this offset the profile crosses the axis (x < 0)' : 'a revolved profile must stay on one side of the axis (x ≥ 0)');
          else if (shape.length === 1 && !(prof && prof.holes && prof.holes.length && wasm)) info.mesh = G.revolveMesh(shape[0], val(n, 'angle', n.angle, 360), facets(Math.max(...shape[0].map(([x]) => x))));
          else if (wasm) info.mesh = S2.revolveContours(wasm, shape, val(n, 'angle', n.angle, 360), (r) => facets(r) || G.fragments(r));
          else info.mesh = G.revolveMesh(shape[0], val(n, 'angle', n.angle, 360), facets(Math.max(...shape[0].map(([x]) => x))));
        }
      } else if (n.type === 'text') {
        info.mesh = G.textBox(n.text, Math.max(val(n, 'size', n.size, 10), 1e-6), Math.max(val(n, 'h', n.h, 1), 1e-6), n.halign, n.valign, n.center);
        info.approximate = true;
      } else if (n.type === 'libcall') {
        // the mesh comes from OpenSCAD (rendered in the background by the application)
        // not rendered under a false condition (it is not in the model)
        const m = n.module && !inactive ? libMesh(n, scope) : null;
        if (m && m.error) report(n.id, 'module', m.error);
        for (const s of activeSlots(n)) if (s.key.startsWith('arg.')) val(n, s.key, s.get());
        // until OpenSCAD has drawn it, the primitive it behaves like (or a 10 mm box)
        let stand = null;
        const like = likeNode(n);
        if (like) {
          try {
            if (like.type === 'cube') stand = G.cubeMesh(like.size.map((e) => Math.max(ev(e), 1e-6)), like.center);
            if (like.type === 'sphere') stand = G.sphereMesh(Math.max(ev(like.r), 1e-6), globalFn || 32);
            if (like.type === 'cylinder') stand = G.cylinderMesh(Math.max(ev(like.h), 1e-6), Math.max(ev(like.r1), 0), Math.max(ev(like.r2), 0), like.center, globalFn || 32);
          } catch { stand = null; }
        }
        if (m && m.empty) {
          info.mesh = null; // drawn by OpenSCAD: no geometry (e.g. a call that makes nothing)
        } else if (inactive) {
          info.mesh = null;
        } else {
          info.mesh = m && m.positions ? m : stand || G.cubeMesh([10, 10, 10], true);
          info.placeholder = !(m && m.positions);
          info.pending = m === null && !!n.module;
        }
        if (n.extrude) val(n, 'extrude', n.extrude, 1);
      } else if (n.type === 'code') {
        const m = inactive ? null : libMesh(n, scope);
        if (m && m.error) report(n.id, 'code', m.error);
        if (m && m.empty) info.mesh = null; // the code makes no geometry: nothing to draw
        else if (!inactive) {
          info.mesh = m && m.positions ? m : G.cubeMesh([10, 10, 10], true);
          info.placeholder = !(m && m.positions);
          info.pending = m === null;
        }
      } else if (n.type === 'import') {
        const m = n.file ? importMesh(n) : null;
        if (m && m.error) report(n.id, 'file', m.error);
        info.mesh = m && !m.error ? m : G.cubeMesh([10, 10, 10], true);
        info.placeholder = !(m && !m.error);
        info.raw = info.placeholder ? null : G.meshBounds(info.mesh);
        const sc = n.scale || [num(1), num(1), num(1)];
        const f = (n.uniform !== false ? [sc[0], sc[0], sc[0]] : sc).map((e, k) => val(n, `scale.${'xyz'[n.uniform !== false ? 0 : k]}`, e, 1));
        if (f.some((v) => !(v > 0))) report(n.id, 'scale', 'scale factors must be greater than 0');
        else if (f.some((v) => v !== 1) && !info.placeholder) {
          const P = Float32Array.from(info.mesh.positions);
          for (let i = 0; i < P.length; i += 3) { P[i] *= f[0]; P[i + 1] *= f[1]; P[i + 2] *= f[2]; }
          info.mesh = { ...info.mesh, positions: P };
        }
      }
      if (!out.has(n.id)) out.set(n.id, info);
      instances.push(info);
      if (n.type === 'resize') {
        // v004.0: the children's box in this frame (drawn once to measure it), then drawn
        // again through the scale that gives it the new size — OpenSCAD's rule: a 0 with
        // auto takes the largest of the given factors, without auto it stays
        const from = instances.length;
        rec(n.children, world, role, visible, scope, chain, depth, info);
        const made = instances.splice(from);
        for (const x of made) if (out.get(x.node.id) === x) out.delete(x.node.id);
        const inv = G.invert(world);
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const x of made) {
          if (!x.mesh || x.role === 'part' || x.role === 'subtract' || x.inactive) continue;
          for (const q of G.meshPoints(x.mesh, G.multiply(inv, x.world))) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
        }
        const want = n.size.map((e, k) => val(n, `resize.${'xyz'[k]}`, e, 0));
        const f = [1, 1, 1];
        info.resizeFrom = lo[0] <= hi[0] ? hi.map((v, k) => v - lo[k]) : null;
        if (info.resizeFrom) {
          let big = 0;
          for (let k = 0; k < 3; k++) {
            if (!want[k]) continue;
            if (want[k] < 0) { report(n.id, `resize.${'xyz'[k]}`, 'a size cannot be negative'); continue; }
            if (info.resizeFrom[k] < 1e-9) { report(n.id, `resize.${'xyz'[k]}`, `the objects inside have no size along ${'XYZ'[k]}`); continue; }
            f[k] = want[k] / info.resizeFrom[k];
            big = Math.max(big, f[k]);
          }
          for (let k = 0; k < 3; k++) if (!want[k] && n.auto[k] && big) f[k] = big;
        }
        // OpenSCAD scales about the origin of this frame
        rec(n.children, G.multiply(world, G.scaling(f)), role, visible, scope, chain, depth, info);
      } else if (n.type === 'mirror' || n.type === 'scale') {
        // the children are placed through the mirror / scale (inside the node's own
        // translate and rotate); a mirror that keeps the original draws both
        const extra = n.type === 'mirror'
          ? (n.keep ? [G.identity()] : []).concat([G.mirroring('xyz'.indexOf(n.axis))])
          : [G.scaling(n.factor.map((e, k) => val(n, `scale.${'xyz'[k]}`, e, 1)))];
        for (const m of extra) rec(n.children, G.multiply(world, m), role, visible, scope, chain, depth, info);
      } else if (n.type === 'hull' || n.type === 'minkowski') {
        // the children are drawn as ghosts; the node shows the result, computed here
        const inv = G.invert(world);
        const sets = n.children.map((ch) => {
          const from = instances.length;
          rec([ch], world, 'part', visible, scope, chain, depth, info);
          const pts = [];
          for (const x of instances.slice(from)) if (x.mesh) pts.push(...G.meshPoints(x.mesh, G.multiply(inv, x.world)));
          return pts;
        }).filter((x) => x.length);
        const mesh = n.type === 'hull' ? G.convexHull(sets.flat()) : G.minkowskiHull(sets);
        if (mesh) info.mesh = mesh;
        else if (n.children.length) report(n.id, 'children', `the ${n.type} has no volume`);
        info.derived = true;
      } else if (n.children) {
        if ((n.type === 'difference' || n.type === 'intersection') && n.children.filter((c) => c.visible).length === 1) {
          const only = n.children.find((c) => c.visible);
          report(n.id, 'children', `“${n.name}” has only one object${only.children ? ` (“${only.name}” counts as one: a group is a single object)` : ''}: nothing is ${n.type === 'difference' ? 'subtracted' : 'intersected'}`);
        }
        // the base of a difference is its first child that is in the model: OpenSCAD
        // skips hidden (*), background (%) children and those under a false condition
        const base = n.type === 'difference' ? n.children.findIndex((c) => isOperand(c) && condition(c)) : -1;
        n.children.forEach((ch, ci) => {
          let childRole = role;
          if (n.type === 'difference' && ci !== base) childRole = 'subtract';
          else if (n.type === 'intersection') childRole = role === 'subtract' ? 'subtract' : 'intersect';
          rec([ch], world, childRole, visible, scope, chain, depth, info);
        });
      }
    });
  };
  rec(p.root, G.identity(), 'solid', true, null);
  return { nodes: out, instances, errors, evaluated };
}

/** The box of a computed boolean (scene.csg), or null when there is none; to 1e-4 mm: 32-bit floats. */
function resultBounds(scene, inst, box) {
  const r = scene.csg && scene.csg.get(inst);
  if (!r || !r.mesh || !r.mesh.indices.length) return null;
  const b = G.meshBounds(r.mesh, r.frame);
  for (const k of [0, 1, 2]) {
    b.min[k] = Math.round(b.min[k] * 1e4) / 1e4 + 0; b.max[k] = Math.round(b.max[k] * 1e4) / 1e4 + 0;
    if (box) { box.min[k] = Math.min(box.min[k], b.min[k]); box.max[k] = Math.max(box.max[k], b.max[k]); }
  }
  return b;
}

/** The box of the shapes among `instances`; a computed boolean counts as it is, cut (v004.3). */
function instancesBounds(scene, instances) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const inside = new Set(); // drawn by a result already counted
  for (const inf of instances) if (resultBounds(scene, inf, box)) for (const m of scene.csg.get(inf).members) inside.add(m);
  for (const inf of instances) if (inf.mesh && !inside.has(inf)) G.meshBounds(inf.mesh, inf.world, box);
  return G.emptyBounds(box) ? null : box;
}

/**
 * World bounding box of a node: a primitive's mesh; for a group or union all the
 * children (the hidden ones only when all are); for a difference or an intersection the
 * computed result (scene.csg) — without it the base, or the overlap of the children.
 */
export function worldBounds(scene, node) {
  const info = scene.nodes.get(node.id);
  if (!info) return null;
  if (info.mesh) return G.meshBounds(info.mesh, info.world);
  const cut = resultBounds(scene, info);
  if (cut) return cut;
  if (node.type === 'instance') {
    return instancesBounds(scene, scene.instances.filter((inf) => inf.chain && inf.chain.includes(node.id) && inf.role !== 'part' && (inf.role === info.role || inf.role !== 'subtract')));
  }
  if (node.type === 'module') return null;
  const shown = (node.children || []).filter((c) => c.visible);
  const kids = (shown.length ? shown : node.children || []).map((c) => worldBounds(scene, c)).filter(Boolean);
  if (!kids.length) return null;
  if (node.type === 'difference') {
    const base = node.children.find((c) => isOperand(c) && !(scene.nodes.get(c.id) || {}).inactive);
    return base ? worldBounds(scene, base) : null;
  }
  if (node.type === 'for' || node.type === 'mirror' || node.type === 'scale' || node.type === 'resize') {
    // every copy (iterations, mirror images) of every shape inside
    const ids = new Set([...walk(node.children)].map(({ node: x }) => x.id));
    const own = scene.nodes.get(node.id).role; // a loop of holes is itself subtracted
    return instancesBounds(scene, scene.instances.filter((inf) => ids.has(inf.node.id) && inf.role !== 'part' && (inf.role === own || inf.role !== 'subtract')));
  }
  const box = { min: [...kids[0].min], max: [...kids[0].max] };
  for (const b of kids.slice(1)) {
    for (let k = 0; k < 3; k++) {
      if (node.type === 'intersection') { box.min[k] = Math.max(box.min[k], b.min[k]); box.max[k] = Math.min(box.max[k], b.max[k]); }
      else { box.min[k] = Math.min(box.min[k], b.min[k]); box.max[k] = Math.max(box.max[k], b.max[k]); }
    }
  }
  return box.min.every((v, k) => v <= box.max[k]) ? box : null;
}

/**
 * Translation changes that move a node by a world-space vector. The node's translation
 * is in its parent's space, so a parent rotation spreads one world axis over several
 * values. Returns [{ key, delta }] without the near-zero ones.
 */
export function worldMoveDeltas(scene, id, worldDelta) {
  const info = scene.nodes.get(id);
  const local = G.applyDir(G.invert(info.parent), worldDelta);
  return local.map((d, k) => ({ key: `translate.${'xyz'[k]}`, delta: Math.abs(d) < 1e-9 ? 0 : d })).filter((x) => x.delta !== 0);
}

/**
 * Alignment (spec §7.1): the deltas that bring each node's world bounding box
 * min / center / max on `axis` (0, 1, 2) to the reference's — the node `refId`, or the
 * origin when refId is null. Returns [{ id, deltas: [{ key, delta }] }].
 */
export function alignMoves(p, scene, ids, refId, axis, mode) {
  const pick = (b) => (mode === 'min' ? b.min[axis] : mode === 'max' ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2);
  let target = 0;
  if (refId != null) {
    const rb = worldBounds(scene, find(p, refId).node);
    if (!rb) throw new Error('the reference object has no size');
    target = pick(rb);
  }
  const out = [];
  for (const id of topmost(p, ids)) {
    if (id === refId) continue;
    const b = worldBounds(scene, find(p, id).node);
    if (!b) continue;
    const d = target - pick(b);
    if (Math.abs(d) < 1e-9) continue;
    const w = [0, 0, 0];
    w[axis] = d;
    out.push({ id, deltas: worldMoveDeltas(scene, id, w) });
  }
  return out;
}

/** Shared offsets that a set of changes would touch: [{ offset, clients }]. */
export function sharedOffsets(p, changes) {
  const probe = JSON.parse(JSON.stringify(p));
  const asks = [];
  for (const { id, deltas = [] } of changes) {
    for (const { key, delta } of deltas) {
      const r = nudge(probe, id, key, delta, null);
      if (r.ask && !asks.some((a) => a.offset === r.ask.offset)) asks.push(r.ask);
    }
  }
  return asks;
}

/**
 * Apply changes [{ id, deltas: [{ key, delta }], sets: [{ key, expr }] }]: deltas follow
 * the offset rules with one policy, sets replace the value (parametric snapping).
 * Offsets created by moves that are no longer used afterwards are removed.
 */
export function applyChanges(p, changes, policy = 'all') {
  for (const { id, deltas = [], sets = [] } of changes) {
    const node = find(p, id).node;
    for (const { key, expr } of sets) slots(node).find((s) => s.key === key).set(expr);
    for (const { key, delta } of deltas) nudge(p, id, key, delta, policy);
  }
  if (changes.some((c) => c.sets && c.sets.length)) {
    p.params = p.params.filter((q) => q.kind !== 'offset' || usages(p, q.name).count > 0);
  }
}

// ---------------------------------------------------------------- undo / redo (spec §11)

export class History {
  constructor(limit = 200) { this.past = []; this.future = []; this.labels = []; this.futureLabels = []; this.limit = limit; }
  /** A change was made: `before` is the project as JSON before it, `label` its name. */
  push(before, label = 'Change') {
    this.past.push(before);
    this.labels.push(label);
    if (this.past.length > this.limit) { this.past.shift(); this.labels.shift(); }
    this.future = [];
    this.futureLabels = [];
  }
  /** Call with the state *before* a change. */
  record(state, label) { this.push(JSON.stringify(state), label); }
  undo(current) {
    if (!this.past.length) return null;
    this.future.push(JSON.stringify(current));
    this.futureLabels.push(this.labels.pop());
    return JSON.parse(this.past.pop());
  }
  redo(current) {
    if (!this.future.length) return null;
    this.past.push(JSON.stringify(current));
    this.labels.push(this.futureLabels.pop());
    return JSON.parse(this.future.pop());
  }
  clear() { this.past = []; this.future = []; this.labels = []; this.futureLabels = []; }
}

/**
 * What an object needs to become a library module: the project parameters it uses
 * (with the ones those use), in dependency order, the profiles it uses (written inside
 * the module), and what prevents it (linked copies of project shapes, imported STL files).
 */
export function moduleNeeds(p, node) {
  const byName = new Map(p.params.map((q) => [q.name, q]));
  const need = new Set(), blockers = [];
  const visit = (name) => {
    if (need.has(name) || !byName.has(name)) return;
    need.add(name);
    for (const r of references(byName.get(name).expr)) visit(r);
  };
  const profiles = [];
  for (const { node: n } of walk([node])) {
    for (const r of nodeRefs(n)) visit(r);
    if (n.type === 'instance') blockers.push(`“${n.name}” is a linked copy of a project shape: make it independent first`);
    if (n.type === 'import' || n.type === 'drawing' || n.type === 'surface') blockers.push(`“${n.name}” uses a file: libraries cannot carry it`);
    // a profile goes inside the module, with the parameters it uses
    if (n.profile && !profiles.includes(n.profile)) {
      const pr = findProfile(p, n.profile);
      if (!pr) blockers.push(`“${n.name}” uses the profile ${n.profile}, which does not exist`);
      else { profiles.push(n.profile); for (const r of profileRefs(pr)) visit(r); }
    }
    for (const name of nodeProfiles(n)) {
      const pr = findProfile(p, name);
      if (pr && isCurved(pr) && profileRefs(pr).size) blockers.push(`the profile ${name} has curves with parameters: in a library its points would not follow them (Bake curves first)`);
    }
    for (const name of nodeProfiles(n).slice(1)) {
      if (profiles.includes(name)) continue;
      const pr = findProfile(p, name);
      if (!pr) blockers.push(`“${n.name}” can use the profile ${name}, which does not exist`);
      else { profiles.push(name); for (const r of profileRefs(pr)) visit(r); }
    }
  }
  const order = dependencyOrder(p.params).map((q) => q.name).filter((n) => need.has(n));
  return { params: order, profiles, blockers };
}

// ---------------------------------------------------------------- copy and paste

export const CLIP_KIND = 'openscad-gui-clip';

/**
 * Copy: the selected objects (with everything inside), the parameters they use (and the
 * ones those use) and the project shapes their linked copies use. Plain JSON.
 */
export function copyClip(p, ids) {
  const roots = topmost(p, ids).map((id) => find(p, id).node);
  const modIds = new Set();
  const visitMods = (list) => {
    for (const { node } of walk(list)) {
      if (node.type === 'instance' && !modIds.has(node.module)) {
        modIds.add(node.module);
        const def = (p.modules || []).find((m) => m.id === node.module);
        if (def) visitMods(def.children);
      }
    }
  };
  visitMods(roots);
  const modules = (p.modules || []).filter((m) => modIds.has(m.id));
  const need = new Set();
  for (const n of [...roots, ...modules]) for (const q of moduleNeeds(p, n).params) need.add(q);
  // the profiles they use, and the parameters of those
  const profNames = new Set();
  for (const { node } of walk([...roots, ...modules])) for (const r of nodeRefs(node)) if (findProfile(p, r)) profNames.add(r);
  const profiles = (p.profiles || []).filter((pr) => profNames.has(pr.name));
  const byName = new Map(p.params.map((q) => [q.name, q]));
  const visit = (name) => { if (need.has(name) || !byName.has(name)) return; need.add(name); for (const r of references(byName.get(name).expr)) visit(r); };
  for (const pr of profiles) for (const r of profileRefs(pr)) visit(r);
  const params = dependencyOrder(p.params).filter((q) => need.has(q.name));
  return JSON.parse(JSON.stringify({ kind: CLIP_KIND, version: 1, nodes: roots, params, modules, profiles }));
}

/**
 * Paste a clip into `list` at `index` (a list of the project: p.root or a container's
 * children). Parameters with the same name and expression are shared; different ones
 * come in renamed (name2); shapes alike. Returns { ids, renamed: [[from, to]] }.
 */
export function pasteClip(p, clip, list, index = list.length) {
  const c = JSON.parse(JSON.stringify(clip));
  c.profiles = c.profiles || [];
  const renamed = [];
  // parameters
  const taken = (name) => validateName(name, varList(p)) !== null || loopVars(p).includes(name);
  const renames = new Map();
  const applyRename = (from, to) => {
    for (const q of c.params) q.expr = rename(q.expr, from, to);
    for (const pr of c.profiles) renameInProfile(pr, from, to);
    for (const tree of [c.nodes, ...c.modules.map((m) => m.children)]) {
      for (const { node } of walk(tree)) {
        for (const sl of slots(node)) sl.set(rename(sl.get(), from, to));
        if (node.type === 'libcall') for (const k of Object.keys(node.args)) node.args[k] = renameRaw(node.args[k], from, to);
      }
    }
  };
  for (const q of c.params) {
    const same = p.params.find((x) => x.name === q.name);
    if (same && print(same.expr) === print(q.expr)) continue; // the same parameter: shared
    if (same || taken(q.name)) {
      let k = 2;
      const to_ = (i) => numbered(q.name, i);
      while (taken(to_(k)) || [...c.params, ...c.profiles].some((x) => x.name === to_(k))) k++;
      const to = to_(k);
      renames.set(q.name, to);
      renamed.push([q.name, to]);
    }
  }
  for (const [from, to] of renames) applyRename(from, to);
  for (const q of c.params) {
    const name = renames.get(q.name) || q.name;
    if (p.params.some((x) => x.name === name)) continue;
    p.params.push({ ...q, name, kind: q.kind || 'user' });
  }
  // profiles: the same name and points are shared; others come in renamed (name2)
  p.profiles = p.profiles || [];
  const ptsText = (pr) => pr.points.map(([x, y, k]) => `${print(x)},${print(y)},${k || ''}`).join(';');
  for (const pr of c.profiles) {
    const same = findProfile(p, pr.name);
    if (same && ptsText(same) === ptsText(pr)) continue;
    let name = pr.name;
    if (same || taken(name)) {
      let k = 2;
      while (taken(numbered(pr.name, k)) || c.profiles.some((x) => x.name === numbered(pr.name, k))) k++;
      name = numbered(pr.name, k);
      renamed.push([pr.name, name]);
      for (const tree of [c.nodes, ...c.modules.map((m) => m.children)]) {
        for (const { node } of walk(tree)) {
          if (node.profile === pr.name) node.profile = name;
          if (node.type === 'code') node.code = renameRaw(node.code, pr.name, name);
          if (node.type === 'libcall') for (const k2 of Object.keys(node.args)) node.args[k2] = renameRaw(node.args[k2], pr.name, name);
        }
      }
    }
    p.profiles.push({ ...pr, name });
  }
  // project shapes (modules) of linked copies
  const modMap = new Map();
  const strip = (m) => JSON.stringify(m.children, (k, v) => (k === 'id' ? undefined : v));
  p.modules = p.modules || [];
  for (const m of c.modules) {
    const same = p.modules.find((x) => x.name === m.name);
    if (same && strip(same) === strip(m)) { modMap.set(m.id, same.id); continue; }
    const def = { ...m, id: p.nextId++, name: same ? moduleName(p, m.name) : m.name };
    for (const { node } of walk(def.children)) node.id = p.nextId++;
    if (same) renamed.push([m.name, def.name]);
    modMap.set(m.id, def.id);
    p.modules.push(def);
  }
  const relink = (tree) => { for (const { node } of walk(tree)) if (node.type === 'instance' && modMap.has(node.module)) node.module = modMap.get(node.module); };
  for (const def of p.modules) relink(def.children);
  // the objects, with new ids (and new names when the project already has them)
  relink(c.nodes);
  const names = new Set([...walk(trees(p))].map(({ node }) => node.name));
  const ids = [];
  for (const n of c.nodes) {
    for (const { node } of walk([n])) node.id = p.nextId++;
    if (names.has(n.name)) n.name = copyName(p, n.name);
    ids.push(n.id);
  }
  list.splice(index, 0, ...c.nodes);
  return { ids, renamed };
}

// ---------------------------------------------------------------- export of a selection

const PLACING = new Set(['group', 'for', 'mirror', 'scale', 'resize', 'module']);

/**
 * A copy of the project with only the objects `ids` (and what is inside them), each still
 * where it is in the model: the containers around it keep their placement (groups,
 * loops, mirrors, scales) or become plain groups (booleans, hulls); the rest is left out.
 * Parameters, shapes, the file's definitions and includes are kept.
 */
export function selectionProject(p, ids) {
  const q = JSON.parse(JSON.stringify(p));
  const chains = [];
  for (const id of topmost(q, ids)) {
    const path = pathTo(q, id);
    if (!path.length) continue;
    let node = JSON.parse(JSON.stringify(path[path.length - 1]));
    node.visible = true;
    delete node.modifier;
    for (let k = path.length - 2; k >= 0; k--) {
      const a = path[k];
      const wrap = JSON.parse(JSON.stringify({ ...a, children: [] }));
      if (!PLACING.has(a.type)) { wrap.type = 'group'; for (const key of Object.keys(wrap)) if (!['id', 'type', 'name', 'visible', 'translate', 'rotate', 'children', 'color'].includes(key)) delete wrap[key]; }
      if (a.type === 'module') { wrap.type = 'group'; wrap.translate = [num(0), num(0), num(0)]; wrap.rotate = [num(0), num(0), num(0)]; }
      wrap.visible = true;
      delete wrap.modifier;
      wrap.children = [node];
      node = wrap;
    }
    chains.push(node);
  }
  q.root = chains;
  return q;
}
