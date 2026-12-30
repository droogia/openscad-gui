// v005.1: pieces that belong together, in Make parametric.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../web/js/core/model.js';
import { num } from '../web/js/core/expr.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { apart, relate } from '../web/js/core/relate.js';

const text = (p) => generate(p).text;
const leaves = (p) => [...M.walk(p.root)].map(({ node }) => node).filter((n) => !n.children);
/** groups: { name: [the pieces, by their order in the file] } */
const go = (src, groups, opts = {}) => {
  const p = importScad(src).project, l = leaves(p);
  const r = relate(p, p.root[0].id, { ...opts, groups: Object.entries(groups).map(([name, ix]) => ({ name, ids: ix.map((i) => l[i].id) })) });
  assert.ok(apart(r.start, r.project, {}, r.notes.moved) < 1e-3, text(r.project));
  const t = text(r.project);
  assert.equal(text(importScad(t).project), t); // it reads back the same
  return { r, t, v: Object.fromEntries(r.params.map((q) => [q.name, q.value])) };
};
const set = (p, name, v) => { const q = JSON.parse(JSON.stringify(p)); q.params.find((x) => x.name === name).expr = num(v); return q; };
/** The middles of the drawn pieces along an axis, of one type and role. */
const at = (p, type, role, k = 1) => M.evaluateScene(p).instances.filter((i) => i.mesh && i.node.type === type && i.role === role).map((i) => { const Q = i.mesh.positions, V = []; for (let q = 0; q < Q.length; q += 3) V.push(i.world[k] * Q[q] + i.world[4 + k] * Q[q + 1] + i.world[8 + k] * Q[q + 2] + i.world[12 + k]); return +((Math.min(...V) + Math.max(...V)) / 2).toFixed(3); }).sort((a, b) => a - b);

// a foot: a block, a rounded end, a screw hole; s: which end
const foot = (s) => `translate([0, ${s * 35}, 4]) cube([12, 10, 4], center = true); translate([0, ${s * 40}, 2]) cylinder(h = 4, d = 12, $fn = 60);`;
const screw = (s) => `translate([0, ${s * 37}, -1]) cylinder(h = 12, d = 4, $fn = 60);`;
const plate = 'translate([0, 0, 1]) cube([40, 100, 2], center = true);';

test('one number moves the whole of a group, solids and cuts', () => {
  const { r, v } = go(`difference() { union() { ${plate} ${foot(1)} } ${screw(1)} }`, { foot: [1, 2, 3] });
  assert.equal(v.foot_from_end, 10);
  assert.equal(v.foot_hole_from_axis_y, 3);
  assert.equal(Object.keys(v).filter((k) => /^foot(_boss)?_from/.test(k)).length, 1);
  const q = set(r.project, 'foot_from_end', 15);
  assert.deepEqual([at(q, 'cube', 'solid'), at(q, 'cylinder', 'solid'), at(q, 'cylinder', 'subtract')], [[0, 30], [35], [32]]);
  // it stands on the plate, the hole goes through from below
  assert.deepEqual(at(set(r.project, 'body_z', 5), 'cube', 'solid', 2), [2.5, 7]);
});

test('the copy at the other end is found: chosen or not, single pieces or a loop', () => {
  const two = `difference() { union() { ${plate} ${foot(1)} ${foot(-1)} } `;
  for (const [src, ix] of [[`${two} ${screw(1)} ${screw(-1)} }`, [1, 2, 5]], [`${two} ${screw(1)} ${screw(-1)} }`, [1, 2, 3, 4, 5, 6]],
    [`${two} for (i = [-37, 37]) translate([0, i, -1]) cylinder(h = 12, d = 4, $fn = 60); }`, [1, 2, 5]]]) {
    const { r, t } = go(src, { foot: ix });
    assert.equal(r.groups[0].copies, 2);
    assert.equal((t.match(/mirror\(\[0, mirrored, 0\]\)/g) || []).length, 2);
    const q = set(r.project, 'foot_from_end', 15);
    assert.deepEqual([at(q, 'cube', 'solid'), at(q, 'cylinder', 'solid'), at(q, 'cylinder', 'subtract')], [[-30, 0, 30], [-35, 35], [-32, 32]]);
    assert.deepEqual(at(set(r.project, 'body_y', 140), 'cylinder', 'subtract'), [-57, 57]);
  }
  // without loops: only what was chosen
  const { r } = go(`${two} ${screw(1)} ${screw(-1)} }`, { foot: [1, 2, 5] }, { loops: false });
  assert.equal(r.groups[0].copies, 1);
  assert.deepEqual(at(set(r.project, 'foot_from_end', 15), 'cylinder', 'subtract'), [-37, 32]);
});

