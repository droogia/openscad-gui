// Linear forms of expressions, for parametric snapping: c + Σ kᵢ·atomᵢ, where an atom
// is a parameter or any non-linear sub-expression (kept as it is). They can be added,
// scaled and printed back as a readable expression: base_height / 2 + 5.

import { print, num, formatNumber } from './expr.js';

const EPS = 1e-9;

/** { c, terms: Map(key → { e, k }) } */
const make = (c = 0, terms = new Map()) => ({ c, terms });

export const constant = (c) => make(c);

function atom(e) {
  return make(0, new Map([[print(e), { e, k: 1 }]]));
}

export function add(a, b, kb = 1) {
  const terms = new Map([...a.terms].map(([key, t]) => [key, { ...t }]));
  for (const [key, t] of b.terms) {
    const cur = terms.get(key);
    if (cur) cur.k += kb * t.k;
    else terms.set(key, { e: t.e, k: kb * t.k });
  }
  for (const [key, t] of terms) if (Math.abs(t.k) < EPS) terms.delete(key);
  return make(a.c + kb * b.c, terms);
}

export const sub = (a, b) => add(a, b, -1);

export function scale(a, k) {
  if (k === 0) return constant(0);
  return make(a.c * k, new Map([...a.terms].map(([key, t]) => [key, { e: t.e, k: t.k * k }])));
}

const isConst = (a) => a.terms.size === 0;

/** Linear form of an expression AST (never fails: non-linear parts become atoms). */
export function linear(e) {
  switch (e.t) {
    case 'num': return constant(e.v);
    case 'var': return atom(e);
    case 'paren': return linear(e.a);
    case 'neg': return scale(linear(e.a), -1);
    case 'bin': {
      const a = linear(e.a), b = linear(e.b);
      if (e.op === '+') return add(a, b);
      if (e.op === '-') return sub(a, b);
      if (e.op === '*' && isConst(a)) return scale(b, a.c);
      if (e.op === '*' && isConst(b)) return scale(a, b.c);
      if (e.op === '/' && isConst(b) && b.c !== 0) return scale(a, 1 / b.c);
      if (isConst(a) && isConst(b) && ['*', '/', '%', '^'].includes(e.op)) {
        // numbers only: fold
        const v = e.op === '*' ? a.c * b.c : e.op === '/' ? a.c / b.c : e.op === '%' ? a.c % b.c : Math.pow(a.c, b.c);
        if (Number.isFinite(v)) return constant(v);
      }
      return atom(e);
    }
    default: return atom(e);
  }
}

/** A readable expression AST for a linear form. */
export function toExpr(a) {
  const parts = []; // [sign, AST of the magnitude]
  for (const { e, k } of a.terms.values()) {
    const m = Math.abs(k);
    let t;
    const inv = 1 / m;
    if (Math.abs(m - 1) < EPS) t = e;
    else if (Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) > 1) t = { t: 'bin', op: '/', a: e, b: num(Math.round(inv)) };
    else t = { t: 'bin', op: '*', a: num(m), b: e };
    parts.push([k < 0 ? -1 : 1, t]);
  }
  const c = Math.abs(a.c) < EPS ? 0 : a.c;
  if (c !== 0) parts.push([c < 0 ? -1 : 1, num(Math.abs(c))]);
  if (!parts.length) return num(0);
  let [s0, out] = parts[0];
  if (s0 < 0) {
    if (out.t === 'num') out = num(-out.v);
    else if (out.t === 'bin' && out.op === '/') out = { ...out, a: { t: 'neg', a: out.a } };   // -x / 2
    else if (out.t === 'bin' && out.op === '*') out = { ...out, a: num(-out.a.v) };            // -3 * x
    else out = { t: 'neg', a: out };
  }
  for (const [s, t] of parts.slice(1)) out = { t: 'bin', op: s < 0 ? '-' : '+', a: out, b: t };
  return out;
}

export { formatNumber };
