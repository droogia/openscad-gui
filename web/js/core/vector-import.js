// Outlines from SVG and DXF files (v004.0): the closed paths of a drawing as polylines in mm,
// then the outline (the largest) and the holes inside it, for a profile. No DOM: the SVG is
// read with a small tag scanner, so this also runs in the tests.
//
// SVG: path (M L H V C S Q T A Z, absolute and relative), polygon, polyline, rect (rounded
// corners too), circle, ellipse; transform on elements and groups; units from width /
// height and viewBox (a plain number is a CSS pixel, 1/96 in, as OpenSCAD reads SVG); Y up.
// Left out: text, images, <use>, what is inside <defs>, <clipPath>, <mask>, <symbol>.
// DXF: LWPOLYLINE and POLYLINE (bulges too), LINE and ARC chained into closed loops, CIRCLE,
// ELLIPSE; $INSUNITS. Left out: SPLINE, text, blocks.

const MM_PER_PX = 25.4 / 96;

// ---------------------------------------------------------------- shared

/** Signed area (counter-clockwise > 0). */
export function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

function inside(p, pts) {
  let k = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) k = !k;
  }
  return k;
}

/** Points closer than eps to the one before are dropped; the last one when it closes the loop. */
function clean(pts, eps) {
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > eps) out.push(p); }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

/**
 * The loops of a drawing → { outline, holes, others, loops }: the outline is the largest
 * loop, the holes the loops inside it (not inside another hole), the others the rest
 * (count). Every loop counter-clockwise for the outline, clockwise for holes.
 */
export function organize(loops) {
  const L = loops.filter((l) => l.length >= 3 && Math.abs(polyArea(l)) > 1e-9);
  if (!L.length) return { outline: null, holes: [], others: 0, loops: 0 };
  const outer = L.reduce((b, l) => (Math.abs(polyArea(l)) > Math.abs(polyArea(b)) ? l : b));
  const inner = L.filter((l) => l !== outer && inside(l[0], outer));
  // a loop inside another inner loop is an island in a hole: left out
  const holes = inner.filter((l) => !inner.some((m) => m !== l && Math.abs(polyArea(m)) > Math.abs(polyArea(l)) && inside(l[0], m)));
  const ccw = (l) => (polyArea(l) >= 0 ? l : [...l].reverse());
  return { outline: ccw(outer), holes: holes.map((l) => [...ccw(l)].reverse()), others: L.length - 1 - holes.length, loops: L.length };
}

// ---------------------------------------------------------------- SVG

/** The tags of an XML text: [{ name, attrs, close, self }], comments and CDATA skipped. */
function tags(text) {
  const out = [];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(text))) {
    if (!m[2]) continue;
    const attrs = {};
    for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = a[2] ?? a[3];
    out.push({ name: m[2].replace(/^.*:/, ''), attrs, close: m[1] === '/', self: m[4] === '/' });
  }
  return out;
}

const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
const apply = (M, [x, y]) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
const ID = [1, 0, 0, 1, 0, 0];

