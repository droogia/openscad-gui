// v004.3: parameters gathered by the beginning of their names, circular definitions,
// nested loops in one step, the default range of a loop.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num, parse } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { namePrefix, numbered, oneWord, prefixGroups, dependents, paramSections, sectionOrder } from '../web/js/core/params.js';
import { serialize, deserialize } from '../web/js/core/project.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

test('group of a name: what comes before its last _ (v005.1)', () => {
  const cases = { clip_dX: 'clip', plate01_dX: 'plate01', base_plate_dX: 'base_plate', P00_dX: 'P00', offset_001: 'offset', boxWidth: null, box: null, M3: null, _x: null };
  for (const [name, want] of Object.entries(cases)) assert.equal(namePrefix(name), want, name);
  assert.deepEqual(['from_top', 'rot_x', 'from_axis_y', 'width'].map(oneWord), ['fromTop', 'rotX', 'fromAxisY', 'width']);
  assert.deepEqual([numbered('clip_dX', 2), numbered('box_r1', 2)], ['clip_dX2', 'box_r1v2']);
});

test('groups by prefix: two or more, at the place of the first, order kept', () => {
  const g = prefixGroups(['box_W', 'M3', 'hole1_dia', 'box_depth', 'clearance', 'lone_w', 'hole1_r'].map((name) => ({ name })));
  assert.deepEqual(g.map((x) => [x.prefix, x.params.map((q) => q.name)]), [
    ['box', ['box_W', 'box_depth']], [null, ['M3']], ['hole1', ['hole1_dia', 'hole1_r']], [null, ['clearance']], [null, ['lone_w']]]);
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

test('nested loops in one step: k, j, i from the outside, read back the same', () => {
  const p = M.newProject();
  const c = M.insert(p, M.makeNode(p, 'cube'));
  const loops = M.wrapLoops(p, [c.id], 3);
  assert.deepEqual(loops.map((n) => n.variable), ['k', 'j', 'i']);
  assert.equal(p.root[0], loops[0]);
  assert.equal(loops[2].children[0], c);
  // the position of the innermost sees the three variables
  assert.deepEqual(M.scopeOf(p, loops[2].id), ['k', 'j', 'i']);
  loops[2].translate = [parse('i * 20'), parse('j * 20'), parse('k * 20')];
  const scene = M.evaluateScene(p);
  assert.equal(scene.errors.length, 0);
  assert.equal(scene.instances.filter((x) => x.node.id === c.id).length, 27);
  const { text } = generate(p);
  assert.match(text, /for \(k = \[-1 : 1\]\)[\s\S]*for \(j = \[-1 : 1\]\)[\s\S]*for \(i = \[-1 : 1\]\)/);
  assert.equal(generate(importScad(text).project).text, text);
});

test('nested loops: letters and order', () => {
  const vars = (depth, letters, order) => {
    const p = M.newProject();
    const c = M.insert(p, M.makeNode(p, 'cube'));
    return M.wrapLoops(p, [c.id], depth, letters, order).map((n) => n.variable);
  };
  assert.deepEqual(vars(2, 'ijk', 'zyx'), ['j', 'i']);
  assert.deepEqual(vars(2, 'xyz', 'zyx'), ['y', 'x']);
  assert.deepEqual(vars(3, 'xyz', 'zyx'), ['z', 'y', 'x']);
  assert.deepEqual(vars(3, 'xyz', 'xyz'), ['x', 'y', 'z']);
  assert.deepEqual(vars(1, 'ijk', 'xyz'), ['i']);
});

test('nested loops: names taken by a parameter or by a loop inside are skipped', () => {
  const p = M.newProject();
  M.addParam(p, 'j', num(1));
  const c = M.insert(p, M.makeNode(p, 'cube'));
  const inner = M.wrapLoops(p, [c.id])[0];
  assert.equal(inner.variable, 'i');
  assert.deepEqual(M.wrapLoops(p, [inner.id], 2).map((n) => n.variable), ['k', 'm']);
  assert.equal(inner.variable, 'i');
  assert.deepEqual(M.wrapLoops(p, [p.root[0].id], 2, 'xyz').map((n) => n.variable), ['y', 'x']);
});

const project = (list) => {
  const p = M.newProject();
  for (const [name, e, group] of list) { const q = M.addParam(p, name, parse(String(e))); if (group) q.group = group; }
  return p;
};
const paramLines = (text) => text.split('\n').filter((l) => /^(\w+ = |\/\/-|\/\* \[)/.test(l) && !/Quality|^\$/.test(l));

test('.scad: gathered by prefix, the others first, a divider above each', () => {
  const p = project([['main_W', 100], ['main_H', 40], ['notch_W', 60], ['body', 18], ['notch_H', 20], ['rnd', 5]]);
  const { text } = generate(p, { sections: true });
  assert.deepEqual(paramLines(text), ['/* [Parameters] */', 'body = 18;', 'rnd = 5;',
    '//------------- main -------------', 'main_W = 100;', 'main_H = 40;', '//------------- notch -------------', 'notch_W = 60;', 'notch_H = 20;']);
  // an empty line below the divider: right above a parameter it would be its description
  assert.match(text, /- main -------------\n\nmain_W/);
  // no /*---*/: it ends the Customizer group in OpenSCAD 2021
  assert.doesNotMatch(text, /\/\*-/);
  assert.deepEqual(importScad(text).project.params.map((q) => q.desc), Array(6).fill(undefined));
  // without the option: the user's order
  assert.deepEqual(paramLines(generate(p).text).slice(1), ['main_W = 100;', 'main_H = 40;', 'notch_W = 60;', 'body = 18;', 'notch_H = 20;', 'rnd = 5;']);
});

test('.scad: a parameter that uses a later group goes after it, under its own divider', () => {
  const p = project([['rnd', 'main_W / 10'], ['notch_W', 60], ['notch_H', 'main_H / 2'], ['main_W', 100], ['main_H', 40]]);
  assert.deepEqual(paramLines(generate(p, { sections: true }).text).slice(1), [
    '//------------- notch -------------', 'notch_W = 60;', '//------------- main -------------', 'main_W = 100;', 'main_H = 40;',
    `//${'-'.repeat(28)}`, 'rnd = main_W / 10;', '//------------- notch -------------', 'notch_H = main_H / 2;']);
});

test('.scad sections: every value defined before its use, nothing lost, stable when read again', () => {
  let seed = 7;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (let t = 0; t < 1500; t++) {
    const names = [];
    while (names.length < 12) { const n = ['box', 'hole', 'pin', 'rnd', 'top'][rnd(5)] + ['', '_W', '_h', '_d', '2_w'][rnd(5)]; if (!names.includes(n)) names.push(n); }
    // uses only names of a hidden order, so that there is no circle
    const list = names.map((n, i) => [n, i && rnd(3) === 0 ? `${names[rnd(i)]} + 1` : i + 1]);
    for (let i = list.length - 1; i > 0; i--) { const j = rnd(i + 1); [list[i], list[j]] = [list[j], list[i]]; }
    const p = project(list);
    const order = (sectionOrder(p.params) || [{ params: p.params }]).flatMap((s) => s.params);
    assert.equal(new Set(order).size, 12);
    const { text } = generate(p, { sections: true });
    const seen = new Set();
    for (const m of text.matchAll(/^(\w+) = (.*);/gm)) { for (const r of m[2].match(/[a-z]\w*/gi) || []) assert.ok(seen.has(r), `${r} used before it is defined:\n${text}`); seen.add(m[1]); }
    assert.equal(seen.size, 12);
    assert.equal(generate(importScad(text).project, { sections: true }).text, text);
  }
});

test('sections: inside each Customizer group', () => {
  const p = project([['box_W', 1], ['a', 1], ['box_H', 1], ['pin_A', 1, 'Pins'], ['z', 1, 'Pins'], ['pin_B', 1, 'Pins']]);
  assert.deepEqual(paramSections(p.params).map((s) => [s.group, s.prefix, s.params.map((q) => q.name).join()]),
    [['Parameters', null, 'a'], ['Parameters', 'box', 'box_W,box_H'], ['Pins', null, 'z'], ['Pins', 'pin', 'pin_A,pin_B']]);
  const { text } = generate(p, { sections: true });
  assert.equal(generate(importScad(text).project, { sections: true }).text, text);
});

test('rename a group: every name and every use; refused as a whole when a name is taken', () => {
  const p = project([['main', 1], ['mainW', 'main * 2'], ['main_h', 'mainW + main'], ['other', 'main_h'], ['caseW', 3]]);
  p.defs = 'v = [mainW, 1];';
  const c = M.insert(p, M.makeNode(p, 'cube'));
  c.size[0] = parse('mainW');
  const names = ['main', 'mainW', 'main_h'];
  const before = JSON.stringify(p);
  assert.throws(() => M.renamePrefix(p, names, 'main', 'case'), /caseW/);
  assert.equal(JSON.stringify(p), before);
  M.renamePrefix(p, names, 'main', 'body');
  const { text } = generate(p);
  assert.doesNotMatch(text, /main|tmp_/);
  assert.match(text, /body_h = bodyW \+ body;/);
  assert.match(text, /other = body_h;/);
  assert.match(text, /v = \[bodyW, 1\];/);
  assert.match(text, /cube\(\[bodyW,/);
});
