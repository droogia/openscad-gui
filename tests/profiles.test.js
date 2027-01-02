// v003.0: profiles — named lists of 2D points used by prisms and revolved profiles.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse, print, num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate, moduleSource } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { serialize, deserialize } from '../web/js/core/project.js';
import * as G from '../web/js/core/geometry.js';

const KNOB = `wall = 2;
// knob outline
custom_profile = [
    [ 0.0, 29.6], [ 2.8, 33.0], [ 8.0, 31.0], [11.1, 25.0],
    [11.7, 25.8], [20.0, 17.5], [30.0, 10.0], [39.5,  8.5],
    [39.6, 12.0], [42.0, 16.0], [51.0, 16.6 + wall]
];
rotate_extrude($fn = 64) polygon(custom_profile);
translate([0, 0, 40]) linear_extrude(height = 3) polygon(points = custom_profile);
`;

const pts = (list) => list.map(([x, y]) => [num(x), num(y)]);

test('reading: a list of points becomes a profile, polygon(name) uses it', () => {
  const { project: p, report } = importScad(KNOB);
  assert.equal(report.profiles, 1);
  assert.equal(report.code, 0);
  assert.equal(p.profiles.length, 1);
  const pr = p.profiles[0];
  assert.equal(pr.name, 'custom_profile');
  assert.equal(pr.note, 'knob outline');
  assert.equal(pr.points.length, 11);
  assert.equal(print(pr.points[10][1]), '16.6 + wall');
  assert.equal(print(pr.points[0][0]), '0.0'); // the literal text is kept
  const [rev, prism] = p.root;
  assert.equal(rev.type, 'revolve');
  assert.equal(rev.profile, 'custom_profile');
  assert.equal(rev.points, undefined);
  assert.equal(prism.type, 'prism');
  assert.equal(prism.profile, 'custom_profile');
  assert.equal(p.params.map((q) => q.name).join(), 'wall');
});

test('writing: after the parameters, hidden from the Customizer, numbers in columns; round trip', () => {
  const { project: p } = importScad(KNOB);
  const t = generate(p, { title: 'knob' }).text;
  assert.match(t, /wall = 2;\n\n\/\* \[Hidden\] \*\/\n\n\/\/ Profiles\n\/\/ knob outline\ncustom_profile = \[\n {4}\[ 0\.0, 29\.6\], \[ 2\.8, 33\.0\]/);
  assert.match(t, /\[39\.5, {2}8\.5\]/);
  assert.match(t, /\];\n/);
  assert.match(t, /rotate_extrude\(\$fn = 64\)\n {4}polygon\(custom_profile\);/);
  assert.match(t, /linear_extrude\(height = 3\)\n {8}polygon\(custom_profile\);/);
  // read back: the same text
  assert.equal(generate(importScad(t).project, { title: 'knob' }).text, t);
  // a short profile stays on one line
  const q = M.newProject();
  M.addProfile(q, 'tri', pts([[0, 0], [10, 0], [0, 5]]));
  assert.match(generate(q).text, /\ntri = \[\[0, 0\], \[10, 0\], \[0, 5\]\];\n/);
});

test('a [Hidden] group already open is not written twice', () => {
  const { project: p } = importScad(`/* [Hidden] */\nk = 1;\nprof = [[0, 0], [k, 0], [0, 1]];\nlinear_extrude(1) polygon(prof);\n`);
  const t = generate(p).text;
  assert.equal(t.match(/\[Hidden\]/g).length, 1);
  assert.equal(generate(importScad(t).project).text, t);
});

test('lists that are not profiles stay definitions; their polygons stay code', () => {
  const { project: p } = importScad(`pts = [[0, 0], [10, 0], [0, foo()]];
two = [[0, 0], [1, 1]];
v = [1, 2, 3];
linear_extrude(2) polygon(pts);
`);
  assert.equal(p.profiles.length, 0);
  assert.match(p.defs, /pts = \[\[0, 0\], \[10, 0\], \[0, foo\(\)\]\];/);
  assert.match(p.defs, /two = /);
  assert.equal(p.root[0].type, 'code');
});

