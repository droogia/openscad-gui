// A parser of OpenSCAD source at the level of statements: it finds assignments, module
// and function definitions, include/use lines and module instantiations (with their
// arguments and children), keeping the exact source range of everything and the comments
// around it. Expressions are not analysed here: they are kept as text (the importer
// parses the ones it can use with the expression parser of expr.js).

export class ScadSyntaxError extends Error {
  constructor(msg, line) { super(`line ${line}: ${msg}`); this.line = line; }
}

const OPS2 = ['<=', '>=', '==', '!=', '&&', '||'];
const OPS1 = '+-*/%^!<>=?:;,.()[]{}#';

/** Tokens and comments. Token: { t: 'id'|'num'|'str'|'op'|'incl'|'eof', v, s, e, line }. */
export function lex(src) {
  const toks = [], comments = [];
  let i = 0, line = 1;
  const n = src.length;
  const push = (t, v, s, l = line) => toks.push({ t, v, s, e: i, line: l });
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f') { i++; continue; }
    const s = i, l0 = line;
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      comments.push({ text: src.slice(s, i), s, e: i, line: l0, endLine: l0, block: false });
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new ScadSyntaxError('unterminated /* comment', l0);
      for (let k = i; k < end; k++) if (src[k] === '\n') line++;
      i = end + 2;
      comments.push({ text: src.slice(s, i), s, e: i, line: l0, endLine: line, block: true });
      continue;
    }
    if (c === '"') {
      i++;
      let v = '';
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < n) { v += src[i] + src[i + 1]; i += 2; continue; }
        if (src[i] === '\n') line++;
        v += src[i++];
      }
      if (i >= n) throw new ScadSyntaxError('unterminated string', l0);
      i++;
      push('str', v, s, l0);
      continue;
    }
    // a name may start with a digit (8bit_char, 608_diameter): the longer match wins
    const word = /[0-9]/.test(c) ? /^[A-Za-z0-9_]+/.exec(src.slice(i, i + 256))[0] : '';
    const numm = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 64));
    if (word && numm && word.length > numm[0].length) {
      i += word.length;
      push('id', word, s);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = numm;
      i += m[0].length;
      push('num', m[0], s);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^\$?[A-Za-z0-9_]*/.exec(src.slice(i, i + 256));
      i += Math.max(m[0].length, 1);
      const v = src.slice(s, i);
      // include <path> / use <path>: the path is not an expression
      if ((v === 'include' || v === 'use') && /^\s*</.test(src.slice(i, i + 64))) {
        const lt = src.indexOf('<', i), gt = src.indexOf('>', lt);
        if (gt < 0) throw new ScadSyntaxError(`${v} without >`, l0);
        const path = src.slice(lt + 1, gt);
        i = gt + 1;
        push('incl', { kind: v, path }, s, l0);
        continue;
      }
      push('id', v, s);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two)) { i += 2; push('op', two, s); continue; }
    if (OPS1.includes(c)) { i++; push('op', c, s); continue; }
    throw new ScadSyntaxError(`unexpected character “${c}”`, l0);
  }
  toks.push({ t: 'eof', v: null, s: n, e: n, line });
  return { toks, comments };
}

/**
 * Statements: { k, s, e, line, ... } with s/e the source range (modifiers included).
 *   { k: 'assign', name, value: { s, e, src } }
 *   { k: 'include', kind: 'include'|'use', path }
 *   { k: 'module' | 'function', name }                      (kept as source text)
 *   { k: 'call', name, mods, args: [{ name|null, s, e, src }], children: [stmt] | null, block }
 *        children null: `name(...);`  block: true when written with { }
 *   { k: 'if', cond: { s, e, src }, children: [stmt], orElse: [stmt] | null }
 *   { k: 'block', body: [stmt] }                             bare { ... }
 * Every statement also gets `lead` (comments right above it, no blank line between) and
 * `trail` (a comment after it on the same line).
 */
