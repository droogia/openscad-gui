// Reading OpenSCAD files written by hand or edited outside the GUI (scadparse.js,
// scadimport.js): the parser, the conversion to an object tree, and the round trip
// generate → read → generate. If OpenSCAD is installed, a hand-written file and the code
// generated from what was read must give the same geometry.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse, num, print } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';
import { lex, parseScad, ScadSyntaxError } from '../web/js/core/scadparse.js';
import { importScad } from '../web/js/core/scadimport.js';

const types = (list) => list.map((n) => (n.children ? `${n.type}(${types(n.children)})` : n.type)).join(' ');

test('lexer: names may start with a digit, numbers keep their exponent', () => {
  const list = lex('8bit_char(608_diameter, 1e3, 2.5e-2, .5);').toks;
  const ids = list.filter((x) => x.t === 'id').map((x) => x.v);
  const nums = list.filter((x) => x.t === 'num').map((x) => x.v);
  assert.deepEqual(ids, ['8bit_char', '608_diameter']);
  assert.deepEqual(nums, ['1e3', '2.5e-2', '.5']);
});

test('parser: header, statement comments, trailing comments and footer', () => {
  const src = `// My part
// by me

// the base
base = 10; // [5:20]
cube(base);
// end of file
`;
  const r = parseScad(src);
  assert.equal(r.header.length, 2);
  assert.equal(r.body.length, 2);
  assert.equal(r.body[0].lead.length, 1);
  assert.ok(r.body[0].trail);
  assert.equal(r.footer.length, 1);
  assert.throws(() => parseScad('cube(10'), ScadSyntaxError);
});

