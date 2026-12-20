// v004.0: resize(newsize, auto) as an operation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

/** The size of what a node draws (every instance inside it). */
function sizeOf(project) {
  const scene = M.evaluateScene(project);
  const b = M.worldBounds(scene, project.root[0]);
  return b.max.map((v, k) => +(v - b.min[k]).toFixed(6));
}

test('resize: OpenSCAD\'s sizes (auto takes the largest given factor), read and written back', () => {
  // the sizes are OpenSCAD 2021's for the same files
  for (const [src, want] of [
    ['resize([20, 30, 0], auto = [false, false, true]) cube(10);', [20, 30, 30]],
    ['resize([20, 0, 0], auto = true) cube([10, 5, 2]);', [20, 10, 4]],
    ['resize([20, 0, 0]) cube([10, 5, 2]);', [20, 5, 2]],
    ['resize([0, 15, 0], auto = [true, false, false]) cube([10, 5, 2]);', [30, 15, 2]],
    ['w = 40;\nresize([w, 0, 0], auto = true)\n    translate([5, 0, 0]) {\n        cube(10);\n        translate([10, 0, 0]) sphere(5);\n    }', null],
  ]) {
    const { project, report } = importScad(`${src}\n`);
    assert.equal(project.root[0].type, 'resize', src);
    assert.equal(report.opaque || 0, 0, src);
    if (want) assert.deepEqual(sizeOf(project), want, src);
    else assert.ok(Math.abs(sizeOf(project)[0] - 40) < 1e-6);
    const text = generate(project).text;
    assert.ok(text.includes(src.split('\n').pop().includes('resize') ? src.replace(/;$/, '').replace(/ cube.*$/, '') : 'resize([w, 0, 0], auto = true)'), `${src}\n${text}`);
  }
  // a new one changes nothing; it cannot be ungrouped
  const p = M.newProject();
  const r = M.makeNode(p, 'resize');
  r.children.push(M.makeNode(p, 'cube'));
  p.root.push(r);
  assert.deepEqual(sizeOf(p), [10, 10, 10]);
  assert.match(generate(p).text, /resize\(\[0, 0, 0\]\)/);
  assert.throws(() => M.unwrap(p, r.id), /cannot be ungrouped/);
});
