// v004.0: prisms with twist, top scale and slices; offset() on prisms and revolved profiles.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse, num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

let wasm = null;
async function manifold() {
  if (wasm) return wasm;
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  wasm = await Module();
  wasm.setup();
  return wasm;
}

/** Volume of a closed mesh { positions, indices } (divergence theorem). */
function volume(m) {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}
const meshOf = (scene, n) => scene.nodes.get(n.id).mesh;

function findOpenSCAD() {
  for (const exe of [process.env.OPENSCAD, 'openscad'].filter(Boolean)) {
    try { execFileSync(exe, ['--version'], { stdio: 'pipe' }); return exe; } catch { /* next */ }
  }
  return null;
}
const exe = findOpenSCAD();

/** OpenSCAD's mesh of a file: { positions, indices } (one vertex per corner of each triangle). */
function openscadMesh(text) {
  const dir = mkdtempSync(join(tmpdir(), 'osg-'));
  const f = join(dir, 'a.scad');
  writeFileSync(f, text);
  execFileSync(exe, ['-o', `${f}.stl`, '--export-format', 'asciistl', f], { stdio: 'pipe' });
  const positions = [];
  for (const m of readFileSync(`${f}.stl`, 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) positions.push(+m[1], +m[2], +m[3]);
  return { positions, indices: positions.map((_, i) => i).filter((i) => i < positions.length / 3) };
}

const SRC = `gap = 0.2;
turn = 90;
linear_extrude(height = 20, center = true, twist = turn, scale = [0.5, 0.8], slices = 6)
    offset(r = gap)
        polygon([[0, 0], [10, 0], [10, 10], [0, 10]]);
linear_extrude(height = 5, scale = 2)
    offset(delta = -1, chamfer = true)
        polygon([[0, 0], [10, 0], [10, 10]]);
rotate_extrude(angle = 90)
    offset(delta = gap)
        polygon([[5, 0], [10, 0], [10, 5], [5, 5]]);
`;

test('twist, scale, slices, offset: read as objects and written back as they were', () => {
  const { project, report } = importScad(SRC);
  const [a, b, c] = project.root;
  assert.equal(a.type, 'prism');
  assert.deepEqual([a.twist.t, a.twist.name], ['var', 'turn']);
  assert.equal(a.scaleTop.length, 2);
  assert.equal(a.slices.v, 6);
  assert.deepEqual([a.offset.mode, a.offset.v.name], ['r', 'gap']);
  assert.deepEqual([b.scaleTop[0].v, b.scaleTop[1], b.offset.mode, b.offset.v.v], [2, null, 'chamfer', -1]);
  assert.equal(c.type, 'revolve');
  assert.equal(c.offset.mode, 'delta');
  assert.equal(report.opaque || 0, 0);
  const text = generate(project).text;
  for (const l of ['linear_extrude(height = 20, center = true, twist = turn, scale = [0.5, 0.8], slices = 6)', 'offset(r = gap)', 'linear_extrude(height = 5, scale = 2)',
    'offset(delta = -1, chamfer = true)', 'rotate_extrude(angle = 90)', 'offset(delta = gap)']) assert.ok(text.includes(l), l);
  // the parameter used by the offset is a dependency of the object
  assert.ok(M.slots(a).some((s) => s.key === 'offset'));
  // a new prism has none of them
  const p = M.newProject(), n = M.makeNode(p, 'prism');
  p.root.push(n);
  assert.match(generate(p).text, /linear_extrude\(height = 10, center = true\)\n\s+polygon/);
  assert.deepEqual([n.twist, n.scaleTop, n.slices, n.offset], [null, null, null, null]);
});

test('twisted and scaled prism: the viewport mesh is OpenSCAD\'s (clockwise twist, slices)', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  const src = 'linear_extrude(height = 10, twist = 90, scale = [0.5, 2], slices = 4) polygon([[0, 0], [10, 0], [10, 10], [0, 10]]);\n';
  const { project } = importScad(src);
  const mine = meshOf(M.evaluateScene(project), project.root[0]);
  const top = (m) => {
    const s = new Set();
    for (let i = 0; i < m.positions.length; i += 3) if (Math.abs(m.positions[i + 2] - 10) < 1e-6) s.add(`${m.positions[i].toFixed(2)},${m.positions[i + 1].toFixed(2)}`);
    return [...s].sort();
  };
  assert.deepEqual(top(mine), top(openscadMesh(src)));
  // slices by default (twist): fragments of the largest radius × twist / 360, as OpenSCAD
  const src2 = 'linear_extrude(height = 10, twist = 180) polygon([[0, 0], [10, 0], [10, 10], [0, 10]]);\n';
  const zs = (m) => new Set(m.positions.filter((_, i) => i % 3 === 2).map((z) => z.toFixed(3))).size;
  const p2 = importScad(src2).project;
  assert.equal(zs(meshOf(M.evaluateScene(p2), p2.root[0])), zs(openscadMesh(src2)));
});