test('a shape that is not symmetric is mirrored too', () => {
  const L = (m) => `${m} linear_extrude(height = 5) polygon([[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [0, 8]]);`;
  const { r } = go(`union() { cube([100, 60, 4], center = true); translate([30, 5, 2]) ${L('')} translate([33, 9, 7]) cylinder(h = 3, d = 2, $fn = 60);
    translate([-30, 5, 2]) linear_extrude(height = 5) polygon([[0, 0], [-10, 0], [-10, 2], [-2, 2], [-2, 8], [0, 8]]); translate([-33, 9, 7]) cylinder(h = 3, d = 2, $fn = 60); }`, { hook: [1, 2] });
  assert.equal(r.groups[0].copies, 2);
});

test('repeated in a row and mirrored: a count, a pitch, one place', () => {
  const clip = (x, y) => `translate([${x}, ${y}, 4]) cube([10, 6, 4], center = true); translate([${x}, ${y}, 6]) cylinder(h = 2, d = 5, $fn = 60);`;
  const { r, v } = go(`union() { cube([120, 80, 4], center = true); ${[-40, 0, 40].flatMap((x) => [-25, 25].map((y) => clip(x, y))).join('\n')} }`, { clip: [1, 2] });
  assert.deepEqual([r.groups[0].copies, v.clip_count, v.clip_pitch, v.clip_from_end], [6, 3, 40, 15]);
  assert.equal(at(set(r.project, 'clip_count', 2), 'cylinder', 'solid').length, 4);
  assert.deepEqual(at(set(r.project, 'clip_from_end', 13), 'cylinder', 'solid'), [-27, -27, -27, 27, 27, 27]);
});

test('several groups, with loops inside them, beside pieces of their own', () => {
  const hole = (x, y, d = 2) => `translate([${x}, ${y}, 0]) cylinder(h = 8, d = ${d}, center = true, $fn = 60);`;
  const { r, t, v } = go(`difference() { cube([100, 60, 6], center = true); translate([30, 10, 2]) cube([20, 10, 4], center = true); ${hole(25, 10)} ${hole(35, 10)} ${hole(-30, -10, 10)} ${hole(-30, -3)} ${hole(0, 20)} }`, { opening: [1, 2, 3], lock: [4, 5] });
  assert.deepEqual([v.opening_from_end, v.opening_from_side, v.opening_hole_pitch, v.lock_from_end, v.lock_hole_from_axis_y, v.hole_from_end], [15, 10, 10, 20, 7, 10]);
  assert.match(t, /opening_hole_pitch \/ 2/);
  assert.deepEqual(at(set(r.project, 'opening_from_side', 20), 'cylinder', 'subtract', 0), [-30, -30, 0, 15, 25]);
  assert.deepEqual(r.pieces.filter((x) => x.group !== undefined).map((x) => x.base), ['opening', 'lock']);
  assert.equal(r.pieces.filter((x) => x.of === 0).length, 2);
});

test('the main solid cannot be in a group, nor a piece in two; its pieces can be left as they are', () => {
  const src = `difference() { union() { ${plate} ${foot(1)} } ${screw(1)} }`;
  const a = go(src, { foot: [0] });
  assert.match(a.r.groups[0].problem, /main solid/);
  const b = go(src, { foot: [1, 2], other: [2] });
  assert.ok(!b.r.groups[0].problem && b.r.groups[1].problem);
  const c = go(src, { foot: [1, 2, 3] }), hole = c.r.pieces.find((x) => x.base === 'foot_hole');
  const d = go(src, { foot: [1, 2, 3] }, { skip: new Set([hole.key]) });
  assert.ok(!Object.keys(d.v).some((k) => k.startsWith('foot_hole')));
  assert.deepEqual(at(set(d.r.project, 'foot_from_end', 15), 'cylinder', 'subtract'), [32]);
});

test('a piece that stands on the main solid grows upwards', () => {
  const { r } = go('union() { cube([40, 40, 4], center = true); translate([5, 5, 2]) cylinder(h = 6, d = 8, $fn = 60); }', {});
  assert.deepEqual(at(set(r.project, 'boss_h', 10), 'cylinder', 'solid', 2), [9]);
});

// ---- v005.1-dev2

test('places are measured from the axis of rotation, unless the user says not to', () => {
  const src = `difference() { union() { ${plate} ${foot(1)} } ${screw(1)} }`;
  const { r, v } = go(src, { foot: [1, 2, 3] });
  assert.ok(r.groups[0].axis.on);
  // the block ends at the axis whatever the sizes are
  const q = set(set(r.project, 'foot_y', 16), 'foot_boss_d', 20);
  assert.deepEqual([at(q, 'cube', 'solid'), at(q, 'cylinder', 'solid')], [[0, 32], [40]]);
  assert.ok(!Object.keys(v).some((k) => /^foot_(block|hole)_from_end/.test(k)));
  const p = importScad(src).project, l = leaves(p), s = relate(p, p.root[0].id, { groups: [{ name: 'foot', ids: [1, 2, 3].map((i) => l[i].id), axis: false }] });
  assert.ok(!s.groups[0].axis.on && s.params.some((x) => x.name === 'foot_hole_from_end'));
});

