// v001.16: rotation between two directions (lay flat), the project of a selection
// (export selection), undo history labels.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import * as G from '../web/js/core/geometry.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

test('rotationBetween turns a direction onto another (also the opposite one)', () => {
  const cases = [[[1, 0, 0], [0, 0, -1]], [[0, 0, 1], [0, 0, -1]], [[0, 0, -1], [0, 0, -1]], [[1, 2, 3], [-3, 0.5, 1]], [[0, 1, 0], [0, -1, 0]]];
  for (const [a, b] of cases) {
    const R = G.rotationBetween(a, b);
    const l = Math.hypot(...b);
    assert.ok(close(G.applyDir(R, a).map((v) => v / Math.hypot(...a)), b.map((v) => v / l)), `${a} → ${b}`);
    assert.ok(Math.abs(G.det3(R) - 1) < 1e-9, 'a proper rotation');
  }
  // with euler angles, as lay flat writes them
  const R = G.multiply(G.rotationBetween([1, 0, 0], [0, 0, -1]), G.rotationXYZ([10, 20, 30]));
  assert.ok(close(G.rotationXYZ(G.eulerFromMatrix(R)), R));
});

test('selectionProject: only the selected objects, still placed by what is around them', () => {
  const { project: p } = importScad(`w = 10;
translate([100, 0, 0]) rotate([0, 0, 90]) {
    cube(w);
    difference() {
        translate([20, 0, 0]) cube(5);
        // Hole
        translate([21, 1, -1]) cylinder(r = 1, h = 9);
    }
}
sphere(3);
`);
  const hole = [...M.walk(p.root)].find(({ node }) => node.name === 'Hole').node;
  const q = M.selectionProject(p, [hole.id]);
  const t = generate(q).text;
  assert.match(t, /w = 10;/);                                       // parameters kept
  assert.match(t, /translate\(\[100, 0, 0\]\)\s*\n\s*rotate\(\[0, 0, 90\]\)/); // placement kept
  assert.doesNotMatch(t, /sphere|difference|cube/);                  // nothing else
  assert.match(t, /cylinder\(h = 9, r = 1/);
  assert.equal(p.root.length, 2);                                    // the project itself is unchanged
});

test('undo history keeps a label per step', () => {
  const H = new M.History(3);
  for (const k of [1, 2, 3, 4]) H.push(JSON.stringify({ k }), `Step ${k}`);
  assert.deepEqual(H.labels, ['Step 2', 'Step 3', 'Step 4']);        // the limit drops the oldest
  let cur = { k: 5 };
  cur = H.undo(cur); cur = H.undo(cur);
  assert.deepEqual(cur, { k: 3 });
  assert.deepEqual(H.labels, ['Step 2']);
  assert.deepEqual(H.futureLabels, ['Step 4', 'Step 3']);
  cur = H.redo(cur);
  assert.deepEqual(H.labels, ['Step 2', 'Step 3']);
  H.push('{}', 'New');
  assert.deepEqual(H.futureLabels, []);
  void num;
});
