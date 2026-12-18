// v003.0: profiles — named lists of 2D points used by prisms and revolved profiles.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse, print, num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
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

test('a shape using a profile cannot become a library module until it is inline', () => {
  const { project: p } = importScad(KNOB);
  assert.match(M.moduleNeeds(p, p.root[0]).blockers.join(), /uses the profile custom_profile/);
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