test('the scene: the profile is evaluated with the parameters; a missing profile is an error', () => {
  const { project: p } = importScad(KNOB);
  const s = M.evaluateScene(p, {});
  assert.deepEqual(s.errors, []);
  const rev = s.nodes.get(p.root[0].id);
  const b = G.meshBounds(rev.mesh);
  assert.ok(Math.abs(b.max[2] - 33) < 1e-9);
  assert.ok(Math.abs(b.max[0] - 51) < 0.01);
  // the parameter moves the last point
  p.params[0].expr = num(30);
  const prism = M.evaluateScene(p, {}).nodes.get(p.root[1].id);
  assert.ok(Math.abs(G.meshBounds(prism.mesh).max[1] - 46.6) < 1e-9);
  p.root[1].profile = 'nothing';
  const s2 = M.evaluateScene(p, {});
  assert.ok(s2.errors.some((e) => e.id === p.root[1].id && /profile 'nothing' does not exist/.test(e.msg)));
});

test('make profile, use it elsewhere, make inline', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'prism'));
  const b = M.insert(p, M.makeNode(p, 'revolve'));
  const before = a.points.map((pt) => pt.map(print).join()).join(';');
  M.makeProfile(p, a.id, 'outline');
  assert.equal(a.profile, 'outline');
  assert.equal(a.points, undefined);
  assert.equal(M.nodePoints(p, a).map((pt) => pt.map(print).join()).join(';'), before);
  assert.throws(() => M.makeProfile(p, b.id, 'outline'), /already exists/);
  M.useProfile(p, b.id, 'outline');
  assert.equal(b.profile, 'outline');
  assert.equal(M.profileUsers(p, 'outline').nodes.length, 2);
  M.makeInline(p, b.id);
  assert.equal(b.profile, undefined);
  assert.equal(b.points.length, 3);
  b.points[0][0] = num(99);                       // a copy: the profile is unchanged
  assert.equal(print(M.findProfile(p, 'outline').points[0][0]), '0');
  M.useProfile(p, b.id, null);                    // already inline: nothing changes
  assert.equal(print(b.points[0][0]), '99');
});

test('names: profiles and parameters share OpenSCAD\'s names; renames follow everywhere', () => {
  const p = M.newProject();
  M.addParam(p, 'w', num(5));
  M.addProfile(p, 'outline', [[num(0), num(0)], [parse('w'), num(0)], [num(0), parse('w / 2')]]);
  assert.throws(() => M.addParam(p, 'outline', num(1)), /already exists/);
  assert.throws(() => M.addProfile(p, 'w', pts([[0, 0], [1, 0], [0, 1]])), /already exists/);
  assert.throws(() => M.addProfile(p, 'cube', pts([[0, 0], [1, 0], [0, 1]])), /keyword or built-in/);
  assert.equal(M.freeName(p, 'outline'), 'outline_2');
  // a parameter used by a profile cannot be deleted; renaming it changes the profile
  assert.equal(M.usages(p, 'w').profiles.join(), 'outline');
  assert.throws(() => M.deleteParam(p, 'w'), /still used/);
  M.renameParam(p, 'w', 'width');
  assert.equal(print(M.findProfile(p, 'outline').points[2][1]), 'width / 2');
  // renaming the profile changes its objects, code naming it and the file's definitions
  const n = M.insert(p, M.makeNode(p, 'prism'));
  M.useProfile(p, n.id, 'outline');
  const c = M.insert(p, M.makeNode(p, 'code'));
  c.code = 'linear_extrude(1) offset(1) polygon(outline);';
  p.defs = 'area = len(outline);';
  M.renameProfile(p, 'outline', 'shape');
  assert.equal(n.profile, 'shape');
  assert.equal(c.code, 'linear_extrude(1) offset(1) polygon(shape);');
  assert.equal(p.defs, 'area = len(shape);');
  assert.equal(M.profileUsers(p, 'shape').count, 3);
  assert.throws(() => M.deleteProfile(p, 'shape'), /still used/);
  M.remove(p, [n.id, c.id]);
  p.defs = '';
  M.deleteProfile(p, 'shape');
  assert.equal(p.profiles.length, 0);
});

