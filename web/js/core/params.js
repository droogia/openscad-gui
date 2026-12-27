// Named, reusable parameters (spec §4.1, §4.2).
//
// A parameter is { name, expr, kind } where kind is 'user' or 'offset' (created
// automatically by moves, see model.js). The list order is the user's order; the
// generator writes them in a stable dependency order.

import { parse, evaluate, references, RESERVED, IDENT, ExprError } from './expr.js';

// Values defined by the include files (library constants): name → number, or null when
// the value is not a plain number (a vector, a string, …). Set by the application.
let EXTERNAL = new Map();
export function setExternal(map) { EXTERNAL = map; }
export const external = () => EXTERNAL;

export function validateName(name, params, exceptName = null) {
  if (!IDENT.test(name)) return 'a name must start with a letter or _ and contain only letters, digits and _';
  if (RESERVED.has(name)) return `'${name}' is an OpenSCAD keyword or built-in name`;
  if (params.some((p) => p.name === name && p.name !== exceptName)) return `'${name}' already exists`;
  if (EXTERNAL.has(name)) return `'${name}' is defined by an include file`;
  return null;
}

/**
 * Stable topological order: a parameter comes after the parameters it uses, otherwise
 * the user's order is kept. Parameters in a cycle are returned at the end, in order.
 */
export function dependencyOrder(params) {
  const byName = new Map(params.map((p) => [p.name, p]));
  const done = new Set(), out = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const p of params) {
      if (done.has(p.name)) continue;
      const deps = [...references(p.expr)].filter((n) => byName.has(n));
      if (deps.every((d) => done.has(d))) { done.add(p.name); out.push(p); progress = true; break; }
    }
  }
  for (const p of params) if (!done.has(p.name)) out.push(p);
  return out;
}

/**
 * Evaluate every parameter. Returns { values: Map name→value (number, string or boolean),
 * errors: Map name→message }.
 */
export function evaluateParams(params) {
  const byName = new Map(params.map((p) => [p.name, p]));
  const values = new Map(), errors = new Map(), visiting = new Set();

  function get(name) {
    if (values.has(name)) return values.get(name);
    if (errors.has(name)) throw new ExprError(errors.get(name));
    const p = byName.get(name);
    if (!p) return externalValue(name);
    if (visiting.has(name)) throw new ExprError(`circular reference through '${name}'`);
    visiting.add(name);
    try {
      const v = evaluate(p.expr, get);
      // a parameter holds a number, a text (choices such as part = "lid") or true / false
      if (typeof v === 'number' && !Number.isFinite(v)) throw new ExprError('result is not a finite number');
      values.set(name, v);
      return v;
    } catch (e) {
      errors.set(name, e.message);
      throw e;
    } finally {
      visiting.delete(name);
    }
  }
  for (const p of params) { try { get(p.name); } catch { /* recorded */ } }
  return { values, errors };
}

/** A lookup function for evaluate() over evaluated parameters. */
export function lookupIn(evaluated) {
  return (name) => {
    if (evaluated.values.has(name)) return evaluated.values.get(name);
    if (evaluated.errors.has(name)) throw new ExprError(`'${name}': ${evaluated.errors.get(name)}`);
    return externalValue(name);
  };
}

function externalValue(name) {
  if (EXTERNAL.has(name)) {
    const v = EXTERNAL.get(name);
    if (typeof v === 'number') return v;
    throw new ExprError(`'${name}' (from an include file) is not a plain number`);
  }
  throw new ExprError(`unknown parameter '${name}'`);
}

/** `name` and every parameter whose value uses it, directly or through others. */
export function dependents(params, name) {
  const out = new Set([name]);
  for (let grew = true; grew;) {
    grew = false;
    for (const q of params) {
      if (!out.has(q.name) && [...references(q.expr)].some((r) => out.has(r))) { out.add(q.name); grew = true; }
    }
  }
  return out;
}

/**
 * The beginning of a name that groups it with others (v004.2): its lowercase letters up to
 * the first capital, digit or `_` — boxWidth, box_depth, box2 and box → box. Null for a
 * name that starts with anything else (M3).
 */
export const namePrefix = (name) => /^[a-z]+/.exec(name)?.[0] ?? null;

/**
 * Parameters gathered by prefix, for display: [{ prefix, params }] in the order of the
 * first one of each; prefix null for a parameter alone with its prefix, or without one.
 */
export function prefixGroups(params) {
  const count = new Map();
  for (const q of params) { const x = namePrefix(q.name); if (x) count.set(x, (count.get(x) || 0) + 1); }
  const out = [], at = new Map();
  for (const q of params) {
    const x = namePrefix(q.name);
    if (!x || count.get(x) < 2) { out.push({ prefix: null, params: [q] }); continue; }
    if (!at.has(x)) { at.set(x, { prefix: x, params: [] }); out.push(at.get(x)); }
    at.get(x).params.push(q);
  }
  return out;
}

/** Parse text for a parameter value, checking that it only refers to known names. */
export function parseChecked(text, params) {
  const e = parse(text);
  for (const n of references(e)) {
    if (!params.some((p) => p.name === n) && !EXTERNAL.has(n)) throw new ExprError(`unknown parameter '${n}'`);
  }
  return e;
}