export function parseScad(src) {
  const { toks, comments } = lex(src);
  let p = 0;
  const peek = (k = 0) => toks[Math.min(p + k, toks.length - 1)];
  const next = () => toks[p++];
  const is = (v, k = 0) => peek(k).t === 'op' && peek(k).v === v;
  const expect = (v) => {
    const t = next();
    if (!(t.t === 'op' && t.v === v)) throw new ScadSyntaxError(`expected “${v}”, found “${t.v ?? 'end of file'}”`, t.line);
    return t;
  };

  /** Skip an expression: stop at a delimiter of depth 0 (one of `stops`). Returns {s, e}. */
  const skipExpr = (stops) => {
    const start = peek().s;
    let depth = 0, last = null;
    for (;;) {
      const t = peek();
      if (t.t === 'eof') throw new ScadSyntaxError('unexpected end of file in an expression', t.line);
      if (t.t === 'op') {
        if (depth === 0 && stops.includes(t.v)) break;
        if ('([{'.includes(t.v)) depth++;
        if (')]}'.includes(t.v)) {
          if (depth === 0) throw new ScadSyntaxError(`unexpected “${t.v}”`, t.line);
          depth--;
        }
      }
      last = next();
    }
    const end = last ? last.e : start;
    return { s: start, e: end, src: src.slice(start, end).trim() };
  };

  /** ( arg, name = arg, ... ) → [{ name, s, e, src }] */
  const parseArgs = () => {
    expect('(');
    const args = [];
    while (!is(')')) {
      let name = null;
      if (peek().t === 'id' && is('=', 1)) { name = next().v; next(); }
      const ex = skipExpr([',', ')']);
      args.push({ name, ...ex });
      if (is(',')) next(); else break;
    }
    expect(')');
    return args;
  };

  const skipBalanced = (open, close) => {
    expect(open);
    let depth = 1;
    while (depth) {
      const t = next();
      if (t.t === 'eof') throw new ScadSyntaxError(`missing “${close}”`, t.line);
      if (t.t === 'op' && t.v === open) depth++;
      if (t.t === 'op' && t.v === close) depth--;
    }
  };

  const parseStatement = () => {
    const t = peek();
    const s = t.s, line = t.line;
    if (is(';')) { next(); return null; }
    if (is('{')) {
      next();
      const body = parseList('}');
      expect('}');
      return { k: 'block', body, s, e: toks[p - 1].e, line };
    }
    if (t.t === 'incl') { next(); if (is(';')) next(); return { k: 'include', kind: t.v.kind, path: t.v.path, s, e: toks[p - 1].e, line }; }
    if (t.t === 'id' && t.v === 'module' && peek(1).t === 'id') {
      next(); const name = next().v;
      skipBalanced('(', ')');
      parseStatement(); // the body
      return { k: 'module', name, s, e: toks[p - 1].e, line };
    }
    if (t.t === 'id' && t.v === 'function' && peek(1).t === 'id') {
      next(); const name = next().v;
      skipBalanced('(', ')');
      expect('=');
      skipExpr([';']);
      expect(';');
      return { k: 'function', name, s, e: toks[p - 1].e, line };
    }
    if (t.t === 'id' && is('=', 1)) {
      next(); next();
      const value = skipExpr([';']);
      expect(';');
      return { k: 'assign', name: t.v, value, s, e: toks[p - 1].e, line };
    }
    if (t.t === 'op' && '!#%*'.includes(t.v)) {
      next();
      const inner = parseStatement();
      if (!inner) return null;
      inner.mods = t.v + (inner.mods || '');
      inner.s = s;
      inner.line = line;
      return inner;
    }
    if (t.t === 'id' && t.v === 'if') {
      next();
      const open = peek();
      skipBalanced('(', ')');
      const close = toks[p - 1];
      const cond = { s: open.e, e: close.s, src: src.slice(open.e, close.s).trim() };
      const then = parseStatement();
      let orElse = null;
      if (peek().t === 'id' && peek().v === 'else') { next(); orElse = parseStatement(); }
      return { k: 'if', cond, children: then ? [then] : [], orElse: orElse ? [orElse] : null, s, e: toks[p - 1].e, line };
    }
    if (t.t === 'id' && is('(', 1)) {
      next();
      const args = parseArgs();
      let children = null, block = false;
      if (is(';')) next();
      else if (is('{')) {
        next();
        children = parseList('}');
        expect('}');
        block = true;
      } else {
        const ch = parseStatement();
        children = ch ? [ch] : [];
      }
      return { k: 'call', name: t.v, mods: '', args, children, block, s, e: toks[p - 1].e, line };
    }
    throw new ScadSyntaxError(`unexpected “${t.v ?? 'end of file'}”`, t.line);
  };

  const parseList = (end) => {
    const out = [];
    while (!(peek().t === 'eof' || (end && is(end)))) {
      const st = parseStatement();
      if (st) out.push(st);
    }
    return out;
  };

  const body = parseList(null);
  const result = { body, comments, header: [], footer: [] };
  attachComments(src, body, comments, result);
  return result;
}