test('an axis along X or Y: the height is measured to it too', () => {
  // a hinge: a barrel along X on a block that stands on the plate
  const { v, r } = go(`difference() { union() { cube([80, 60, 4], center = true); translate([20, 24, 6]) cube([20, 12, 8], center = true); translate([20, 24, 10]) rotate([0, 90, 0]) cylinder(h = 20, d = 12, center = true, $fn = 60); }
    translate([20, 24, 10]) rotate([0, 90, 0]) cylinder(h = 22, d = 5, center = true, $fn = 60); }`, { hinge: [1, 2, 3] });
  assert.equal(v.hinge_beyond_top, 8);
  assert.equal(v.hinge_from_end, 6);
  const q = set(r.project, 'hinge_beyond_top', 11);
  assert.deepEqual([at(q, 'cylinder', 'solid', 2), at(q, 'cylinder', 'subtract', 2)], [[15], [15]]);
});

test('two axes that say the same are none; the largest piece is used', () => {
  const { r } = go('difference() { cube([100, 60, 6], center = true); translate([30, 10, 2]) cube([20, 10, 4], center = true); translate([25, 10, 0]) cylinder(h = 8, d = 2, center = true); translate([35, 10, 0]) cylinder(h = 8, d = 2, center = true); }', { opening: [1, 2, 3] });
  assert.equal(r.groups[0].axis.on, false);
});

test('a feature in the middle can have a number there', () => {
  const src = `difference() { union() { ${plate} ${foot(1)} } ${screw(1)} }`, p = importScad(src).project, l = leaves(p);
  const r = relate(p, p.root[0].id, { groups: [{ name: 'foot', ids: [1, 2, 3].map((i) => l[i].id), middle: true }] });
  assert.ok(apart(r.start, r.project, {}, r.notes.moved) < 1e-3 && r.groups[0].middle);
  const q = set(r.project, 'foot_off_x', 6);
  assert.deepEqual([at(q, 'cube', 'solid', 0), at(q, 'cylinder', 'solid', 0), at(q, 'cylinder', 'subtract', 0)], [[0, 6], [6], [6]]);
});

test('the width of an outline has a name in a feature, and only there', () => {
  const shape = (x, y) => `translate([${x}, ${y}, 2]) linear_extrude(height = 5) polygon([[0, 0], [10, 0], [10, 3], [6, 8], [0, 8]]);`;
  const src = `union() { cube([100, 60, 4], center = true); ${shape(30, 5)} translate([32, 18, 2]) cube([4, 4, 3]); }`;
  const { r, v, t } = go(src, { hook: [1, 2] });
  assert.deepEqual([v.hook_x, v.hook_y], [10, 8]);
  assert.match(t, /Width of an outline/);
  assert.ok(!go(src, {}).r.params.some((q) => /outline/.test(q.desc || '')));
  assert.ok(!/[+-] (8|10)\b/.test(t.slice(t.indexOf('union()'))));
});

test('measures almost the same are pointed out, and made one when asked', () => {
  const src = `difference() { union() { ${plate} translate([0, 35, 4]) cube([12, 10, 4], center = true); translate([0, 40, 2]) cylinder(h = 4.4, d = 11.6, $fn = 60); } ${screw(1)} }`;
  const p = importScad(src).project, l = leaves(p), groups = [{ name: 'foot', ids: [1, 2, 3].map((i) => l[i].id) }], id = p.root[0].id;
  const a = relate(p, id, { groups });
  assert.deepEqual(a.near.map((x) => x.list.map((q) => q.value)), [[4, 4.4], [11.6, 12]]);
  assert.equal(relate(p, id, { groups, tol: 0.2 }).near.length, 0);
  assert.equal(relate(p, id, {}).near.length, 0); // only in features
  const b = relate(p, id, { groups, same: [{ ids: a.near[1].ids, name: 'foot_width', value: 12 }] });
  assert.ok(apart(b.start, b.exact, {}, b.notes.moved) < 1e-3);
  assert.equal(b.near.length, 1);
  assert.deepEqual(b.one.map((u) => [u.name, u.value, u.was.length]), [['foot_width', 12, 2]]);
  const t = text(b.project);
  assert.match(t, /cube\(\[foot_width, foot_y, foot_z\]/);
  assert.match(t, /d = foot_width/);
  assert.equal(text(importScad(t).project), t);
  assert.ok(!b.project.params.some((q) => ['foot_x', 'foot_boss_d'].includes(q.name)));
});
