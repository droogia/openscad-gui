// Expression AST for parametric values (spec §4, §17.2).
//
// Node shapes:
//   { t: 'num',   v: Number, raw: String }      literal, keeps the text it was typed as
//   { t: 'var',   name: String }
//   { t: 'bin',   op: '+'|'-'|'*'|'/'|'%'|'^', a, b }
//   { t: 'neg',   a }
//   { t: 'call',  fn: String, args: [] }
//   { t: 'paren', a }                            keeps the user's parentheses
//   { t: 'str',   v: String }                    "text"
//   { t: 'bool',  v: Boolean }                   true / false
//   { t: 'not',   a }                            !a
//   { t: 'cond',  c, a, b }                      c ? a : b
//   bin ops also: == != < <= > >= && ||
//
// Nodes are plain JSON objects, so they serialise into the project file as they are.

export const FUNCTIONS = {
  sin: [1, (x) => Math.sin(rad(x))],
  cos: [1, (x) => Math.cos(rad(x))],
  tan: [1, (x) => Math.tan(rad(x))],
  asin: [1, (x) => deg(Math.asin(x))],
  acos: [1, (x) => deg(Math.acos(x))],
  atan: [1, (x) => deg(Math.atan(x))],
  atan2: [2, (y, x) => deg(Math.atan2(y, x))],
  sqrt: [1, Math.sqrt],
  abs: [1, Math.abs],
  sign: [1, Math.sign],
  floor: [1, Math.floor],
  ceil: [1, Math.ceil],
  round: [1, (x) => (x < 0 ? -Math.round(-x) : Math.round(x))],
  exp: [1, Math.exp],
  ln: [1, Math.log],
  log: [1, Math.log10],
  pow: [2, Math.pow],
  min: [-1, Math.min],
  max: [-1, Math.max],
};

export const CONSTANTS = { PI: Math.PI };

// Words that cannot be used as parameter names.
export const RESERVED = new Set([
  'module', 'function', 'if', 'else', 'for', 'let', 'each', 'assert', 'echo',
  'true', 'false', 'undef', 'include', 'use', 'intersection_for',
  'cube', 'cylinder', 'sphere', 'polyhedron', 'square', 'circle', 'polygon', 'text',
  'translate', 'rotate', 'scale', 'mirror', 'multmatrix', 'color', 'offset', 'hull',
  'minkowski', 'resize', 'union', 'difference', 'intersection', 'render', 'children',
  'linear_extrude', 'rotate_extrude', 'projection', 'import', 'surface', 'search',
  'len', 'str', 'chr', 'ord', 'concat', 'lookup', 'rands', 'norm', 'cross', 'version',
  'version_num', 'parent_module', 'is_undef', 'is_bool', 'is_num', 'is_string',
  'is_list', 'is_function',
  ...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS),
]);

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export class ExprError extends Error {}

// ---------------------------------------------------------------- construction

/** Canonical text for a number: at most 6 decimals, no trailing zeros, no "-0". */
export function formatNumber(v) {
  if (!Number.isFinite(v)) throw new ExprError(`not a finite number: ${v}`);
  let s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s;
}

export const num = (v) => ({ t: 'num', v: Number(formatNumber(v)), raw: formatNumber(v) });
export const variable = (name) => ({ t: 'var', name });
export const bin = (op, a, b) => ({ t: 'bin', op, a, b });

export const isNum = (e) => e && e.t === 'num';
export const isZero = (e) => isNum(e) && e.v === 0;

// ---------------------------------------------------------------- parsing

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const m = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
    if (m) { tokens.push({ k: 'num', s: m[1], at: i }); i += m[1].length; continue; }
    const id = /^[A-Za-z_$][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { tokens.push({ k: 'id', s: id[0], at: i }); i += id[0].length; continue; }
    if (c === '"') {
      // a string, with OpenSCAD's escapes \" \\ \n \t
      let j = i + 1, v = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) { const e = src[j + 1]; v += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; } else v += src[j++];
      }
      if (j >= src.length) throw new ExprError(`unterminated string at position ${i + 1}`);
      tokens.push({ k: 'str', s: src.slice(i, j + 1), v, at: i });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { tokens.push({ k: two, s: two, at: i }); i += 2; continue; }
    if ('+-*/%^(),<>!?:'.includes(c)) { tokens.push({ k: c, s: c, at: i }); i++; continue; }
    throw new ExprError(`unexpected character '${c}' at position ${i + 1}`);
  }
  return tokens;
}

/**
 * Parse an expression typed by the user. Grammar (OpenSCAD precedence):
 *   cond    := or ('?' cond ':' cond)?
 *   or      := and ('||' and)*
 *   and     := eq ('&&' eq)*
 *   eq      := rel (('=='|'!=') rel)*
 *   rel     := sum (('<'|'<='|'>'|'>=') sum)*
 *   sum     := product (('+'|'-') product)*
 *   product := unary (('*'|'/'|'%') unary)*
 *   unary   := '-' unary | '+' unary | '!' unary | power
 *   power   := primary ('^' unary)?
 *   primary := number | "string" | true | false | name | name '(' args ')' | '(' cond ')'
 */
