// v005.1: parameters in profiles with curves, and the stretch tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../web/js/core/model.js';
import { crossings } from '../web/js/core/polygon2d.js';
import * as CV from '../web/js/core/curves.js';
import { num, parse, print } from '../web/js/core/expr.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { addTerm, addToPoints, cutsOf, smallerSide, stretch } from '../web/js/core/stretch.js';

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

test('uneven: only the lines in the rectangle; the rest stays', () => {
  const V = [CLIP.map(([x, y]) => [x, y])], rect = [[[25, 3.4], [50, 19]]];
  const p = project(), before = shape(p), drawn = M.profilePaths(prof(p), M.evaluator(p));
  const c = cutsOf(rect, V, drawn, 1);
  assert.deepEqual([c.at.length, c.outside, c.part.length, c.bad], [1, 4, 1, 0]);
  stretch(p, prof(p), rect, [null, { ...Y, part: true }]);
  assert.deepEqual(prof(p).points.map((q, i) => (M.isParametric(q) ? i + 1 : 0)).filter(Boolean), [9, 10, 11, 12]);
  assert.deepEqual(shape(p), before);
  set(p, 'deltaY', 6);
  assert.deepEqual(shape(p).slice(0, 2), [42, 20]);
  assert.ok(Math.abs(shape(p)[2] - before[2] - 12) < 0.01);  // an arm 2 wide, 6 longer
  // moved the other way: all but that arm goes down
  const q = project();
  stretch(q, prof(q), rect, [null, { ...Y, side: 'down', part: true }]);
  assert.equal(prof(q).points.filter(M.isParametric).length, 12);
  assert.equal(smallerSide(c.part, V, 1), 'up');
});

test('uneven: a comb, with holes; what cannot open alone', () => {
  // two teeth, 10 wide, on a bar; a hole in each, and a rectangle around the right one only
  const comb = [[0, 0], [40, 0], [40, 30], [30, 30], [30, 10], [10, 10], [10, 30], [0, 30]];
  const hole = (x, y) => [[x, y], [x + 4, y], [x + 4, y + 4], [x, y + 4]];
  const p = project(comb, [hole(33, 22), hole(3, 22), hole(33, 3)]), rect = [[[25, 15], [45, 40]]];
  stretch(p, prof(p), rect, [null, { ...Y, part: true }]);
  const moved = (l) => l.filter(M.isParametric).length;
  assert.equal(moved(prof(p).points), 2);
  assert.deepEqual(prof(p).holes.map((h) => moved(h.points)), [4, 0, 0]);   // the hole in the tooth goes with it
  set(p, 'deltaY', 5);
  assert.deepEqual(shape(p), [40, 35, 850]);
  // both teeth, one rectangle each: the same as all the lines
  const both = cutsOf([...rect, [[-5, 15], [15, 40]]], [comb], [comb], 1);
  assert.deepEqual([both.at.length, both.outside, both.part[0].edges.size], [1, 0, 4]);
  // one line of a tooth cannot get longer alone
  const one = cutsOf([[[35, 15], [45, 40]]], [comb], [comb], 1);
  assert.deepEqual([one.at.length, one.outside, one.part.length, one.bad], [1, 3, 0, 1]);
  // a hole alone: a longer slot in the same outline
  const s = project([[0, 0], [40, 0], [40, 30], [0, 30]], [[[10, 10], [20, 10], [20, 20], [10, 20]]]);
  stretch(s, prof(s), [[[5, 15], [25, 25]]], [null, { ...Y, part: true }]);
  assert.deepEqual([moved(prof(s).points), moved(prof(s).holes[0].points)], [0, 2]);
});

test('uneven: a slanted arm keeps its slope', () => {
  const p = project([[0, 0], [40, 0], [50, 30], [40, 30], [30, 10], [10, 10], [10, 30], [0, 30]]);
  const r = stretch(p, prof(p), [[[22, 20], [60, 40]]], [null, { ...Y, part: true }]);
  assert.equal(r.added, 4);
  const before = shape(p);
  set(p, 'deltaY', 5);
  assert.equal(shape(p)[1], 35);
  assert.ok(shape(p)[2] > before[2]);
  assert.deepEqual(prof(p).points.slice(-2).map((q) => print(q[1])), ['30', '30']);
});

test('stretch: both directions at once, with two new parameters', () => {
  const p = project(), before = shape(p);
  stretch(p, prof(p), [[[-3, -8], [30, 8.7]]], [X, Y]);
  assert.deepEqual(p.params.map((q) => q.name), ['deltaX', 'deltaY']);
  assert.deepEqual(shape(p), before);
  set(p, 'deltaX', 5); set(p, 'deltaY', 4);
  assert.deepEqual(shape(p).slice(0, 2), [47, 18]);
});

