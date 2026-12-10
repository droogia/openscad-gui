// "Show this branch": the parameter values that make an object's conditions true
// (its own and those of the groups around it), for conditions written with parameters,
// == != < <= > >= ! && || — as the choices of a Customizer selector are.

import { evaluate, num, truthy } from './expr.js';
import * as M from './model.js';

const isLit = (e) => e && ['num', 'str', 'bool'].includes(e.t);
const strip = (e) => (e && e.t === 'paren' ? strip(e.a) : e);
const FLIP = { '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const MIRROR = { '==': '==', '!=': '!=', '<': '>', '>': '<', '<=': '>=', '>=': '<=' };

/**
 * Values for parameters that make `e` (truthy) equal to `want`, or null when the GUI
 * cannot tell (a constant, a loop variable, arithmetic, …).
 * @returns {{name: string, expr: object}[] | null}
 */
function solve(p, e, want, cur) {
  e = strip(e);
  if (!e) return null;
  try { if (truthy(evaluate(e, cur)) === want) return []; } catch { /* not known yet */ }
  const param = (name) => p.params.find((q) => q.name === name && q.kind !== 'offset');
  switch (e.t) {
    case 'not': return solve(p, e.a, !want, cur);
    case 'var': {
      const q = param(e.name);
      if (!q) return null;
      const v = cur(e.name);
      if (typeof v === 'boolean' || q.expr.t === 'bool') return [{ name: e.name, expr: { t: 'bool', v: want } }];
      if (typeof v === 'number') return [{ name: e.name, expr: num(want ? (v || 1) : 0) }];
      if (typeof v === 'string') return want ? null : [{ name: e.name, expr: { t: 'str', v: '' } }];
      return null;
    }
    case 'bin': {
      if (e.op === '&&' || e.op === '||') {
        // && wanted true (|| wanted false): both sides; otherwise the first side that can be solved
        if ((e.op === '&&') === want) {
          const a = solve(p, e.a, want, cur), b = a && solve(p, e.b, want, cur);
          return a && b ? [...a, ...b] : null;
        }
        return solve(p, e.a, want, cur) || solve(p, e.b, want, cur);
      }
      if (!(e.op in FLIP)) return null;
      let op = want ? e.op : FLIP[e.op];
      let [a, b] = [strip(e.a), strip(e.b)];
      if (isLit(a) && b && b.t === 'var') { [a, b] = [b, a]; op = MIRROR[op]; }
      if (!(a && a.t === 'var' && param(a.name) && isLit(b))) return null;
      const set = (expr) => [{ name: a.name, expr }];
      if (op === '==') return set(b);
      if (op === '!=') {
        if (b.t === 'bool') return set({ t: 'bool', v: !b.v });
        if (b.t === 'num') return cur(a.name) !== b.v ? [] : set(num(b.v + 1));
        return cur(a.name) !== b.v ? [] : null; // a different text: which one?
      }
      if (b.t !== 'num') return null;
      const k = b.v;
      return set(num({ '<': k - 1, '<=': k, '>': k + 1, '>=': k }[op]));
    }
    default: return null;
  }
}

/**
 * The changes that bring an object into the model.
 * @returns {{changes: {name: string, expr: object}[]} | {error: string}}
 */
export function showBranch(project, id) {
  const path = M.pathTo(project, id);
  if (!path.length) return { error: 'object not found' };
  const values = new Map();
  const cur = (name) => {
    if (values.has(name)) return M.valueOf(project, values.get(name));
    try { return M.valueOf(project, { t: 'var', name }); } catch { return undefined; }
  };
  const isTrue = (n) => {
    try { return truthy(evaluate(n.condition, cur)); } catch { return null; } // e.g. a loop variable
  };
  const changes = [];
  for (const n of path) {
    if (!n.condition) continue;
    const now = isTrue(n);
    if (now === true) continue;
    const got = solve(project, n.condition, true, cur);
    if (!got) {
      const c = strip(n.condition);
      return { error: isLit(c) ? `“${n.name}” has a constant condition: change it in Properties → Show when.` : `The condition of “${n.name}” cannot be made true by setting a parameter: change it in Properties → Show when.` };
    }
    for (const ch of got) { values.set(ch.name, ch.expr); changes.push(ch); }
    if (isTrue(n) !== true) return { error: `The condition of “${n.name}” cannot be made true by setting a parameter: change it in Properties → Show when.` };
  }
  // one change per parameter (the last one)
  const last = new Map(changes.map((c) => [c.name, c]));
  return { changes: [...last.values()] };
}