test('copy and paste carry the profiles; a different profile of the same name is renamed', () => {
  const src = importScad(KNOB).project;
  const clip = M.copyClip(src, [src.root[0].id]);
  assert.equal(clip.profiles.map((x) => x.name).join(), 'custom_profile');
  assert.equal(clip.params.map((x) => x.name).join(), 'wall');  // used by the profile only
  // into an empty project: profile and parameter come along
  const a = M.newProject();
  M.pasteClip(a, clip, a.root);
  assert.equal(a.profiles.length, 1);
  assert.equal(a.root[0].profile, 'custom_profile');
  // the same again: shared
  M.pasteClip(a, clip, a.root);
  assert.equal(a.profiles.length, 1);
  // a project with another custom_profile: renamed
  const b = M.newProject();
  M.addProfile(b, 'custom_profile', pts([[0, 0], [1, 0], [0, 1]]));
  const r = M.pasteClip(b, clip, b.root);
  assert.deepEqual(r.renamed, [['custom_profile', 'custom_profile_2']]);
  assert.equal(b.root[0].profile, 'custom_profile_2');
  assert.equal(b.profiles[1].points.length, 11);
});

test('typed or pasted points: OpenSCAD text, columns, decimal commas', () => {
  const xy = (list) => list.map((pt) => pt.map(print).join(' ')).join(', ');
  assert.equal(xy(M.parsePointList('p = [\n [ 0.0, 29.6], [2.8, 33],\n [8, w + 1]\n];')), '0.0 29.6, 2.8 33, 8 w + 1');
  assert.equal(xy(M.parsePointList('x\ty\n0\t1,5\n2\t3\n4\t5')), '0 1.5, 2 3, 4 5');
  assert.equal(xy(M.parsePointList('0 1\n2 3\n4, 5')), '0 1, 2 3, 4 5');
  assert.equal(xy(M.parsePointList('0;1,25\n2;3\n4;5')), '0 1.25, 2 3, 4 5');
  assert.throws(() => M.parsePointList('[[0, 0], [1, 1]]'), /at least 3/);
  assert.throws(() => M.parsePointList('0 1 2\n3 4 5\n6 7 8'), /two values/);
  assert.throws(() => M.parsePointList('[[0, 0], [1], [2, 2]]'), /not a point/);
});

test('project files: format 3 keeps the profiles; format 2 files still open', () => {
  const { project: p } = importScad(KNOB);
  const back = deserialize(serialize(p, 'x', 'x.scad')).project;
  assert.equal(back.profiles[0].name, 'custom_profile');
  const old = deserialize({ app: 'openscad-gui', format: 2, project: { ...M.newProject(), format: 2, profiles: undefined } });
  assert.deepEqual(old.project.profiles, []);
  assert.equal(old.project.format, M.FORMAT);
});

test('a library shape carries the profiles it uses, with their parameters', () => {
  const { project: p } = importScad(KNOB);
  const needs = M.moduleNeeds(p, p.root[0]);
  assert.deepEqual(needs.blockers, []);
  assert.deepEqual(needs.profiles, ['custom_profile']);
  assert.deepEqual(needs.params, ['wall']);
  const text = moduleSource(p, p.root[0], { name: 'knob', args: [{ name: 'wall', value: 2 }], locals: [], profiles: [M.findProfile(p, 'custom_profile')] });
  assert.match(text, /module knob\(wall = 2\) \{\n {4}custom_profile = \[\n/);
  assert.match(text, /polygon\(custom_profile\);/);
});

function findOpenSCAD() {
  for (const exe of [process.env.OPENSCAD, 'openscad'].filter(Boolean)) {
    try { execFileSync(exe, ['--version'], { stdio: 'pipe' }); return exe; } catch { /* next */ }
  }
  return null;
}
const exe = findOpenSCAD();

test('OpenSCAD: a file with a profile and the code generated from it agree', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  // (the revolved knob alone: OpenSCAD 2021's CGAL cannot unite it with the thin prism)
  const src = KNOB.replace(/translate\(\[0, 0, 40\]\).*\n/, '');
  const dir = mkdtempSync(join(tmpdir(), 'profiles-'));
  const a = join(dir, 'a.scad'), b = join(dir, 'b.scad');
  writeFileSync(a, src);
  writeFileSync(b, generate(importScad(src).project).text);
  const bounds = (f) => {
    execFileSync(exe, ['-o', `${f}.stl`, '--export-format', 'asciistl', f], { stdio: 'pipe' });
    const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const m of readFileSync(`${f}.stl`, 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
      for (let k = 0; k < 3; k++) { const v = +Number(m[k + 1]).toFixed(4); box.min[k] = Math.min(box.min[k], v); box.max[k] = Math.max(box.max[k], v); }
    }
    return box;
  };
  assert.deepEqual(bounds(b), bounds(a));
});

import * as P2 from '../web/js/core/polygon2d.js';

test('outline checks: area, crossing edges, points at the same place, distance to an edge', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(P2.area(sq), 100);
  assert.equal(P2.area([...sq].reverse()), -100);
  assert.deepEqual(P2.crossings(sq), []);
  assert.deepEqual(P2.crossings([[0, 0], [10, 10], [10, 0], [0, 10]]), [[0, 2]]);   // a bow tie
  // the knob of the tests above crosses itself: its closing edge cuts edge 3 → 4
  assert.deepEqual(P2.crossings([[0, 29.6], [2.8, 33], [8, 31], [11.1, 25], [11.7, 25.8], [20, 17.5], [30, 10], [39.5, 8.5], [39.6, 12], [42, 16], [51, 18.6]]), [[2, 10]]);
  assert.deepEqual(P2.duplicates([[0, 0], [1, 0], [0, 0]]), [[0, 2]]);
  const d = P2.segmentDistance([5, 3], [0, 0], [10, 0]);
  assert.equal(d.d, 3);
  assert.equal(d.t, 0.5);
});