test('a hand-written file becomes parameters, objects, a library of its own and code', () => {
  const src = `// Box with a lid

/* [Sizes] */
// Outer width
width = 40; // [20:100]
height = 20;
wall = 2;
label = "Box";
$fn = 48;

module rounded(size, r = 2) {
    hull() for (x = [r, size[0] - r], y = [r, size[1] - r]) translate([x, y, 0]) cylinder(r = r, h = size[2]);
}

module lid() {
    translate([0, 0, height]) cube([width, width, wall]);
}

// Body
difference() {
    cube([width, width, height]);
    translate([wall, wall, wall]) cube([width - 2 * wall, width - 2 * wall, height]);
}
lid();
rounded([10, 10, 3]);
translate([0, -20, 0]) linear_extrude(2) text(label);
for (i = [0 : 3]) translate([i * 12, 60, 0]) sphere(r = 4);
`;
  const { project: p, report } = importScad(src);
  assert.deepEqual(p.params.map((q) => q.name), ['width', 'height', 'wall', 'label']);   // text values too
  assert.equal(p.params[0].desc, 'Outer width');
  assert.equal(p.params[0].custom.type, 'range');
  assert.equal(print(p.fn), '48');
  assert.equal(p.params[3].expr.v, 'Box');
  assert.match(p.localLib, /module rounded\(size, r = 2\)/);
  assert.equal(p.modules.length, 1);                      // lid(): a project shape
  assert.equal(types(p.root), 'difference(cube cube) instance libcall code for(sphere)');
  assert.equal(p.root[0].name, 'Body');
  assert.equal(p.root[2].module, 'rounded');
  assert.equal(p.note, 'Box with a lid');
  assert.equal(report.code, 1);
  // the generated code keeps what it could not convert, word for word
  const t = generate(p).text;
  assert.match(t, /linear_extrude\(2\) text\(label\);/);
  assert.match(t, /module rounded\(size, r = 2\) \{/);
});

test('details: 2-vector scale, include in the middle, keep-mirror, bare block, hidden', () => {
  const { project: p } = importScad(`a = 1;
include <colors.scad>
scale([2, 0.5]) cube(1);
for (m = [0, 1]) mirror([0, m, 0]) translate([0, 5, 0]) cube(2);
{ cube(1); sphere(1); }
*cylinder(h = 3, r = 1);
`);
  assert.match(p.defs, /include <colors\.scad>/);
  assert.equal((p.includesExtra || []).length, 0);
  assert.deepEqual(p.root[0].factor.map(print), ['2', '0.5', '1']);
  assert.equal(p.root[1].type, 'mirror');
  assert.equal(p.root[1].axis, 'y');
  assert.equal(p.root[1].keep, true);
  assert.equal(types([p.root[2]]), 'group(cube sphere)');
  assert.equal(p.root[3].visible, false);
});

test('color() is a property of the object, written back around it', () => {
  const src = `k = 0.5;
// Red one
color("red") translate([10, 0, 0]) cube(2);
color([0, k, 0], 0.5) { cube(1); sphere(1); }
color(c = "blue") offset(1) square(3);
`;
  const { project: p } = importScad(src);
  assert.equal(types(p.root), 'cube group(cube sphere) code');
  assert.equal(p.root[0].color, '"red"');
  assert.equal(p.root[0].name, 'Red one');
  assert.equal(p.root[1].color, '[0, k, 0], 0.5');
  assert.equal(p.root[2].color, 'c = "blue"');
  const t = generate(p).text;
  assert.match(t, /color\("red"\)\n\s*translate\(\[10, 0, 0\]\)\n\s*cube/);
  assert.match(t, /color\(\[0, k, 0\], 0\.5\) \{/);
  assert.equal(generate(importScad(t).project).text, t);
  // a parameter used in a color is renamed with it
  M.renameParam(p, 'k', 'green');
  assert.equal(p.root[1].color, '[0, green, 0], 0.5');
});

test('v001.15: $fa/$fs, mixed r/d, rotate about an axis, several loop variables, lists, # and %', () => {
  const src = `n = 3;
sphere(r = 5, $fa = 6, $fs = 0.5);
cylinder(h = 10, r1 = 5, d2 = 4);
cylinder(h = 10, d1 = n, r2 = 1);
rotate(30, [0, 1, 0]) cube(1);
rotate(45, [0, 0, -1]) cube(2);
rotate(10, [1, 1, 0]) cube(3);
for (x = [0 : 2], y = [1, 4, 9]) translate([x * 10, y, 0]) cube(1);
for (p = [[0, 0], [5, 5]]) translate([p[0], p[1], 0]) cube(1);
#cube(4);
%translate([5, 0, 0]) sphere(2);
!cube(1);
rotate_extrude($fs = 1) translate([10, 0]) circle(r = 2);
`;
  const { project: p } = importScad(src);
  assert.equal(types(p.root), 'sphere cylinder cylinder cube cube code for(for(cube)) code cube sphere code torus');
  const [sp, c1, c2, r1, r2, , loop, , hl, bg, , tor] = p.root;
  assert.equal(print(sp.fa), '6');
  assert.equal(print(sp.fs), '0.5');
  assert.deepEqual([c1.diameter, print(c1.r1), print(c1.r2)], [false, '5', '2']);
  assert.deepEqual([c2.diameter, print(c2.r1), print(c2.r2)], [false, 'n / 2', '1']);
  assert.deepEqual(r1.rotate.map(print), ['0', '30', '0']);
  assert.deepEqual(r2.rotate.map(print), ['0', '0', '-45']);
  assert.equal(loop.mode, 'range');
  assert.equal(loop.children[0].mode, 'list');
  assert.deepEqual(loop.children[0].values.map(print), ['1', '4', '9']);
  assert.equal(hl.modifier, '#');
  assert.equal(bg.modifier, '%');
  assert.equal(print(tor.fs), '1');
  // written back and read again the same way
  const t = generate(p).text;
  assert.match(t, /sphere\(r = 5, \$fa = 6, \$fs = 0\.5\);/);
  assert.match(t, /for \(\w+ = \[1, 4, 9\]\)/);
  assert.match(t, /#cube\(\[4, 4, 4\]\);/);
  assert.match(t, /%translate\(\[5, 0, 0\]\)/);
  assert.equal(generate(importScad(t).project).text, t);
  // the viewport's loop values
  const ev = (e) => (e.t === 'num' ? e.v : NaN);
  assert.deepEqual(M.loopValues(loop.children[0], ev), [1, 4, 9]);
});

test('round trip: code generated by the GUI is read back into the same tree', () => {
  const p = M.newProject();
  M.addParam(p, 'wall', parse('2'));
  p.params[0].desc = 'Wall thickness';
  p.params[0].custom = { type: 'range', min: 1, max: 5, step: 0.5 };
  M.addParam(p, 'size', parse('20'));
  M.addParam(p, 'inner', parse('size - 2 * wall'));
  const add = (type, f) => { const n = M.makeNode(p, type); f && f(n); M.insert(p, n); return n; };
  const c1 = add('cube', (n) => { n.size = [parse('size'), parse('size'), num(10)]; n.translate = [num(5), num(0), num(0)]; n.rotate = [num(0), num(0), num(30)]; });
  const c2 = add('cylinder', (n) => { n.r = parse('inner / 2'); n.h = num(30); n.fn = num(48); });
  M.wrap(p, [c1.id, c2.id], 'difference');
  add('sphere', (n) => { n.r = num(4); n.diameter = true; n.translate = [num(0), num(30), num(0)]; n.visible = false; });
  add('torus', (n) => { n.translate = [num(-40), num(0), num(0)]; });
  add('prism', (n) => { n.translate = [num(40), num(0), num(0)]; });
  add('revolve', (n) => { n.translate = [num(80), num(0), num(0)]; });
  add('text', (n) => { n.text = 'Hi'; n.translate = [num(0), num(-30), num(0)]; });
  const im = add('import', (n) => { n.file = 'part.stl'; n.scale = [num(2), num(2), num(2)]; });
  const loop = add('for', (n) => { n.translate = [parse('i * 10'), num(0), num(50)]; });
  loop.children.push(Object.assign(M.makeNode(p, 'cube'), {}));
  const g1 = add('cube', (n) => { n.translate = [num(0), num(0), num(-30)]; n.note = 'A note\nsecond line'; });
  const g2 = add('sphere', (n) => { n.translate = [num(10), num(0), num(-30)]; });
  M.wrap(p, [g1.id, g2.id], 'hull');
  const mc = add('cylinder', (n) => { n.translate = [num(20), num(20), num(-60)]; });
  M.wrap(p, [mc.id], 'mirror');
  const sc = add('cube', (n) => { n.translate = [num(0), num(0), num(-90)]; });
  M.wrap(p, [sc.id], 'scale');
  const sh = add('cube', (n) => { n.name = 'Bracket'; n.translate = [num(0), num(60), num(0)]; });
  M.linkedCopy(p, [sh.id], [num(30), num(0), num(0)]);
  const lc = add('libcall', (n) => { n.module = 'rounded_box'; n.file = '/lib/shapes.scad'; n.args = { size: '[10, 20, 5]', r: 'wall' }; n.translate = [num(0), num(-60), num(0)]; });
  const gr = add('cube', (n) => { n.translate = [num(100), num(0), num(0)]; });
  const gr2 = add('cube', (n) => { n.translate = [num(110), num(0), num(0)]; });
  M.wrap(p, [gr.id, gr2.id], 'group');
  const code = add('code', (n) => { n.code = 'linear_extrude(5)\n    offset(r = wall) square(10);'; });
  const opts = { includes: [{ path: '/lib/shapes.scad', names: [] }] };
  const t1 = generate(p, opts).text;

  const libModules = new Map([['rounded_box', { params: ['size', 'r'], file: '/lib/shapes.scad' }]]);
  const r = importScad(t1, { libModules, libPaths: ['/lib/shapes.scad'] });
  assert.equal(generate(r.project, opts).text, t1);
  assert.equal(types(r.project.root), types(p.root));
  assert.deepEqual(r.report.warnings, []);
});

function findOpenSCAD() {
  for (const exe of [process.env.OPENSCAD, 'openscad'].filter(Boolean)) {
    try { execFileSync(exe, ['--version'], { stdio: 'pipe' }); return exe; } catch { /* next */ }
  }
  return null;
}
const exe = findOpenSCAD();

test('OpenSCAD: the original file and the code generated from it agree', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  const src = `size = 20;
module peg(h = 8) cylinder(r = 2, h = h);
difference() {
    rotate([0, 0, 30]) translate([5, 0, 0]) cube([size, size, 5], center = true);
    for (a = [0 : 90 : 270]) rotate(a) translate([6, 0, -5]) peg(12);
}
translate([0, 0, 10]) scale([1, 2]) sphere(4, $fn = 24);
for (m = [0, 1]) mirror([m, 0, 0]) translate([30, 0, 0]) rotate_extrude($fn = 32) translate([6, 0]) circle(r = 2);
`;
  const dir = mkdtempSync(join(tmpdir(), 'scadimport-'));
  const a = join(dir, 'a.scad'), b = join(dir, 'b.scad');
  writeFileSync(a, src);
  writeFileSync(b, generate(importScad(src).project).text);
  const bounds = (f) => {
    execFileSync(exe, ['-o', `${f}.stl`, f], { stdio: 'pipe' });
    return stlBounds(readFileSync(`${f}.stl`, 'utf8'));
  };
  assert.deepEqual(bounds(b), bounds(a));
});

function stlBounds(text) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
    for (let k = 0; k < 3; k++) {
      const v = +Number(m[k + 1]).toFixed(4);
      box.min[k] = Math.min(box.min[k], v);
      box.max[k] = Math.max(box.max[k], v);
    }
  }
  return box;
}
