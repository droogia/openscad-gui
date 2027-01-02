// v005.1: parameters in profiles with curves, and the stretch tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../web/js/core/model.js';
import * as CV from '../web/js/core/curves.js';
import { num, parse, print } from '../web/js/core/expr.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { addTerm, addToPoints, cutsOf, stretch } from '../web/js/core/stretch.js';

// a clip: an S of two rounded loops, 42 × 14 (x, y, radius)
const CLIP = [[0, 0, 7], [17, 0, 1], [17, 2, 1], [2, 2, 5], [2, 12, 5], [20, 12, 2], [20, 0, 4], [42, 0, 7], [42, 14, 7], [25, 14, 1], [25, 12, 1], [40, 12, 5], [40, 2, 5], [22, 2, 2], [22, 14, 4], [0, 14, 7]];
function project(points = CLIP, holes = null) {
  const p = M.newProject();
  const list = (l) => l.map(([x, y, r]) => (r ? [num(x), num(y), typeof r === 'string' ? r : `r${r}`] : [num(x), num(y)]));
  const pr = M.addProfile(p, 'a', list(points));
  pr.res = { step: 0.5, angle: 10 };
  if (holes) pr.holes = holes.map((l) => ({ points: list(l) }));
  const n = M.insert(p, M.makeNode(p, 'prism'));
  M.useProfile(p, n.id, 'a');
  return p;
}
const prof = (p) => M.findProfile(p, 'a');
const set = (p, name, v) => { p.params.find((q) => q.name === name).expr = num(v); };
function shape(p) {
  const P = M.profilePaths(prof(p), M.evaluator(p))[0], d = (k) => Math.max(...P.map((q) => q[k])) - Math.min(...P.map((q) => q[k]));
  const area = Math.abs(P.reduce((s, a, i) => { const b = P[(i + 1) % P.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
  return [d(0), d(1), area].map((v) => +v.toFixed(2));
}
const X = { name: 'deltaX', side: 'up' }, Y = { name: 'deltaY', side: 'up' };

test('a term added to a sum', () => {
  const add = (e, m, plus) => print(addTerm(parse(e), 'd', m, plus));
  assert.equal(add('42', 1), '42 + d');
  assert.equal(add('42 + d', 1), '42 + d * 2');
  assert.equal(add('0', 1), 'd');
  assert.equal(add('0', -1), '-d');
  assert.equal(add('7', 0.5), '7 + d / 2');
  assert.equal(add('42 + d', -1), '42');
  assert.equal(add('w - 3', 1), '-3 + w + d');
  assert.equal(add('42', 1, -5), '37 + d');
});

test('stretch: one cut, two cuts, from both sides', () => {
  const before = shape(project());
  const one = project(), r = stretch(one, prof(one), [[[28, -2], [30.7, 17]]], [X, null]);
  assert.equal(r.added, 0);
  assert.deepEqual(shape(one), before);
  assert.deepEqual(prof(one).points.filter((q) => M.isParametric(q)).map((q) => print(q[0])), ['42 + deltaX', '42 + deltaX', '40 + deltaX', '40 + deltaX']);
  set(one, 'deltaX', 10);
  assert.deepEqual(shape(one), [52, 14, +(before[2] + 40).toFixed(2)]); // two bands, 2 mm thick, twice
  const two = project();
  stretch(two, prof(two), [[[9.2, -4], [32, 19]]], [X, null]);
  assert.deepEqual([1, 7].map((i) => print(prof(two).points[i][0])), ['17 + deltaX', '42 + deltaX * 2']);
  set(two, 'deltaX', 5);
  assert.deepEqual(shape(two), [52, 14, +(before[2] + 40).toFixed(2)]);
  const both = project();
  stretch(both, prof(both), [[[9.2, -4], [32, 19]]], [{ ...X, side: 'both' }, null]);
  assert.deepEqual([0, 1, 7].map((i) => print(prof(both).points[i][0])), ['-deltaX', '17', '42 + deltaX']);
  set(both, 'deltaX', 5);
  assert.deepEqual(shape(both), [52, 14, +(before[2] + 40).toFixed(2)]);
});

test('stretch: a cut where only arcs meet; the ends stay round when asked', () => {
  const rect = [[[-3, -8], [45, 8.7]]];
  const p = project(), before = shape(p), r = stretch(p, prof(p), rect, [X, Y]);
  assert.equal(r.added, 0);
  assert.ok(!p.params.some((q) => q.name === 'deltaX'));   // nothing was cut in X
  assert.deepEqual(shape(p), before);
  set(p, 'deltaY', 4);
  assert.deepEqual(shape(p).slice(0, 2), [42, 18]);
  const P = M.profilePaths(prof(p), M.evaluator(p))[0];
  assert.ok(P.some((a, i) => { const b = P[(i + 1) % P.length]; return Math.abs(a[0]) < 1e-6 && Math.abs(b[0]) < 1e-6 && Math.abs(Math.abs(a[1] - b[1]) - 4) < 1e-6; })); // 4 mm of straight line between the arcs
  const q = project();
  assert.equal(stretch(q, prof(q), rect, [null, Y], { rounds: true }).full, 8);
  assert.equal(prof(q).points[0][2], 'r=7 + deltaY / 2');
  assert.deepEqual(shape(q), before);
  set(q, 'deltaY', 2);
  const b = CV.bake(M.controlNumbers(prof(q).points, M.evaluator(q)), prof(q).res);
  assert.equal(b.reduced.length, 0);
  assert.equal(M.controlNumbers(prof(q).points, M.evaluator(q))[0][2], 'r8');
});

test('stretch: slanted lines, holes, smooth lines, a parameter that is not 0', () => {
  const p = project([[0, 0], [30, 0], [20, 10], [10, 10]], [[[12, 2], [18, 2], [18, 6], [12, 6]]]);
  const r = stretch(p, prof(p), [[[-5, 5], [40, 20]]], [null, Y]);
  assert.equal(r.added, 4);                               // two slanted lines, two points each
  assert.equal(prof(p).points.length, 8);
  assert.deepEqual(prof(p).holes[0].points.map((q) => print(q[1])), ['2', '2', '6 + deltaY', '6 + deltaY']);
  assert.deepEqual(shape(p), [30, 10, 200]);
  set(p, 'deltaY', 3);
  assert.deepEqual(shape(p), [30, 13, 260]);              // 20 wide at the cut
  const s = project([[0, 0, 's'], [10, 0, 's'], [10, 10, 's'], [0, 10, 's']]);
  assert.equal(stretch(s, prof(s), [[[5, -5], [20, 15]]], [X, null]).added, 0);
  const e = project();
  M.addParam(e, 'deltaX', num(3));
  const before = shape(e);
  stretch(e, prof(e), [[[28, -2], [30.7, 17]]], [X, null]);
  assert.equal(print(prof(e).points[7][0]), '39 + deltaX');
  assert.deepEqual(shape(e), before);
  set(e, 'deltaX', 13);
  assert.equal(shape(e)[0], 52);
});

test('cuts: sides with no line, or with no point between, do not count', () => {
  const V = [CLIP.map(([x, y]) => [x, y])];
  assert.deepEqual(cutsOf([[[28, -2], [30, 17]]], V, V, 0).at, [28]);
  assert.deepEqual(cutsOf([[[28, -2], [30, 17]]], V, V, 1).at, []);
  assert.deepEqual(cutsOf([[[5, 20], [30, 25]]], V, V, 0).at, []);
  assert.equal(cutsOf([[[28, -2], [30, 4]]], V, V, 0).outside, 2); // the two lines above are cut too
});

test('a parameter for chosen points', () => {
  const p = project(), l = prof(p).points, before = shape(p);
  assert.equal(addToPoints(p, l, [0, 15], { x: { name: 'd', times: -1 }, r: { name: 'd', times: 0.5 } }), 4);
  assert.deepEqual([print(l[0][0]), l[0][2], print(l[15][0])], ['-d', 'r=7 + d / 2', '-d']);
  assert.deepEqual(shape(p), before);
});

test('the file: curves with parameters go out and come back; a parameter changed in the file', () => {
  const plain = generate(project()).text;
  assert.ok(!plain.includes('{'));
  const p = project();
  stretch(p, prof(p), [[[-3, -8], [45, 8.7]]], [null, Y], { rounds: true });
  const text = generate(p).text;
  assert.match(text, /@gui points .*0 0 round \{7 \+ deltaY \/ 2\}/);
  const array = (t) => t.match(/^a = \[[\s\S]*?^\];/m)[0];
  assert.equal(array(text), array(plain));                // the points written are the same
  const back = importScad(text);
  assert.deepEqual(back.report.warnings, []);
  assert.equal(generate(back.project).text, text);
  const changed = importScad(text.replace('deltaY = 0;', 'deltaY = 4;'));
  assert.deepEqual(shape(changed.project).slice(0, 2), [42, 18]);
  assert.match(changed.report.warnings.join(), /computed again/);
});

test('a parameter of a curved profile is renamed, counted, and blocks a library', () => {
  const p = project();
  stretch(p, prof(p), [[[-3, -8], [45, 8.7]]], [null, Y], { rounds: true });
  assert.ok(M.usages(p, 'deltaY').count > 0);
  M.renameParam(p, 'deltaY', 'tall');
  assert.equal(prof(p).points[0][2], 'r=7 + tall / 2');
  assert.equal(print(prof(p).points[8][1]), '14 + tall');
  const needs = M.moduleNeeds(p, p.root[0]);
  assert.match(JSON.stringify(needs), /curves with parameters/);
});
