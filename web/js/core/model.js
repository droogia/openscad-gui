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

import { num, variable, bin, isNum, references, rename, evaluate, ExprError } from './expr.js';
import { validateName, evaluateParams, lookupIn } from './params.js';
import * as G from './geometry.js';

export const FORMAT = 1;
export const PRIMITIVES = ['cube', 'cylinder', 'sphere'];
export const CONTAINERS = ['group', 'union', 'difference', 'intersection'];
export const TYPE_LABEL = {
  cube: 'Cube', cylinder: 'Cylinder', sphere: 'Sphere', group: 'Group',
  union: 'Union', difference: 'Difference', intersection: 'Intersection',
};

const zero3 = () => [num(0), num(0), num(0)];

export function newProject() {
  return { format: FORMAT, params: [], fn: num(64), nextId: 1, nextOffset: 1, counters: {}, root: [] };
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
    default: n.children = [];
  }
  return n;
}

// ---------------------------------------------------------------- tree access

export function* walk(list, parent = null) {
  for (const n of list) {
    yield { node: n, parent };
    if (n.children) yield* walk(n.children, n);
  }
}

export function find(p, id) {
  const search = (list, parent) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return { node: list[i], parent, list, index: i };
      if (list[i].children) { const r = search(list[i].children, list[i]); if (r) return r; }
    }
    return null;
  };
  return search(p.root, null);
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
  return rec(p.root) ? out : [];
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
  if ((n.type === 'cylinder' || n.type === 'sphere') && n.fn) add('fn', n, 'fn');
  return out;
}

/** Slots that are actually written to the .scad file (inactive cylinder radii excluded). */
export function activeSlots(n) {
  return slots(n).filter((s) => n.type !== 'cylinder' || (n.taper ? s.key !== 'r' : s.key !== 'r1' && s.key !== 'r2'));
}

// ---------------------------------------------------------------- parameters

/** Where a parameter is used: { nodes: [{node, keys}], params: [names], global: bool }. */
export function usages(p, name) {
  const nodes = [];
  for (const { node } of walk(p.root)) {
    const keys = activeSlots(node).filter((s) => references(s.get()).has(name)).map((s) => s.key);
    if (keys.length) nodes.push({ node, keys });
  }
  const params = p.params.filter((q) => references(q.expr).has(name)).map((q) => q.name);
  const global = !!(p.fn && references(p.fn).has(name));
  return { nodes, params, global, count: nodes.reduce((s, u) => s + u.keys.length, 0) + params.length + (global ? 1 : 0) };
}

export function addParam(p, name, expr, kind = 'user') {
  const err = validateName(name, p.params);
  if (err) throw new ExprError(err);
  const prm = { name, expr, kind };
  p.params.push(prm);
  return prm;
}

export function renameParam(p, from, to) {
  if (from === to) return;
  const err = validateName(to, p.params, from);
  if (err) throw new ExprError(err);
  for (const q of p.params) {
    q.expr = rename(q.expr, from, to);
    if (q.name === from) { q.name = to; q.kind = 'user'; }
  }
  if (p.fn) p.fn = rename(p.fn, from, to);
  for (const { node } of walk(p.root)) for (const s of slots(node)) s.set(rename(s.get(), from, to));
}

export function deleteParam(p, name) {
  if (usages(p, name).count) throw new ExprError(`'${name}' is still used`);
  p.params = p.params.filter((q) => q.name !== name);
}

