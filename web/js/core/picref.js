// The reference picture of a profile in the .scad (v003.0): one comment line above the
// profile, so that the picture, its placement and its steps travel with the file:
//   // @gui picture {"file":"scans/knob.png","x":-12.3,"y":-4,"mm":0.0847,…}
// Only pictures that come from a file are written (a pasted one kept in the .scadgui.json is
// not). The picture file itself is never changed. No DOM.

const FIELDS = ['file', 'abs', 'name', 'x', 'y', 'mm', 'w', 'h', 'opacity', 'ops', 'dpi', 'axis'];
const r6 = (v) => (typeof v === 'number' ? +v.toFixed(6) : v);
const round = (v) => (Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'H' ? x : round(x)])) : r6(v));

/** The comment line (without '// ') of a picture record, or null when it has no file. */
export function pictureLine(ref) {
  if (!ref || !ref.src || !ref.src.file) return null;
  const flat = { ...ref, file: ref.src.file, abs: ref.src.abs };
  const o = {};
  for (const k of FIELDS) if (flat[k] != null && !(k === 'ops' && !flat[k].length) && !(k === 'abs' && flat.abs === flat.file)) o[k] = round(flat[k]);
  return `@gui picture ${JSON.stringify(o)}`;
}

/** The picture record from a profile's comment lines, or null. */
export function readPictureLine(lines) {
  for (const l of lines) {
    const m = /^@gui\s+picture\s+(\{.*\})\s*$/.exec(l.trim());
    if (!m) continue;
    let o;
    try { o = JSON.parse(m[1]); } catch { return null; }
    if (typeof o.file !== 'string' || !['x', 'y', 'mm'].every((k) => Number.isFinite(o[k]))) return null;
    const ref = { src: { file: o.file, ...(o.abs ? { abs: o.abs } : {}) }, ops: Array.isArray(o.ops) ? o.ops : [] };
    for (const k of FIELDS) if (!['file', 'abs', 'ops'].includes(k) && o[k] != null) ref[k] = o[k];
    if (ref.opacity == null) ref.opacity = 0.5;
    return ref;
  }
  return null;
}
