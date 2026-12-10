import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importScad } from '../web/js/core/scadimport.js';
import { showBranch } from '../web/js/core/branch.js';
import { print } from '../web/js/core/expr.js';

const changes = (src, name) => {
  const { project: p } = importScad(src);
  const all = [];
  const walk = (l) => l.forEach((n) => { all.push(n); if (n.children) walk(n.children); });
  walk(p.root);
  const n = all.find((x) => x.name === name);
  const r = showBranch(p, n.id);
  return r.error ? r.error : r.changes.map((c) => `${c.name}=${print(c.expr)}`).join(', ');
};

test('show this branch: selectors, flags, else branches, groups around', () => {
  const src = `part = "base"; // [base, lid]
grid = true;
n = 3;
// lid
if (part == "lid") cube(1);
// no grid
if (!grid) sphere(1);
// with grid
else cylinder(1);
if (n > 5) {
  // inner
  if (part == "lid" && grid) cube(2);
}
// never
if (0) cube(3);
`;
  assert.equal(changes(src, 'lid'), 'part="lid"');
  assert.equal(changes(src, 'no grid'), 'grid=false');
  assert.equal(changes(src, 'with grid'), ''); // already shown
  assert.equal(changes(src, 'inner'), 'n=6, part="lid"');
  assert.match(changes(src, 'never'), /constant condition/);
});
