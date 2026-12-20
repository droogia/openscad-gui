// v004.0: holes in profiles — name_hole1, … lists cut out with difference().

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { serialize, deserialize } from '../web/js/core/project.js';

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
const pts = (l) => l.map(([x, y, k]) => (k ? [num(x), num(y), k] : [num(x), num(y)]));

function ringProject() {
  const p = M.newProject();
  const pr = M.addProfile(p, 'plate', pts([[0, 0], [40, 0], [40, 20], [0, 20]]));
  pr.holes = [{ points: pts([[5, 5], [15, 5], [15, 15], [5, 15]]) }, { points: pts([[25, 5], [35, 5, 's'], [35, 15], [25, 15]]) }];
  const n = M.makeNode(p, 'prism');
  delete n.points;
  Object.assign(n, { profile: 'plate', center: false, h: num(3) });
  p.root.push(n);
  return { p, n, pr };
}

test('holes: written as name_holeN lists and difference(), read back as one profile', () => {
  const { p } = ringProject();
  const text = generate(p).text;
  assert.match(text, /^plate = \[/m);
  assert.match(text, /^plate_hole1 = \[\[5, 5\], \[15, 5\], \[15, 15\], \[5, 15\]\];/m);
  assert.match(text, /\/\/ @gui profile[^\n]*\n\/\/ @gui points[^\n]*\nplate_hole2 = \[/);
  assert.match(text, /linear_extrude\(height = 3\)\n\s+difference\(\) \{\n\s+polygon\(plate\);\n\s+polygon\(plate_hole1\);\n\s+polygon\(plate_hole2\);\n\s+\}/);
  const { project, report } = importScad(text);
  assert.deepEqual(project.profiles.map((x) => x.name), ['plate']);
  assert.equal(project.profiles[0].holes.length, 2);
  assert.equal(project.profiles[0].holes[1].points[1][2], 's');
  assert.equal(project.root[0].profile, 'plate');
  assert.equal(report.opaque || 0, 0);
  assert.equal(generate(project).text, text);
  // the sidecar keeps them
  const back = deserialize(serialize(p, text, 'a.scad')).project;
  assert.equal(back.profiles[0].holes.length, 2);
});

test('holes: names, rename, make inline refused, a profile used without its holes stays code', () => {
  const { p, n } = ringProject();
  assert.match(M.validateProfileName(p, 'plate_hole1'), /already/);
  M.renameProfile(p, 'plate', 'base');
  assert.match(generate(p).text, /polygon\(base_hole2\);/);
  assert.throws(() => M.makeInline(p, n.id), /has holes/);
  const src = 'a = [[0, 0], [10, 0], [10, 10]];\na_hole1 = [[2, 2], [4, 2], [3, 4]];\nlinear_extrude(height = 2) polygon(a);\n';
  const r = importScad(src);
  assert.equal(r.project.root[0].type, 'code');
});

test('holes: the viewport mesh has them (Manifold), same volume as OpenSCAD; with an offset too', async () => {
  const w = await manifold();
  const { p, n } = ringProject();
  const vol = (q) => volume(M.evaluateScene(q, { wasm: w }).nodes.get(q.root[0].id).mesh);
  const smooth = M.profilePaths(p.profiles[0], (e) => e.v)[2];
  const area = (l) => Math.abs(l.reduce((s, [x, y], i) => { const [X, Y] = l[(i + 1) % l.length]; return s + x * Y - X * y; }, 0) / 2);
  assert.ok(Math.abs(vol(p) - 3 * (800 - 100 - area(smooth))) < 1e-3);
  // without Manifold: the outline only, approximate
  assert.ok(M.evaluateScene(p).nodes.get(n.id).approximate);
  let exe = null;
  try { execFileSync('openscad', ['--version'], { stdio: 'pipe' }); exe = 'openscad'; } catch { /* none */ }
  if (!exe) return;
  n.offset = { mode: 'r', v: num(1) };
  const dir = mkdtempSync(join(tmpdir(), 'osg-'));
  const f = join(dir, 'a.scad');
  writeFileSync(f, `$fn = 64;\n${generate(p).text}`);
  execFileSync(exe, ['-o', `${f}.stl`, '--export-format', 'asciistl', f], { stdio: 'pipe' });
  const P = [];
  for (const m of readFileSync(`${f}.stl`, 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) P.push(+m[1], +m[2], +m[3]);
  const theirs = volume({ positions: P, indices: P.map((_, i) => i).slice(0, P.length / 3) });
  p.fn = num(64);
  const mine = vol(p);
  assert.ok(Math.abs(mine - theirs) / theirs < 0.01, `${mine} vs ${theirs}`);
});

test('holes: a point kind is set on the path being edited, not on the outline', () => {
  const { p } = ringProject();
  M.setPointKind(p, 'plate', 0, 'r2', 1);
  assert.equal(p.profiles[0].holes[0].points[0][2], 'r2');
  assert.equal(p.profiles[0].points[0].length, 2);
  M.setPointKind(p, 'plate', 0, null, 1);
  assert.equal(p.profiles[0].holes[0].points[0].length, 2);
  assert.throws(() => M.setPointKind(p, 'plate', 9, 's', 1), /no such point/);
});