/** An SVG transform attribute → matrix [a b c d e f]. */
export function parseTransform(s) {
  let M = ID;
  for (const m of String(s || '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let T = ID;
    if (m[1] === 'matrix' && v.length === 6) T = v;
    else if (m[1] === 'translate') T = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
    else if (m[1] === 'scale') T = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (m[1] === 'rotate') {
      const a = ((v[0] || 0) * Math.PI) / 180, c = Math.cos(a), s2 = Math.sin(a);
      T = [c, s2, -s2, c, 0, 0];
      if (v.length >= 3) T = mul(mul([1, 0, 0, 1, v[1], v[2]], T), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (m[1] === 'skewX') T = [1, 0, Math.tan(((v[0] || 0) * Math.PI) / 180), 1, 0, 0];
    else if (m[1] === 'skewY') T = [1, Math.tan(((v[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
    M = mul(M, T);
  }
  return M;
}

/** A length with a unit → mm (a plain number: CSS px, or `plain`). null when missing. */
function lengthMM(s, plain = 'px') {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px|m)?\s*$/i.exec(String(s ?? ''));
  if (!m) return null;
  const k = { mm: 1, cm: 10, m: 1000, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: MM_PER_PX }[(m[2] || plain).toLowerCase()];
  return Number(m[1]) * k;
}

/** The numbers and commands of a path's d attribute. */
function pathTokens(d) {
  const out = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(d))) out.push(m[1] ? m[1] : Number(m[2]));
  return out;
}

/**
 * An SVG path's d → subpaths [{ pts: [[x, y], …], closed }] in user units, curves
 * flattened to pieces of about `step`.
 */
export function flattenPath(d, step = 0.25) {
  const tk = pathTokens(d);
  const subs = [];
  let cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = null, lastC = null, lastQ = null, i = 0;
  const start = () => { cur = { pts: [[x, y]], closed: false }; subs.push(cur); };
  const lineTo = (nx, ny) => { if (!cur) start(); cur.pts.push([nx, ny]); x = nx; y = ny; };
  const n = (k) => Math.max(2, Math.min(200, Math.ceil(k / step)));
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    const len = Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
    const k = n(len), x0 = x, y0 = y;
    for (let j = 1; j <= k; j++) {
      const t = j / k, u = 1 - t;
      lineTo(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
    }
  };
  const quad = (x1, y1, x2, y2) => {
    const k = n(Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1)), x0 = x, y0 = y;
    for (let j = 1; j <= k; j++) { const t = j / k, u = 1 - t; lineTo(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2); }
  };
  const arc = (rx, ry, phi, large, sweep, x2, y2) => {
    // SVG's endpoint arc → centre (F.6.5 of the SVG spec)
    const x1 = x, y1 = y;
    if (!rx || !ry) { lineTo(x2, y2); return; }
    rx = Math.abs(rx); ry = Math.abs(ry);
    const p = (phi * Math.PI) / 180, c = Math.cos(p), s = Math.sin(p);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    const x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let co = Math.sqrt(Math.max(0, num / den));
    if (large === sweep) co = -co;
    const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
    const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const k = n(Math.abs(dt) * Math.max(rx, ry));
    for (let j = 1; j <= k; j++) {
      const t = t1 + (dt * j) / k;
      if (j === k) lineTo(x2, y2);
      else lineTo(cx + c * rx * Math.cos(t) - s * ry * Math.sin(t), cy + s * rx * Math.cos(t) + c * ry * Math.sin(t));
    }
  };
  const take = () => tk[i++];
  while (i < tk.length) {
    if (typeof tk[i] === 'string') cmd = tk[i++];
    else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { if (cur) { cur.closed = true; x = sx; y = sy; } cur = null; lastC = lastQ = null; continue; }
    if (C === 'M') { x = ox + take(); y = oy + take(); sx = x; sy = y; start(); lastC = lastQ = null; continue; }
    if (C === 'L') { lineTo(ox + take(), oy + take()); lastC = lastQ = null; }
    else if (C === 'H') { lineTo((rel ? x : 0) + take(), y); lastC = lastQ = null; }
    else if (C === 'V') { lineTo(x, (rel ? y : 0) + take()); lastC = lastQ = null; }
    else if (C === 'C') { const a = [ox + take(), oy + take(), ox + take(), oy + take(), ox + take(), oy + take()]; cubic(...a); lastC = [a[2], a[3]]; lastQ = null; }
    else if (C === 'S') {
      const r1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
      const a = [ox + take(), oy + take(), ox + take(), oy + take()];
      cubic(r1[0], r1[1], ...a); lastC = [a[0], a[1]]; lastQ = null;
    } else if (C === 'Q') { const a = [ox + take(), oy + take(), ox + take(), oy + take()]; quad(...a); lastQ = [a[0], a[1]]; lastC = null; }
    else if (C === 'T') {
      const q = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
      const e = [ox + take(), oy + take()];
      quad(q[0], q[1], e[0], e[1]); lastQ = q; lastC = null;
    } else if (C === 'A') {
      const a = [take(), take(), take(), take(), take()];
      arc(a[0], a[1], a[2], !!a[3], !!a[4], ox + take(), oy + take()); lastC = lastQ = null;
    } else i++;
    if (tk[i] === undefined) break;
  }
  return subs;
}

/** An ellipse (or circle) as a closed loop. */
function ellipse(cx, cy, rx, ry, step) {
  const k = Math.max(16, Math.min(256, Math.ceil((2 * Math.PI * Math.max(rx, ry)) / step)));
  return Array.from({ length: k }, (_, j) => [cx + rx * Math.cos((2 * Math.PI * j) / k), cy + ry * Math.sin((2 * Math.PI * j) / k)]);
}

/**
 * The closed loops of an SVG text in mm (Y up): { loops, elems, notes }. elems: the loops
 * of each element with its fill rule ([{ loops, rule }]: what OpenSCAD fills and unites).
 * tol: the largest error of a flattened curve, in mm. page: Y measured from the page's
 * bottom edge, as OpenSCAD's import() (else Y is just turned up: y → −y).
 */
export function svgLoops(text, tol = 0.05, { page = false } = {}) {
  const notes = [];
  const T = tags(text);
  const root = T.find((t) => t.name === 'svg' && !t.close);
  if (!root) throw new Error('not an SVG file (no <svg> element)');
  // user units → mm
  const vb = String(root.attrs.viewBox || '').split(/[\s,]+/).filter(Boolean).map(Number);
  // OpenSCAD 2021 (page: true, measured): a plain number is in points; no viewBox: one user
  // unit is 1 mm and Y counts down from the page height; a viewBox alone is a page in points
  const plain = page ? 'pt' : 'px';
  const hasVB = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const wmm = lengthMM(root.attrs.width ?? (page && hasVB ? vb[2] : null), plain);
  const hmm = lengthMM(root.attrs.height ?? (page && hasVB ? vb[3] : null), plain);
  let kx = page ? 1 : MM_PER_PX, ky = kx, ox = 0, oy = 0;
  // the page height in user units (for page: true)
  let pageH = hmm != null ? hmm / kx : 0;
  if (hasVB) {
    ox = vb[0]; oy = vb[1]; pageH = vb[3];
    kx = ky = MM_PER_PX;
    if (wmm != null) kx = wmm / vb[2];
    if (hmm != null) ky = hmm / vb[3];
    if (wmm != null && hmm == null) ky = kx;
    if (hmm != null && wmm == null) kx = ky;
  }
  // a chord for that error on a curve of radius 1 mm (larger curves: within 200 pieces each)
  const step = Math.max(Math.sqrt(8 * tol) / Math.max(kx, 1e-9), 1e-4);
  const loops = [], elems = [];
  let cur = null;
  let open = 0, skipped = new Set();
  const stack = [ID];
  const hide = [];
  const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'pattern', 'marker', 'metadata', 'style', 'title', 'desc']);
  const out = (pts, closed, M) => {
    if (!closed) {
      const a = pts[0], b = pts[pts.length - 1];
      if (!(a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 * (1 + Math.abs(a[0]) + Math.abs(a[1])))) { open++; return; }
    }
    const l = pts.map((p) => { const q = apply(M, p); return [(q[0] - ox) * kx, (page ? pageH - (q[1] - oy) : -(q[1] - oy)) * ky]; });
    loops.push(l);
    if (cur) cur.loops.push(l);
  };
  for (const t of T) {
    if (t.close) {
      if (t.name === 'g' || t.name === 'svg' || t.name === 'a') stack.pop();
      if (SKIP.has(t.name) && hide.length && hide[hide.length - 1] === t.name) hide.pop();
      continue;
    }
    if (SKIP.has(t.name)) { if (!t.self) hide.push(t.name); continue; }
    if (hide.length) continue;
    const M = mul(stack[stack.length - 1], parseTransform(t.attrs.transform));
    if (t.name === 'g' || t.name === 'svg' || t.name === 'a') { if (!t.self) stack.push(t.name === 'svg' && t === root ? ID : M); continue; }
    const a = t.attrs, num = (k, d = 0) => (a[k] != null ? Number(String(a[k]).replace(/[a-z%]+$/i, '')) : d);
    // each shape is filled on its own, by its fill rule (style or attribute; nonzero by default)
    const rule = /evenodd/i.test(`${a['fill-rule'] || ''} ${/fill-rule\s*:\s*([a-z]+)/i.exec(a.style || '')?.[1] || ''}`) ? 'EvenOdd' : 'NonZero';
    cur = { loops: [], rule };
    elems.push(cur);
    if (t.name === 'path') for (const s of flattenPath(a.d || '', step)) out(s.pts, s.closed, M);
    else if (t.name === 'polygon' || t.name === 'polyline') {
      const v = String(a.points || '').split(/[\s,]+/).filter(Boolean).map(Number);
      const pts = [];
      for (let j = 0; j + 1 < v.length; j += 2) pts.push([v[j], v[j + 1]]);
      out(pts, t.name === 'polygon', M);
    } else if (t.name === 'rect') {
      const x = num('x'), y = num('y'), w = num('width'), h = num('height');
      let rx = a.rx != null ? num('rx') : a.ry != null ? num('ry') : 0, ry = a.ry != null ? num('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) out([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, M);
      else {
        const e = ellipse(0, 0, rx, ry, step), q = e.length / 4;
        const corner = (cx, cy, k) => e.slice(k * q, (k + 1) * q + 1).map(([u, v]) => [cx + u, cy + v]);
        out([...corner(x + w - rx, y + h - ry, 0), ...corner(x + rx, y + h - ry, 1), ...corner(x + rx, y + ry, 2), ...corner(x + w - rx, y + ry, 3)], true, M);
      }
    } else if (t.name === 'circle') out(ellipse(num('cx'), num('cy'), num('r'), num('r'), step), true, M);
    else if (t.name === 'ellipse') out(ellipse(num('cx'), num('cy'), num('rx'), num('ry'), step), true, M);
    else if (['text', 'image', 'use', 'line'].includes(t.name)) skipped.add(t.name);
  }
  if (open) notes.push(`${open} open path${open > 1 ? 's' : ''} left out (an outline must be closed)`);
  if (skipped.size) notes.push(`left out: ${[...skipped].map((x) => `<${x}>`).join(', ')}`);
  const ok = (l) => l.length >= 3;
  return {
    loops: loops.map((l) => clean(l, 1e-6)).filter(ok),
    elems: elems.map((e) => ({ rule: e.rule, loops: e.loops.map((l) => clean(l, 1e-6)).filter(ok) })).filter((e) => e.loops.length),
    notes,
  };
}

// ---------------------------------------------------------------- DXF

/** The group-code pairs of a DXF text: [[code, value], …]. */
function pairs(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i].trim()), lines[i + 1].trim()]);
  return out;
}

