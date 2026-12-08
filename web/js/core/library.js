// Reading OpenSCAD library files: the modules, functions and values they define at the
// top level, with the comments next to them as help. Nothing about any particular
// library is built in: everything comes from the files.
//
// The scanner is tolerant: it only needs to find top-level statements, so it follows
// strings, comments and brackets and leaves the rest of the language alone.

import { parse, evaluate } from './expr.js';

/** Code with comments blanked (same length), and the comments: [{ start, end, text }]. */
function splitComments(src) {
  const out = src.split('');
  const comments = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === '"') { // string: skip it whole
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '/' && d === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? src.length : e;
      comments.push({ start: i, end, text: src.slice(i, end), line: true });
      for (let k = i; k < end; k++) out[k] = ' ';
      i = end;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? src.length : e + 2;
      comments.push({ start: i, end, text: src.slice(i, end), line: false });
      for (let k = i; k < end; k++) if (src[k] !== '\n') out[k] = ' ';
      i = end;
      continue;
    }
    i++;
  }
  return { code: out.join(''), comments };
}

/** Comment text without markers and decoration lines (*****, -----, =====). */
export function cleanComment(text) {
  let body = text;
  if (body.startsWith('//')) body = body.slice(2);
  else body = body.replace(/^\/\*/, '').replace(/\*\/$/, '');
  return body.split('\n')
    .map((l) => l.replace(/^\s*\/\/\s?/, '').replace(/^\s*\*+/, '').replace(/\*+\s*$/, '').trim())
    .filter((l) => /[A-Za-z0-9]/.test(l))   // decoration lines (*****, -----, =====) go
    .join('\n')
    .trim();
}

/** Top-level statements: [{ start, end, text }], plus include / use lines. */
function statements(code) {
  const out = [], includes = [];
  let depth = 0, start = 0, i = 0;
  while (i < code.length) {
    const c = code[i];
    // include <…> / use <…> at the start of a statement (no semicolon needed)
    if (depth === 0 && (c === 'i' || c === 'u') && code.slice(start, i).trim() === '') {
      const m = /^(include|use)\s*<([^>]*)>/.exec(code.slice(i, i + 1000));
      if (m) {
        includes.push({ kind: m[1], path: m[2] });
        i += m[0].length;
        start = i;
        continue;
      }
    }
    if (c === '"') {
      i++;
      while (i < code.length && code[i] !== '"') i += code[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      depth--;
      if (depth === 0 && c === '}') {
        // a block ends a statement, unless more of it follows (else, or a call after a for)
        const rest = code.slice(i + 1).trimStart();
        if (!/^else\b/.test(rest)) { out.push({ start, end: i + 1, text: code.slice(start, i + 1) }); start = i + 1; }
      }
      if (depth < 0) depth = 0;
    } else if (c === ';' && depth === 0) {
      out.push({ start, end: i + 1, text: code.slice(start, i + 1) });
      start = i + 1;
    }
    i++;
  }
  return { list: out.filter((s) => s.text.trim()), includes };
}

/** "a = 1, b, c = [1, 2]" → [{ name, def }] (def: raw text or null). */
export function params(text) {
  const out = [];
  let depth = 0, cur = '', inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { cur += c; if (c === '\\') { cur += text[++i] || ''; } else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; cur += c; continue; }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((p) => {
    const m = /^\s*(\$?[A-Za-z_]\w*)\s*(?:=\s*([\s\S]*))?$/.exec(p);
    return m ? { name: m[1], def: m[2] !== undefined ? m[2].trim() : null } : null;
  }).filter(Boolean);
}

/** The text between the bracket at `open` and its partner. */
function bracketed(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '"') { i++; while (i < code.length && code[i] !== '"') i += code[i] === '\\' ? 2 : 1; continue; }
    if ('([{'.includes(code[i])) depth++;
    if (')]}'.includes(code[i])) { depth--; if (depth === 0) return code.slice(open + 1, i); }
  }
  return code.slice(open + 1);
}

/**
 * Scan a library file. Returns
 *   { modules: [{ name, params, doc }], functions: [{ name, params, doc }],
 *     constants: [{ name, raw, value, doc }], includes: [{ kind, path }] }
 * Names starting with _ are internal by convention and left out.
 */