// ---------------------------------------------------------------- dev3: curves

import * as CV from '../web/js/core/curves.js';

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

test('curves: smooth points are passed through, corners stay, the outline is closed', () => {
  const ctrl = [[0, 0], [20, 0], [22, 10, 's'], [12, 30, 's'], [18, 50], [0, 50]];
  const { points, warnings } = CV.bake(ctrl, { step: 0.5, angle: 10 });
  assert.deepEqual(warnings, []);
  for (const [x, y] of ctrl) assert.ok(points.some((q) => near(q[0], x) && near(q[1], y)), `${x}, ${y} is on the outline`);
  assert.ok(points.length > 60 && points.length < 400);
  // no segment longer than the step (the straight edges between corners excepted)
  const straight = new Set(['0,0|20,0', '18,50|0,50', '0,50|0,0']);
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (straight.has(`${a}|${b}`)) continue;
    assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) <= 0.5 + 1e-3, `segment ${a} → ${b}`);
  }
  // without curves: the points themselves
  assert.deepEqual(CV.bake([[0, 0], [10, 0], [0, 5]]).points, [[0, 0], [10, 0], [0, 5]]);
});

test('curves: a rounded corner is an arc of radius r tangent to both edges', () => {
  const { points, warnings } = CV.bake([[0, 0], [20, 0, 'r5'], [20, 20], [0, 20]], { step: 0.5, angle: 5 });
  assert.deepEqual(warnings, []);
  assert.ok(points.some((q) => near(q[0], 15) && near(q[1], 0)));   // tangent on the bottom edge
  assert.ok(points.some((q) => near(q[0], 20) && near(q[1], 5)));   // tangent on the right edge
  assert.ok(!points.some((q) => near(q[0], 20) && near(q[1], 0)));  // the sharp corner is gone
  for (const q of points.filter((p) => p[0] > 15 + 1e-6 && p[1] < 5 - 1e-6)) assert.ok(near(Math.hypot(q[0] - 15, q[1] - 5), 5, 2e-3));
  // too large for its edges: the largest that fits, with a warning
  const big = CV.bake([[0, 0], [10, 0, 'r50'], [10, 10], [0, 10]]);
  assert.deepEqual(big.warnings, []);
  assert.deepEqual([big.reduced[0].i, big.reduced[0].r], [1, 50]);
  // next to a smooth point: left sharp, with a warning
  assert.match(CV.bake([[0, 0], [10, 0, 'r2'], [12, 10, 's'], [0, 10]]).warnings[0], /needs straight edges/);
});

