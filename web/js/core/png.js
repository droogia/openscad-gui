// PNG pictures → grey levels, as OpenSCAD's surface() reads them (v004.0).
//
// OpenSCAD 2021 (measured): grey = 0.2126 R + 0.7152 G + 0.0722 B, transparency ignored.
// A canvas would lose the colour of transparent pixels, so the file is decoded here.
// inflate: async (Uint8Array) → Uint8Array (zlib data; the browser's DecompressionStream,
// node's zlib in the tests).

/** Grey levels 0..1 of a PNG file, row by row from the top: { w, h, grey: Float32Array }. */
export async function pngGrey(bytes, inflate) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 8 || sig.some((v, i) => b[i] !== v)) throw new Error('not a PNG file');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let w = 0, h = 0, depth = 0, ct = 0, interlace = 0, palette = null;
  const idat = [];
  for (let o = 8; o + 8 <= b.length;) {
    const len = dv.getUint32(o), type = String.fromCharCode(...b.subarray(o + 4, o + 8));
    const data = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = dv.getUint32(o + 8); h = dv.getUint32(o + 12); depth = data[8]; ct = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (!w || !h) throw new Error('the PNG file has no size');
  if (interlace) throw new Error('interlaced PNG: save the picture without interlacing');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!ch) throw new Error(`unknown PNG colour type ${ct}`);
  const all = new Uint8Array(idat.reduce((s, d) => s + d.length, 0));
  let at = 0;
  for (const d of idat) { all.set(d, at); at += d.length; }
  const raw = await inflate(all);
  const bpp = Math.max(1, (ch * depth) >> 3); // bytes per pixel, for the filters
  const stride = Math.ceil((w * ch * depth) / 8);
  if (raw.length < h * (stride + 1)) throw new Error('the PNG file is cut short');
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  const grey = new Float32Array(w * h);
  const max = (1 << depth) - 1;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v & 255;
    }
    // sample s of channel k of pixel x, 0..1
    const sample = (x, k) => {
      const n = x * ch + k;
      if (depth === 16) return ((cur[2 * n] << 8) | cur[2 * n + 1]) / 65535;
      if (depth === 8) return cur[n] / 255;
      const bit = n * depth;
      return ((cur[bit >> 3] >> (8 - depth - (bit & 7))) & max) / max;
    };
    for (let x = 0; x < w; x++) {
      let g;
      if (ct === 0 || ct === 4) g = sample(x, 0);
      else if (ct === 3) {
        const n = depth === 8 ? cur[x] : Math.round(sample(x, 0) * max);
        if (!palette || 3 * n + 2 >= palette.length) throw new Error('the PNG palette is missing a colour');
        g = (0.2126 * palette[3 * n] + 0.7152 * palette[3 * n + 1] + 0.0722 * palette[3 * n + 2]) / 255;
      } else g = 0.2126 * sample(x, 0) + 0.7152 * sample(x, 1) + 0.0722 * sample(x, 2);
      grey[y * w + x] = g;
    }
    prev.set(cur);
  }
  return { w, h, grey };
}

/**
 * A smaller copy of a large height map for the viewport (OpenSCAD still uses every pixel):
 * { w, h, grey, full: [w, h], approx } with at most `most` points along a side.
 */
export function shrinkGrey({ w, h, grey }, most = 400) {
  const k = Math.max(w, h) > most ? (Math.max(w, h) - 1) / (most - 1) : 1;
  if (k === 1) return { w, h, grey, full: [w, h], approx: false };
  const W = Math.max(2, Math.round((w - 1) / k) + 1), H = Math.max(2, Math.round((h - 1) / k) + 1);
  const out = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      // nearest pixel at the same place on the full picture (corners stay corners)
      const x = Math.round((i * (w - 1)) / (W - 1)), y = Math.round((j * (h - 1)) / (H - 1));
      out[j * W + i] = grey[y * w + x];
    }
  }
  return { w: W, h: H, grey: out, full: [w, h], approx: true };
}