export function parse(src) {
  if (typeof src !== 'string' || src.trim() === '') throw new ExprError('empty expression');
  const tk = tokenize(src);
  let p = 0;
  const peek = () => tk[p];
  const is = (...ks) => peek() && ks.includes(peek().k);
  const take = (k) => {
    const t = tk[p];
    if (!t || (k && t.k !== k)) {
      throw new ExprError(t ? `unexpected '${t.s}' at position ${t.at + 1}` : 'incomplete expression');
    }
    p++;
    return t;
  };

  function cond() {
    const c = or();
    if (!is('?')) return c;
    take('?');
    const a = cond();
    take(':');
    return { t: 'cond', c, a, b: cond() };
  }
  function chain(next, ops) {
    return () => {
      let a = next();
      while (is(...ops)) { const op = take().k; a = bin(op, a, next()); }
      return a;
    };
  }
  function sum() {
    let a = product();
    while (is('+', '-')) { const op = take().k; a = bin(op, a, product()); }
    return a;
  }
  function product() {
    let a = unary();
    while (is('*', '/', '%')) { const op = take().k; a = bin(op, a, unary()); }
    return a;
  }
  const rel = chain(sum, ['<', '<=', '>', '>=']);
  const eq = chain(rel, ['==', '!=']);
  const and = chain(eq, ['&&']);
  const or = chain(and, ['||']);
  function unary() {
    if (is('-')) {
      take();
      const a = unary();
      // "-5" is a plain number, not an expression
      if (a.t === 'num') return { t: 'num', v: -a.v, raw: a.raw.startsWith('-') ? a.raw.slice(1) : `-${a.raw}` };
      return { t: 'neg', a };
    }
    if (is('+')) { take(); return unary(); }
    if (is('!')) { take(); return { t: 'not', a: unary() }; }
    return power();
  }
  function power() {
    const a = primary();
    if (is('^')) { take(); return bin('^', a, unary()); }
    return a;
  }
  function primary() {
    const t = take();
    if (t.k === 'num') return { t: 'num', v: Number(t.s), raw: t.s };
    if (t.k === 'str') return { t: 'str', v: t.v };
    if (t.k === '(') { const a = cond(); take(')'); return { t: 'paren', a }; }
    if (t.k === 'id') {
      if (t.s === 'true' || t.s === 'false') return { t: 'bool', v: t.s === 'true' };
      if (peek() && peek().k === '(') {
        take('(');
        const args = [];
        if (peek() && peek().k !== ')') {
          args.push(cond());
          while (peek() && peek().k === ',') { take(','); args.push(cond()); }
        }
        take(')');
        const f = FUNCTIONS[t.s];
        if (!f) throw new ExprError(`unknown function '${t.s}'`);
        if (f[0] >= 0 && f[0] !== args.length) throw new ExprError(`${t.s}() takes ${f[0]} argument(s)`);
        if (f[0] < 0 && args.length === 0) throw new ExprError(`${t.s}() needs at least one argument`);
        return { t: 'call', fn: t.s, args };
      }
      return { t: 'var', name: t.s };
    }
    throw new ExprError(`unexpected '${t.s}' at position ${t.at + 1}`);
  }

  const e = cond();
  if (p < tk.length) throw new ExprError(`unexpected '${tk[p].s}' at position ${tk[p].at + 1}`);
  return e;
}

// ---------------------------------------------------------------- printing