test('offset round / sharp / chamfer: same volume as OpenSCAD (prism and revolve)', { skip: exe ? false : 'OpenSCAD not found' }, async () => {
  const w = await manifold();
  for (const src of [
    '$fn = 32;\nlinear_extrude(height = 10) offset(r = 2) polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n',
    'linear_extrude(height = 10) offset(delta = 1.5) polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n',
    'linear_extrude(height = 10) offset(delta = 1.5, chamfer = true) polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n',
    'linear_extrude(height = 10) offset(r = -2) polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n',
    '$fn = 48;\nrotate_extrude() offset(delta = 1) polygon([[5, 0], [10, 0], [10, 5], [5, 5]]);\n',
  ]) {
    const { project } = importScad(src);
    const scene = M.evaluateScene(project, { wasm: w });
    assert.deepEqual(scene.errors, [], src);
    const mine = volume(meshOf(scene, project.root[0]));
    const theirs = volume(openscadMesh(src));
    assert.ok(Math.abs(mine - theirs) / theirs < 0.01, `${src}: ${mine} vs ${theirs}`);
  }
});

test('offset: without Manifold the outline is shown as it is (approximate); errors', async () => {
  const { project } = importScad('linear_extrude(height = 5) offset(r = 1) polygon([[0, 0], [10, 0], [10, 10]]);\n');
  const s = M.evaluateScene(project);
  assert.ok(s.nodes.get(project.root[0].id).approximate);
  const w = await manifold();
  const gone = importScad('linear_extrude(height = 5) offset(r = -10) polygon([[0, 0], [10, 0], [10, 10]]);\n').project;
  assert.match(M.evaluateScene(gone, { wasm: w }).errors[0].msg, /nothing is left/);
  const axis = importScad('rotate_extrude() offset(delta = 2) polygon([[1, 0], [5, 0], [5, 5], [1, 5]]);\n').project;
  assert.match(M.evaluateScene(axis, { wasm: w }).errors[0].msg, /crosses the axis/);
});

test('round all: offset(r = -d) offset(r = 2 * d), read back, same volume as OpenSCAD', async () => {
  for (const [v, a, b] of [['2', '-2', '4'], ['gap', '-gap', '2 * gap'], ['gap - 1', '-(gap - 1)', '2 * (gap - 1)']]) {
    const src = `gap = 1.5;\nlinear_extrude(height = 5)\n    offset(r = ${a})\n        offset(r = ${b})\n            polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n`;
    const { project } = importScad(src);
    const n = project.root[0];
    assert.equal(n.type, 'prism', v);
    assert.equal(n.offset.mode, 'round');
    assert.ok(generate(project).text.includes(`offset(r = ${a})\n        offset(r = ${b})`), v);
  }
  if (!exe) return;
  const w = await manifold();
  for (const d of [2, -1.5]) {
    const src = `$fn = 48;\nlinear_extrude(height = 5) offset(r = ${-d}) offset(r = ${2 * d}) polygon([[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]]);\n`;
    const { project } = importScad(src);
    const mine = volume(meshOf(M.evaluateScene(project, { wasm: w }), project.root[0]));
    const theirs = volume(openscadMesh(src));
    assert.ok(Math.abs(mine - theirs) / theirs < 0.01, `${d}: ${mine} vs ${theirs}`);
  }
});
