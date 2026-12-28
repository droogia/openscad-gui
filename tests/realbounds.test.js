// v004.3: the box of a cut object is the box of what is left (Drop to bed, Align, sizes).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num, parse } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { computeCsg, CsgCache } from '../web/js/core/csg.js';

/** A plate 0.8 thick and a ball cut at Z = 0: the lowest point is the plate's, −0.4. */
function model() {
  const p = M.newProject();
  p.fn = num(32);
  const plate = M.insert(p, M.makeNode(p, 'cube'));
  plate.size = [num(40), num(20), num(0.8)];
  const ball = M.insert(p, M.makeNode(p, 'sphere'));
  ball.r = num(5);
  const cut = M.insert(p, M.makeNode(p, 'cube'));
  cut.size = [num(20), num(20), num(20)];
  cut.translate[2] = num(-10);
  const dome = M.wrap(p, [ball.id, cut.id], 'difference');
  return { p, plate, dome };
}
async function scene(p) {
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  const w = await Module();
  w.setup();
  const s = M.evaluateScene(p);
  s.csg = computeCsg(s, w, new CsgCache());
  return s;
}

test('a difference, and a union or a loop around it: the box of the cut shape', async () => {
  const { p, plate, dome } = model();
  assert.ok(M.worldBounds(M.evaluateScene(p), dome).min[2] < -4.9, 'without the booleans: the base');
  assert.equal(M.worldBounds(await scene(p), dome).min[2], 0);
  const loop = M.wrap(p, [dome.id], 'for');
  loop.translate[0] = parse('i * 12');
  const all = M.wrap(p, [plate.id, loop.id], 'union');
  const s = await scene(p);
  const b = M.worldBounds(s, loop);
  assert.equal(b.min[2], 0);
  assert.ok(b.max[0] > 16.9 && b.max[0] <= 17 && b.min[0] < -16.9 && b.min[0] >= -17, `${b.min} ${b.max}`);
  assert.equal(M.worldBounds(s, all).min[2], -0.4);
});

test('a hidden object does not count, unless all are', async () => {
  const { p, plate, dome } = model();
  const all = M.wrap(p, [plate.id, dome.id], 'union');
  plate.visible = false;
  assert.equal(M.worldBounds(await scene(p), all).min[2], 0);
  dome.visible = false;
  assert.notEqual(M.worldBounds(await scene(p), all), null);
});

test('dropped by its box, the lowest point is 0 and the number is a clean one', async () => {
  const { p, plate, dome } = model();
  const all = M.wrap(p, [plate.id, dome.id], 'union');
  all.translate[2] = num(2);
  assert.equal(M.worldBounds(await scene(p), all).min[2], 1.6);
});
