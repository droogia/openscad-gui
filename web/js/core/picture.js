// Reference pictures of the profile editor (v003.0-dev4): resolution in PNG / JPEG files,
// writing a PNG's resolution, the split of a picture into object and background, and its
// mirror axis. Pixels: x to the right, y down. No DOM.

// ---------------------------------------------------------------- resolution (dpi)

const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

/**
 * The resolution written in a PNG (pHYs) or a JPEG (JFIF density, else EXIF X/YResolution):
 * { dpiX, dpiY, source } or null when the file has none (or only an aspect ratio).
 */
export function readDpi(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return pngDpi(b);
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) return jpegDpi(b);
  return null;
}

function pngDpi(b) {
  for (let i = 8; i + 8 <= b.length;) {
    const len = u32(b, i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    if (type === 'pHYs' && len >= 9) {
      const x = u32(b, i + 8), y = u32(b, i + 12), unit = b[i + 16];
      if (unit !== 1 || !x || !y) return null; // 0: aspect ratio only
      return { dpiX: x * 0.0254, dpiY: y * 0.0254, source: 'PNG' };
    }
    if (type === 'IDAT' || type === 'IEND') return null;
    i += 12 + len;
  }
  return null;
}

function jpegDpi(b) {
  let exif = null;
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return exif;
    const m = b[i + 1];
    if (m === 0xd9 || m === 0xda) break; // end, or start of the image data
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.subarray(i + 4, i + 2 + len);
    if (m === 0xe0 && seg.length >= 12 && String.fromCharCode(...seg.subarray(0, 4)) === 'JFIF') {
      const unit = seg[7], x = (seg[8] << 8) | seg[9], y = (seg[10] << 8) | seg[11];
      if ((unit === 1 || unit === 2) && x && y) {
        const k = unit === 1 ? 1 : 2.54;
        return { dpiX: x * k, dpiY: y * k, source: 'JPEG' };
      }
    }
    if (m === 0xe1 && seg.length > 14 && String.fromCharCode(...seg.subarray(0, 4)) === 'Exif') exif = exifDpi(seg.subarray(6));
    i += 2 + len;
  }
  return exif;
}

function exifDpi(t) {
  if (t.length < 8) return null;
  const le = t[0] === 0x49;
  const r16 = (i) => (le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1]);
  const r32 = (i) => (le ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) >>> 0 : u32(t, i));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return null;
  const n = r16(ifd);
  let x = 0, y = 0, unit = 2;
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    const tag = r16(e);
    const rational = () => { const o = r32(e + 8); return o + 8 <= t.length && r32(o + 4) ? r32(o) / r32(o + 4) : 0; };
    if (tag === 0x011a) x = rational();
    else if (tag === 0x011b) y = rational();
    else if (tag === 0x0128) unit = r16(e + 8);
  }
  if (!x || !y || (unit !== 2 && unit !== 3)) return null;
  const k = unit === 2 ? 1 : 2.54;
  // 72 dpi is what cameras and editors write when they know nothing
  if (Math.abs(x - 72) < 1e-9 && Math.abs(y - 72) < 1e-9 && unit === 2) return null;
  return { dpiX: x * k, dpiY: y * k, source: 'EXIF' };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** A PNG with its resolution set to `dpi` (a pHYs chunk after IHDR; an old one is replaced). */
export function setPngDpi(bytes, dpi) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1; // per metre
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const parts = [b.subarray(0, 8)];
  for (let i = 8; i + 8 <= b.length;) {
    const len = u32(b, i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const whole = b.subarray(i, i + 12 + len);
    if (type !== 'pHYs') parts.push(whole);
    if (type === 'IHDR') parts.push(chunk);
    i += 12 + len;
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- object and background

/** Grey levels (0..255) of RGBA pixels; transparent pixels count as white. */
export function grey(rgba) {
  const n = rgba.length >> 2, g = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = rgba[4 * i + 3] / 255;
    const v = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
    g[i] = Math.round(v * a + 255 * (1 - a));
  }
  return g;
}

/** Otsu's threshold of grey levels: { threshold, contrast (0..1: how far apart the two classes are) }. */
export function otsu(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const total = g.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wB = 0, sumB = 0, best = -1, thr = 128, m0 = 0, m1 = 0;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += v * hist[v];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = v; m0 = mB; m1 = mF; }
  }
  return { threshold: thr, contrast: Math.abs(m1 - m0) / 255 };
}

