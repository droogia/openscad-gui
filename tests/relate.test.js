import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../web/js/core/model.js';
import { num } from '../web/js/core/expr.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { apart, relate } from '../web/js/core/relate.js';
import Module from '../web/vendor/manifold/manifold.js';

const wasm = await Module();
wasm.setup();

const read = (t) => importScad(t).project;
const text = (p) => generate(p).text;
const go = (t, opts = {}) => { const p = read(t), r = relate(p, p.root[0].id, opts); assert.ok(r); assert.ok(apart(r.start, r.project, {}, r.notes.moved) < 1e-3, text(r.project)); return { p, r, t: text(r.project), v: Object.fromEntries(r.params.map((q) => [q.name, q.value])) }; };
const set = (p, name, v) => { const q = JSON.parse(JSON.stringify(p)); q.params.find((x) => x.name === name).expr = num(v); return q; };
/** The places of the cylinders, as [x, y], sorted. */
const holes = (p) => M.evaluateScene(p).instances.filter((i) => i.mesh && i.node.type === 'cylinder').map((i) => [i.world[12], i.world[13]].map((v) => +v.toFixed(3))).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

const plate = (inner, at = '') => `difference() { ${at} cube([100, 60, 6], center = true); ${inner} }`;

test('corner holes become one, measured from the edges, and follow the plate', () => {
  const { r, t, v } = go(plate([[-42, -22], [42, -22], [-42, 22], [42, 22]].map(([x, y]) => `translate([${x}, ${y}, 0]) cylinder(h = 8, d = 4, center = true);`).join('\n')));
  assert.deepEqual([v.body_x, v.body_y, v.body_z, v.hole_from_side, v.hole_from_end, v.hole_d], [100, 60, 6, 8, 8, 4]);
  assert.equal(r.notes.merged, 3);
  assert.equal((t.match(/cylinder\(/g) || []).length, 1);
  assert.match(t, /h = body_z \+ 2/);
  assert.deepEqual(holes(set(r.project, 'body_x', 140)), [[-62, -22], [-62, 22], [62, -22], [62, 22]]);
  assert.deepEqual(holes(set(r.project, 'hole_from_end', 10)), [[-42, -20], [-42, 20], [42, -20], [42, 20]]);
});

test('holes near the middle keep their pitch; even rows have a count', () => {
  const near = go(plate('translate([-10, 0, 0]) cylinder(h = 8, d = 3, center = true); translate([10, 0, 0]) cylinder(h = 8, d = 3, center = true);'));
  assert.equal(near.v.hole_pitch, 20);
  assert.deepEqual(holes(set(near.r.project, 'body_x', 200)), [[-10, 0], [10, 0]]);
  for (const [n, x0] of [[4, -30], [5, -30], [3, -35]]) {
    const row = go(plate(Array.from({ length: n }, (_, i) => `translate([${x0 + i * 15}, 20, 0]) cylinder(h = 8, d = 3, center = true);`).join('\n')));
    assert.equal(row.v.hole_count, n);
    assert.equal(row.v.hole_pitch, 15);
    assert.equal(holes(set(row.r.project, 'hole_count', n + 1)).length, n + 1);
  }
});

test('places from the nearest edge, depths, and flush faces', () => {
  const { r, t, v } = go(plate(`translate([-30, 12, 1.5]) cube([20, 10, 5], center = true);
    translate([46, 10, 0]) cylinder(h = 8, d = 3, center = true);`));
  assert.equal(v.pocket_from_side, 10);
  assert.equal(v.pocket_from_end, 13);
  assert.equal(v.pocket_depth, 4);
  assert.equal(v.hole_from_side, 4);
  const q = set(set(r.project, 'body_x', 120), 'body_z', 10), s = M.evaluateScene(q), pocket = s.instances.find((i) => i.node.type === 'cube' && i.role === 'subtract');
  assert.deepEqual([pocket.world[12], pocket.world[14]].map((x) => +x.toFixed(3)), [-40, 8.5]);
  assert.match(t, /pocket_depth \+ 1/);
});

test('the same number is shared only by the same kind of thing', () => {
  const { v } = go(plate(`translate([-30, 10, 0]) cylinder(h = 8, d = 6, center = true);
    translate([20, -5, 0]) cylinder(h = 8, d = 6, center = true);
    translate([30, 21, 0]) cylinder(h = 8, d = 3, center = true);`));
  assert.equal(v.body_z, 6);
  assert.deepEqual(Object.entries(v).filter(([k]) => /_d(_\d)?$/.test(k)).map(([, x]) => x), [6, 3]);
});

test('an object away from the middle is centred, the template with it; or left there', () => {
  const src = `difference() { translate([50, 30, 3]) cube([100, 60, 6], center = true); translate([8, 30, 3]) cylinder(h = 8, d = 4, center = true); }`;
  const p = read(src), T = M.makeNode(p, 'import');
  T.modifier = '%'; T.file = 'x.stl'; p.root.push(T);
  const r = relate(p, p.root[0].id);
  assert.deepEqual(r.notes.moved, [-50, -30, 0]);
  assert.deepEqual(r.project.root[1].translate.map((e) => e.v), [-50, -30, 0]);
  assert.match(text(r.project), /-body_x \/ 2 \+ hole_from_side/);
  const s = relate(p, p.root[0].id, { centre: false });
  assert.equal(s.notes.moved, null);
  assert.ok(apart(p, s.project) < 1e-3);
  assert.deepEqual(holes(set(s.project, 'body_x', 120)), [[8, 30]]); // the corner stays
});

test('an outlined body follows its size, with its corners; turned outlines are merged', () => {
  const src = `a = [[1, 0], [19, 0], [20, 1], [20, 39], [19, 40], [1, 40], [0, 39], [0, 1]];
b = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]];
c = [[4, 0], [6, 0], [6, 5], [0, 5], [0, 3], [4, 3]];
difference() { translate([-10, -20, 0]) linear_extrude(height = 5) polygon(a);
  translate([-8, -15, 3]) linear_extrude(height = 3) polygon(b);
  translate([2, 8, 3]) linear_extrude(height = 3) polygon(c); }`;
  const { r, t, v } = go(src);
  assert.equal(r.notes.profiles, 1);
  assert.equal(v.body_corner, 1);
  assert.match(t, /\[body_x - body_corner, 0\]/);
  const b = M.evaluateScene(set(r.project, 'body_y', 60)), w = b.instances.find((i) => i.role !== 'subtract' && i.mesh), ys = w.mesh.positions.filter((_, i) => i % 3 === 1).map((y) => y + w.world[13]);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [-30, 30]);
});

