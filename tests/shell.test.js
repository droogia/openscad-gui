// v003.0: Shell — a profile becomes a wall of thickness t (Manifold CrossSection).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellProfile } from '../web/js/core/shell.js';
import * as P2 from '../web/js/core/polygon2d.js';

let wasm = null;
async function manifold() {
  if (wasm) return wasm;
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  wasm = await Module();
  wasm.setup();
  return wasm;
}
const box = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
};
const has = (pts, x, y) => pts.some((p) => Math.abs(p[0] - x) < 1e-3 && Math.abs(p[1] - y) < 1e-3);

test('shell: a revolved cup, open at the top — wall, bottom through the axis, rim', async () => {
  const w = await manifold();
  const cup = [[0, 0], [20, 0], [20, 40], [0, 40]];
  const r = shellProfile(w, cup, { t: 2, openTop: true, revolved: true });
  assert.deepEqual(r.warnings, []);
  const p = r.points;
  assert.deepEqual(box(p), [0, 20, 0, 40]);
  for (const [x, y] of [[0, 0], [20, 0], [20, 40], [18, 40], [18, 2], [0, 2]]) assert.ok(has(p, x, y), `${x}, ${y}`);
  assert.equal(p.length, 6);
  // area: the outline minus the inside (18 × 38)
  assert.ok(Math.abs(Math.abs(P2.area(p)) - (20 * 40 - 18 * 38)) < 1e-6);
  assert.ok(p.every(([x]) => x >= 0));
});

test('shell: a thicker bottom; open top and bottom (a tube); closed all round (revolved)', async () => {
  const w = await manifold();
  const cup = [[0, 0], [20, 0], [20, 40], [0, 40]];
  const r = shellProfile(w, cup, { t: 2, bottom: 5, openTop: true, revolved: true });
  assert.ok(has(r.points, 0, 5) && has(r.points, 18, 5));
  const tube = shellProfile(w, cup, { t: 2, openTop: true, openBottom: true, revolved: true });
  assert.deepEqual(box(tube.points), [18, 20, 0, 40]);
  // closed all round: a C touching the axis, which revolves into a sealed hollow
  const sealed = shellProfile(w, cup, { t: 2, revolved: true });
  assert.equal(sealed.points.length, 8);
  assert.ok(has(sealed.points, 0, 38) && has(sealed.points, 0, 2) && has(sealed.points, 18, 38));
  assert.throws(() => shellProfile(w, cup, { t: 25, openTop: true, revolved: true }), /thicker than the object/);
  assert.throws(() => shellProfile(w, cup, { t: 2, bottom: 1, openTop: true, revolved: true }), /thinner than the wall/);
});

test('shell: a bottle — the opening is the neck, the shoulders stay', async () => {
  const w = await manifold();
  // body radius 20 up to 30, shoulder to the neck radius 6 at 40, neck up to 50
  const bottle = [[0, 0], [20, 0], [20, 30], [6, 40], [6, 50], [0, 50]];
  const r = shellProfile(w, bottle, { t: 1.5, openTop: true, revolved: true });
  assert.deepEqual(r.warnings, []);
  assert.ok(has(r.points, 4.5, 50) && has(r.points, 6, 50));          // the rim of the neck
  assert.ok(has(r.points, 18.5, 29.228) && has(r.points, 4.5, 39.228)); // the inside of the shoulder
  assert.ok(has(r.points, 0, 1.5));
});

test('shell: a prism outline needs an opening; with one it is a U', async () => {
  const w = await manifold();
  const sq = [[0, 0], [30, 0], [30, 20], [0, 20]];
  assert.throws(() => shellProfile(w, sq, { t: 2 }), /closed ring/);
  const u = shellProfile(w, sq, { t: 2, openTop: true });
  assert.deepEqual(box(u.points), [0, 30, 0, 20]);
  assert.equal(u.points.length, 8);
  assert.ok(Math.abs(Math.abs(P2.area(u.points)) - (600 - 26 * 18)) < 1e-6);
  // a pointed top cannot open
  const tri = shellProfile(w, [[0, 0], [20, 0], [0, 30]], { t: 1, openTop: true, revolved: true });
  assert.match(tri.warnings[0], /too narrow/);
});