/**
 * Object pixels (1) and background (0). The object is the class less present along the
 * border (a picture is framed by its background), unless `invert` flips it.
 */
export function objectMask(g, w, h, threshold, invert = false) {
  const dark = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) dark[i] = g[i] <= threshold ? 1 : 0;
  let border = 0, n = 0;
  for (let x = 0; x < w; x++) { border += dark[x] + dark[(h - 1) * w + x]; n += 2; }
  for (let y = 0; y < h; y++) { border += dark[y * w] + dark[y * w + w - 1]; n += 2; }
  const objectIsDark = border / n < 0.5;
  const m = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) m[i] = (dark[i] === 1) === (objectIsDark !== invert) ? 1 : 0;
  return m;
}

/** The bounding box of the object pixels: { x0, y0, x1, y1 } (inclusive) or null. */
export function maskBox(m, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// ---------------------------------------------------------------- the mirror axis

/** How well the object matches its mirror image about the line through c with direction d (0..1). */
function mirrorScore(m, w, h, c, d) {
  let inside = 0, match = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000)));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (!m[y * w + x]) continue;
      inside++;
      // reflect (x, y) about the line
      const px = x - c[0], py = y - c[1];
      const t = px * d[0] + py * d[1];
      const rx = Math.round(c[0] + 2 * t * d[0] - px), ry = Math.round(c[1] + 2 * t * d[1] - py);
      if (rx >= 0 && ry >= 0 && rx < w && ry < h && m[ry * w + rx]) match++;
    }
  }
  return inside ? match / inside : 0;
}

/**
 * The mirror axis of the object: { c: [x, y] (a point of it, the centroid), angle (degrees,
 * 0..180: 0 vertical, 90 horizontal, positive when the top of the axis leans left: its
 * direction in pixels is [sin a, cos a]), score (0..1) }, or null.
 * `prefer` ('vertical' | 'horizontal') settles near ties (a shape symmetric both ways).
 */
export function findAxis(m, w, h, prefer = 'vertical') {
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { n++; sx += x; sy += y; }
  if (n < 20) return null;
  const c = [sx / n, sy / n];
  let mxx = 0, myy = 0, mxy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { const dx = x - c[0], dy = y - c[1]; mxx += dx * dx; myy += dy * dy; mxy += dx * dy; }
  // the main direction, and the one across it, are the candidates
  const theta = 0.5 * Math.atan2(2 * mxy, mxx - myy); // of the long side, from the x axis
  const dirOf = (a) => [Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180)]; // angle from vertical
  const fromVertical = (rad) => { let a = 90 - (rad * 180) / Math.PI; a = ((a % 180) + 180) % 180; return a; };
  const cands = [fromVertical(theta), fromVertical(theta + Math.PI / 2)];
  const refine = (a0) => {
    let best = { angle: a0, score: mirrorScore(m, w, h, c, dirOf(a0)) };
    for (const [span, step] of [[8, 1], [1, 0.1], [0.1, 0.02]]) {
      const base = best.angle;
      for (let a = base - span; a <= base + span + 1e-9; a += step) {
        const s = mirrorScore(m, w, h, c, dirOf(a));
        if (s > best.score) best = { angle: a, score: s };
      }
    }
    best.angle = ((best.angle % 180) + 180) % 180;
    return best;
  };
  const r = cands.map(refine);
  const closeness = (a) => { const t = prefer === 'horizontal' ? 90 : 0; const d = Math.abs(a - t) % 180; return Math.min(d, 180 - d); };
  r.sort((p, q) => (Math.abs(p.score - q.score) < 0.02 ? closeness(p.angle) - closeness(q.angle) : q.score - p.score));
  return { c, angle: r[0].angle, score: r[0].score };
}

/**
 * The turn (degrees, clockwise on the screen) that brings an axis at `angle` (as findAxis
 * gives it) to vertical or horizontal, the smallest way.
 */
export function straightenTurn(angle, to = 'vertical') {
  const target = to === 'horizontal' ? 90 : 0;
  let d = angle - target;
  d = ((d % 180) + 180) % 180;
  if (d > 90) d -= 180;
  return d;
}

// ---------------------------------------------------------------- the outline of the object (dev5)

/**
 * The outlines of the object pixels: closed loops [[x, y], …] through the middles of the
 * pixel edges between object and background (0..w, 0..h; a pixel's corner square cut at
 * 45°, as marching squares would). Outer outlines and holes alike.
 */