test('names, pieces left out, loops made before, and nothing to do', () => {
  const src = plate('translate([-30, 10, 0]) cylinder(h = 8, d = 6, center = true); translate([20, 21, 1]) cube([10, 5, 6], center = true);');
  const a = go(src), hole = a.r.pieces.find((x) => x.base === 'hole');
  const b = go(src, { names: { [hole.key]: 'pin' }, skip: new Set([a.r.pieces.find((x) => x.base === 'pocket').key]) });
  assert.ok('pin_d' in b.v && !Object.keys(b.v).some((k) => k.startsWith('pocket')));
  const c = go(`holes_pitch = 50; ${plate('for (i = [-1 : 2 : 1]) translate([i * holes_pitch / 2, 22, 0]) cylinder(h = 8, d = 3, center = true);')}`);
  assert.equal(c.v.hole_from_end, 8);
  assert.match(c.t, /i \* holes_pitch \/ 2/);
  assert.equal(relate(c.r.project, c.r.id), null); // again: no plain numbers left
  const d = read('rotate([0, 30, 0]) cube(5);');
  assert.equal(relate(d, d.root[0].id), null);
});

test('a round body, and pieces that stand on it', () => {
  const { r, v } = go(`union() { cylinder(h = 5, d = 40); translate([0, 0, 5]) cylinder(h = 10, d = 12);
    translate([0, 0, 15]) cylinder(h = 4, d1 = 12, d2 = 6); }`);
  assert.equal(v.body_d, 40);
  assert.equal(v.body_h, 5);
  assert.ok(Object.values(v).includes(6));
  assert.ok(r.params.length >= 5);
});

test('holes in the outline of the body keep their distance from the edges', () => {
  const p = M.newProject(), n = M.makeNode(p, 'prism'), pts = (l) => l.map(([x, y]) => [num(x), num(y)]);
  delete n.points; n.profile = 'plate'; n.h = num(3); n.center = false; n.translate = [-50, -20, 0].map(num);
  const sq = (x, y, s) => ({ points: pts([[x, y], [x, y + s], [x + s, y + s], [x + s, y]]) });
  M.addProfile(p, 'plate', pts([[0, 0], [100, 0], [100, 40], [0, 40]])).holes = [sq(5, 5, 10), sq(80, 5, 10), sq(45, 15, 10)];
  p.root.push(n);
  const r = relate(p, n.id);
  assert.ok(apart(r.start, r.project) < 1e-6);
  assert.equal(r.notes.holes, 3);
  assert.equal(r.project.profiles.length, 2); // the plate, and one square
  const at = (q) => M.evaluateScene(q).instances.filter((i) => i.mesh && i.role === 'subtract').map((i) => [i.world[12], i.world[13]].map((v) => +v.toFixed(3))).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(at(set(r.project, 'body_x', 120)), [[-55, -15], [-5, -5], [40, -15]]);
});

test('a rounded outline follows its size: a rectangle by offset, others point by point', () => {
  for (const [P, corner] of [[[[0, 0, 'r5'], [100, 0, 'r5'], [100, 40, 'r5'], [0, 40, 'r5']], 5], [[[0, 0, 'r5'], [100, 0, 'r3'], [100, 40], [50, 45, 'r9'], [0, 40]], undefined]]) {
    const p = M.newProject(), n = M.makeNode(p, 'prism'), H = Math.max(...P.map((q) => q[1]));
    delete n.points; n.profile = 'plate'; n.h = num(3); n.center = false; n.translate = [-50, -H / 2, 0].map(num);
    M.addProfile(p, 'plate', P.map(([x, y, k]) => [num(x), num(y), ...(k ? [k] : [])]));
    const c = M.makeNode(p, 'cylinder'), D = M.makeNode(p, 'difference');
    Object.assign(c, { h: num(5), r: num(2), translate: [40, 0, 1.5].map(num) });
    D.children.push(n, c); p.root.push(D);
    const area = (q) => { const i = M.evaluateScene(q, { wasm }).instances.find((x) => x.mesh && x.role !== 'subtract'), X = [], Q = i.mesh.positions; for (let k = 0; k < Q.length; k += 3) X.push(Q[k] + i.world[12]); return [Math.min(...X), Math.max(...X)].map((v) => +v.toFixed(2)); };
    const r = relate(p, D.id);
    assert.ok(apart(r.start, r.project, { wasm }) < 0.03);
    assert.equal(r.params.find((q) => q.name === 'body_corner')?.value, corner);
    const q = set(r.project, 'body_x', 140);
    assert.deepEqual(M.evaluateScene(q).errors, []);
    assert.deepEqual(area(q), [-70, 70]);
    assert.deepEqual(holes(q), [[60, 0]]);
  }
});