export function scanLibrary(src) {
  const text = src.replace(/\r\n?/g, '\n');
  const { code, comments } = splitComments(text);
  const { list, includes } = statements(code);
  const modules = [], functions = [], constants = [];
  let prevEnd = 0;
  for (const st of list) {
    const first = st.start + (st.text.length - st.text.trimStart().length);
    // help: the comments just above (no code in between), and the comment on the same line after it
    const above = comments.filter((c) => c.start >= prevEnd && c.end <= first);
    const docAbove = [];
    for (let k = above.length - 1; k >= 0; k--) {
      const gap = text.slice(above[k].end, k === above.length - 1 ? first : above[k + 1].start);
      if ((gap.match(/\n/g) || []).length > 1) break; // a blank line ends the help
      docAbove.unshift(above[k]);
    }
    const lineEnd = text.indexOf('\n', st.end - 1) < 0 ? text.length : text.indexOf('\n', st.end - 1);
    const headerLineEnd = text.indexOf('\n', first) < 0 ? text.length : text.indexOf('\n', first);
    const trailing = comments.filter((c) => (c.start >= st.end - 1 && c.start <= lineEnd) || (c.start > first && c.start < headerLineEnd));
    const docLines = [...docAbove, ...trailing].map((c) => cleanComment(c.text))
      .filter((d) => d && !/^\[[^\]]*\]$/.test(d)) // Customizer ranges are not help
      .join('\n').split('\n');
    const doc = docLines.filter((l) => !/^@gui\b/.test(l.trim())).join('\n').trim();
    const gui = parseGui(docLines.filter((l) => /^@gui\b/.test(l.trim())));
    prevEnd = Math.max(st.end, ...trailing.map((c) => c.end)); // a comment at the end of the line belongs here
    const t = st.text.trimStart();
    let m;
    if ((m = /^module\s+([A-Za-z_]\w*)\s*\(/.exec(t))) {
      if (!m[1].startsWith('_') && !gui.hide) modules.push({ name: m[1], params: params(bracketed(t, m[0].length - 1)), doc, gui });
    } else if ((m = /^function\s+([A-Za-z_]\w*)\s*\(/.exec(t))) {
      if (!m[1].startsWith('_') && !gui.hide) functions.push({ name: m[1], params: params(bracketed(t, m[0].length - 1)), doc });
    } else if ((m = /^(\$?[A-Za-z_]\w*)\s*=\s*([\s\S]*?);\s*$/.exec(t))) {
      if (!m[1].startsWith('_') && !m[1].startsWith('$')) constants.push({ name: m[1], raw: m[2].trim(), value: null, doc, hidden: gui.hide });
    }
  }
  // the numeric values, in order (a value can use the ones before it)
  const values = new Map();
  for (const c of constants) {
    try {
      const v = evaluate(parse(c.raw), (n) => { if (values.has(n)) return values.get(n); throw new Error(n); });
      if (Number.isFinite(v)) { c.value = v; values.set(c.name, v); }
    } catch { /* not a plain number (a vector, a string, …) */ }
  }
  // hidden values still count (expressions may use them) but are not listed
  return { modules, functions, constants, includes };
}

/** "size=1, rounding=1, edges=\"all\"" for menus. */
export const signature = (item) => item.params.map((p) => (p.def !== null ? `${p.name}=${p.def}` : p.name)).join(', ');

// ---------------------------------------------------------------- @gui directives
//
// Comment lines starting with @gui, in the help above a module, tell this program how
// to present it (they are ordinary comments for OpenSCAD):
//
//   // @gui label   Rounded cube              name in the menus
//   // @gui icon    ▢                         one character
//   // @gui like    cube                      behaves like cube (or cylinder, sphere):
//                                             same placement, snapping and sizes; the
//                                             arguments with the same names are used,
//                                             or map them: like cube size=dims center=ctr
//   // @gui new     size = [20, 10, 5], center = true    arguments of a new object
//   // @gui 2d                                the module makes a 2D shape (extrude it)
//   // @gui hide                              not offered in the menus
//   // @gui arg     NAME TYPE  help text      how to edit one argument; TYPE is
//        number | xyz | vector | bool | text | choice:a|b|c | set:a|b|c | hide
//        (set = any of the options: one gives "a", several give ["a", "b"])

const ARG_TYPES = ['number', 'xyz', 'vector', 'bool', 'text', 'choice', 'set', 'hide', 'raw'];

export function parseGui(lines) {
  const g = { label: null, icon: null, like: null, new: {}, args: {}, twoD: false, hide: false, errors: [] };
  for (const raw of lines) {
    const line = raw.trim().replace(/^@gui\s*/, '');
    const m = /^(\w+)\s*([\s\S]*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m;
    switch (key) {
      case 'label': g.label = rest.trim() || null; break;
      case 'icon': g.icon = [...rest.trim()][0] || null; break;
      case '2d': g.twoD = true; break;
      case 'hide': g.hide = true; break;
      case 'like': {
        const [type, ...maps] = rest.trim().split(/\s+/);
        if (!['cube', 'cylinder', 'sphere'].includes(type)) { g.errors.push(`@gui like: unknown shape “${type}”`); break; }
        const map = {};
        for (const x of maps) { const mm = /^(\w+)=(\$?\w+)$/.exec(x); if (mm) map[mm[1]] = mm[2]; }
        g.like = { type, map };
        break;
      }
      case 'new':
        for (const q of params(rest)) if (q.def !== null) g.new[q.name] = q.def;
        break;
      case 'arg': {
        const mm = /^(\$?\w+)\s+(\S+)\s*([\s\S]*)$/.exec(rest.trim());
        if (!mm) { g.errors.push(`@gui arg: write “@gui arg name type help”`); break; }
        const [type, opts] = mm[2].split(/:(.*)/s);
        if (!ARG_TYPES.includes(type)) { g.errors.push(`@gui arg ${mm[1]}: unknown type “${type}”`); break; }
        g.args[mm[1]] = { type, options: opts ? opts.split('|').filter(Boolean) : [], help: mm[3].trim() };
        break;
      }
      default: g.errors.push(`@gui ${key}: unknown directive`);
    }
  }
  return g;
}
