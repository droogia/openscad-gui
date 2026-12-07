// The acceptance test of spec §17: two cubes share wall_thickness, one is rotated by
// 45° and translated. The generated SCAD must have translate outside rotate, and a
// change of wall_thickness must update both objects. If OpenSCAD is installed, its
// exported geometry is compared with the viewport's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parse, num, variable } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import { generate } from '../web/js/core/codegen.js';

function build() {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'wall_thickness', num(3));
  M.addParam(p, 'base_width', num(60));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.name = 'Wall A';
  a.center = false; // as in the specification's example
  a.size = [variable('base_width'), variable('wall_thickness'), num(20)];
  const b = M.insert(p, M.makeNode(p, 'cube'));
  b.name = 'Wall B';
  b.center = false;
  b.size = [variable('base_width'), variable('wall_thickness'), num(20)];
  b.rotate = [num(0), num(0), num(45)];
  b.translate = [num(80), num(10), parse('wall_thickness * 2')];
  return { p, a, b };
}

const round = (box) => ({ min: box.min.map((v) => +v.toFixed(4)), max: box.max.map((v) => +v.toFixed(4)) });

test('generated SCAD: translate outside rotate, shared parameter in both cubes', () => {
  const { p } = build();
  const { text } = generate(p, { title: 'acceptance' });
  const expected = [
    '/* [Parameters] */',
    'wall_thickness = 3;',
    'base_width = 60;',
    '',
    '// Wall A',
    'cube([base_width, wall_thickness, 20]);',
    '',
    '// Wall B',
    'translate([80, 10, wall_thickness * 2])',
    '    rotate([0, 0, 45])',
    '        cube([base_width, wall_thickness, 20]);',
    '',
  ].join('\n');
  assert.ok(text.endsWith(expected), text);
  assert.ok(!/rotate\([^)]*\)\s*\n\s*translate/.test(text), 'rotate must never wrap translate');
});

test('changing wall_thickness updates both objects', () => {
  const { p, a, b } = build();
  const before = M.evaluateScene(p);
  const ba = round(M.worldBounds(before, a)), bb = round(M.worldBounds(before, b));
  assert.deepEqual(ba, { min: [0, 0, 0], max: [60, 3, 20] });

  p.params.find((q) => q.name === 'wall_thickness').expr = num(5);
  const after = M.evaluateScene(p);
  assert.deepEqual(round(M.worldBounds(after, a)), { min: [0, 0, 0], max: [60, 5, 20] });
  const ab = round(M.worldBounds(after, b));
  assert.notDeepEqual(ab, bb);
  // B: rotated 45° about Z around its own origin, then translated
  const c = Math.SQRT1_2;
  const exp = {
    min: [80 - 5 * c, 10, 10],
    max: [80 + 60 * c, 10 + 60 * c + 5 * c, 30],
  };
  assert.deepEqual(ab, round(exp));
  assert.equal(after.errors.length, 0);
});

function findOpenSCAD() {
  for (const exe of [process.env.OPENSCAD, 'openscad'].filter(Boolean)) {
    try { execFileSync(exe, ['--version'], { stdio: 'pipe' }); return exe; } catch { /* next */ }
  }
  return null;
}

function stlBounds(text) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
    for (let k = 0; k < 3; k++) {
      const v = Number(m[k + 1]);
      box.min[k] = Math.min(box.min[k], v);
      box.max[k] = Math.max(box.max[k], v);
    }
  }
  return box;
}

const exe = findOpenSCAD();

test('OpenSCAD agrees on rotation order and tessellation', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'oscadgui-'));
  const cases = [
    (p) => { const n = M.makeNode(p, 'cube'); n.size = [num(30), num(10), num(5)]; return n; },
    (p) => { const n = M.makeNode(p, 'cylinder'); n.r = num(7); n.h = num(12); n.center = true; return n; },
    (p) => { const n = M.makeNode(p, 'cylinder'); n.taper = true; n.r1 = num(6); n.r2 = num(0); n.fn = num(7); return n; },
    (p) => { const n = M.makeNode(p, 'sphere'); n.r = num(9); return n; },
  ];
  cases.forEach((make, i) => {
    const p = M.newProject();
    p.fn = null;
    const n = M.insert(p, make(p));
    n.rotate = [num(30), num(-20), num(115)];
    n.translate = [num(5), num(-3), num(2)];
    const file = join(dir, `c${i}.scad`), stl = join(dir, `c${i}.stl`);
    writeFileSync(file, generate(p).text);
    execFileSync(exe, ['-o', stl, '--export-format', 'asciistl', file], { stdio: 'pipe' });
    const real = stlBounds(readFileSync(stl, 'utf8'));
    const mine = M.worldBounds(M.evaluateScene(p), n);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(real.min[k] - mine.min[k]) < 1e-3, `case ${i} min: ${real.min} vs ${mine.min}`);
      assert.ok(Math.abs(real.max[k] - mine.max[k]) < 1e-3, `case ${i} max: ${real.max} vs ${mine.max}`);
    }
  });
});
test('OpenSCAD geometry matches the viewport', { skip: exe ? false : 'OpenSCAD not found' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'oscadgui-'));
  for (const wt of [3, 5]) {
    const { p, b } = build();
    p.params[0].expr = num(wt);
    // export only Wall B, the rotated one
    p.root = [b];
    const file = join(dir, `b${wt}.scad`);
    writeFileSync(file, generate(p).text);
    const stl = join(dir, `b${wt}.stl`);
    execFileSync(exe, ['-o', stl, '--export-format', 'asciistl', file], { stdio: 'pipe' });
    const real = round(stlBounds(readFileSync(stl, 'utf8')));
    const mine = round(M.worldBounds(M.evaluateScene(p), b));
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(real.min[k] - mine.min[k]) < 1e-3, `wt=${wt} min ${k}: ${real.min} vs ${mine.min}`);
      assert.ok(Math.abs(real.max[k] - mine.max[k]) < 1e-3, `wt=${wt} max ${k}: ${real.max} vs ${mine.max}`);
    }
  }
});
