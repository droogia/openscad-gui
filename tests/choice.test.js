// v004.0: a profile chosen by a text parameter — polygon(style == "a" ? pa : pb).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

const SRC = `style = "tall"; // [tall, squat, wide]

/* [Hidden] */

// Profiles
vase_tall = [[0, 0], [10, 0], [8, 40], [0, 40]];
vase_squat = [[0, 0], [15, 0], [12, 20], [0, 20]];
vase_wide = [[0, 0], [25, 0], [20, 15], [0, 15]];

rotate_extrude()
    polygon(style == "squat" ? vase_squat : style == "wide" ? vase_wide : vase_tall);
`;

test('choice: read as the default profile plus cases, written back as it was', () => {
  const { project, report } = importScad(SRC);
  const n = project.root[0];
  assert.equal(n.type, 'revolve');
  assert.equal(n.profile, 'vase_tall');
  assert.deepEqual(n.choice, { param: 'style', cases: [{ value: 'squat', profile: 'vase_squat' }, { value: 'wide', profile: 'vase_wide' }] });
  assert.equal(report.opaque || 0, 0);
  assert.ok(generate(project).text.includes('polygon(style == "squat" ? vase_squat : style == "wide" ? vase_wide : vase_tall);'));
  // every profile it can pick is used by it; the parameter is a dependency
  assert.equal(M.profileUsers(project, 'vase_wide').count, 1);
  assert.ok(M.nodeRefs(n).has('style'));
});

test('choice: the viewport follows the parameter and the active set; renames follow', () => {
  const { project } = importScad(SRC);
  const n = project.root[0];
  const height = () => {
    const m = M.evaluateScene(project).nodes.get(n.id).mesh;
    let z = 0;
    for (let i = 2; i < m.positions.length; i += 3) z = Math.max(z, m.positions[i]);
    return z;
  };
  assert.equal(height(), 40);
  project.params.find((q) => q.name === 'style').expr = { t: 'str', v: 'wide' };
  assert.equal(M.activeProfile(project, n), 'vase_wide');
  assert.equal(height(), 15);
  // a parameter set chooses it too
  project.params.find((q) => q.name === 'style').expr = { t: 'str', v: 'tall' };
  project.sets = [{ name: 'low', values: { style: 'squat' } }];
  project.activeSet = 'low';
  assert.equal(height(), 20);
  M.renameProfile(project, 'vase_squat', 'vase_low');
  assert.match(generate(project).text, /style == "squat" \? vase_low :/);
});

test('choice: a profile with holes cannot be chosen', () => {
  const { project } = importScad(SRC);
  project.profiles[1].holes = [{ points: [[1, 1], [2, 1], [2, 2]].map(([x, y]) => [num(x), num(y)]) }];
  const errs = M.evaluateScene(project).errors.map((e) => e.msg);
  assert.ok(errs.some((m) => /holes cannot be chosen/.test(m)));
});

test('list values typed with quotes: the quotes only say "text"', async () => {
  const { parseListItems } = await import('../web/js/core/codegen.js');
  assert.deepEqual(parseListItems('"tall", "squat":Low, wide, 10').map((x) => x.value), ['tall', 'squat', 'wide', 10]);
});
