// Named, reusable parameters (spec §4.1, §4.2).
//
// A parameter is { name, expr, kind } where kind is 'user' or 'offset' (created
// automatically by moves, see model.js). The list order is the user's order; the
// generator writes them in a stable dependency order.

import { parse, evaluate, references, RESERVED, IDENT, ExprError } from './expr.js';

export function validateName(name, params, exceptName = null) {
  if (!IDENT.test(name)) return 'a name must start with a letter or _ and contain only letters, digits and _';
  if (RESERVED.has(name)) return `'${name}' is an OpenSCAD keyword or built-in name`;
  if (params.some((p) => p.name === name && p.name !== exceptName)) return `'${name}' already exists`;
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
 * Evaluate every parameter. Returns { values: Map name→number, errors: Map name→message }.
 */
export function evaluateParams(params) {
  const byName = new Map(params.map((p) => [p.name, p]));
  const values = new Map(), errors = new Map(), visiting = new Set();

  function get(name) {
    if (values.has(name)) return values.get(name);
    if (errors.has(name)) throw new ExprError(errors.get(name));
    const p = byName.get(name);
    if (!p) throw new ExprError(`unknown parameter '${name}'`);
    if (visiting.has(name)) throw new ExprError(`circular reference through '${name}'`);
    visiting.add(name);
    try {
      const v = evaluate(p.expr, get);
      if (!Number.isFinite(v)) throw new ExprError('result is not a finite number');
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
    throw new ExprError(`unknown parameter '${name}'`);
  };
}

/** Parse text for a parameter value, checking that it only refers to known names. */
export function parseChecked(text, params) {
  const e = parse(text);
  for (const n of references(e)) {
    if (!params.some((p) => p.name === n)) throw new ExprError(`unknown parameter '${n}'`);
  }
  return e;
}
