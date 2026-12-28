// v004.3: booleans kept between refreshes — the same solids as computed afresh, computed
// again only when something in them changes.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num, parse } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import * as G from '../web/js/core/geometry.js';
import { computeCsg, csgRoots, CsgCache } from '../web/js/core/csg.js';
import { meshKey } from '../web/js/core/meshkey.js';

async function manifold() {
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  const w = await Module();
  w.setup();
  return w;
}

/** Volume and box of a result in world coordinates. */
function measure({ mesh, frame }) {
  const P = [];
  for (let i = 0; i < mesh.positions.length; i += 3) P.push(G.applyPoint(frame, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]));
  let v = 0;
  const I = mesh.indices;
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [P[I[i]], P[I[i + 1]], P[I[i + 2]]];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return [v, ...[0, 1, 2].flatMap((k) => [Math.min(...P.map((p) => p[k])), Math.max(...P.map((p) => p[k]))])];
}

function plate() {
  const p = M.newProject();
  p.fn = num(24);
  const base = M.insert(p, M.makeNode(p, 'cube'));
  base.size = [num(30), num(20), num(4)];
  const hole = M.insert(p, M.makeNode(p, 'cylinder'));
  hole.r = num(3);
  hole.translate = [num(5), num(0), num(0)];
  const diff = M.wrap(p, [base.id, hole.id], 'difference');
  return { p, base, hole, diff };
}

test('equal meshes have the same key, different ones do not', () => {
  assert.equal(meshKey(G.cylinderMesh(10, 2, 2, true, 24)), meshKey(G.cylinderMesh(10, 2, 2, true, 24)));
  assert.notEqual(meshKey(G.cylinderMesh(10, 2, 2, true, 24)), meshKey(G.cylinderMesh(10, 2.001, 2.001, true, 24)));
});

test('kept results equal fresh ones: loop copies, turned, mirrored, scaled', async () => {
  const wasm = await manifold();
  for (const kind of ['for', 'mirror', 'scale']) {
    const { p, diff } = plate();
    diff.rotate = [num(20), num(30), num(40)];
    const c = M.wrap(p, [diff.id], kind);
    c.translate = [num(7), num(-3), num(2)];
    if (kind === 'for') { c.translate[0] = parse('i * 40'); c.rotate[2] = parse('i * 25'); }
    if (kind === 'mirror') { c.axis = 'x'; c.keep = true; }
    if (kind === 'scale') c.factor = [num(2), num(1), num(0.5)];
    const scene = M.evaluateScene(p);
    const cache = new CsgCache();
    const fresh = computeCsg(scene, wasm);
    for (const pass of [1, 2]) {
      const kept = computeCsg(scene, wasm, cache);
      assert.equal(kept.size, fresh.size);
      for (const root of csgRoots(scene)) {
        const a = measure(fresh.get(root)), b = measure(kept.get(root));
        a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-2 + Math.abs(v) * 1e-5, `${kind}, pass ${pass}: ${a} / ${b}`));
        assert.deepEqual(kept.get(root).members, fresh.get(root).members);
      }
    }
    if (kind === 'for') assert.equal(cache.computed, 1, 'the three copies are one computation');
  }
});

test('computed again only when something inside changes', async () => {
  const wasm = await manifold();
  const { p, base, hole, diff } = plate();
  const cache = new CsgCache();
  const run = () => { computeCsg(M.evaluateScene(p), wasm, cache); return cache.computed; };
  assert.equal(run(), 1);
  assert.equal(run(), 1);
  diff.translate = [num(9), num(1), num(0)];
  assert.equal(run(), 1, 'moved as a whole');
  hole.r = num(4);
  assert.equal(run(), 2, 'a size');
  hole.translate[0] = num(6);
  assert.equal(run(), 3, 'a place');
  hole.visible = false;
  assert.equal(run(), 4, 'hidden');
  hole.visible = true;
  assert.equal(run(), 4, 'back to a result still kept');
  base.visible = false; // the hole becomes the base
  assert.equal(run(), 5);
});

test('the cache drops the least recently used', () => {
  const c = new CsgCache(2);
  c.set('a', { mesh: null }); c.set('b', { mesh: null });
  c.get('a');
  c.set('c', { mesh: null });
  assert.deepEqual([...c.map.keys()], ['a', 'c']);
});
