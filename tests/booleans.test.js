// v002.3: booleans in the viewport follow OpenSCAD — the base of a difference is its
// first child in the model, a loop is one operand, placeholders never cut, an empty
// result is not an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as M from '../web/js/core/model.js';
import { importScad } from '../web/js/core/scadimport.js';
import { computeCsg, csgRoots } from '../web/js/core/csg.js';

let wasm = null;
async function manifold() {
  if (wasm) return wasm;
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  wasm = await Module();
  wasm.setup();
  return wasm;
}

const volume = ({ positions: P, indices: I }) => {
  let v = 0;
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i], I[i + 1], I[i + 2]].map((k) => [P[3 * k], P[3 * k + 1], P[3 * k + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
};

async function result(src, opts = {}) {
  const { project } = importScad(src);
  const scene = M.evaluateScene(project, opts);
  const roots = csgRoots(scene);
  const res = computeCsg(scene, await manifold()).get(roots[0]);
  return { project, scene, res };
}

test('the base of a difference skips a child under a false condition, hidden or background', async () => {
  for (const first of ['if (false) cube(30);', '*cube(30);', '%cube(30);']) {
    const { res, scene } = await result(`difference() {\n  ${first}\n  cube(10);\n  translate([5, 0, 0]) cube(10);\n}\n`);
    assert.ok(!res.error, res.error);
    assert.ok(Math.abs(volume(res.mesh) - 500) < 1e-6, `${first}: volume ${volume(res.mesh)}`);
    // the roles follow: the second child is the base (solid), the third is subtracted
    const roles = scene.instances.filter((i) => i.node.type === 'cube').map((i) => i.role);
    assert.deepEqual(roles.slice(-2), ['solid', 'subtract'], first);
  }
});

test('a loop is one operand of a difference: the union of its copies', async () => {
  const { res } = await result(`difference() {
  for (i = [0, 20]) translate([i, 0, 0]) cube(10);
  translate([5, 0, 0]) cube(10);
}
`);
  assert.ok(!res.error, res.error);
  // two 10 mm cubes, the first one cut in half: 500 + 1000 (as OpenSCAD)
  assert.ok(Math.abs(volume(res.mesh) - 1500) < 1e-6, `volume ${volume(res.mesh)}`);
});

test('a loop is one operand of an intersection', async () => {
  const { res } = await result(`intersection() {
  for (i = [0, 20]) translate([i, 0, 0]) cube(10);
  cube([30, 10, 10]);
}
`);
  assert.ok(!res.error, res.error);
  assert.ok(Math.abs(volume(res.mesh) - 2000) < 1e-6, `volume ${volume(res.mesh)}`);
});

test('a placeholder (shape not drawn yet) never cuts', async () => {
  const src = `difference() {
  cube(20);
  some_call(1); // debug
}
`;
  const { res, scene } = await result(src, { libMesh: () => null });
  const ph = scene.instances.find((i) => i.node.type === 'code');
  assert.ok(ph.placeholder);
  assert.ok(Math.abs(volume(res.mesh) - 8000) < 1e-6, `volume ${volume(res.mesh)}`);
  assert.ok(!res.members.has(ph)); // drawn on its own, as a placeholder
});

test('code that makes nothing is empty, not an error; under a false condition it is not rendered', async () => {
  const asked = [];
  const libMesh = (n) => { asked.push(n.id); return { empty: true }; };
  const { scene } = await result(`cube(5);
section(0, 0, 0);
if (false) other(1);
`, { libMesh });
  assert.equal(scene.errors.length, 0, JSON.stringify(scene.errors));
  const code = scene.instances.filter((i) => i.node.type === 'code');
  assert.equal(code.length, 2);
  assert.equal(code[0].mesh, null);
  assert.ok(!code[0].placeholder);
  assert.equal(asked.length, 1); // the call under if (false) is not sent to OpenSCAD
  assert.ok(code[1].inactive);
});

test('an empty base empties the difference (as OpenSCAD)', async () => {
  const { res } = await result(`difference() {
  section(0, 0, 0);
  cube(10);
}
`, { libMesh: () => ({ empty: true }) });
  assert.equal(res.mesh, null);
});

import { generate } from '../web/js/core/codegen.js';

test('round trips do not multiply comments (GUI headings, a code block that keeps its comment)', () => {
  const src = `size = 10;
x = [1, 2];
difference() {
  cube(size);
  translate([0, 0, 1]) // only if diffuser
    for (i = [0 : 1]) { y = i * 2; translate([y, 0, 0]) cube(1); }
}
`;
  const a = generate(importScad(src).project).text;
  const b = generate(importScad(a).project).text;
  const c = generate(importScad(b).project).text;
  assert.equal(b, a);
  assert.equal(c, a);
  assert.equal(a.match(/only if diffuser/g).length, 1);
  assert.equal(a.match(/\/\/ Definitions/g).length, 1);
});

test('a commented-out line above a parameter is not its description', () => {
  const { project: p } = importScad(`include <lib.scad>
// include <old.scad>
// number of line segments
$fn = 50;
`);
  assert.equal(p.quality.fn.desc, 'number of line segments');
  assert.match(p.note, /include <old\.scad>/); // kept as a comment at the top
});

test('a comment of several lines above an object is one name (hand-written files)', () => {
  const { project: p } = importScad(`// slot for the
// switch lever
cube(5);
// cube(3);
sphere(2);
`);
  assert.equal(p.root[0].name, 'slot for the switch lever');
  assert.equal(p.root[0].note, undefined);
  assert.equal(p.root[1].note, 'cube(3);'); // commented-out code stays a note
  // written as one line and read back the same
  const again = importScad(generate(p).text).project;
  assert.equal(again.root[0].name, 'slot for the switch lever');
});
