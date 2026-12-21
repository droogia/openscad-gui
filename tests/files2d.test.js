// v004.0: an SVG / DXF drawing extruded (linked file) and a height map (surface()).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { vectorLoops } from '../web/js/core/vector-import.js';
import { pngGrey, shrinkGrey } from '../web/js/core/png.js';
import { inflateSync } from 'node:zlib';

let wasm = null;
async function manifold() {
  if (wasm) return wasm;
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  wasm = await Module();
  wasm.setup();
  return wasm;
}
function volume(m) {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}
let exe = null;
try { execFileSync('openscad', ['--version'], { stdio: 'pipe' }); exe = 'openscad'; } catch { /* none */ }
function openscadVolume(dir, text) {
  const f = join(dir, 'a.scad');
  writeFileSync(f, text);
  execFileSync(exe, ['-o', `${f}.stl`, '--export-format', 'asciistl', f], { stdio: 'pipe', cwd: dir });
  const P = [];
  for (const m of readFileSync(`${f}.stl`, 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) P.push(+m[1], +m[2], +m[3]);
  return volume({ positions: P, indices: P.map((_, i) => i).slice(0, P.length / 3) });
}

/** An 8-bit PNG from rows of 0..255 (ct 0: grey, 2: RGB, 6: RGBA), every row filtered `filter`. */
function png(rows, ct = 0, filter = 0) {
  const ch = { 0: 1, 2: 3, 6: 4 }[ct];
  const h = rows.length, w = rows[0].length / ch;
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const t = Buffer.from(type), len = Buffer.alloc(4), c = Buffer.alloc(4);
    len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ct;
  // filter 1 (sub): each byte minus the one a pixel to the left
  const raw = Buffer.concat(rows.map((r) => Buffer.from([filter, ...r.map((v, i) => (filter === 1 && i >= ch ? (v - r[i - ch]) & 255 : v))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="40mm" viewBox="0 0 40 40"><rect x="0" y="0" width="30" height="30"/><circle cx="15" cy="15" r="5" fill="white"/><path fill-rule="evenodd" d="M 32 0 h 8 v 8 h -8 z M 34 2 h 4 v 4 h -4 z"/></svg>';

test('drawing: read and written back; the viewport fills and unites the shapes as OpenSCAD', async () => {
  const src = 'gap = 0.5;\nlinear_extrude(height = 3, twist = 10)\n    offset(r = gap)\n        import("c.svg");\n';
  const { project, report } = importScad(src);
  const n = project.root[0];
  assert.equal(n.type, 'drawing');
  assert.equal(n.file, 'c.svg');
  assert.equal(report.opaque || 0, 0);
  assert.ok(generate(project).text.includes(src.trim().split('\n').slice(1).join('\n')));
  const w = await manifold();
  const fileData = () => ({ elems: vectorLoops(SVG, 0.01, { page: true }).elems });
  const plain = importScad('linear_extrude(height = 2) import("c.svg");\n').project;
  const mine = volume(M.evaluateScene(plain, { wasm: w, fileData }).nodes.get(plain.root[0].id).mesh);
  assert.ok(Math.abs(mine - 2 * 948) < 0.5, `${mine}: the white circle is a shape too, the even-odd path has a hole`);
  if (!exe) return;
  const dir = mkdtempSync(join(tmpdir(), 'osg-'));
  writeFileSync(join(dir, 'c.svg'), SVG);
  const text = `$fn = 48;\n${generate(project).text}`;
  const theirs = openscadVolume(dir, text);
  project.fn = num(48);
  const m2 = volume(M.evaluateScene(project, { wasm: w, fileData }).nodes.get(n.id).mesh);
  assert.ok(Math.abs(m2 - theirs) < 1e-3 * theirs, `${m2} vs ${theirs}`);
});

test('height map: OpenSCAD\'s surface() (heights, cell centres, base, invert, center), scaled to a size', async () => {
  const rows = [[0, 128, 255, 40], [255, 0, 64, 90], [10, 200, 30, 180]];
  const grey = Float32Array.from(rows.flat().map((v) => v / 255));
  const fileData = () => ({ w: 4, h: 3, grey });
  const src = 'scale([30 / 3, 20 / 2, 4 / 100])\n    surface(file = "hm.png", center = true, invert = true);\n';
  const { project, report } = importScad(src);
  const n = project.root[0];
  assert.equal(n.type, 'surface');
  assert.deepEqual([n.px, n.center, n.invert], [[4, 3], true, true]);
  assert.equal(report.opaque || 0, 0);
  assert.ok(generate(project).text.includes(src.trim()));
  const b = (q) => { const s = M.evaluateScene(q, { fileData }); return M.worldBounds(s, q.root[0]); };
  const bb = b(project);
  assert.deepEqual([bb.min[0], bb.max[0], bb.min[1], bb.max[1]].map((v) => +v.toFixed(6)), [-15, 15, -10, 10]);
  if (!exe) return;
  const dir = mkdtempSync(join(tmpdir(), 'osg-'));
  writeFileSync(join(dir, 'hm.png'), png(rows));
  for (const s of [src, 'surface(file = "hm.png");\n', 'surface(file = "hm.png", invert = true);\n']) {
    const q = importScad(s).project;
    const mine = volume(M.evaluateScene(q, { fileData }).nodes.get(q.root[0].id).mesh);
    const theirs = openscadVolume(dir, s);
    assert.ok(Math.abs(mine - theirs) < 1e-3 * Math.abs(theirs), `${s}: ${mine} vs ${theirs}`);
  }
});

test('SVG page placement: OpenSCAD 2021 units (plain number = pt, no viewBox = 1 mm per unit)', () => {
  // a 48 × 24 rectangle at the top-left corner; bounds measured with OpenSCAD 2021.01
  const cases = [
    ['width="96" height="48"', [0, 48, -7.067, 16.933]],
    ['width="96px" height="48px"', [0, 48, -11.3, 12.7]],
    ['width="96" height="48" viewBox="0 0 96 48"', [0, 16.933, 8.467, 16.933]],
    ['width="96px" height="48px" viewBox="0 0 96 48"', [0, 12.7, 6.35, 12.7]],
    ['width="1in" height="0.5in"', [0, 48, -11.3, 12.7]],
    ['width="1in" height="0.5in" viewBox="0 0 96 48"', [0, 12.7, 6.35, 12.7]],
    ['viewBox="0 0 96 48"', [0, 16.933, 8.467, 16.933]],
    ['', [0, 48, -24, 0]],
  ];
  for (const [hdr, want] of cases) {
    const L = vectorLoops(`<svg xmlns="http://www.w3.org/2000/svg" ${hdr}><rect x="0" y="0" width="48" height="24"/></svg>`, 0.01, { page: true }).loops.flat();
    const xs = L.map((p) => p[0]), ys = L.map((p) => p[1]);
    assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => +v.toFixed(3)), want, hdr);
  }
});

test('PNG: grey levels as OpenSCAD reads them (luminance, transparency ignored); large pictures shrunk', async () => {
  const inflate = async (d) => inflateSync(d);
  const g = await pngGrey(png([[255, 0, 0, 255, 0, 255, 0, 255], [0, 0, 255, 255, 255, 255, 255, 0]], 6, 1), inflate);
  // measured with OpenSCAD 2021: red 21.26, green 71.52, blue 7.22, white (transparent) 100
  assert.deepEqual([g.w, g.h, ...[...g.grey].map((v) => +(v * 100).toFixed(2))], [2, 2, 21.26, 71.52, 7.22, 100]);
  const big = { w: 1001, h: 501, grey: new Float32Array(1001 * 501).map((_, i) => (i % 1001) / 1000) };
  const s = shrinkGrey(big, 400);
  assert.deepEqual([s.w, s.h, s.full, s.approx], [400, 201, [1001, 501], true]);
  assert.equal(s.grey[399], 1); // the corners stay the picture's corners
});
