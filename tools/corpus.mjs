// Corpus check: for each .scad file, read it as the GUI does, generate the GUI's code,
// render both with OpenSCAD and compare volume and bounds (2D: the SVGs; no geometry:
// the echo output). One line per file: SAME, DIFFERENT, or why it could not compare.
//
//   node tools/corpus.mjs file.scad …        (RT=ms: render timeout, default 120000;
//                                            SECTIONS=1: parameters gathered with dividers)
//
// Needs `openscad` on the PATH. Outputs go to $CORPUS_OUT (default <tmp>/corpus).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { importScad } from '../web/js/core/scadimport.js';
import { generate } from '../web/js/core/codegen.js';
import { parseSTL } from '../web/js/core/geometry.js';
const files = process.argv.slice(2).map((f) => path.resolve(f));
const out = process.env.CORPUS_OUT || path.join(os.tmpdir(), 'corpus');
fs.mkdirSync(out, { recursive: true });
const stats = (stl) => {
  const m = parseSTL(fs.readFileSync(stl));
  const P = m.positions, I = m.indices;
  let vol = 0; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]); }
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i], I[i + 1], I[i + 2]].map((k) => [P[3 * k], P[3 * k + 1], P[3 * k + 2]]);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { vol, lo, hi };
};
const render = (scad, stl, cwd) => {
  try { execFileSync('openscad', ['-o', stl, scad], { cwd, timeout: +(process.env.RT || 120000), stdio: 'pipe' }); return true; }
  catch (e) { return String(e.stderr || e.message).split('\n').filter((l) => /ERROR|WARNING/.test(l)).slice(0, 2).join(' | ') || 'failed'; }
};
for (const f of files) {
  const name = path.basename(f, '.scad');
  let r;
  try { r = importScad(fs.readFileSync(f, 'utf8')); } catch (e) { console.log(`${name}: IMPORT ERROR ${e.message}`); continue; }
  const gen = generate(r.project, { sections: !!process.env.SECTIONS }).text;
  const genPath = path.join(path.dirname(f), `__gen_${name}.scad`);
  let writable = true;
  try { fs.writeFileSync(genPath, gen); } catch { writable = false; }
  const gp = writable ? genPath : path.join(out, `${name}.gen.scad`);
  if (!writable) fs.writeFileSync(gp, gen);
  fs.copyFileSync(gp, path.join(out, `${name}.gen.scad`));
  const a = render(f, path.join(out, `${name}.a.stl`), path.dirname(f));
  const b = render(gp, path.join(out, `${name}.b.stl`), path.dirname(f));
  if (writable) fs.unlinkSync(genPath);
  const rep = `objects ${r.report.objects}, code ${r.report.code}, params ${r.report.params}, defs ${r.report.defs}, modules ${r.report.modules}, shapes ${r.report.shapes}`;
  // echo output must match too
  const echo = (scad) => { try { execFileSync('openscad', ['-o', path.join(out, 'e.echo'), scad], { cwd: path.dirname(f), timeout: 120000, stdio: 'pipe' }); } catch { /* geometry errors */ }
    try { return fs.readFileSync(path.join(out, 'e.echo'), 'utf8').split('\n').filter((l) => !/WARNING|Current top level/.test(l)).join('\n'); } catch { return ''; } };
  if (a !== true || b !== true) {
    // 2D results: compare the SVG exports
    const svg = (scad, o) => { try { execFileSync('openscad', ['-o', o, scad], { cwd: path.dirname(f), timeout: 120000, stdio: 'pipe' }); return fs.readFileSync(o, 'utf8'); } catch { return null; } };
    if (writable) fs.writeFileSync(genPath, gen);
    const sa = svg(f, path.join(out, `${name}.a.svg`)), sb = svg(gp, path.join(out, `${name}.b.svg`));
    const ea = echo(f), eb = echo(gp);
    if (writable) fs.unlinkSync(genPath);
    if (sa != null && sb != null) console.log(`${name}: 2D ${sa === sb ? 'SAME' : 'DIFFERENT'}${ea === eb ? '' : ' ECHO DIFFERS'} (${rep})`);
    else if (sa == null && sb == null) console.log(`${name}: no geometry, echo ${ea === eb ? 'SAME' : 'DIFFERENT'} (${rep})`);
    else console.log(`${name}: render original=${a} generated=${b} (${rep})`);
    continue;
  }
  const sa = stats(path.join(out, `${name}.a.stl`)), sb = stats(path.join(out, `${name}.b.stl`));
  const same = Math.abs(sa.vol - sb.vol) <= 1e-6 * Math.max(1, Math.abs(sa.vol)) + 1e-3 && sa.lo.every((v, k) => Math.abs(v - sb.lo[k]) < 1e-3) && sa.hi.every((v, k) => Math.abs(v - sb.hi[k]) < 1e-3);
  console.log(`${name}: ${same ? 'SAME' : `DIFFERENT vol ${sa.vol.toFixed(3)} vs ${sb.vol.toFixed(3)}`} (${rep})`);
}