export function contours(m, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? m[y * w + x] : 0);
  // edges between an object pixel and a background one, oriented with the object on the left
  // (y down): keyed by their start corner
  const next = new Map();
  const key = (x, y) => y * (w + 1) + x;
  const add = (x0, y0, x1, y1) => {
    const k = key(x0, y0);
    const l = next.get(k);
    if (l) l.push(key(x1, y1)); else next.set(k, [key(x1, y1)]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      if (!at(x, y - 1)) add(x + 1, y, x, y);         // top edge, right to left
      if (!at(x, y + 1)) add(x, y + 1, x + 1, y + 1); // bottom, left to right
      if (!at(x - 1, y)) add(x, y, x, y + 1);         // left, downwards
      if (!at(x + 1, y)) add(x + 1, y + 1, x + 1, y); // right, upwards
    }
  }
  const loops = [];
  const xy = (k) => [k % (w + 1), Math.floor(k / (w + 1))];
  for (const [start] of next) {
    while (next.get(start) && next.get(start).length) {
      const loop = [];
      let k = start, prev = null;
      for (let guard = 0; guard < 4 * (w + 1) * (h + 1); guard++) {
        const outs = next.get(k);
        if (!outs || !outs.length) break;
        // at a corner shared by two diagonal pixels, turn the same way every time
        let i = 0;
        if (outs.length > 1 && prev != null) {
          const [px, py] = xy(prev), [cx, cy] = xy(k);
          const din = [cx - px, cy - py];
          i = outs.findIndex((o) => { const [ox, oy] = xy(o); const d = [ox - cx, oy - cy]; return din[0] * d[1] - din[1] * d[0] < 0; }); // the sharp turn (towards the object): diagonal pixels stay apart
          if (i < 0) i = 0;
        }
        const n = outs.splice(i, 1)[0];
        loop.push(xy(k));
        prev = k;
        k = n;
        if (k === start) break;
      }
      // the middles of the pixel edges: 45° steps instead of a staircase
      if (loop.length >= 4) loops.push(straighten(loop.map((p, i) => { const q = loop[(i + 1) % loop.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; })));
    }
  }
  return loops;
}

/** Drop the corners in the middle of straight runs. */
function straighten(loop) {
  const out = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[(i - 1 + n) % n], b = loop[i], c = loop[(i + 1) % n];
    if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9) out.push(b);
  }
  return out;
}

/** The outline of the largest object: the loop with the largest area (its holes are ignored). */
export function outerOutline(m, w, h) {
  let best = null, ba = 0;
  for (const l of contours(m, w, h)) {
    let a = 0;
    for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; }
    if (Math.abs(a) > ba) { ba = Math.abs(a); best = l; }
  }
  return best;
}

/**
 * The outer outline of the object and its holes (v004.0): { outer, holes: [loop, …] }, or
 * null. Holes are the loops that go the other way round inside the outer one, at least
 * minArea pixels; what lies inside a hole (an island) is left out.
 */
export function outlineWithHoles(m, w, h, minArea = 16) {
  const loops = contours(m, w, h).map((l) => {
    let a = 0;
    for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return { l, a: a / 2 };
  });
  if (!loops.length) return null;
  const outer = loops.reduce((b, x) => (Math.abs(x.a) > Math.abs(b.a) ? x : b));
  const inside = (p, pts) => {
    let k = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) k = !k;
    }
    return k;
  };
  const holes = loops.filter((x) => x !== outer && Math.sign(x.a) !== Math.sign(outer.a) && Math.abs(x.a) >= minArea && inside(x.l[0], outer.l)).map((x) => x.l);
  return { outer: outer.l, holes };
}

// ---------------------------------------------------------------- perspective (v003.0)

/**
 * The homography that takes the 4 points `src` to the 4 points `dst` ([[x, y], …], in
 * order): a 3 × 3 matrix as 9 numbers (row by row, the last one 1), or null when the
 * points are degenerate (three on a line).
 */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}

/** A point through a homography. */
export function applyH(H, [x, y]) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** 4 points in the order top-left, top-right, bottom-right, bottom-left (pixels, y down). */
export function quadOrder(pts) {
  const c = [pts.reduce((s, p) => s + p[0], 0) / 4, pts.reduce((s, p) => s + p[1], 0) / 4];
  const round = [...pts].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  let k = 0;
  round.forEach((p, i) => { if (p[0] + p[1] < round[k][0] + round[k][1]) k = i; });
  return [0, 1, 2, 3].map((i) => round[(k + i) % 4]);
}
