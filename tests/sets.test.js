// v002.2: expressions with texts, comparisons and ? :, conditions on objects (if),
// OpenSCAD parameter sets, Customizer groups and the global $fa / $fs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parse, print, evaluate } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { importScad } from '../web/js/core/scadimport.js';

const ev = (t, vars = {}) => evaluate(parse(t), (n) => { if (n in vars) return vars[n]; throw new Error(n); });

test('expressions: texts, true / false, comparisons, && || !, ? :', () => {
  assert.equal(ev('part == "lid" ? 3 : 10', { part: 'lid' }), 3);
  assert.equal(ev('part == "lid" ? 3 : 10', { part: 'base' }), 10);
  assert.equal(ev('a > 2 && !flip || b <= 1', { a: 3, flip: false, b: 5 }), true);
  assert.equal(ev('"a\\"b"'), 'a"b');
  assert.equal(ev('2 + 3 * 4 == 14'), true);
  assert.equal(ev('1 == "1"'), false);                  // mixed types: not equal, as in OpenSCAD
  assert.throws(() => ev('"x" + 1'), /not a number/);
  // printed with the parentheses OpenSCAD needs, and read back the same
  for (const t of ['a ? b : c ? d : e', '(a ? 1 : 2) + 3', '!(a == b)', 'a == "x" || b != "y" && c', '-(a > b ? 1 : 2)', '(a || b) && c']) {
    assert.equal(print(parse(t)), t);
  }
});

test('conditions: if / else become objects shown when …, written back as if', () => {
  const src = `part = "both"; // [base, lid:The lid, both]
// Base
if (part == "base" || part == "both") cube(10);
if (part != "base") { translate([20, 0, 0]) cube(5); sphere(2); } else sphere(1);
`;
  const { project: p } = importScad(src);
  assert.equal(p.params[0].expr.v, 'both');
  assert.deepEqual(p.params[0].custom.items.map((it) => it.value), ['base', 'lid', 'both']);
  assert.equal(p.params[0].custom.items[1].label, 'The lid');
  const [base, group, other] = p.root;
  assert.equal(base.name, 'Base');
  assert.equal(print(base.condition), 'part == "base" || part == "both"');
  assert.equal(group.type, 'group');
  assert.equal(print(other.condition), '!(part != "base")');
  const visible = (q) => [...M.evaluateScene(q, {}).nodes.values()].filter((i) => i.visible && !i.node.children).map((i) => i.node.type).sort().join(' ');
  assert.equal(visible(p), 'cube cube sphere');
  p.params[0].expr = { t: 'str', v: 'base' };
  assert.equal(visible(p), 'cube sphere');
  const t = generate(p).text;
  assert.match(t, /part = "base"; \/\/ \[base, lid:The lid, both\]/);
  assert.match(t, /if \(part != "base"\) \{/);
  assert.equal(generate(importScad(t).project).text, t);
});

test('parameter sets: OpenSCAD\'s file, the selected set\'s values, renames, new sets', () => {
  const { project: p } = importScad(`/* [Global] */
// segments
$fn = 100; // [20:10:200]
$fa = 12;
/* [Sizes] */
diam = 64; // [60:0.5:68]
wall = 3;
inner = diam - wall;
cylinder(h = 10, d = inner);
`);
  assert.equal(p.qualityGroup, 'Global');
  assert.equal(p.quality.fn.desc, 'segments');
  assert.equal(p.params[0].group, 'Sizes');
  p.sets = M.readSetsFile(JSON.stringify({ fileFormatVersion: '1', parameterSets: { Matching: { diam: '67.5', wall: '2.5', $fn: '50', ht: '0.59999999999999998' } } }));
  assert.equal(p.sets[0].values.ht, '0.6');                          // OpenSCAD's long numbers tidied
  p.activeSet = 'Matching';
  const sc = M.evaluateScene(p, {});
  assert.equal(sc.evaluated.values.get('inner'), 65);                // 67.5 - 2.5
  assert.equal(print(M.effectiveGlobal(p, 'fn')), '50');
  // the .scad keeps its defaults; the copy for OpenSCAD runs takes the set's values
  assert.match(generate(p).text, /^diam = 64;/m);
  assert.match(generate(M.withSet(p)).text, /^diam = 67\.5;/m);
  // renaming a parameter renames it in the sets
  M.renameParam(p, 'diam', 'outer');
  assert.equal(p.sets[0].values.outer, '67.5');
  // a new set starts from the values shown now
  const now = M.currentSetValues(p);
  assert.deepEqual([now.outer, now.wall, now.$fn], ['67.5', '2.5', '50']);
  assert.equal(now.inner, undefined);                                // an expression: not in a set
  const file = JSON.parse(M.writeSetsFile(p));
  assert.deepEqual(file, { fileFormatVersion: '1', parameterSets: { Matching: { outer: '67.5', wall: '2.5', $fn: '50', ht: '0.6' } } });
});

test('reading: separators, header above includes, comments at the end of a block line', () => {
  const { project: p } = importScad(`/*********************
   https://example.org/part
**********************/
include <lib/a.scad>
/**********************/
/* [Object] */
size = 10; // [5:20]
// cube([1, 1, 1]);
difference() {
    hull() {    // Flange
        cube(size);
    }
    for (i = [0, 1])  // Holes
        translate([i * 5, 0, 0]) cylinder(r = 1, h = 20);
}
`);
  assert.equal(p.note, 'https://example.org/part');
  assert.equal(p.params[0].desc, undefined);                         // the separator is not a description
  const d = p.root[0];
  assert.equal(d.note, 'cube([1, 1, 1]);');                          // commented-out code: a note, not the name
  assert.equal(d.children[0].name, 'Flange');
  assert.equal(d.children[1].name, 'Holes');
});