const PREC = { '||': -3, '&&': -2, '==': -1, '!=': -1, '<': 0, '<=': 0, '>': 0, '>=': 0, '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 4 };
const ASSOCIATIVE = new Set(['+', '*', '&&', '||']);

/** A string as OpenSCAD writes it: in quotes, with \" and \\ escaped. */
export const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;

/** Deterministic OpenSCAD text for an expression. */
export function print(e) {
  switch (e.t) {
    case 'num': return e.raw;
    case 'str': return quote(e.v);
    case 'bool': return e.v ? 'true' : 'false';
    case 'var': return e.name;
    case 'paren': return `(${print(e.a)})`;
    case 'call': return `${e.fn}(${e.args.map(print).join(', ')})`;
    case 'neg': {
      const inner = print(e.a);
      return e.a.t === 'bin' || e.a.t === 'cond' || inner.startsWith('-') ? `-(${inner})` : `-${inner}`;
    }
    case 'not': {
      const inner = print(e.a);
      return e.a.t === 'bin' || e.a.t === 'cond' ? `!(${inner})` : `!${inner}`;
    }
    case 'cond': {
      const c = e.c.t === 'cond' ? `(${print(e.c)})` : print(e.c);
      return `${c} ? ${print(e.a)} : ${print(e.b)}`;
    }
    case 'bin': {
      // Parentheses typed by the user are kept as 'paren' nodes. Trees built by code
      // (offsets, snapping) may still need them for correctness:
      const pa = side(e.a, e.op, false), pb = side(e.b, e.op, true);
      return e.op === '^' ? `${pa}^${pb}` : `${pa} ${e.op} ${pb}`;
    }
    default: throw new ExprError(`bad node ${JSON.stringify(e)}`);
  }
}

function side(x, op, right) {
  const s = print(x);
  if (x.t === 'cond') return `(${s})`;
  if (x.t !== 'bin') return s;
  const px = PREC[x.op], po = PREC[op];
  if (px < po || (right && px === po && !ASSOCIATIVE.has(op)) || (op === '^' && !right)) return `(${s})`;
  return s;
}

// ---------------------------------------------------------------- evaluation

/** OpenSCAD's truth: false, 0, "" (and undef) are false; anything else is true. */
export const truthy = (v) => !(v === false || v === 0 || v === '' || v == null || Number.isNaN(v));

const typeName = (v) => (typeof v === 'string' ? `the text ${quote(v)}` : typeof v === 'boolean' ? String(v) : String(v));
const numberOf = (v, what) => {
  if (typeof v !== 'number') throw new ExprError(`${what}: ${typeName(v)} is not a number`);
  return v;
};

/**
 * Evaluate with `lookup(name)` returning the value of a parameter (or throwing). Values
 * are numbers, strings or booleans; arithmetic needs numbers.
 */
export function evaluate(e, lookup) {
  switch (e.t) {
    case 'num': return e.v;
    case 'str': return e.v;
    case 'bool': return e.v;
    case 'var':
      if (e.name in CONSTANTS) return CONSTANTS[e.name];
      return lookup(e.name);
    case 'paren': return evaluate(e.a, lookup);
    case 'neg': return -numberOf(evaluate(e.a, lookup), '-');
    case 'not': return !truthy(evaluate(e.a, lookup));
    case 'cond': return truthy(evaluate(e.c, lookup)) ? evaluate(e.a, lookup) : evaluate(e.b, lookup);
    case 'call': return FUNCTIONS[e.fn][1](...e.args.map((a) => numberOf(evaluate(a, lookup), `${e.fn}()`)));
    case 'bin': {
      if (e.op === '&&') return truthy(evaluate(e.a, lookup)) && truthy(evaluate(e.b, lookup));
      if (e.op === '||') return truthy(evaluate(e.a, lookup)) || truthy(evaluate(e.b, lookup));
      const a = evaluate(e.a, lookup), b = evaluate(e.b, lookup);
      switch (e.op) {
        case '==': return a === b;
        case '!=': return a !== b;
        case '<': case '<=': case '>': case '>=': {
          if (typeof a !== typeof b) return false; // as OpenSCAD: mixed types compare as false
          return e.op === '<' ? a < b : e.op === '<=' ? a <= b : e.op === '>' ? a > b : a >= b;
        }
      }
      const x = numberOf(a, e.op), y = numberOf(b, e.op);
      switch (e.op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return x / y;
        case '%': return x % y;
        case '^': return Math.pow(x, y);
      }
    }
  }
  throw new ExprError(`bad node ${JSON.stringify(e)}`);
}

// ---------------------------------------------------------------- analysis

/** Names of the variables an expression references (constants excluded). */
export function references(e, out = new Set()) {
  switch (e.t) {
    case 'var': if (!(e.name in CONSTANTS)) out.add(e.name); break;
    case 'paren': case 'neg': case 'not': references(e.a, out); break;
    case 'bin': references(e.a, out); references(e.b, out); break;
    case 'cond': references(e.c, out); references(e.a, out); references(e.b, out); break;
    case 'call': e.args.forEach((a) => references(a, out)); break;
  }
  return out;
}

/** Copy of `e` with every reference to `from` renamed to `to`. */
export function rename(e, from, to) {
  switch (e.t) {
    case 'var': return e.name === from ? { t: 'var', name: to } : e;
    case 'paren': return { t: 'paren', a: rename(e.a, from, to) };
    case 'neg': return { t: 'neg', a: rename(e.a, from, to) };
    case 'not': return { t: 'not', a: rename(e.a, from, to) };
    case 'cond': return { t: 'cond', c: rename(e.c, from, to), a: rename(e.a, from, to), b: rename(e.b, from, to) };
    case 'bin': return { ...e, a: rename(e.a, from, to), b: rename(e.b, from, to) };
    case 'call': return { ...e, args: e.args.map((a) => rename(a, from, to)) };
    default: return e;
  }
}

export const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
