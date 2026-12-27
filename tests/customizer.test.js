// v004.2: parameters gathered by the beginning of their names, circular definitions,
// nested loops in one step, the default range of a loop.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num, parse } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { namePrefix, prefixGroups, dependents } from '../web/js/core/params.js';
import { serialize, deserialize } from '../web/js/core/project.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

test('prefix of a name: its lowercase letters up to a capital, a digit or _', () => {
  const cases = { boxWidth: 'box', box_depth: 'box', box2: 'box', hole1Dia: 'hole', box: 'box', M3: null, _x: null, Wall: null };
  for (const [name, want] of Object.entries(cases)) assert.equal(namePrefix(name), want, name);
});

test('groups by prefix: two or more, at the place of the first, order kept', () => {
  const g = prefixGroups(['boxWidth', 'M3', 'hole1Dia', 'box_depth', 'clearance', 'box', 'hole2Dia'].map((name) => ({ name })));
  assert.deepEqual(g.map((x) => [x.prefix, x.params.map((q) => q.name)]), [
    ['box', ['boxWidth', 'box_depth', 'box']], [null, ['M3']], ['hole', ['hole1Dia', 'hole2Dia']], [null, ['clearance']]]);
});

test('dependents: directly and through others', () => {
  const params = [['c', 'b * 2'], ['a', '1'], ['b', 'a + 1'], ['d', '4']].map(([name, e]) => ({ name, expr: parse(e) }));
  assert.deepEqual([...dependents(params, 'a')].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...dependents(params, 'd')], ['d']);
});

test('folded groups travel in the .scadgui.json, outside the project', () => {
  const p = M.newProject();
  assert.deepEqual(deserialize(serialize(p, '', 'a.scad', { folds: ['Parameters/box'] })).folds, ['Parameters/box']);
  assert.deepEqual(deserialize(serialize(p, '', 'a.scad')).folds, []);
});

test('a new loop goes from -1 to 1', () => {
  const p = M.newProject();
  const n = M.makeNode(p, 'for');
  assert.deepEqual(M.loopValues(n, M.evaluator(p)), [-1, 0, 1]);
});

test('nested loops in one step: i, j, k from the outside, read back the same', () => {
  const p = M.newProject();
  const c = M.insert(p, M.makeNode(p, 'cube'));
  const loops = M.wrapLoops(p, [c.id], 3);
  assert.deepEqual(loops.map((n) => n.variable), ['i', 'j', 'k']);
  assert.equal(p.root[0], loops[0]);
  assert.equal(loops[2].children[0], c);
  // the position of the innermost sees the three variables
  assert.deepEqual(M.scopeOf(p, loops[2].id), ['i', 'j', 'k']);
  loops[2].translate = [parse('i * 20'), parse('j * 20'), parse('k * 20')];
  const scene = M.evaluateScene(p);
  assert.equal(scene.errors.length, 0);
  assert.equal(scene.instances.filter((x) => x.node.id === c.id).length, 27);
  const { text } = generate(p);
  assert.match(text, /for \(i = \[-1 : 1\]\)[\s\S]*for \(j = \[-1 : 1\]\)[\s\S]*for \(k = \[-1 : 1\]\)/);
  assert.equal(generate(importScad(text).project).text, text);
});

test('nested loops: names taken by a parameter or by a loop inside are skipped', () => {
  const p = M.newProject();
  M.addParam(p, 'j', num(1));
  const c = M.insert(p, M.makeNode(p, 'cube'));
  const inner = M.wrapLoops(p, [c.id])[0];
  assert.equal(inner.variable, 'i');
  assert.deepEqual(M.wrapLoops(p, [inner.id], 2).map((n) => n.variable), ['k', 'm']);
  assert.equal(inner.variable, 'i');
});