/**
 * `trail`: a comment after a statement on its last line. `lead`: the comments between the
 * previous statement (or the start of the enclosing block) and this one. At the top of the
 * file, comments separated from the first statement by a blank line are the file's
 * header (`header`), and comments after the last statement its end (`footer`).
 */
function attachComments(src, list, comments, result) {
  const all = [];
  const visit = (l) => { for (const st of l) { all.push(st); if (st.body) visit(st.body); if (st.children) visit(st.children); if (st.orElse) visit(st.orElse); } };
  visit(list);
  const used = new Set();
  for (const st of all) {
    const lineEnd = src.indexOf('\n', st.e);
    const tr = comments.find((c) => c.s >= st.e && (lineEnd < 0 || c.s < lineEnd) && !used.has(c));
    if (tr && /^[ \t;]*$/.test(src.slice(st.e, tr.s))) { st.trail = tr; used.add(tr); }
  }
  // a comment at the end of the line that opens a block or a chain (hull() { // Flangia,
  // for (…) // Screw holes) belongs to that statement, not to the first one inside
  for (const st of all) {
    if (st.trail || !(st.body || st.children)) continue;
    const eol = src.indexOf('\n', st.s);
    const c = comments.find((x) => !used.has(x) && x.s > st.s && (eol < 0 || x.s < eol) && x.e <= st.e);
    if (c) { st.trail = c; used.add(c); }
  }
  // comments inside a statement that is kept as text (modules, if, assignments…) stay there
  const inside = (c) => all.some((st) => !st.body && !st.children && c.s >= st.s && c.e <= st.e);
  const lists = [[list, 0, true]];
  for (const st of all) {
    if (st.body) lists.push([st.body, st.s, false]);
    if (st.children) lists.push([st.children, st.s, false]);
    if (st.orElse) lists.push([st.orElse, st.children && st.children.length ? st.children[st.children.length - 1].e : st.s, false]);
  }
  for (const [l, start, top] of lists) {
    let prev = start;
    l.forEach((st, i) => {
      const lead = comments.filter((c) => !used.has(c) && c.s >= prev && c.e <= st.s && !inside(c));
      for (const c of lead) used.add(c);
      if (top && i === 0) {
        // the file header: up to the last blank line before the statement
        let cut = 0;
        for (let k = 0; k < lead.length; k++) {
          const gapEnd = k + 1 < lead.length ? lead[k + 1].s : st.s;
          if (/\n[ \t]*\r?\n/.test(src.slice(lead[k].e, gapEnd))) cut = k + 1;
        }
        result.header = lead.slice(0, cut);
        st.lead = lead.slice(cut);
      } else st.lead = lead;
      prev = st.e;
    });
    if (top) result.footer = comments.filter((c) => !used.has(c) && c.s >= prev && !inside(c));
    if (top && !l.length) result.header = comments.slice();
  }
}

/** The text of a comment without its markers, one string per line. */
export function commentLines(c) {
  if (!c.block) return [c.text.replace(/^\/\/\s?/, '')];
  return c.text.replace(/^\/\*+/, '').replace(/\*+\/$/, '').split('\n').map((l) => l.replace(/^\s*\*?\s?/, '').trimEnd());
}
