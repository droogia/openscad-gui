// v005.0: rebuilding an imported STL — recognising its surfaces (clean, turned, rough),
// the primitives they become, setting it straight, and comparing the result with it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import * as G from '../web/js/core/geometry.js';
import { computeCsg } from '../web/js/core/csg.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';
import { recognise } from '../web/js/core/recognise.js';
import * as Rb from '../web/js/core/rebuild.js';
import { excessAt } from '../web/js/core/excess.js';
import { twice } from '../web/js/core/twice.js';
import { compare, modelTris, solidsOf, worldTris } from '../web/js/core/compare.js';

const close = (a, b, tol = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≠ ${b}`);
let wasm = null;
async function manifold() {
  if (!wasm) { const { default: Module } = await import('../web/vendor/manifold/manifold.js'); wasm = await Module(); wasm.setup(); }
  return wasm;
}

/** A plate 60×40×6 with its upright corners rounded (R 5), a boss Ø16 with a Ø8 hole through, a wall, a Ø4 cross hole, a blind Ø6 hole. */
function part() {
  const p = M.newProject();
  p.fn = num(48);
  const node = (type, at, set) => { const n = M.makeNode(p, type); n.translate = at.map(num); Object.assign(n, set); return n; };
  const pts = [[25, 15, 0], [-25, 15, 90], [-25, -15, 180], [25, -15, 270]].flatMap(([x, y, a]) => Array.from({ length: 13 }, (_, k) => { const t = ((a + k * 7.5) * Math.PI) / 180; return [num(x + 5 * Math.cos(t)), num(y + 5 * Math.sin(t))]; }));
  const u = M.makeNode(p, 'union');
  u.children = [node('prism', [0, 0, 3], { h: num(6), points: pts }), node('cylinder', [-10, 0, 11], { r: num(8), h: num(14) }), node('cube', [17.5, 0, 10], { size: [num(5), num(20), num(12)] })];
  const d = M.makeNode(p, 'difference');
  const cross = node('cylinder', [17.5, 0, 11], { r: num(2), h: num(40) }); cross.rotate = [num(90), num(0), num(0)];
  d.children = [u, node('cylinder', [-10, 0, 8], { r: num(4), h: num(30) }), cross, node('cylinder', [5, 12, 5], { r: num(3), h: num(6) })];
  p.root = [d];
  return p;
}
async function meshOf(p) { const s = M.evaluateScene(p, { wasm: await manifold() }); const [r] = computeCsg(s, wasm).values(); return { mesh: r.mesh, world: r.frame }; }
/** As a file has it: no shared points, 32-bit numbers. */
const asStl = ({ mesh, world }) => { const T = worldTris(mesh, world); return { positions: Float32Array.from(T.flat(2)), indices: Array.from({ length: T.length * 3 }, (_, i) => i) }; };
const flat = (R, n, d) => R.surfaces.filter((s) => s.kind === 'flat' && s.n.every((v, k) => Math.abs(v - n[k]) < 1e-3) && Math.abs(s.d - d) < 0.02)[0];
const holes = (R) => R.surfaces.filter((s) => s.kind === 'round' && s.full && s.hole).map((s) => +(2 * s.r).toFixed(2)).sort((a, b) => a - b);
const lib = () => ({ file: 'rounded.scad', like: null });

test('the surfaces of a part are found, as drawn and turned', async () => {
  const m = asStl(await meshOf(part()));
  for (const world of [G.identity(), G.multiply(G.translation([7, -3, 2]), G.rotationXYZ([20, -35, 50]))]) {
    const R = recognise(m, world);
    close(R.share, 1, 1e-6);
    assert.deepEqual(holes(R), [4, 6, 8]);
    const bosses = R.surfaces.filter((s) => s.kind === 'round' && !s.hole);
    assert.deepEqual(bosses.map((s) => (s.full ? 'full' : Math.round(s.span))).sort(), [90, 90, 90, 90, 'full']);
    for (const s of bosses) close(s.r, s.full ? 8 : 5, 1e-3);
  }
});

test('a rough STL too: 0.02 mm of noise', async () => {
  const m = asStl(await meshOf(part()));
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const moved = new Map();
  for (let i = 0; i < m.positions.length; i += 3) {
    const k = [0, 1, 2].map((j) => m.positions[i + j].toFixed(4)).join();
    if (!moved.has(k)) moved.set(k, [rnd(), rnd(), rnd()].map((v) => v * 0.02));
    for (let j = 0; j < 3; j++) m.positions[i + j] += moved.get(k)[j];
  }
  const R = recognise(m, G.rotationXYZ([0, 0, 25]));
  const full = R.surfaces.filter((s) => s.kind === 'round' && s.full);
  assert.equal(full.length, 4);
  for (const s of full) close(Rb.snapValue(2 * s.r), [16, 8, 6, 4].reduce((a, b) => (Math.abs(b - 2 * s.r) < Math.abs(a - 2 * s.r) ? b : a)), 1e-9);
});

test('regular prisms, cones and spheres', async () => {
  const p = M.newProject();
  p.fn = num(40);
  const hex = M.makeNode(p, 'cylinder'); Object.assign(hex, { r: num(4), h: num(5), fn: num(6), regular: true });
  const mesh = (n) => asStl(M.evaluateScene({ ...p, root: [n] }).instances[0]);
  const R = recognise(mesh(hex));
  const s = R.surfaces.find((x) => x.kind === 'round');
  assert.equal(s.sides, 6);
  close(s.r, 4, 1e-3);
  const pr = Rb.cylinderFrom(R, s);
  assert.equal(pr.turn, 0);
  close(pr.numbers.find((x) => x.label === 'Across flats').value, 6.93, 1e-9);
  // not walls: every facet of a sphere or a cone belongs to a curved surface
  const cone = M.makeNode(p, 'cylinder'); Object.assign(cone, { r1: num(10), r2: num(5), h: num(20), taper: true });
  for (const n of [M.makeNode(p, 'sphere'), cone]) assert.equal(recognise(mesh(n)).surfaces.filter((x) => x.kind === 'round').length, 0);
});

test('rounding to the values meant', () => {
  assert.equal(Rb.snapValue(7.998), 8);
  assert.equal(Rb.snapValue(3.25), 3.25);   // 3.3 would be 0.05 off
  close(Rb.snapValue(22.655), 22.655, 0.0051);
  assert.equal(Rb.snapValue(8.357), 8.35);
  assert.equal(Rb.snapValue(1.2347, 0), 1.235);
});

test('a part rebuilt click by click is the part', async () => {
  const src = asStl(await meshOf(part())), R = recognise(src), p = M.newProject();
  p.fn = num(48);
  let body = null;
  const put = (pr) => { const n = Rb.nodeFrom(p, pr, { lib }); body = Rb.place(p, n, body, pr.cut); return n; };
  // the plate: its top gives the outline, the thickness and the rounded edges
  const base = Rb.boxFrom(R, [flat(R, [0, 0, 1], 6)], false);
  assert.deepEqual(base.hi.map((v, k) => v - base.lo[k]), [60, 40, 6]);
  close(base.rounding.r, 5, 1e-3);
  assert.equal(Rb.edgesText(base.rounding.edges), '"z"');
  const n = put(base);
  assert.deepEqual([n.module, n.args.size, n.args.rounding, n.args.edges], ['rcube', '[60, 40, 6]', '5', '"z"']);
  // the wall: through the cross hole, down to the bottom of the plate
  const wall = put(Rb.boxFrom(R, [flat(R, [0, 0, 1], 16)], false));
  assert.deepEqual(wall.size.map((e) => e.v), [5, 20, 16]);
  // the boss, from its top; then the holes
  const boss = Rb.wallOf(R, flat(R, [0, 0, 1], 18));
  put(Rb.cylinderFrom(R, boss));
  const cut = {};
  for (const s of R.surfaces.filter((x) => x.kind === 'round' && x.hole)) { const pr = Rb.cylinderFrom(R, s); assert.equal(pr.cut, true); cut[pr.d] = put(pr); }
  assert.equal(cut[8].h.v, 20); // 18 through, 1 more at each end
  assert.equal(cut[6].h.v, 5);  // 4 deep, 1 more only at its mouth
  close(cut[6].translate[2].v, 4.5, 1e-9);
  assert.deepEqual(cut[4].rotate.map((e) => Math.abs(e.v)), [90, 0, 0]);
  assert.equal(p.root.length, 1);
  assert.equal(p.root[0].type, 'difference');
  assert.equal(p.root[0].children[0].type, 'union');
  // (the rounded plate as OpenSCAD draws it)
  const plate = M.evaluateScene(part()).instances.find((i) => i.node.type === 'prism').mesh;
  const scene = M.evaluateScene(p, { wasm, libMesh: () => plate });
  scene.csg = computeCsg(scene, wasm);
  const r = compare(worldTris(src), modelTris(solidsOf(scene), wasm), 0.1);
  assert.equal(r.missing.length + r.extra.length, 0);
  close(r.share, 1, 1e-6);
  close(r.volumes[1] / r.volumes[0], 1, 1e-3);
  // the source can be read back, the template included
  const t = M.makeNode(p, 'import'); t.file = 'part.stl'; t.modifier = '%'; p.root.unshift(t);
  assert.ok(Rb.isTemplate(t));
  const text = generate(p).text;
  assert.match(text, /%import\("part\.stl"\);/);
  const back = importScad(text).project;
  assert.equal(generate(back).text, text);
  assert.ok(Rb.isTemplate(back.root[0]));
  assert.equal(Rb.bodyOf(back).type, 'difference');
});

test('comparing: what is missing, what is too much', async () => {
  const box = (s, at = [0, 0, 0]) => worldTris(G.cubeMesh(s, false), G.translation(at));
  let r = compare(box([20, 20, 10]), box([20, 20, 8]));
  assert.ok(r.missing.length && !r.extra.length);
  close(r.worst.d, 2, 1e-6);
  r = compare(box([20, 20, 10]), box([20, 20, 10.05]));
  assert.equal(r.missing.length + r.extra.length, 0); // within 0.1
  r = compare(box([20, 20, 10]), box([23, 20, 10]));
  assert.ok(r.extra.length && !r.missing.length);
  close(r.worst.d, 3, 1e-6);
  // a hole not made yet is material too much; nothing made: all of it is missing
  const holed = asStl(await meshOf(part()));
  r = compare(worldTris(holed), []);
  assert.ok(r.missing.length && !r.extra.length);
  close(r.share, 0, 1e-6);
});

test('pockets, fillets, rounded edges', async () => {
  const p = M.newProject();
  p.fn = num(48);
  const a = M.makeNode(p, 'cube'), b = M.makeNode(p, 'cube');
  Object.assign(a, { size: [40, 30, 12].map(num), center: false }); Object.assign(b, { size: [20, 10, 20].map(num), center: false, translate: [5, 10, 4].map(num) });
  p.root = [a, b]; M.wrap(p, [a.id, b.id], 'difference');
  let R = recognise(asStl(await meshOf(p)));
  const floor = flat(R, [0, 0, 1], 4);
  assert.ok(Rb.looksCut(floor));
  assert.ok(!Rb.looksCut(flat(R, [0, 0, 1], 12)));
  const pr = Rb.boxFrom(R, [floor], true);
  assert.deepEqual([pr.lo, pr.hi], [[5, 10, 4], [25, 20, 13]]); // 1 above the rim, only there
  // a second face sets its side
  const two = Rb.boxFrom(R, [flat(R, [0, 0, 1], 12), flat(R, [0, 0, 1], 4)], false);
  assert.equal(two.hi[2], 4);
  // an L with a fillet inside (R 3) and a rounded edge outside (R 2), along Y
  const arc = (x, y, r, from, to, n = 8) => Array.from({ length: n + 1 }, (_, k) => { const t = ((from + ((to - from) * k) / n) * Math.PI) / 180; return [num(x + r * Math.cos(t)), num(y + r * Math.sin(t))]; });
  const q = M.newProject(), L = M.makeNode(q, 'prism');
  Object.assign(L, { h: num(30), center: false, points: [[num(0), num(0)], [num(40), num(0)], [num(40), num(4)], ...arc(7, 7, 3, 270, 180), [num(4), num(25)], ...arc(2, 23, 2, 90, 180)], rotate: [num(90), num(0), num(0)], translate: [num(0), num(30), num(0)] });
  R = recognise(asStl(M.evaluateScene({ ...q, root: [L] }).instances[0]));
  const [fil, edge] = [true, false].map((h) => Rb.edgeFrom(R, R.surfaces.find((s) => s.kind === 'round' && s.hole === h)));
  assert.deepEqual([fil.shape, fil.cut, fil.axisName, fil.q, fil.r, fil.l, fil.at], ['fillet', false, 'y', [1, 1], 3, 30, [4, 15, 4]]);
  assert.deepEqual([edge.shape, edge.cut, edge.axisName, edge.q, edge.r, edge.at], ['round_edge', true, 'y', [1, -1], 2, [0, 15, 25]]);
  // the floor goes on under the wall
  const base = Rb.boxFrom(R, [flat(R, [0, 0, 1], 4)], false);
  assert.deepEqual([base.lo, base.hi], [[0, 0, 0], [40, 30, 4]]);
});

test('the edges of rcube() in few words', () => {
  const e = (t) => { const F = { left: [-1, 0, 0], right: [1, 0, 0], front: [0, -1, 0], back: [0, 1, 0], bottom: [0, 0, -1], top: [0, 0, 1] }; return t.split('-').map((x) => F[x]).reduce((a, b) => a.map((v, k) => v + b[k])); };
  const top = ['top-front', 'top-back', 'top-left', 'top-right'].map(e), z = ['front-left', 'front-right', 'back-left', 'back-right'].map(e), bottom = top.map(([x, y, w]) => [x, y, -w]);
  assert.equal(Rb.edgesText([...top, ...z, ...bottom]), '"all"');
  assert.equal(Rb.edgesText(top), '"top"');
  assert.equal(Rb.edgesText([...z, ...top]), '["z", "top"]');
  assert.equal(Rb.edgesText([e('top-front')]), '"top-front"');
  assert.equal(Rb.edgesText([...z, e('top-front')]), '["z", "top-front"]');
});

test('setting the template straight', async () => {
  const m = asStl(await meshOf(part())), world = G.multiply(G.translation([7, -3, 2]), G.rotationXYZ([20, -35, 50]));
  let R = recognise(m, world);
  const info = { parent: G.identity(), world };
  const go = (D) => { const v = Rb.moved({ parent: G.identity(), world: info.world }, D); info.world = G.nodeMatrix(v.t, v.r); R = recognise(m, info.world); };
  // the largest flat face is the bottom
  go(Rb.turnDown(R, R.surfaces.filter((s) => s.kind === 'flat').sort((a, b) => b.area - a.area)[0]));
  close(R.box.min[2], 0, 1e-3);
  close(R.box.max[2], 18, 1e-3);
  const side = R.surfaces.filter((s) => s.kind === 'flat' && Math.abs(s.n[2]) < 0.01).sort((a, b) => b.area - a.area)[0];
  go(Rb.turnAlong(Rb.directionOf(R, side)));
  go(Rb.toOrigin(R.box, 'centre'));
  const s = R.box.max.map((v, k) => v - R.box.min[k]).sort((a, b) => b - a);
  [60, 40, 18].forEach((v, k) => close(s[k], v, 2e-3));
  close(R.box.max[0], -R.box.min[0], 1e-3);
  assert.equal(Rb.turnAlong([0, 0, 1]), null);
});

test('pieces go into the axes of the object they join', () => {
  const p = M.newProject(), u = M.makeNode(p, 'union'), d = M.makeNode(p, 'difference');
  u.children = [M.makeNode(p, 'cube')]; d.children = [u]; p.root = [d];
  d.translate = [num(10), num(0), num(0)]; d.rotate = [num(0), num(0), num(90)];
  const scene = M.evaluateScene(p), at = (n) => scene.nodes.get(n.id).world;
  const pr = { shape: 'cylinder', cut: true, axis: [0, 0, 1], at: [10, 5, 2], d: 3, h: 6, sides: 0, turn: 0 };
  const n = Rb.nodeFrom(p, pr);
  Rb.intoFrame(n, pr, Rb.frameFor(d, true, at));
  assert.deepEqual(n.translate.map((e) => e.v), [5, 0, 2]);
  assert.equal(Rb.place(p, n, d, true), d);
  const got = M.evaluateScene(p).nodes.get(n.id).world;
  [10, 5, 2].forEach((v, k) => close(got[12 + k], v, 1e-3));
});

// ---------------------------------------------------------------- outlines (v004.4-dev2)

const Ol = await import('../web/js/core/outline.js');
const xy = (o) => o.points.map((p) => p.slice(0, 2));
const kinds = (o) => o.points.map((p) => p[2] || '');

test('a hexagon crossed by a slot: its outline, or the hexagon alone', async () => {
  const p = M.newProject(), at = (n, v, set) => Object.assign(n, { translate: v.map(num) }, set);
  const d = M.makeNode(p, 'difference');
  d.children = [at(M.makeNode(p, 'cube'), [0, 0, 3.5], { size: [30, 12, 7].map(num) })];
  for (const x of [-8, 8]) {
    d.children.push(at(M.makeNode(p, 'cylinder'), [x, 0, 6.3], { r: num(6 / Math.cos(Math.PI / 6)), diameter: true, h: num(4), fn: num(6), regular: true }));
    d.children.push(at(M.makeNode(p, 'cube'), [x, 0, 6.3], { size: [7, 2, 4].map(num) }));
  }
  p.root = [d];
  const src = asStl(await meshOf(p)), R = recognise(src), floors = R.surfaces.filter((s) => s.kind === 'flat' && s.n[2] > 0.99 && Math.abs(s.d - 4.3) < 0.01);
  assert.equal(floors.length, 2);
  const [a, b] = floors.map((s) => Ol.outlineFrom(R, [s], true));
  assert.equal(a.points.length, 12);
  assert.deepEqual(a.points, b.points); // the same corner first: one profile for both
  assert.ok(!Ol.isRectangle(a));
  const hex = Ol.regularFrom(a);
  assert.deepEqual([hex.sides, hex.flats, hex.turn, hex.lo], [6, 6, 0, 4.3]);
  const q = M.newProject();
  assert.match(generate({ ...q, root: [Rb.nodeFrom(q, hex)] }).text, /d = 6 \/ cos\(30\)/);
  // the part from two outlines
  let body = null;
  for (const pr of [Ol.outlineFrom(R, [flat(R, [0, 0, 1], 7)], false), a, b]) body = Rb.place(q, Rb.nodeFrom(q, pr), body, pr.cut);
  assert.deepEqual(q.profiles.map((x) => x.name), ['Profile01', 'Profile02']);
  const scene = M.evaluateScene(q, { wasm });
  scene.csg = computeCsg(scene, wasm);
  const r = compare(worldTris(src), modelTris(solidsOf(scene), wasm), 0.05);
  assert.equal(r.missing.length + r.extra.length, 0);
  const text = generate(q).text;
  assert.equal(generate(importScad(text).project).text, text);
});

test('roundings of an outline become rounded points; holes', async () => {
  const p = M.newProject(), n = M.makeNode(p, 'prism');
  M.addProfile(p, 'plate', [[0, 0, 'r4'], [40, 0, 'r4'], [40, 10, 'r2'], [15, 10, 'r3'], [15, 30], [0, 30]].map(([x, y, k]) => [num(x), num(y), ...(k ? [k] : [])]));
  // a round hole, a slot with round ends, a square one
  p.profiles[0].holes = [[[5, 3, 'r2'], [9, 3, 'r2'], [9, 7, 'r2'], [5, 7, 'r2']], [[20, 3, 'r2'], [32, 3, 'r2'], [32, 7, 'r2'], [20, 7, 'r2']], [[4, 18], [9, 18], [9, 23], [4, 23]]].map((l) => ({ points: l.map(([x, y, k]) => [num(x), num(y), ...(k ? [k] : [])]) }));
  p.profiles[0].res = { step: 0.5, angle: 8 };
  delete n.points; Object.assign(n, { profile: 'plate', h: num(5), center: false, translate: [3, -2, 1].map(num) }); p.root = [n];
  const src = asStl(M.evaluateScene(p, { wasm: await manifold() }).instances[0]), R = recognise(src);
  const o = Ol.outlineFrom(R, [flat(R, [0, 0, 1], 6)], false);
  assert.deepEqual(xy(o), [[0, 0], [40, 0], [40, 10], [15, 10], [15, 30], [0, 30]]);
  assert.deepEqual(kinds(o), ['r4', 'r4', 'r2', 'r3', '', '']);
  assert.equal(o.holes.length, 2);  // the round one is left for a cylinder
  assert.match(o.notes.join(), /1 hole left out/);
  const slot = o.holes.find((h) => h[0][2]);
  assert.deepEqual(slot.map((q) => q[2]), ['r2', 'r2', 'r2', 'r2']);
  assert.equal(Ol.outlineFrom(R, [flat(R, [0, 0, 1], 6)], false, 0.1, { holes: 'all' }).holes.length, 3);
  assert.equal(Ol.outlineFrom(R, [flat(R, [0, 0, 1], 6)], false, 0.1, { holes: 'none' }).holes.length, 0);
  // seen from below and from the side it is the same solid
  for (const s of [flat(R, [0, 0, 1], 6), flat(R, [0, 0, -1], -1)]) {
    const q = M.newProject(), pr = Ol.outlineFrom(R, [s], false, 0.1, { holes: 'all' });
    q.root = [Rb.nodeFrom(q, pr)];
    const r = compare(worldTris(src), modelTris(solidsOf(M.evaluateScene(q, { wasm })), wasm), 0.1);
    assert.equal(r.missing.length + r.extra.length, 0);
  }
  const turned = recognise(src, G.rotationXYZ([0, 90, 30])), top = turned.surfaces.filter((s) => s.kind === 'flat').sort((a, b) => b.area - a.area)[0];
  const q = M.newProject(), pr = Ol.outlineFrom(turned, [top], false, 0.1, { holes: 'all' });
  q.root = [Rb.nodeFrom(q, pr)];
  const r = compare(worldTris(src, G.rotationXYZ([0, 90, 30])), modelTris(solidsOf(M.evaluateScene(q, { wasm })), wasm), 0.1);
  assert.equal(r.missing.length + r.extra.length, 0);
});

test('a turned part: its section through the axis', async () => {
  const p = M.newProject(), n = M.makeNode(p, 'revolve');
  p.fn = num(60);
  n.points = [[4, 0], [15, 0], [15, 3], [12, 6], [12, 14], [8, 14], [8, 25], [4, 25]].map((q) => q.map(num));
  const src = asStl(M.evaluateScene({ ...p, root: [n] }).instances[0]), W = G.multiply(G.translation([3, 4, 5]), G.rotationXYZ([90, 0, 0]));
  const R = recognise(src, W), s = R.surfaces.filter((x) => x.kind === 'round').sort((a, b) => b.area - a.area)[0], o = Ol.turnedFrom(R, s);
  assert.equal(o.points.length, 8);
  assert.deepEqual([...xy(o)].map((q) => q[0]).sort((a, b) => a - b), [4, 4, 8, 8, 12, 12, 15, 15]);
  const q = M.newProject(); q.fn = num(60);
  q.root = [Rb.nodeFrom(q, o)];
  const r = compare(worldTris(src, W), modelTris(solidsOf(M.evaluateScene(q, { wasm })), wasm), 0.1);
  assert.equal(r.missing.length + r.extra.length, 0);
  // a boss on a plate is not a turned part, a plain cylinder needs no profile
  const plate = recognise(asStl(await meshOf(part())));
  for (const x of plate.surfaces.filter((y) => y.kind === 'round')) assert.equal(Ol.turnedFrom(plate, x), null);
});

test('a lip inside a pocket is joined after the cut', async () => {
  const p = M.newProject(), box = (s, at) => Object.assign(M.makeNode(p, 'cube'), { size: s.map(num), center: false, translate: at.map(num) });
  const d = M.makeNode(p, 'difference'), u = M.makeNode(p, 'union');
  d.children = [box([40, 20, 8], [0, 0, 0]), box([30, 10, 6], [5, 5, 3])]; u.children = [d, box([4, 10, 2], [5, 5, 5])];
  p.root = [u];
  await manifold();
  const s0 = M.evaluateScene(p); s0.csg = computeCsg(s0, wasm);
  const T = modelTris(solidsOf(s0), wasm), src = { positions: Float32Array.from(T.flat(2)), indices: T.flatMap((_, i) => [i * 3, i * 3 + 1, i * 3 + 2]) }, R = recognise(src);
  const q = M.newProject(), { Tree } = await import('../web/js/core/compare.js');
  let body = Rb.place(q, Rb.nodeFrom(q, Rb.boxFrom(R, [flat(R, [0, 0, 1], 8), flat(R, [0, 0, -1], 0)], false)), null, false);
  const pocket = Rb.boxFrom(R, [flat(R, [0, 0, 1], 3)], true);
  pocket.lo[0] = 5;
  body = Rb.place(q, Rb.nodeFrom(q, pocket), body, true);
  const lip = Rb.boxFrom(R, [flat(R, [0, 0, 1], 7)], false), cuts = M.evaluateScene(q).instances.filter((i) => i.role === 'subtract').map((i) => new Tree(worldTris(i.mesh, i.world)));
  assert.equal(Rb.afterCuts(R, lip, cuts), true);
  assert.equal(Rb.afterCuts(R, Rb.boxFrom(R, [flat(R, [1, 0, 0], 40)], false), []), false);
  body = Rb.place(q, Rb.nodeFrom(q, lip), body, false, true);
  assert.equal(body.type, 'union');
  assert.deepEqual(body.children.map((x) => x.type), ['difference', 'cube']);
  // seen from its side the lip is a small face of a large section: its own border
  assert.ok(Ol.isRectangle(Ol.outlineFrom(R, [flat(R, [1, 0, 0], 9)], false)));
  // the next cut goes through both
  assert.equal(Rb.place(q, M.makeNode(q, 'cylinder'), body, true).children[0], body);
});

// ---------------------------------------------------------------- traced files, whole holes (v004.4-dev3)

const { fitLoop } = await import('../web/js/core/fit.js');
const { lighten } = await import('../web/js/core/simplify.js');
const { Tree } = await import('../web/js/core/tree.js');

/** A loop as a tracing program leaves it: many short steps, a little off. */
function traced(corners, r, off = 0.02) {
  const out = [], N = corners.length;
  corners.forEach((p, i) => {
    const a = corners[(i + N - 1) % N], b = corners[(i + 1) % N], to = (q) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
    const u = to(a), v = to(b), half = Math.acos(u[0] * v[0] + u[1] * v[1]) / 2, t = r / Math.tan(half), m = [u[0] + v[0], u[1] + v[1]], l = Math.hypot(...m), c = [p[0] + (m[0] / l) * (r / Math.sin(half)), p[1] + (m[1] / l) * (r / Math.sin(half))];
    const s = Math.atan2(p[1] + u[1] * t - c[1], p[0] + u[0] * t - c[0]);
    let e = Math.atan2(p[1] + v[1] * t - c[1], p[0] + v[0] * t - c[0]) - s;
    e = Math.atan2(Math.sin(e), Math.cos(e));
    for (let k = 0; k <= 30; k++) { const w = r + off * Math.sin(k * 0.9); out.push([c[0] + w * Math.cos(s + (e * k) / 30), c[1] + w * Math.sin(s + (e * k) / 30)]); }
    const q = corners[(i + 1) % N], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let k = 1; k < 20; k++) { const d = t + ((L - 2 * t) * k) / 20; out.push([p[0] + v[0] * d + v[1] * off * Math.sin(k / 6), p[1] + v[1] * d - v[0] * off * Math.sin(k / 6)]); }
  });
  return out;
}

test('a traced loop is read as lines and arcs, or a circle', () => {
  const f = fitLoop(traced([[0, 0], [40, 0], [42, 11.5], [-2, 11.5]], 2.2), 0.05);
  assert.deepEqual(f.parts.map((p) => p.kind).join(), 'line,arc,line,arc,line,arc,line,arc');
  for (const p of f.parts) if (p.kind === 'arc') close(p.r, 2.2, 0.15);
  const c = fitLoop(Array.from({ length: 200 }, (_, k) => { const a = (k * Math.PI) / 100, r = 1.5 + 0.02 * Math.sin(3 * a); return [7 + r * Math.cos(a), 3 + r * Math.sin(a)]; }), 0.05);
  close(c.circle.r, 1.5, 0.01);
  close(c.circle.c[0], 7, 0.01);
});

/** A 100×40×2 panel in ten slices, as tracing and slicing leave it, with a connector's hole, a round and a square one. */
async function panel() {
  const w = await manifold(), at = (P, x, y) => P.map((p) => [p[0] + x, p[1] + y]);
  const ring = Array.from({ length: 280 }, (_, k) => { const a = (k * Math.PI) / 140, r = 1.46 + 0.015 * Math.cos(4 * a); return [r * Math.cos(a), r * Math.sin(a)]; });
  const cs = new w.CrossSection([[[-50, -20], [50, -20], [50, 20], [-50, 20]], ...[at(traced([[0, 0], [40, 0], [42, 11.5], [-2, 11.5]], 2.2), -10, 0), at(ring, -30, 5), [[-40, -15], [-25, -15], [-25, -5], [-40, -5]]].map((l) => [...l].reverse())], 'NonZero');
  const s = cs.extrude(2, 10), g = s.getMesh();
  return { positions: Array.from(g.vertProperties), indices: Array.from(g.triVerts) };
}

test('an oversampled STL is lightened, a well-made one is left as it is', async () => {
  const m = await panel(), l = lighten(m, wasm);
  assert.ok(l.now < l.was / 6, `${l.was} → ${l.now}`);
  assert.ok(l.off > 0.002 && l.off < 0.03, String(l.off));
  const t = new Tree(worldTris(l.mesh));
  for (const [p] of worldTris(m)) assert.ok(t.distance(p) <= l.off + 1e-6);
  assert.equal(lighten(asStl(await meshOf(part())), wasm), null);
});

test('a click on any wall of a hole gives the hole', async () => {
  const src = await panel(), light = lighten(src, wasm).mesh;
  for (const W of [G.identity(), G.multiply(G.translation([5, 6, 7]), G.rotationXYZ([90, 0, 0]))]) {
    const R = recognise(light, W), found = new Map();
    let outside = 0;
    for (const s of R.surfaces) {
      if (s.area > 1000) continue;
      const v = R.T[s.tris.reduce((a, b) => (R.A[b] > R.A[a] ? b : a))].map((i) => R.V[i]), p = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3), H = Ol.holeAt(R, s, p);
      if (H) found.set(H, Ol.holeFrom(R, H)); else outside++;
    }
    assert.equal(outside, 4); // the panel's own sides
    const by = [...found.values()].sort((a, b) => a.shape.localeCompare(b.shape));
    assert.deepEqual(by.map((x) => x.shape), ['cube', 'cylinder', 'prism']);
    assert.deepEqual(by[0].hi.map((v, k) => +(v - by[0].lo[k]).toFixed(3)).sort((a, b) => a - b), [4, 10, 15]); // 2 deep, 1 more at each end
    assert.equal(by[1].d, 2.9);
    assert.equal(by[2].points.length, 4);
    // the panel rebuilt with them
    const p = M.newProject(); p.fn = num(60);
    const face = R.surfaces.filter((s) => s.kind === 'flat').sort((a, b) => b.area - a.area)[0];
    let body = Rb.place(p, Rb.nodeFrom(p, Rb.boxFrom(R, [face], false)), null, false);
    for (const h of by) body = Rb.place(p, Rb.nodeFrom(p, h), body, true);
    const scene = M.evaluateScene(p, { wasm });
    scene.csg = computeCsg(scene, wasm);
    const r = compare(worldTris(src, W), modelTris(solidsOf(scene), wasm), 0.12);
    assert.equal(r.missing.length + r.extra.length, 0);
  }
});

test('the border of a difference is a clean line', () => {
  const plate = worldTris(G.cubeMesh([60, 40, 2], true));
  const holed = [...worldTris(G.cubeMesh([20, 40, 2], true), G.translation([-20, 0, 0])), ...worldTris(G.cubeMesh([20, 40, 2], true), G.translation([20, 0, 0]))]; // (a 20 mm gap in the middle)
  const r = compare(holed, plate, 0.1), top = [];
  for (let i = 0; i < r.extra.length; i += 3) if (r.extra[i + 2] > 1) top.push(Math.abs(r.extra[i]));
  assert.ok(top.length);
  close(Math.max(...top), 9.9, 0.02); // straight, at the tolerance from the edge
  assert.ok(!r.missing.length);
});

test('walls that look at each other belong to a pocket', async () => {
  const R = recognise(lighten(await panel(), wasm).mesh);
  const [a, b, c] = [flat(R, [1, 0, 0], -40), flat(R, [-1, 0, 0], 25), flat(R, [0, 0, 1], 2)];
  assert.equal(Rb.facing(R, a, b), true);
  assert.equal(Rb.facing(R, a, c), false);
});

// ---------------------------------------------------------------- equal holes as loops (v004.4-dev4)

const Pt = await import('../web/js/core/pattern.js');
const { gridOf } = { gridOf: (xs, ys) => ys.flatMap((y) => xs.map((x) => [x, y])) };
const ringOf = (n, r, a0 = 0, c = [0, 0]) => Array.from({ length: n }, (_, k) => [c[0] + r * Math.cos(((a0 + (k * 360) / n) * Math.PI) / 180), c[1] + r * Math.sin(((a0 + (k * 360) / n) * Math.PI) / 180)]);

/** A plate 120×80×4 with round holes (Ø, places) and square ones. */
async function holed(list, squares = [], world = null) {
  const w = await manifold();
  let s = w.Manifold.cube([120, 80, 4], true);
  for (const [d, P] of list) for (const [x, y] of P) s = s.subtract(w.Manifold.cylinder(10, d / 2, d / 2, 48, true).translate([x, y, 0]));
  for (const [x, y] of squares) s = s.subtract(w.Manifold.cube([5, 3, 10], true).translate([x, y, 0]));
  const g = s.getMesh(), m = asStl({ mesh: { positions: Array.from(g.vertProperties), indices: Array.from(g.triVerts) }, world: G.identity() });
  return { m, R: recognise(m, world || G.identity()) };
}

/** The plate rebuilt with the loops of `parts`: nothing may differ. */
function rebuilt(m, R, world, parts) {
  const p = M.newProject(); p.fn = num(48);
  const face = R.surfaces.filter((s) => s.kind === 'flat').sort((a, b) => b.area - a.area)[0];
  let body = Rb.place(p, Rb.nodeFrom(p, Rb.boxFrom(R, [face], false)), null, false);
  for (const { items, pattern } of parts) body = pattern ? Pt.placePattern(p, items[0].pr, pattern, body, { base: Pt.freeBase(p) }).top : Rb.place(p, Rb.nodeFrom(p, items[0].pr), body, true);
  const scene = M.evaluateScene(p, { wasm });
  assert.deepEqual(scene.errors, []);
  scene.csg = computeCsg(scene, wasm);
  const r = compare(worldTris(m, world), modelTris(solidsOf(scene), wasm), 0.12);
  assert.equal(r.missing.length + r.extra.length, 0);
  close(r.volumes[0], r.volumes[1], 1);
  return p;
}

test('all plain round holes are found, and their rows, grids and rings', async () => {
  const uneven = [-50, -41, -20, 3, 11].map((x) => [x, -35]);
  for (const W of [G.identity(), G.multiply(G.translation([3, 4, 5]), G.rotationXYZ([90, 0, 0])), G.multiply(G.translation([3, 4, 5]), G.rotationXYZ([0, 90, 0]))]) {
    const { m, R } = await holed([[3, gridOf([-50, -35, -20, -5], [10, 22, 34])], [4, ringOf(6, 12, 30, [35, 10])], [5, [[-30, -10], [30, -10]]], [6, [[40, 33], [50, 33], [30, 33]]], [2.5, uneven]], [[0, -20], [10, -20]], W);
    const H = Pt.roundHoles(R), g = Pt.groups(H);
    assert.equal(H.length, 12 + 6 + 2 + 3 + 5);
    assert.deepEqual(g.map((l) => [l[0].pr.d, l.length]), [[6, 3], [5, 2], [4, 6], [3, 12], [2.5, 5]]);
    const parts = g.flatMap((l) => Pt.arrange(l));
    assert.equal(parts.length, 5);
    assert.deepEqual(parts.map((x) => x.pattern.type), ['row', 'row', 'ring', 'grid', 'list']);
    // the square ones, from a click on one of them
    const all = Pt.allHoles(R).map((h) => ({ h, pr: Ol.holeFrom(R, h) })).filter((x) => x.pr.shape === 'cube');
    const eq = Pt.equals(R, all[0].pr, all[0].h.on, 'hole', 0.1, { H: all[0].h });
    assert.equal(eq.length, 2);
    const p = rebuilt(m, R, W, [...parts, { items: eq, pattern: Pt.patterns(eq)[0] }]);
    assert.ok(p.params.some((q) => q.name === 'holes_4_circle' || /_circle$/.test(q.name)));
    // and the .scad says the same
    const text = generate(p).text;
    assert.match(text, /for \(\w = \[0 ?: ?holes\w*_count\w* - 1\]\)/);
  }
});

test('the loop with the most holes wins; what is left stays single', async () => {
  const { m, R } = await holed([[3, [...gridOf([-40, -20, 0], [-15, 15]), [33, 7]]]]);
  const a = Pt.arrange(Pt.groups(Pt.roundHoles(R))[0]);
  assert.deepEqual(a.map((x) => [x.pattern?.type || '', x.items.length]), [['grid', 6], ['', 1]]);
  rebuilt(m, R, G.identity(), a);
  const names = Pt.patterns(a[0].items).map(Pt.describe);
  assert.ok(names[0].startsWith('3 × 2 grid, pitch 20 and 30'), names[0]);
  assert.ok(names.includes('3 along X, pitch 20'));
  assert.ok(names.includes('2 along Y, pitch 30'));
});

test('holes already cut are told from those still to cut', async () => {
  const { R } = await holed([[4, [[-30, 0], [30, 0]]]]);
  const H = Pt.allHoles(R);
  assert.equal(H.length, 2);
  const { Tree } = await import('../web/js/core/tree.js'), w = await manifold();
  const s = w.Manifold.cube([120, 80, 4], true).subtract(w.Manifold.cylinder(10, 1.5, 1.5, 48, true).translate([-30, 0, 0])).subtract(w.Manifold.cylinder(10, 2, 2, 48, true).translate([30, 0, 0])).getMesh();
  const t = new Tree(worldTris({ positions: Array.from(s.vertProperties), indices: Array.from(s.triVerts) }));
  const left = H.filter((h) => Pt.wallPoints(h).some((q) => t.inside(q)));
  assert.equal(left.length, 1); // a thinner hole there is not enough
  assert.ok(Ol.middleOf(left[0])[0] < 0);
});

// ---------------------------------------------------------------- cones, spheres, rings (v004.4-dev5)

const Fm = await import('../web/js/core/formed.js');
const viaStl = (s) => { const g = s.getMesh(); return asStl({ mesh: { positions: Array.from(g.vertProperties), indices: Array.from(g.triVerts) }, world: G.identity() }); };
const forms = (R) => R.surfaces.filter((s) => s.form);

/** The model made of these proposals, compared with the STL. */
function made(m, W, list, tol = 0.1) {
  const p = M.newProject(); p.fn = num(64);
  let body = null;
  for (const pr of list) for (const [n] of Rb.nodesFrom(p, pr)) body = Rb.place(p, n, body, pr.cut);
  const scene = M.evaluateScene(p, { wasm });
  assert.deepEqual(scene.errors, []);
  scene.csg = computeCsg(scene, wasm);
  return { p, r: compare(worldTris(m, W), modelTris(solidsOf(scene), wasm), tol) };
}
const TILTS = [G.identity(), G.multiply(G.translation([3, 4, 5]), G.rotationXYZ([90, 0, 0])), G.multiply(G.translation([3, 4, 5]), G.rotationXYZ([0, 90, 0]))];

test('countersunk holes are found as one, and cut in one loop', async () => {
  const w = await manifold();
  let s = w.Manifold.cube([80, 40, 6], true).translate([0, 0, 3]);
  for (const x of [-25, 25]) for (const y of [-10, 10]) s = s.subtract(w.Manifold.cylinder(9, 1.7, 1.7, 64).translate([x, y, -1])).subtract(w.Manifold.cylinder(2, 1.7, 3.7, 64).translate([x, y, 4]));
  s = s.subtract(w.Manifold.cylinder(9, 1.7, 1.7, 64).translate([0, 0, -1])); // a plain one
  const m = viaStl(s);
  for (const W of TILTS) {
    const R = recognise(m, W), g = Pt.groups(Pt.roundHoles(R));
    assert.deepEqual(g.map((l) => [l.length, (l[0].pr.sinks || []).length]).sort(), [[1, 0], [4, 1]]);
    const cone = forms(R)[0];
    assert.equal(cone.form.kind, 'cone');
    const c = Fm.coneFrom(R, cone);
    assert.deepEqual(c.numbers.slice(0, 4).map((x) => x.value).sort((a, b) => a - b), [2, 3.4, 7.4, 90]);
    assert.equal(c.h, 3); // 1 mm more where it opens
    assert.equal(Pt.equals(R, c, [cone], 'cone').length, 4);
    const face = R.surfaces.filter((x) => x.kind === 'flat').sort((a, b) => b.area - a.area)[0];
    const p = M.newProject(); p.fn = num(64);
    let body = Rb.place(p, Rb.nodeFrom(p, Rb.boxFrom(R, [face], false)), null, false);
    for (const l of g) for (const { items, pattern } of Pt.arrange(l)) {
      if (pattern) body = Pt.placePattern(p, items[0].pr, pattern, body, { base: Pt.freeBase(p) }).top;
      else for (const [n] of Rb.nodesFrom(p, items[0].pr)) body = Rb.place(p, n, body, true);
    }
    const scene = M.evaluateScene(p, { wasm });
    scene.csg = computeCsg(scene, wasm);
    const r = compare(worldTris(m, W), modelTris(solidsOf(scene), wasm), 0.1);
    assert.equal(r.missing.length + r.extra.length, 0);
    assert.match(generate(p).text, /d1 = 3\.4, d2 = 9\.4|d1 = 9\.4, d2 = 3\.4/);
  }
});

test('countersunk holes in a ring keep their cones in place', async () => {
  const w = await manifold();
  let s = w.Manifold.cylinder(6, 30, 30, 64);
  for (const [x, y] of ringOf(5, 20)) s = s.subtract(w.Manifold.cylinder(9, 2, 2, 64).translate([x, y, -1])).subtract(w.Manifold.cylinder(2, 2, 4, 64).translate([x, y, 4]));
  const m = viaStl(s);
  for (const W of TILTS) {
    const R = recognise(m, W), [g] = Pt.groups(Pt.roundHoles(R)), [a] = Pt.arrange(g);
    assert.equal(a.pattern.type, 'ring');
    const p = M.newProject(); p.fn = num(64);
    const wall = R.surfaces.find((x) => x.kind === 'round' && !x.hole);
    const body = Rb.place(p, Rb.nodeFrom(p, Rb.cylinderFrom(R, wall)), null, false);
    Pt.placePattern(p, a.items[0].pr, a.pattern, body, { base: 'holes' });
    const scene = M.evaluateScene(p, { wasm });
    scene.csg = computeCsg(scene, wasm);
    const r = compare(worldTris(m, W), modelTris(solidsOf(scene), wasm), 0.1);
    assert.equal(r.missing.length + r.extra.length, 0);
  }
});

test('a pin with a chamfer and a point: cylinders and cones', async () => {
  const w = await manifold(), C = (h, a, b, z) => w.Manifold.cylinder(h, a, b, 64).translate([0, 0, z]);
  const m = viaStl(w.Manifold.union([C(5, 10, 10, 0), C(2, 10, 8, 5), C(8.1, 5, 5, 6.9), C(8, 5, 0, 15)]));
  for (const W of TILTS) {
    const R = recognise(m, W), walls = R.surfaces.filter((s) => s.kind === 'round').map((s) => Rb.cylinderFrom(R, s)), cones = forms(R).map((s) => Fm.coneFrom(R, s));
    assert.equal(cones.length, 2);
    assert.ok(walls.every((x) => !x.rounding)); // a chamfer is not a rounding
    const { r } = made(m, W, [...walls, ...cones]);
    assert.equal(r.missing.length + r.extra.length, 0);
  }
});

test('two cones that meet smoothly are two cones', async () => {
  const w = await manifold(), m = viaStl(w.Manifold.union([w.Manifold.cylinder(10, 10, 8, 64), w.Manifold.cylinder(6, 8, 5, 64).translate([0, 0, 10])]));
  const f = forms(recognise(m)).map((s) => s.form).sort((a, b) => a.lo - b.lo);
  assert.deepEqual(f.map((x) => x.kind), ['cone', 'cone']);
  close(f[0].hi, 10, 0.01); close(f[1].r2, 5, 0.02);
});

test('balls, domes and grooves', async () => {
  const w = await manifold(), ball = (r) => w.Manifold.sphere(r, 64), rod = (h, r) => w.Manifold.cylinder(h, r, r, 64);
  const torus = (R, r) => w.CrossSection.circle(r, 48).translate([R, 0]).revolve(64);
  const cases = [
    ['sphere', false, rod(12, 3).add(ball(6).translate([0, 0, 16])), 0.12],
    ['sphere', true, w.Manifold.cube([20, 20, 10], true).translate([0, 0, 5]).subtract(ball(5).translate([0, 0, 10])), 0.12],
    ['dome', false, rod(6, 10).add(rod(20, 10).intersect(ball(Math.sqrt(325)).translate([0, 0, -9]))), 0.12],
    ['ring', true, rod(20, 15).subtract(torus(15, 2).translate([0, 0, 10])), 0.12],
  ];
  for (const [kind, cut, s, tol] of cases) {
    const m = viaStl(s);
    for (const W of TILTS) {
      const R = recognise(m, W), f = forms(R);
      assert.equal(f.length, 1, kind);
      assert.equal(f[0].form.hole, cut);
      assert.equal(Fm.formKinds(R, f[0])[0], kind);
      const pr = Fm.formFrom(R, f[0], kind, cut);
      assert.deepEqual(pr.notes, []);
      const list = R.surfaces.filter((x) => x.kind === 'round').map((x) => Rb.cylinderFrom(R, x));
      if (kind === 'ring') list.splice(0, 2, { ...list[0], h: 20, at: G.applyPoint(W, [0, 0, 10]) });
      if (!list.length) list.push(Rb.boxFrom(R, [R.surfaces.filter((x) => x.kind === 'flat').sort((a, b) => b.area - a.area)[0]], false));
      const { r, p } = made(m, W, [...list, pr], tol);
      assert.equal(r.missing.length + r.extra.length, 0, `${kind} ${r.worst.d}`);
      assert.ok(generate(p).text.length);
    }
  }
});

test('a rounded rim goes with its wall; a bent strip is no sphere', async () => {
  const w = await manifold();
  const P = [[0, 0], [15, 0], [15, 8]]; for (let k = 1; k <= 12; k++) P.push([13 + 2 * Math.cos((k * Math.PI) / 24), 8 + 2 * Math.sin((k * Math.PI) / 24)]); P.push([0, 10]);
  const R = recognise(viaStl(new w.CrossSection([P]).revolve(64))), [f] = forms(R);
  assert.equal(f.form.kind, 'ring');
  const o = Fm.wallWith(R, f);
  assert.deepEqual(Rb.cylinderFrom(R, o).rounding, [0, 2]);
  assert.deepEqual(Fm.domeFrom(R, f).points.map((p) => p.slice(0, 2)), [[0, 0], [15, 0], [15, 2], [0, 2]]);
  // an elliptical wall
  const E = Array.from({ length: 60 }, (_, k) => [20 * Math.cos((k * Math.PI) / 30), 12 * Math.sin((k * Math.PI) / 30)]);
  assert.equal(forms(recognise(viaStl(new w.CrossSection([E]).extrude(5)))).length, 0);
});

// ---------------------------------------------------------------- symmetry, turned profiles (v004.4-dev6)

const Sy = await import('../web/js/core/symmetry.js');

test('a part is centred on its symmetry, also when only most of it has one', async () => {
  const w = await manifold(), box = (x, y, z, at) => w.Manifold.cube([x, y, z], true).translate(at);
  const body = box(100, 40, 10, [70, 30, 5]);
  const [x, y] = Sy.middles(worldTris(viaStl(body.subtract(box(10, 8, 20, [90, 38, 5])))));
  assert.ok(x.found && y.found);
  close(x.at, 70, 0.02); close(y.at, 30, 0.02);
  assert.ok(x.share > 0.8 && x.share < 1);
  // a small lug on one side: the box is off, the symmetry is not
  const [x2] = Sy.middles(worldTris(viaStl(body.add(box(6, 6, 4, [122, 30, 2])))));
  assert.ok(x2.found);
  close(x2.at, 70, 0.02);
  // none: a wedge
  const m = viaStl(new w.CrossSection([[[0, 0], [30, 0], [0, 17]]]).extrude(20)), [a] = Sy.middles(worldTris(m));
  assert.equal(a.found, false);
  close(a.at, 15, 0.01);
});

test('an outline turned or upside down uses the profile there is', async () => {
  const w = await manifold(), L = [[0, 0], [20, 0], [20, 4], [5, 4], [5, 11], [0, 11]], U = [[0, 0], [9, 0], [9, 6], [7, 6], [7, 2], [2, 2], [2, 6], [0, 6]];
  const put = (P, m) => { const q = P.map(([x, y]) => [m[0] * x + m[1] * y + m[4], m[2] * x + m[3] * y + m[5]]); return m[0] * m[3] - m[1] * m[2] < 0 ? q.reverse() : q; };
  const at = [[1, 0, 0, 1, 0, 0], [-1, 0, 0, -1, 60, 20], [-1, 0, 0, 1, 90, 0], [1, 0, 0, -1, 100, 20], [0, -1, 1, 0, 140, 0], [0, 1, 1, 0, 150, 0]];
  for (const [P, turns] of [[L, at], [U, at]]) {
    const m = viaStl(w.Manifold.union(turns.map((t) => new w.CrossSection([put(P, t)]).extrude(5)).concat([w.Manifold.cube([200, 60, 3]).translate([-20, -20, -3])])));
    for (const W of TILTS) {
      const R = recognise(m, W), up = [W[8], W[9], W[10]];
      const tops = R.surfaces.filter((s) => s.kind === 'flat' && s.n[0] * up[0] + s.n[1] * up[1] + s.n[2] * up[2] > 0.99 && s.area < 300);
      assert.equal(tops.length, 6);
      const p = M.newProject(); let body = null;
      const base = R.surfaces.filter((s) => s.kind === 'flat').sort((a, b) => b.area - a.area)[0];
      body = Rb.place(p, Rb.nodeFrom(p, Rb.boxFrom(R, [base], false)), body, false);
      for (const s of tops) for (const [n] of Rb.nodesFrom(p, Ol.outlineFrom(R, [s], false))) body = Rb.place(p, n, body, false);
      assert.equal(p.profiles.length, 1);
      const scene = M.evaluateScene(p, { wasm });
      scene.csg = computeCsg(scene, wasm);
      const r = compare(worldTris(m, W), modelTris(solidsOf(scene), wasm), 0.05);
      assert.equal(r.missing.length + r.extra.length, 0);
    }
  }
});

/** A hook: part of a ring (R 16 / R 13) with a round end, going into a plate; 18 high. */
async function hook() {
  const w = await manifold(), arc = (c, r, a, b, n) => Array.from({ length: n + 1 }, (_, k) => { const t = ((a + ((b - a) * k) / n) * Math.PI) / 180; return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]; });
  const P = [...arc([0, -14.5], 1.5, 90, 270, 16).slice(0, -1), ...arc([0, 0], 16, -90, 0, 30).slice(0, -1), ...arc([26, 0], 10, 180, 90, 24), ...arc([28, 11.5], 1.5, -90, 90, 16), [3, 13], ...arc([0, 0], 13, Math.acos(3 / 13) * (180 / Math.PI), -90, 60).slice(0, -1)];
  return new w.CrossSection([P], 'NonZero').extrude(18);
}

test('a hook is one outline of lines and arcs, not its triangles', async () => {
  const m = viaStl(await hook()), R = recognise(m, G.identity());
  const top = R.surfaces.find((s) => s.kind === 'flat' && s.n[2] > 0.99), pr = Ol.outlineFrom(R, [top], false);
  assert.ok(pr.points.length <= 16, `${pr.points.length} points`);
  const radii = [...new Set(pr.points.map((p) => p[2]).filter(Boolean))].sort();
  assert.deepEqual(radii, ['r1.5', 'r10', 'r13', 'r16']);
});

test('what is too much is cut in one piece, and nothing of the template', async () => {
  const w = await manifold(), T0 = await hook(), m = viaStl(T0), R = recognise(m, G.identity());
  const ring = w.Manifold.cylinder(18, 16, 16, 120).subtract(w.Manifold.cylinder(20, 13, 13, 120).translate(0, 0, -1));
  const X = worldTris(viaStl(ring)), T = worldTris(m);
  const pr = excessAt(w, T, X, [-16, 0, 9], [-1, 0, 0], 0.1, { R });
  assert.equal(pr.shape, 'prism');
  assert.ok(pr.points.length <= 24, `${pr.points.length} points`);
  const cut = new w.CrossSection([Ol.pathsOf(pr)[0].map((p) => [p[0] + pr.zero[0], p[1] + pr.zero[1]])], 'NonZero').extrude(pr.hi - pr.lo).translate(0, 0, pr.lo);
  const left = ring.subtract(cut);
  assert.ok(left.subtract(T0).volume() < 0.03 * ring.subtract(T0).volume());
  close(T0.intersect(left).volume(), T0.intersect(ring).volume(), 8, 'of the template');
  // a corner of a block: a plain cube
  const L = w.Manifold.cube([30, 20, 10]).subtract(w.Manifold.cube([10, 10, 12]).translate(20, 10, -1)), full = w.Manifold.cube([30, 20, 10]);
  const c = excessAt(w, worldTris(viaStl(L)), worldTris(viaStl(full)), [30, 15, 5], [1, 0, 0]);
  assert.equal(c.shape, 'cube');
  assert.deepEqual([c.lo, c.hi], [[20, 10, -1], [31, 21, 11]]);
  // where it is right there is nothing to cut
  assert.equal(excessAt(w, worldTris(viaStl(L)), worldTris(viaStl(L)), [0, 10, 5], [-1, 0, 0]), null);
});

test('a cone between two holes: also made of strips, and no wider than the hole it opens into', async () => {
  const w = await manifold(), N = 40;
  // strips cut in several triangles each, as some programs write them
  const hole = (r, h, z) => w.Manifold.cylinder(h, r, r, N).translate(15, 10, z);
  const body = w.Manifold.cube([30, 20, 12]).subtract(hole(4, 6, 7)).subtract(hole(2, 20, -1)).subtract(w.Manifold.cylinder(2, 2, 4, N).translate(15, 10, 5));
  const T = worldTris(viaStl(body)).flatMap((t) => {
    const on = t.every((p) => p[2] > 4.99 && p[2] < 7.01) && Math.min(...t.map((p) => p[2])) < 5.1 && Math.max(...t.map((p) => p[2])) > 6.9;
    if (!on) return [t];
    const mid = t.reduce((s, p) => s.map((v, k) => v + p[k] / 3), [0, 0, 0]);
    return [0, 1, 2].map((k) => [t[k], t[(k + 1) % 3], mid]);
  });
  const m = { positions: Float32Array.from(T.flat(2)), indices: Array.from({ length: T.length * 3 }, (_, i) => i) };
  const R = recognise(m, G.identity()), cones = R.surfaces.filter((s) => s.form?.kind === 'cone');
  assert.equal(cones.length, 1);
  assert.ok(cones[0].form.full);
  const pr = Fm.coneFrom(R, cones[0]);
  assert.deepEqual([pr.d1, pr.d2, pr.h], [4, 8, 2]);
  assert.deepEqual(Pt.roundHoles(R).map((x) => x.pr.d), [8, 4]);
});

test('a piece that is there already is found, however it was written', () => {
  const p = M.newProject(), old = new Set();
  const add = (type, set, list = p.root) => { const n = M.makeNode(p, type); set(n); list.push(n); return n; };
  const cyl = (d, h, at) => (n) => { n.r1 = num(d / 2); n.r2 = num(d / 2); n.h = num(h); n.d1 = num(d); n.d2 = num(d); n.center = true; n.translate = at.map(num); };
  const box = (s, at, r = [0, 0, 0]) => (n) => { n.size = s.map(num); n.center = true; n.translate = at.map(num); n.rotate = r.map(num); };
  const diff = add('difference', () => {}), base = add('cube', box([20, 10, 4], [0, 0, 2]), diff.children), hole = add('cylinder', cyl(3, 10, [5, 0, 2]), diff.children);
  for (const { node } of M.walk(p.root)) old.add(node.id);
  const loopOf = (xs) => { const [a] = xs.map((x) => add('cylinder', cyl(3, 10, [x, 0, 2]), diff.children)); return a; };
  const again = add('cylinder', cyl(3, 10, [5, 0, 2]), diff.children), other = loopOf([-5]), deeper = add('cylinder', cyl(3, 12, [5, 0, 2]), diff.children);
  const outside = add('cylinder', cyl(3, 10, [5, 0, 2])); // a plug: a solid where there is a cut
  const turned = add('cube', box([10, 20, 4], [0, 0, 2], [0, 0, 90]), diff.children); // a cut as large as the base is no duplicate of it
  const got = twice(M.evaluateScene(p), (n) => !old.has(n.id));
  assert.deepEqual([...got.keys()], [again.id]);
  assert.equal(got.get(again.id).node.id, hole.id);
  assert.equal(got.get(again.id).all, true);
  assert.ok(other && deeper && outside && turned && base);
  // the same box turned by 90° with its sides exchanged, as a solid of its own next to the first
  const q = M.newProject(), a = M.makeNode(q, 'cube'), b = M.makeNode(q, 'cube'), c = M.makeNode(q, 'cube');
  box([20, 10, 4], [0, 0, 2])(a); box([10, 20, 4], [0, 0, 2], [0, 0, 90])(b); box([20, 10, 4], [0.1, 0, 2])(c);
  q.root.push(a, b, c);
  assert.deepEqual([...twice(M.evaluateScene(q), (n) => n !== a).keys()], [b.id]);
});