/** A free name like base+NNN. */
export function freeName(p, base, digits = 0) {
  for (let i = 1; ; i++) {
    const name = digits ? `${base}${String(i).padStart(digits, '0')}` : (i === 1 ? base : `${base}_${i}`);
    if (!validateName(name, p.params)) return name;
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
  if (isNum(e)) { slot.set(num(e.v + delta)); return { changed: true }; }

  const tail = trailingOffset(p, e);
  if (tail) {
    const u = usages(p, tail.name);
    if (u.count > 1 && policy === null) {
      return { ask: { offset: tail.name, clients: u.nodes.map((x) => x.node.name).concat(u.params) } };
    }
    if (u.count === 1 || policy === 'all') {
      const v = tail.expr.v + delta;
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

/** Value keys that are sizes: they must stay positive (r1/r2 of a cone may be 0). */
export const SIZE_KEYS = new Set(['size.x', 'size.y', 'size.z', 'h', 'r', 'r1', 'r2']);

function trailingOffset(p, e) {
  if (e.t !== 'bin' || e.op !== '+' || e.b.t !== 'var') return null;
  const prm = p.params.find((q) => q.name === e.b.name);
  return prm && isNum(prm.expr) ? prm : null;
}

function newOffsetName(p) {
  for (;;) {
    const name = `offset${String(p.nextOffset++).padStart(3, '0')}`;
    if (!validateName(name, p.params)) return name;
  }
}

// ---------------------------------------------------------------- structure editing

export function insert(p, node, afterId = null) {
  if (afterId != null) {
    const f = find(p, afterId);
    if (f) {
      // inside a container that is selected: append as child; otherwise after it
      if (f.node.children) f.node.children.push(node);
      else f.list.splice(f.index + 1, 0, node);
      return node;
    }
  }
  p.root.push(node);
  return node;
}

export function remove(p, ids) {
  const set = new Set(ids);
  const prune = (list) => list.filter((n) => !set.has(n.id)).map((n) => (n.children ? (n.children = prune(n.children), n) : n));
  p.root = prune(p.root);
}

/** Selected ids reduced to those not inside another selected node. */
export function topmost(p, ids) {
  const set = new Set(ids);
  return ids.filter((id) => !pathTo(p, id).slice(0, -1).some((a) => set.has(a.id)));
}

/** "Plate" → "Plate (2)", "Plate (2)" → "Plate (3)": the first number not yet used. */
export function copyName(p, name) {
  const base = name.replace(/\s*\(\d+\)$/, '');
  const used = new Set([...walk(p.root)].map(({ node }) => node.name));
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
  return c;
}

/**
 * Replace a container by its children. If the container has a transform it is pushed
 * into the children; then the children's values become numbers (returns warn=true).
 */
export function unwrap(p, id) {
  const f = find(p, id);
  const c = f.node;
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
  const order = [...walk(p.root)].map(({ node }) => node.id);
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

/** Number evaluator for this project (throws ExprError). */
export function evaluator(p, evaluated = evaluateParams(p.params)) {
  const look = lookupIn(evaluated);
  return (e) => {
    const v = evaluate(e, look);
    if (!Number.isFinite(v)) throw new ExprError('not a finite number');
    return v;
  };
}

/**
 * Evaluate the whole scene: for every node its world matrix, local mesh (primitives),
 * role ('solid' | 'subtract' | 'intersect'), effective visibility and errors.
 */
export function evaluateScene(p) {
  const evaluated = evaluateParams(p.params);
  const ev = evaluator(p, evaluated);
  const errors = [];
  const out = new Map();
  let globalFn = 0;
  if (p.fn) { try { globalFn = ev(p.fn); } catch (e) { errors.push({ id: null, key: '$fn', msg: e.message }); } }

  const val = (node, key, e, fallback = 0) => {
    try { return ev(e); } catch (err) { errors.push({ id: node.id, key, msg: err.message }); return fallback; }
  };

  const rec = (list, parentM, role, shown) => {
    list.forEach((n, i) => {
      const t = n.translate.map((e, k) => val(n, `translate.${'xyz'[k]}`, e));
      const r = n.rotate.map((e, k) => val(n, `rotate.${'xyz'[k]}`, e));
      const local = G.nodeMatrix(t, r);
      const world = G.multiply(parentM, local);
      let myRole = role;
      const visible = shown && n.visible;
      const info = { node: n, t, r, local, world, parent: parentM, role: myRole, visible, mesh: null };
      if (n.type === 'cube') {
        info.mesh = G.cubeMesh(n.size.map((e, k) => val(n, `size.${'xyz'[k]}`, e, 1)), n.center);
      } else if (n.type === 'cylinder') {
        const h = val(n, 'h', n.h, 1);
        const k = n.diameter ? 0.5 : 1;
        const fn = n.fn ? val(n, 'fn', n.fn) : globalFn;
        const [r1, r2] = n.taper ? [val(n, 'r1', n.r1, 1) * k, val(n, 'r2', n.r2, 1) * k] : [val(n, 'r', n.r, 1) * k, val(n, 'r', n.r, 1) * k];
        info.mesh = G.cylinderMesh(h, Math.max(r1, 0), Math.max(r2, 0), n.center, fn);
      } else if (n.type === 'sphere') {
        const fn = n.fn ? val(n, 'fn', n.fn) : globalFn;
        info.mesh = G.sphereMesh(Math.max(val(n, 'r', n.r, 1) * (n.diameter ? 0.5 : 1), 0), fn);
      }
      out.set(n.id, info);
      if (n.children) {
        n.children.forEach((ch, ci) => {
          let childRole = role;
          if (n.type === 'difference' && ci > 0) childRole = 'subtract';
          else if (n.type === 'intersection') childRole = role === 'subtract' ? 'subtract' : 'intersect';
          rec([ch], world, childRole, visible);
        });
      }
    });
  };
  rec(p.root, G.identity(), 'solid', true);
  return { nodes: out, errors, evaluated };
}

/**
 * World bounding box of a node: a primitive's mesh; for a group or union all the
 * children; for a difference its base; for an intersection the overlap of the children.
 */
export function worldBounds(scene, node) {
  const info = scene.nodes.get(node.id);
  if (!info) return null;
  if (info.mesh) return G.meshBounds(info.mesh, info.world);
  const kids = (node.children || []).map((c) => worldBounds(scene, c)).filter(Boolean);
  if (!kids.length) return null;
  if (node.type === 'difference') return worldBounds(scene, node.children[0]);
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
  const local = G.applyDir(G.invertRigid(info.parent), worldDelta);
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
  for (const { id, deltas } of changes) {
    for (const { key, delta } of deltas) {
      const r = nudge(probe, id, key, delta, null);
      if (r.ask && !asks.some((a) => a.offset === r.ask.offset)) asks.push(r.ask);
    }
  }
  return asks;
}

/** Apply several changes [{ id, deltas: [{ key, delta }] }] with one policy. */
export function applyChanges(p, changes, policy = 'all') {
  for (const { id, deltas } of changes) for (const { key, delta } of deltas) nudge(p, id, key, delta, policy);
}

// ---------------------------------------------------------------- undo / redo (spec §11)

export class History {
  constructor(limit = 200) { this.past = []; this.future = []; this.limit = limit; }
  /** Call with the state *before* a change. */
  record(state) {
    this.past.push(JSON.stringify(state));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current) {
    if (!this.past.length) return null;
    this.future.push(JSON.stringify(current));
    return JSON.parse(this.past.pop());
  }
  redo(current) {
    if (!this.future.length) return null;
    this.past.push(JSON.stringify(current));
    return JSON.parse(this.future.pop());
  }
  clear() { this.past = []; this.future = []; }
}
