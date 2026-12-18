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