test('a copy of a profile: the same parameters, its own, or the numbers of now', () => {
  const p = project(CLIP, [[[30, 4], [34, 4], [34, 8], [30, 8]]]);
  M.addParam(p, 'dX', num(0)); M.addParam(p, 'a_dY', parse('dX / 2 + 1')); M.addParam(p, 'b_dX', num(9));
  stretch(p, prof(p), [[[28, -2], [29, 17]]], [{ name: 'dX', side: 'up' }, null]);
  addToPoints(p, prof(p).points, [0], { r: { name: 'a_dY', times: 1 } });
  M.copyProfile(p, 'a', 'b', 'own');
  const b = M.findProfile(p, 'b');
  assert.deepEqual([print(b.points[7][0]), b.points[0][2]], ['42 + b_dX2', 'r=6 + b_dY']);  // b_dX was taken
  assert.equal(print(b.holes[0].points[0][0]), '30 + b_dX2');
  assert.equal(print(p.params.find((q) => q.name === 'b_dY').expr), 'b_dX2 / 2 + 1');
  M.copyProfile(p, 'a', 'c', 'shared');
  assert.equal(print(M.findProfile(p, 'c').points[7][0]), '42 + dX');
  set(p, 'dX', 4);
  M.copyProfile(p, 'a', 'd', 'plain');
  const d = M.findProfile(p, 'd');
  assert.deepEqual([print(d.points[7][0]), d.points[0][2], M.profileRefs(d).size], ['46', 'r9', 0]);
  assert.deepEqual(d.res, { step: 0.5, angle: 10 });
});

test('the parameters of a profile follow its name', () => {
  const p = project();
  stretch(p, prof(p), [[[-3, -8], [45, 8.7]]], [null, { name: 'a_dY', side: 'up' }], { rounds: true });
  M.addParam(p, 'a_b_dY', num(1)); // of a_b, not of a
  const own = M.profileParams(p, 'a');
  assert.deepEqual(own, ['a_dY']);
  M.renameProfile(p, 'a', 'clip'); M.renamePrefix(p, own, 'a', 'clip');
  assert.equal(M.findProfile(p, 'clip').points[0][2], 'r=7 + clip_dY / 2');
});

// a slanted bar between two tips (v005.1-dev9)
const BAR = [[0, 0], [3, 2.5], [8, 7.5], [10, 10], [7, 7.5], [2, 2.5]], ACROSS = [[[3.11, 3.04], [7.95, 6.52]]];
const outline = (p) => M.profilePaths(prof(p), M.evaluator(p))[0];

test('a slanted bar cut in X and Y opens once, and stays a bar', () => {
  const p = project(BAR), r = stretch(p, prof(p), ACROSS, [X, Y]);
  assert.equal(r.added, 4);
  assert.deepEqual(shape(p), [10, 10, 7.5]);
  assert.equal(crossings(outline(p)).length, 0);           // two points at one place are no crossing
  for (const [x, y] of [[5, 5], [5, 0], [0, 5], [8, 3], [3, 8]]) {
    set(p, 'deltaX', x); set(p, 'deltaY', y);
    assert.deepEqual(shape(p).slice(0, 2), [10 + x, 10 + y]);
    assert.equal(crossings(outline(p)).length, 0, `${x}, ${y}`);
  }
  set(p, 'deltaX', 5); set(p, 'deltaY', 5);
  assert.equal(shape(p)[2], 12.5);                          // the same width, all along
});

test('new points follow the parameters that are there already', () => {
  const p = project(BAR);
  stretch(p, prof(p), ACROSS, [X, Y]);
  const r = stretch(p, prof(p), [[[9, 7.6], [9.5, 9.8]]], [{ name: 'e', side: 'up' }, null]);
  assert.equal(r.added, 4);
  const fresh = prof(p).points.filter((q) => /^9 /.test(print(q[0])));
  assert.deepEqual(fresh.map((q) => print(q[0])), ['9 + deltaX', '9 + deltaX + e', '9 + deltaX + e', '9 + deltaX']);
  assert.ok(fresh.every((q) => /deltaY$/.test(print(q[1]))));
  set(p, 'deltaX', 4); set(p, 'deltaY', 4); set(p, 'e', 2);
  assert.deepEqual(shape(p).slice(0, 2), [16, 14]);
  assert.equal(crossings(outline(p)).length, 0);
});

test('any outline, any rectangle: with the parameters as they are the shape does not change', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 200; t++) {
    const n = 4 + Math.floor(rnd() * 7), pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI, r = 5 + rnd() * 10; return [Math.round(r * Math.cos(a) * 10) / 10, Math.round(r * Math.sin(a) * 10) / 10]; });
    const p = project(pts), side = () => ['up', 'down', 'both'][Math.floor(rnd() * 3)];
    const rect = () => [[[rnd() * 24 - 12, rnd() * 24 - 12], [rnd() * 24 - 12, rnd() * 24 - 12]]];
    const before = shape(p);
    for (let k = 0; k < 2; k++) {
      stretch(p, prof(p), rect(), [{ name: 'deltaX', side: side(), part: rnd() < 0.3 }, { name: 'deltaY', side: side() }]);
      const now = shape(p);
      assert.ok(now.every((v, i) => Math.abs(v - (k ? last[i] : before[i])) < 0.02), `${t}: ${now}`);
      for (const q of p.params) q.expr = num(Math.round(rnd() * 6));
      var last = shape(p);
    }
  }
});