test('curves: written as baked points with a // @gui profile comment, read back with their kinds', () => {
  const p = M.newProject();
  M.addProfile(p, 'vase', [[0, 0], [20, 0], [22, 10], [12, 30], [18, 50], [0, 50]].map(([x, y]) => [num(x), num(y)]), 'a vase');
  M.setPointKind(p, 'vase', 2, 's');
  M.setPointKind(p, 'vase', 3, 's');
  M.setPointKind(p, 'vase', 0, 'r2');
  const n = M.insert(p, M.makeNode(p, 'revolve'));
  M.useProfile(p, n.id, 'vase');
  const t = generate(p, { title: 'v' }).text;
  assert.match(t, /\/\/ a vase\n\/\/ @gui profile {2}step 0\.5 {2}angle 10\n\/\/ @gui points {3}0 0 round 2, 20 0, 22 10 smooth, 12 30 smooth, 18 50, 0 50\nvase = \[\n/);
  const r = importScad(t);
  assert.deepEqual(r.report.warnings, []);
  const pr = r.project.profiles[0];
  assert.equal(pr.note, 'a vase');
  assert.deepEqual(pr.points.map((pt) => pt[2] || ''), ['r2', '', 's', 's', '', '']);
  assert.equal(generate(r.project, { title: 'v' }).text, t);
  // the scene draws the baked outline
  const s = M.evaluateScene(r.project, {});
  assert.deepEqual(s.errors, []);
  // a hand edit of the points: plain points, a warning
  const edited = t.replace(/vase = \[\n( {4})\[/, 'vase = [\n$1[0.5, 0], [');
  const r2 = importScad(edited);
  assert.match(r2.report.warnings[0], /no longer match its \/\/ @gui profile comment/);
  assert.equal(M.isCurved(r2.project.profiles[0]), false);
});

test('curves: bake; make inline; simplify', () => {
  const p = M.newProject();
  M.addParam(p, 'w', num(20));
  M.addProfile(p, 'a', [[num(0), num(0)], [parse('w'), num(0)], [num(10), num(10)]]);
  M.setPointKind(p, 'a', 2, 's');                 // v005.1: parameters are welcome
  assert.equal(M.isCurved(M.findProfile(p, 'a')), true);
  M.addProfile(p, 'b', pts([[0, 0], [20, 0], [20, 20], [0, 20]]));
  M.setPointKind(p, 'b', 1, 'r4');
  assert.equal(M.findProfile(p, 'b').res.step, 0.5);
  const n = M.insert(p, M.makeNode(p, 'prism'));
  M.useProfile(p, n.id, 'b');
  const baked = M.bakedProfile(M.findProfile(p, 'b')).points.length;
  M.makeInline(p, n.id);
  assert.equal(n.points.length, baked);            // the object gets the outline
  assert.ok(n.points.every((pt) => pt.length === 2));
  M.bakeCurves(p, 'b');
  assert.equal(M.isCurved(M.findProfile(p, 'b')), false);
  assert.equal(M.findProfile(p, 'b').points.length, baked);
  M.setPointKind(p, 'b', 0, null);                // a corner already: nothing changes
  // simplify: the points on the straight bottom edge go, the corners stay
  const keep = CV.simplify([[0, 0], [5, 0.01], [10, 0], [10, 10], [0, 10]], 0.05);
  assert.deepEqual(keep, [0, 2, 3, 4]);
  assert.deepEqual(CV.simplify([[0, 0], [5, 0.01], [10, 0], [10, 10], [0, 10]], 0.05, (i) => i === 1), [0, 1, 2, 3, 4]);
});

test('OpenSCAD: a curved profile renders as the GUI computes it', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  const p = M.newProject();
  M.addProfile(p, 'vase', [[0, 0], [20, 0], [22, 10], [12, 30], [18, 50], [0, 50]].map(([x, y]) => [num(x), num(y)]));
  M.setPointKind(p, 'vase', 2, 's');
  M.setPointKind(p, 'vase', 3, 's');
  const n = M.insert(p, M.makeNode(p, 'prism'));
  M.useProfile(p, n.id, 'vase');
  n.center = false;
  const dir = mkdtempSync(join(tmpdir(), 'curves-'));
  const f = join(dir, 'v.scad');
  writeFileSync(f, generate(p).text);
  execFileSync(exe, ['-o', `${f}.stl`, '--export-format', 'asciistl', f], { stdio: 'pipe' });
  let maxX = -Infinity;
  for (const m of readFileSync(`${f}.stl`, 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) maxX = Math.max(maxX, Number(m[1]));
  const mesh = M.evaluateScene(p, {}).nodes.get(n.id).mesh;
  assert.ok(Math.abs(G.meshBounds(mesh).max[0] - maxX) < 1e-3);
  assert.ok(maxX > 22);    // the curve bulges past the control point
});

test('the .scadgui.json: picture placement in the project, pixels beside it; old files are split', () => {
  const p = M.newProject();
  p.pictures['profile:a'] = { id: 'pic1', w: 1, h: 1, mm: 1, x: 0, y: 0 };
  const back = deserialize(serialize(p, 'x', 'x.scad', { pictureData: { pic1: 'data:image/jpeg;base64,AA' } }));
  assert.equal(back.project.pictures['profile:a'].w, 1);
  assert.equal(back.pictureData.pic1, 'data:image/jpeg;base64,AA');
  // v003.0-dev3…dev6: refImages with the pixels inside
  const old = JSON.parse(serialize({ ...M.newProject(), pictures: undefined }, 'x', 'x.scad', { refImages: { 'profile:b': { data: 'data:image/png;base64,BB', w: 2, h: 3, mm: 0.1, x: 1, y: 2 } } }));
  const d = deserialize(old);
  const r = d.project.pictures['profile:b'];
  assert.equal(r.w, 2);
  assert.equal(r.data, undefined);
  assert.equal(d.pictureData[r.id], 'data:image/png;base64,BB');
  assert.deepEqual(deserialize(serialize(M.newProject(), 'x', 'x.scad')).pictureData, {});
});

test('a picture follows its profile: rename, make from an object, delete', () => {
  const p = M.newProject();
  const n = M.insert(p, M.makeNode(p, 'prism'));
  p.pictures[`node:${n.id}`] = { id: 'pic1' };
  M.makeProfile(p, n.id, 'a');
  assert.deepEqual(Object.keys(p.pictures), ['profile:a']);
  M.renameProfile(p, 'a', 'b');
  assert.deepEqual(Object.keys(p.pictures), ['profile:b']);
  M.makeInline(p, n.id);
  M.deleteProfile(p, 'b');
  assert.deepEqual(Object.keys(p.pictures), []);
});

test('curves: a traced outline fitted with smooth points stays within the tolerance', () => {
  // a circle-ish blob, densely sampled, cut along the axis on the left
  const dense = [];
  for (let k = 0; k <= 200; k++) { const a = -Math.PI / 2 + (Math.PI * k) / 200; dense.push([20 * Math.cos(a) * (1 + 0.15 * Math.sin(3 * a)), 25 + 25 * Math.sin(a)]); }
  dense[0][0] = 0; dense[200][0] = 0;
  const ctrl = CV.fitSmooth(dense, 0.2, { axis: true });
  assert.ok(ctrl.length < 30, `${ctrl.length} control points`);
  assert.ok(ctrl.some((p) => p[2] === 's'));
  assert.ok(ctrl.filter((p) => Math.abs(p[0]) < 1e-9).every((p) => !p[2]));       // the axis ends are corners
  const curve = CV.bake(ctrl).points;
  for (const p of dense) {
    let d = Infinity;
    for (let i = 0; i < curve.length; i++) d = Math.min(d, P2.segmentDistance(p, curve[i], curve[(i + 1) % curve.length]).d);
    assert.ok(d <= 0.2 + 1e-9, `${p} is ${d} away`);
  }
});

test('fillet: corner points at distance d, round point whose arc ends on them', async () => {
  const CV = await import('../web/js/core/curves.js');
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const r = CV.filletCorners(sq, [2], 3);
  assert.deepEqual(r.points, [[0, 0], [10, 0], [10, 7], [10, 10, 'r3'], [7, 10], [0, 10]]);
  assert.deepEqual(r.done, [3]);
  // the baked arc starts and ends on the new points, with no warning
  const b = CV.bake(r.points);
  assert.deepEqual(b.warnings, []);
  assert.ok(b.points.some((p) => p[0] === 10 && p[1] === 7) && b.points.some((p) => p[0] === 7 && p[1] === 10));
  assert.ok(!b.points.some((p) => p[0] === 10 && p[1] === 10));
  // 60° corner: r = d · tan(30°)
  const tri = [[0, 0], [10, 0], [5, 10 * Math.sin(Math.PI / 3)]];
  const t = CV.filletCorners(tri, [0], 2);
  assert.equal(t.points[1][2], `r${+(2 * Math.tan(Math.PI / 6)).toFixed(6)}`);
  assert.deepEqual(CV.bake(t.points).warnings, []);
});

test('fillet: refused points, distance cut to half an edge, shared edge', async () => {
  const CV = await import('../web/js/core/curves.js');
  // a smooth neighbour is fine: the new corner points give the round one straight edges
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10, 's']];
  const r = CV.filletCorners(sq, [0, 1, 3], 2);
  assert.deepEqual(r.refused.map((x) => x.i), [3]);
  assert.match(r.refused[0].why, /already smooth/);
  assert.equal(r.done.length, 2);
  assert.deepEqual(r.points.slice(0, 3), [[0, 2], [0, 0, 'r2'], [2, 0]]);
  assert.deepEqual(CV.kindProblems(r.points), []);
  assert.deepEqual(CV.bake(r.points).warnings, []);
  // the rule: round next to smooth
  assert.deepEqual(CV.kindProblems([[0, 0, 'r1'], [10, 0, 's'], [10, 10], [0, 10, 's']]).map((x) => x.i), [0]);
  assert.match(CV.kindProblems([[0, 0, 'r1'], [10, 0, 's'], [10, 10], [0, 10, 's']])[0].why, /points 2 and 4 next to it are smooth/);
  // in line
  assert.match(CV.filletCorners([[0, 0], [5, 0], [10, 0], [5, 5]], [1], 1).refused[0].why, /in line/);
  // too long: cut to half of the shorter edge; two neighbours share the midpoint once
  const all = CV.filletCorners([[0, 0], [4, 0], [4, 4], [0, 4]], [0, 1, 2, 3], 5);
  assert.equal(all.cut.length, 4);
  assert.equal(all.points.length, 8);
  assert.deepEqual(all.points.filter((p) => p[2]).map((p) => p[2]), ['r2', 'r2', 'r2', 'r2']);
  assert.equal(CV.bake(all.points).warnings.length, 0);
});

test('picture of a profile: one // @gui picture line, read back; pasted ones stay out of the .scad', async () => {
  const { pictureLine, readPictureLine } = await import('../web/js/core/picref.js');
  const { importScad } = await import('../web/js/core/scadimport.js');
  const p = M.newProject();
  M.addProfile(p, 'knob', [[0, 0], [10, 0], [10, 5], [0, 5]].map(([x, y]) => [num(x), num(y)]));
  const ref = { src: { file: 'scans/knob.png', abs: 'C:/work/scans/knob.png' }, id: 'pic1', name: 'knob.png', x: -12.3456789, y: -4, mm: 0.08466667, w: 1200, h: 900, opacity: 0.5,
    ops: [{ op: 'crop', x: 10, y: 20, w: 1200, h: 900 }, { op: 'turn', deg: 7.88 }], dpi: { value: 300, source: 'PNG' }, axis: { p: [0, 1], angle: 0 } };
  p.pictures = { 'profile:knob': ref };
  const line = pictureLine(ref);
  assert.match(line, /^@gui picture \{"file":"scans\/knob.png","abs":"C:\/work\/scans\/knob.png","name":"knob.png","x":-12.345679,/);
  const text = generate(p).text;
  assert.match(text, /\/\/ @gui picture \{.*\}\nknob = \[/);
  const back = readPictureLine([line]);
  assert.deepEqual(back.src, ref.src);
  assert.deepEqual(back.ops, ref.ops);
  assert.equal(back.mm, 0.084667);
  // opened from the .scad alone: the profile gets its picture back
  const { project } = importScad(text);
  assert.deepEqual(project.pictures['profile:knob'].src, ref.src);
  assert.equal(project.pictures['profile:knob'].ops.length, 2);
  // a pasted picture (kept in the .scadgui.json) is not written
  p.pictures['profile:knob'] = { ...ref, src: { data: 'pic9' } };
  assert.doesNotMatch(generate(p).text, /@gui picture/);
  assert.equal(readPictureLine(['@gui picture {not json']), null);
});