/** A polyline with bulges → points (arcs flattened). */
function bulged(vs, closed, step) {
  const out = [];
  const n = vs.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = vs[i], b = vs[(i + 1) % n];
    out.push([a.x, a.y]);
    if (!a.bulge) continue;
    const th = 4 * Math.atan(a.bulge), d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d < 1e-12) continue;
    const r = d / (2 * Math.sin(th / 2));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const h = r * Math.cos(th / 2);
    const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
    const cx = mx - uy * h, cy = my + ux * h;
    const a0 = Math.atan2(a.y - cy, a.x - cx);
    const k = Math.max(2, Math.min(200, Math.ceil((Math.abs(th * r)) / step)));
    for (let j = 1; j < k; j++) { const t = a0 + (th * j) / k; out.push([cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t)]); }
  }
  if (!closed) out.push([vs[n - 1].x, vs[n - 1].y]);
  return out;
}

/** The closed loops of a DXF text in mm: { loops, notes }. */
export function dxfLoops(text, tol = 0.05) {
  const P = pairs(text);
  const notes = [];
  const UNITS = { 0: 1, 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
  let unit = 1;
  const iu = P.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  if (iu >= 0 && P[iu + 1] && P[iu + 1][0] === 70) unit = UNITS[Number(P[iu + 1][1])] ?? 1;
  const step = Math.max(Math.sqrt(8 * tol), 0.01) / unit;
  const loops = [], pieces = [];
  const skipped = new Set();
  // the entities: from SECTION ENTITIES to ENDSEC (blocks are left out)
  let s = P.findIndex(([c, v], i) => c === 2 && v === 'ENTITIES' && P[i - 1] && P[i - 1][1] === 'SECTION');
  if (s < 0) throw new Error('not a DXF file with entities (no ENTITIES section)');
  const ents = [];
  for (let i = s + 1; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 0 && v === 'ENDSEC') break;
    if (c === 0) ents.push({ type: v, codes: [] });
    else if (ents.length) ents[ents.length - 1].codes.push([c, v]);
  }
  const get = (e, c, d = 0) => { const x = e.codes.find((p) => p[0] === c); return x ? Number(x[1]) : d; };
  for (let k = 0; k < ents.length; k++) {
    const e = ents[k];
    if (e.type === 'LWPOLYLINE') {
      const vs = [];
      for (const [c, v] of e.codes) {
        if (c === 10) vs.push({ x: Number(v), y: 0, bulge: 0 });
        else if (c === 20 && vs.length) vs[vs.length - 1].y = Number(v);
        else if (c === 42 && vs.length) vs[vs.length - 1].bulge = Number(v);
      }
      const closed = (get(e, 70) & 1) === 1;
      if (vs.length >= 2) (closed ? loops : pieces).push(bulged(vs, closed, step));
    } else if (e.type === 'POLYLINE') {
      const closed = (get(e, 70) & 1) === 1;
      const vs = [];
      while (k + 1 < ents.length && ents[k + 1].type === 'VERTEX') { k++; vs.push({ x: get(ents[k], 10), y: get(ents[k], 20), bulge: get(ents[k], 42) }); }
      if (vs.length >= 2) (closed ? loops : pieces).push(bulged(vs, closed, step));
    } else if (e.type === 'LINE') pieces.push([[get(e, 10), get(e, 20)], [get(e, 11), get(e, 21)]]);
    else if (e.type === 'ARC') {
      const cx = get(e, 10), cy = get(e, 20), r = get(e, 40);
      let a0 = (get(e, 50) * Math.PI) / 180, a1 = (get(e, 51) * Math.PI) / 180;
      if (a1 <= a0) a1 += 2 * Math.PI;
      const n = Math.max(2, Math.min(256, Math.ceil(((a1 - a0) * r) / step)));
      pieces.push(Array.from({ length: n + 1 }, (_, j) => [cx + r * Math.cos(a0 + ((a1 - a0) * j) / n), cy + r * Math.sin(a0 + ((a1 - a0) * j) / n)]));
    } else if (e.type === 'CIRCLE') loops.push(ellipse(get(e, 10), get(e, 20), get(e, 40), get(e, 40), step));
    else if (e.type === 'ELLIPSE') {
      const cx = get(e, 10), cy = get(e, 20), mx = get(e, 11), my = get(e, 21), ratio = get(e, 40, 1);
      let t0 = get(e, 41, 0), t1 = get(e, 42, 2 * Math.PI);
      if (t1 <= t0) t1 += 2 * Math.PI;
      const R = Math.hypot(mx, my), ang = Math.atan2(my, mx);
      const n = Math.max(16, Math.min(256, Math.ceil(((t1 - t0) * R) / step)));
      const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9;
      const pts = Array.from({ length: full ? n : n + 1 }, (_, j) => {
        const t = t0 + ((t1 - t0) * j) / n, u = R * Math.cos(t), v = R * ratio * Math.sin(t);
        return [cx + u * Math.cos(ang) - v * Math.sin(ang), cy + u * Math.sin(ang) + v * Math.cos(ang)];
      });
      (full ? loops : pieces).push(pts);
    } else if (!['VERTEX', 'SEQEND', 'POINT'].includes(e.type)) skipped.add(e.type);
  }
  // the pieces (lines, arcs, open polylines) chained into loops by their ends
  const eps = 1e-6 * (1 + Math.max(0, ...pieces.flat().map((p) => Math.abs(p[0]) + Math.abs(p[1]))));
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;
  const left = pieces.map((p) => [...p]);
  let open = 0;
  while (left.length) {
    let chain = left.shift();
    for (let grew = true; grew && !same(chain[0], chain[chain.length - 1]);) {
      grew = false;
      for (let j = 0; j < left.length; j++) {
        const q = left[j], end = chain[chain.length - 1];
        if (same(end, q[0])) chain = [...chain, ...q.slice(1)];
        else if (same(end, q[q.length - 1])) chain = [...chain, ...[...q].reverse().slice(1)];
        else continue;
        left.splice(j, 1); grew = true; break;
      }
    }
    if (chain.length > 2 && same(chain[0], chain[chain.length - 1])) loops.push(chain.slice(0, -1));
    else open++;
  }
  if (open) notes.push(`${open} open chain${open > 1 ? 's' : ''} of lines / arcs left out (an outline must be closed)`);
  if (skipped.size) notes.push(`left out: ${[...skipped].join(', ')}`);
  const L = loops.map((l) => clean(l.map(([x, y]) => [x * unit, y * unit]), 1e-6)).filter((l) => l.length >= 3);
  // OpenSCAD fills a DXF's closed paths even-odd (a path inside another is a hole)
  return { loops: L, elems: [{ loops: L, rule: 'EvenOdd' }], notes };
}

/** SVG or DXF by its content. */
export function vectorLoops(text, tol = 0.05, opt = {}) {
  if (/<svg[\s>]/i.test(text)) return svgLoops(text, tol, opt);
  if (/^\s*0\s*\r?\n\s*SECTION/m.test(text)) return dxfLoops(text, tol);
  throw new Error('neither an SVG nor a DXF file');
}
