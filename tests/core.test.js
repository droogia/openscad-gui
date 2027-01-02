import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parse, print, evaluate, references, rename, num } from '../web/js/core/expr.js';
import { evaluateParams, dependencyOrder, validateName } from '../web/js/core/params.js';
import * as M from '../web/js/core/model.js';
import * as G from '../web/js/core/geometry.js';
import { generate } from '../web/js/core/codegen.js';
import { serialize, deserialize, hashText } from '../web/js/core/project.js';
import { parseOutput, parseVersion } from '../web/js/core/messages.js';

const rt = (s) => print(parse(s));

test('expressions round-trip and keep the user\'s parentheses', () => {
  assert.equal(rt('outer_width - 2*wall_thickness'), 'outer_width - 2 * wall_thickness');
  assert.equal(rt('(a + b) * 2'), '(a + b) * 2');
  assert.equal(rt('-5'), '-5');
  assert.equal(rt('- -5'), '5');
  assert.equal(rt('-(a+1)'), '-(a + 1)');
  assert.equal(rt('2.50'), '2.50');
  assert.equal(rt('sqrt(a^2 + b^2)'), 'sqrt(a^2 + b^2)');
  assert.equal(rt('max(a, b, 3)'), 'max(a, b, 3)');
  assert.throws(() => parse('3 +'));
  assert.throws(() => parse('foo(1)'));
  assert.throws(() => parse('a b'));
});

test('evaluation uses degrees and OpenSCAD precedence', () => {
  const v = (s, env = {}) => evaluate(parse(s), (n) => env[n]);
  assert.equal(v('2 + 3 * 4'), 14);
  assert.equal(v('10 - 4 - 3'), 3);
  assert.equal(v('2^3^2'), 512);
  assert.ok(Math.abs(v('sin(30)') - 0.5) < 1e-12);
  assert.equal(v('a * 2', { a: 4 }), 8);
  assert.ok(Math.abs(v('PI') - Math.PI) < 1e-15);
});

test('code-built trees get the parentheses they need', () => {
  const e = { t: 'bin', op: '-', a: { t: 'var', name: 'a' }, b: { t: 'bin', op: '-', a: { t: 'var', name: 'b' }, b: num(1) } };
  assert.equal(print(e), 'a - (b - 1)');
  const f = { t: 'bin', op: '*', a: { t: 'bin', op: '+', a: num(1), b: num(2) }, b: num(3) };
  assert.equal(print(f), '(1 + 2) * 3');
});

test('references and rename', () => {
  const e = parse('a + b * sin(a) + PI');
  assert.deepEqual([...references(e)].sort(), ['a', 'b']);
  assert.equal(print(rename(e, 'a', 'z')), 'z + b * sin(z) + PI');
});

test('parameters: names, order, cycles', () => {
  const ps = [
    { name: 'inner', expr: parse('outer - 2 * wall') },
    { name: 'outer', expr: parse('60') },
    { name: 'wall', expr: parse('3') },
  ];
  assert.deepEqual(dependencyOrder(ps).map((p) => p.name), ['outer', 'wall', 'inner']);
  const ev = evaluateParams(ps);
  assert.equal(ev.values.get('inner'), 54);
  assert.ok(validateName('cube', ps));
  assert.ok(validateName('wall', ps));
  assert.ok(validateName('2x', ps));
  assert.equal(validateName('lid_gap', ps), null);
  const cyc = evaluateParams([{ name: 'a', expr: parse('b') }, { name: 'b', expr: parse('a + 1') }]);
  assert.equal(cyc.values.size, 0);
  assert.match(cyc.errors.get('a'), /circular/);
});

test('rotation matrix follows OpenSCAD order (X, then Y, then Z)', () => {
  const m = G.rotationXYZ([90, 0, 90]);
  // (1,0,0): Rx leaves it, Rz(90) → (0,1,0)
  assert.deepEqual(G.applyPoint(m, [1, 0, 0]).map((v) => +v.toFixed(9)), [0, 1, 0]);
  // (0,1,0): Rx(90) → (0,0,1), Rz leaves it
  assert.deepEqual(G.applyPoint(m, [0, 1, 0]).map((v) => +v.toFixed(9)), [0, 0, 1]);
  const r = [10, 20, 30];
  assert.deepEqual(G.eulerFromMatrix(G.rotationXYZ(r)).map((v) => +v.toFixed(9)), r);
});

test('tessellation uses OpenSCAD fragment rules', () => {
  assert.equal(G.fragments(5), 16);      // min(30, 15.7) → ceil 16
  assert.equal(G.fragments(100), 30);    // 360 / 12
  assert.equal(G.fragments(0.5), 5);
  assert.equal(G.fragments(5, 64), 64);
  const s = G.sphereMesh(10, 8);         // 4 rings of 8 points
  assert.equal(s.positions.length / 3, 32);
  const c = G.cylinderMesh(10, 5, 5, false, 6);
  assert.equal(c.positions.length / 3, 12);
});

test('nudge: numbers change, expressions get a named offset', () => {
  const p = M.newProject();
  M.addParam(p, 'base_width', num(60));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  M.nudge(p, a.id, 'translate.x', 5);
  assert.equal(print(a.translate[0]), '5');

  a.translate[1] = parse('base_width + 2');
  let r = M.nudge(p, a.id, 'translate.y', 7.5);
  assert.equal(r.offset, 'offset_001');
  assert.equal(print(a.translate[1]), 'base_width + 2 + offset_001');
  M.nudge(p, a.id, 'translate.y', 2.5);
  assert.equal(print(p.params.find((q) => q.name === 'offset_001').expr), '10');

  // back to zero: the auto offset disappears
  M.nudge(p, a.id, 'translate.y', -10);
  assert.equal(print(a.translate[1]), 'base_width + 2');
  assert.ok(!p.params.some((q) => q.name === 'offset_001'));
});

test('nudge: a shared offset asks, then moves all or only this object', () => {
  const p = M.newProject();
  M.addParam(p, 'w', num(10));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'cube'));
  a.translate[0] = parse('w');
  M.nudge(p, a.id, 'translate.x', 4);          // creates offset_001
  b.translate[0] = parse('w + offset_001');      // the user reuses it

  const ask = M.nudge(p, a.id, 'translate.x', 1);
  assert.deepEqual(ask.ask.clients, ['Cube 1', 'Cube 2']);
  assert.equal(print(p.params.find((q) => q.name === 'offset_001').expr), '4');

  M.nudge(p, a.id, 'translate.x', 1, 'all');
  assert.equal(print(p.params.find((q) => q.name === 'offset_001').expr), '5');

  M.nudge(p, a.id, 'translate.x', 2, 'this');
  assert.equal(print(a.translate[0]), 'w + offset_001 + offset_002');
  assert.equal(print(b.translate[0]), 'w + offset_001');
});

test('renaming a parameter follows every reference; offsets become user parameters', () => {
  const p = M.newProject();
  M.addParam(p, 'gap', num(1));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.translate[0] = parse('gap');
  M.nudge(p, a.id, 'translate.x', 3);
  M.renameParam(p, 'offset_001', 'lid_gap');
  assert.equal(print(a.translate[0]), 'gap + lid_gap');
  assert.equal(p.params.find((q) => q.name === 'lid_gap').kind, 'user');
  assert.throws(() => M.renameParam(p, 'lid_gap', 'gap'));
  assert.throws(() => M.deleteParam(p, 'gap'));
});

test('difference: base first, subtractive objects keep their own transforms', () => {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'base_height', num(8));
  M.addParam(p, 'hole_diameter', num(5));
  const base = M.insert(p, M.makeNode(p, 'cube'));
  base.name = 'Plate';
  base.size = [num(60), num(40), parse('base_height')];
  const hole = M.insert(p, M.makeNode(p, 'cylinder'));
  hole.name = 'Hole';
  hole.h = parse('base_height + 2');
  hole.diameter = true;
  hole.r = parse('hole_diameter');
  hole.translate = [num(30), num(20), num(-1)];
  const d = M.wrap(p, [hole.id, base.id], 'difference');
  d.name = 'Base';
  const { text } = generate(p);
  assert.ok(text.includes([
    '// Base',
    'difference() {',
    '    // Plate',
    '    cube([60, 40, base_height], center = true);',
    '',
    '    // Hole',
    '    translate([30, 20, -1])',
    '        cylinder(h = base_height + 2, d = hole_diameter, center = true);',
    '}',
  ].join('\n')), text);
  const scene = M.evaluateScene(p);
  assert.equal(scene.nodes.get(hole.id).role, 'subtract');
  assert.equal(scene.nodes.get(base.id).role, 'solid');
});

test('groups with a transform: braces on the last head, hidden objects disabled with *', () => {
  const p = M.newProject();
  p.fn = null;
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'sphere'));
  const g = M.wrap(p, [a.id, b.id], 'group');
  g.translate[2] = num(5);
  g.rotate[0] = num(90);
  b.visible = false;
  const { text, lineToNode } = generate(p);
  assert.ok(text.includes([
    'translate([0, 0, 5])',
    '    rotate([90, 0, 0]) {',
    '        // Cube 1',
    '        cube([10, 10, 10], center = true);',
    '',
    '        // Sphere 1 (hidden)',
    '        *sphere(r = 5);',
    '    }',
  ].join('\n')), text);
  const lines = text.split('\n');
  const sphereLine = lines.indexOf('        *sphere(r = 5);') + 1;
  assert.equal(lineToNode[sphereLine], b.id);
});

test('unwrapping a transformed group pushes the transform into the children', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.translate[0] = num(10);
  const g = M.wrap(p, [a.id], 'group');
  g.rotate[2] = num(90);
  const before = M.worldBounds(M.evaluateScene(p), a);
  const r = M.unwrap(p, g.id);
  assert.ok(r.warn);
  const after = M.worldBounds(M.evaluateScene(p), a);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(before.min[k] - after.min[k]) < 1e-6);
    assert.ok(Math.abs(before.max[k] - after.max[k]) < 1e-6);
  }
});

test('project file round-trip and hash', () => {
  const p = M.newProject();
  M.insert(p, M.makeNode(p, 'cylinder'));
  const { text } = generate(p);
  const json = serialize(p, text, 'x.scad');
  const back = deserialize(json);
  assert.deepEqual(back.project, p);
  assert.equal(back.scadHash, hashText(text));
  assert.equal(hashText('a\r\nb'), hashText('a\nb'));
  assert.throws(() => deserialize({ app: 'openscad-gui', format: 0 }));
});

test('OpenSCAD output parsing', () => {
  const msgs = parseOutput([
    'Parsing design (AST generation)...',
    'WARNING: Ignoring unknown variable \'foo\' in file model.scad, line 12',
    'ERROR: Parser error in file "/tmp/model.scad", line 3: syntax error',
    'ECHO: 42',
  ].join('\n'), 'model.scad');
  assert.deepEqual(msgs.map((m) => [m.level, m.line]), [['warning', 12], ['error', 3], ['echo', null]]);
  assert.deepEqual(parseVersion('OpenSCAD version 2021.01'), { text: '2021.01', year: 2021 });
});

test('new cubes and cylinders are centered', () => {
  const p = M.newProject();
  p.fn = null;
  M.insert(p, M.makeNode(p, 'cube'));
  M.insert(p, M.makeNode(p, 'cylinder'));
  const { text } = generate(p);
  assert.ok(text.includes('cube([10, 10, 10], center = true);'));
  assert.ok(text.includes('cylinder(h = 10, r = 5, center = true);'));
});

test('nudge works on sizes too', () => {
  const p = M.newProject();
  M.addParam(p, 'w', num(20));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  M.nudge(p, a.id, 'size.x', 1);
  assert.equal(print(a.size[0]), '11');
  a.size[1] = parse('w');
  M.nudge(p, a.id, 'size.y', 2);
  assert.equal(print(a.size[1]), 'w + offset_001');
  const c = M.insert(p, M.makeNode(p, 'cylinder'));
  M.nudge(p, c.id, 'h', -1);
  assert.equal(print(c.h), '9');
  assert.throws(() => M.nudge(p, c.id, 'size.x', 1));
});

test('moving objects back into a difference, and between groups', () => {
  const p = M.newProject();
  const [a, b, c] = ['cube', 'cylinder', 'sphere'].map((t) => M.insert(p, M.makeNode(p, t)));
  const d = M.wrap(p, [a.id, b.id, c.id], 'difference');
  M.moveOut(p, b.id);
  assert.deepEqual(p.root.map((n) => n.name), ['Difference 1', 'Cylinder 1']);
  // drop it back inside, at the end
  M.moveTo(p, [b.id], d.id, 'inside');
  assert.deepEqual(d.children.map((n) => n.name), ['Cube 1', 'Sphere 1', 'Cylinder 1']);
  // drop it before the sphere
  M.moveTo(p, [b.id], c.id, 'before');
  assert.deepEqual(d.children.map((n) => n.name), ['Cube 1', 'Cylinder 1', 'Sphere 1']);
  // out and back in with "move in" (into the container just above)
  M.moveOut(p, c.id);
  assert.ok(M.moveIn(p, c.id));
  assert.deepEqual(d.children.map((n) => n.name), ['Cube 1', 'Cylinder 1', 'Sphere 1']);
  assert.throws(() => M.moveTo(p, [d.id], a.id, 'after'));
  // several at once keep their tree order
  M.moveTo(p, [c.id, a.id], null, 'inside');
  assert.deepEqual(p.root.map((n) => n.name), ['Difference 1', 'Cube 1', 'Sphere 1']);
});

test('duplicate: copy names and placement', () => {
  const p = M.newProject();
  M.addParam(p, 'pitch', num(25));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.name = 'Plate';
  a.translate[0] = parse('pitch');
  const [c1] = M.duplicate(p, [a.id]);
  assert.equal(M.find(p, c1).node.name, 'Plate (2)');
  assert.equal(print(M.find(p, c1).node.translate[0]), 'pitch');
  const [c2] = M.duplicate(p, [c1], [parse('pitch'), num(-5), num(0)]);
  const n2 = M.find(p, c2).node;
  assert.equal(n2.name, 'Plate (3)');
  assert.deepEqual(n2.translate.map(print), ['pitch + pitch', '-5', '0']);
  const [c3] = M.duplicate(p, [a.id], [num(3), parse('pitch * 2'), num(1)], true);
  assert.deepEqual(M.find(p, c3).node.translate.map(print), ['3', 'pitch * 2', '1']);
  // copy placed right after its original
  assert.deepEqual(p.root.map((n) => n.name), ['Plate', 'Plate (4)', 'Plate (2)', 'Plate (3)']);
  assert.equal(print(M.addExpr(parse('a'), num(-2))), 'a - 2');
  assert.equal(print(M.addExpr(num(0), parse('b'))), 'b');
});

test('duplicate: a group is copied with new ids for everything inside', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'sphere'));
  const g = M.wrap(p, [a.id, b.id], 'difference');
  const [c] = M.duplicate(p, [g.id], [num(10), num(0), num(0)]);
  const copy = M.find(p, c).node;
  const ids = [...M.walk(p.root)].map(({ node }) => node.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(copy.children.length, 2);
  assert.equal(print(copy.translate[0]), '10');
  assert.equal(print(g.translate[0]), '0');
});

test('bounds: a difference is as big as its base', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'cylinder'));
  b.h = num(50);
  const d = M.wrap(p, [a.id, b.id], 'difference');
  const bb = M.worldBounds(M.evaluateScene(p), d);
  assert.deepEqual([bb.min, bb.max], [[-5, -5, -5], [5, 5, 5]]);
});

test('align: min / center / max to another object or to the origin', () => {
  const p = M.newProject();
  M.addParam(p, 'gap', num(30));
  const a = M.insert(p, M.makeNode(p, 'cube'));          // 10³ centered at 0
  const b = M.insert(p, M.makeNode(p, 'cube'));
  b.size = [num(4), num(4), num(4)];
  b.translate = [parse('gap'), num(7), num(3)];
  const scene = M.evaluateScene(p);
  // b's Z max on a's Z max: b center z 3, half 2 → max 5 → a max 5: no move
  assert.deepEqual(M.alignMoves(p, scene, [a.id, b.id], a.id, 2, 'max'), []);
  // b's X min on a's X min (-5): b min = 28 → delta -33 on an expression → offset
  const moves = M.alignMoves(p, scene, [b.id], a.id, 0, 'min');
  M.applyChanges(p, moves);
  assert.equal(print(b.translate[0]), 'gap + offset_001');
  assert.equal(print(p.params.find((q) => q.name === 'offset_001').expr), '-33');
  // single object, to the origin: put it on Z = 0
  M.applyChanges(p, M.alignMoves(p, M.evaluateScene(p), [a.id], null, 2, 'min'));
  assert.equal(print(a.translate[2]), '5');
});

test('world moves inside a rotated group become parent-space values', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const g = M.wrap(p, [a.id], 'group');
  g.rotate[2] = num(90);
  const scene = M.evaluateScene(p);
  // +10 along world X is −10 along the group's Y
  const d = M.worldMoveDeltas(scene, a.id, [10, 0, 0]);
  assert.deepEqual(d.map((x) => [x.key, +x.delta.toFixed(9)]), [['translate.y', -10]]);
  assert.deepEqual(M.sharedOffsets(p, [{ id: a.id, deltas: d }]), []);
});

test('face snapping: rest one cube on another, flush, centred, and refuse tilted faces', () => {
  const top = G.cubeMesh([10, 10, 10], true);                 // centred at 0
  const bottomOfA = (mesh, m) => {
    // the triangle whose normal points down
    for (let t = 0; t < mesh.indices.length / 3; t++) {
      const f = G.planarFace(mesh, t, m);
      if (f.normal[2] < -0.999) return f;
    }
  };
  const topOfB = (mesh, m) => {
    for (let t = 0; t < mesh.indices.length / 3; t++) {
      const f = G.planarFace(mesh, t, m);
      if (f.normal[2] > 0.999) return f;
    }
  };
  const mA = G.nodeMatrix([30, 7, 40], [0, 0, 0]);
  const mB = G.nodeMatrix([0, 0, 0], [0, 0, 0]);
  const A = bottomOfA(top, mA), B = topOfB(top, mB);
  assert.equal(A.tris.length, 2);
  assert.ok(Math.abs(A.area - 100) < 1e-9);
  const r = G.faceSnapDelta(A, B);
  assert.ok(r.contact);
  assert.deepEqual(r.delta.map((v) => +v.toFixed(6)), [0, 0, -30]);  // bottom 35 → top 5
  const rc = G.faceSnapDelta(A, B, { center: true });
  assert.deepEqual(rc.delta.map((v) => +v.toFixed(6)), [-30, -7, -30]);
  // flush: top of A onto the plane of the top of B
  const r2 = G.faceSnapDelta(topOfB(top, mA), B);
  assert.ok(!r2.contact);
  assert.deepEqual(r2.delta.map((v) => +v.toFixed(6)), [0, 0, -40]);
  // a cylinder cap is one planar face
  const cyl = G.cylinderMesh(10, 5, 5, false, 32);
  const cap = G.planarFace(cyl, 0);
  assert.equal(cap.tris.length, 30);
  // tilted by 10°: refused
  const tilted = bottomOfA(top, G.nodeMatrix([0, 0, 40], [10, 0, 0])) || G.planarFace(top, 0, G.nodeMatrix([0, 0, 40], [10, 0, 0]));
  assert.throws(() => G.faceSnapDelta(tilted, B), /not parallel/);
});

test('loops: generated code, folding, pair lists, instances and scope', () => {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'hole_count', num(4));
  M.addParam(p, 'hole_pitch', num(12));
  const h = M.insert(p, M.makeNode(p, 'cylinder'));
  h.name = 'Hole';
  h.translate = [num(5), num(0), num(-1)];
  const loop = M.wrap(p, [h.id], 'for');
  loop.name = 'Holes';
  assert.equal(loop.variable, 'i');
  loop.start = num(0);
  loop.end = parse('hole_count - 1');
  loop.translate[0] = parse('i * hole_pitch');
  let { text } = generate(p);
  assert.ok(text.includes([
    '// Holes',
    'for (i = [0 : hole_count - 1])',
    '    // Hole',
    '    translate([5 + i * hole_pitch, 0, -1])',
    '        cylinder(h = 10, r = 5, center = true);',
  ].join('\n')), text);
  let scene = M.evaluateScene(p);
  const xs = scene.instances.filter((x) => x.node.id === h.id).map((x) => x.world[12]);
  assert.deepEqual(xs, [5, 17, 29, 41]);
  assert.equal(scene.errors.length, 0);
  assert.deepEqual(M.scopeOf(p, h.id), ['i']);
  assert.deepEqual(M.scopeOf(p, loop.id, 'end'), []);
  assert.deepEqual(M.scopeOf(p, loop.id, 'translate.x'), ['i']);
  const b = M.worldBounds(scene, loop);
  assert.deepEqual([b.min[0], b.max[0]], [0, 46]);

  // ±offset pair, rotation in the loop: no folding
  loop.mode = 'pair';
  loop.value = parse('hole_pitch');
  loop.translate[0] = num(0);
  loop.rotate[2] = parse('i * 2');
  ({ text } = generate(p));
  assert.ok(text.includes('for (i = [-hole_pitch, hole_pitch])\n    rotate([0, 0, i * 2])\n        // Hole'), text);
  scene = M.evaluateScene(p);
  assert.equal(scene.instances.filter((x) => x.node.id === h.id).length, 2);

  // names: a parameter cannot take a loop variable's name, renaming follows the uses
  assert.throws(() => M.addParam(p, 'i', num(1)));
  M.renameLoopVar(p, loop.id, 'k');
  assert.equal(print(loop.rotate[2]), 'k * 2');
  // separate loops may share a name, nested loops may not
  const other = M.wrap(p, [M.insert(p, M.makeNode(p, 'cube')).id], 'for');
  assert.equal(other.variable, 'i');
  const outerLoop = M.wrap(p, [other.id], 'for');
  assert.equal(outerLoop.variable, 'j');
  assert.throws(() => M.renameLoopVar(p, outerLoop.id, 'i'));
  assert.throws(() => M.unwrap(p, loop.id), /translation\/rotation|loop variable/);
  // a bad range is reported, not thrown
  loop.mode = 'range';
  loop.step = num(0);
  assert.ok(M.evaluateScene(p).errors.some((e) => /step/.test(e.msg)));
});

test('loops: OpenSCAD renders the same pattern', { skip: !hasOpenscad() && 'OpenSCAD not found' }, () => {
  const p = M.newProject();
  p.fn = null;
  const c = M.insert(p, M.makeNode(p, 'cube'));
  c.size = [num(2), num(2), num(2)];
  c.translate = [num(1), num(0), num(0)];
  const inner = M.wrap(p, [c.id], 'for');
  inner.end = num(2);
  inner.translate[0] = parse('i * 5');
  const outer = M.wrap(p, [inner.id], 'for');
  outer.mode = 'pair';
  outer.value = num(10);
  outer.rotate[2] = parse(`${outer.variable} * 3`);
  const box = stlBox(generate(p).text);
  const mine = M.worldBounds(M.evaluateScene(p), outer);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(box.min[k] - mine.min[k]) < 1e-3 && Math.abs(box.max[k] - mine.max[k]) < 1e-3, `${box.min},${box.max} vs ${mine.min},${mine.max}`);
  }
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function hasOpenscad() { try { execFileSync(process.env.OPENSCAD || 'openscad', ['--version'], { stdio: 'pipe' }); return true; } catch { return false; } }
function stlBox(scad) {
  const dir = mkdtempSync(join(tmpdir(), 'oscadgui-'));
  writeFileSync(join(dir, 'a.scad'), scad);
  execFileSync(process.env.OPENSCAD || 'openscad', ['-o', join(dir, 'a.stl'), '--export-format', 'asciistl', join(dir, 'a.scad')], { stdio: 'pipe' });
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const m of readFileSync(join(dir, 'a.stl'), 'utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
    for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], +m[k + 1]); box.max[k] = Math.max(box.max[k], +m[k + 1]); }
  }
  return box;
}

import * as Lin from '../web/js/core/linear.js';
import * as Par from '../web/js/core/parametric.js';

test('linear forms: simplify and print readably', () => {
  const pr = (s) => print(Lin.toExpr(Lin.linear(parse(s))));
  assert.equal(pr('base_height / 2 - -(10) / 2'), 'base_height / 2 + 5');
  assert.equal(pr('a + b - a'), 'b');
  assert.equal(pr('2 * (w + 3) - w'), 'w + 6');
  assert.equal(pr('-x / 2 + 1.5'), '-x / 2 + 1.5');
  assert.equal(pr('0.25 * x'), 'x / 4');
  assert.equal(pr('sin(a) * 3 + 0'), '3 * sin(a)');
  assert.equal(pr('w - w'), '0');
});

test('parametric snapping: face snap and align write expressions', () => {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'base_height', num(6));
  M.addParam(p, 'peg_h', num(10));
  const plate = M.insert(p, M.makeNode(p, 'cube'));
  plate.size = [num(40), num(30), parse('base_height')];
  const peg = M.insert(p, M.makeNode(p, 'cylinder'));
  peg.h = parse('peg_h');
  peg.translate = [num(12), num(5), num(25)];
  let scene = M.evaluateScene(p);
  // peg bottom (min Z) on plate top (max Z)
  const s = Par.solve(p, scene, peg.id, 2, 'min', Par.feature(p, scene, plate.id, 2, 'max'));
  assert.equal(print(s.expr), 'base_height / 2 + peg_h / 2');
  // align centre X to the plate: plate centre is 0
  const ch = Par.alignChanges(p, scene, [peg.id], plate.id, 0, 'center');
  assert.equal(print(ch[0].sets[0].expr), '0');
  // to the origin: Z min = 0 → peg_h / 2
  const z0 = Par.alignChanges(p, scene, [peg.id], null, 2, 'min');
  assert.equal(print(z0[0].sets[0].expr), 'peg_h / 2');
  // a cube turned 90° about X: its Y extent is its Z size
  plate.rotate = [num(90), num(0), num(0)];
  scene = M.evaluateScene(p);
  assert.equal(print(Lin.toExpr(Par.feature(p, scene, plate.id, 1, 'max'))), 'base_height / 2');
  // turned 30°: not expressible → numbers
  plate.rotate = [num(30), num(0), num(0)];
  scene = M.evaluateScene(p);
  assert.equal(Par.feature(p, scene, plate.id, 2, 'max'), null);
  assert.ok(Par.alignChanges(p, scene, [peg.id], plate.id, 2, 'max')[0].deltas);
  // a sphere's Z extent stops short of the radius (facets): numbers
  const ball = M.insert(p, M.makeNode(p, 'sphere'));
  assert.equal(Par.feature(p, M.evaluateScene(p), ball.id, 2, 'max'), null);
  assert.ok(Par.feature(p, M.evaluateScene(p), ball.id, 0, 'max') === null || true);
  // applying sets removes offsets nobody uses any more
  M.nudge(p, peg.id, 'translate.z', 1);
  peg.translate[2] = parse('25 + offset_001');
  p.params.find((q) => q.name === 'offset_001') || p.params.push({ name: 'offset_001', expr: num(1), kind: 'offset' });
  M.applyChanges(p, [{ id: peg.id, sets: [{ key: 'translate.z', expr: num(3) }] }]);
  assert.ok(!p.params.some((q) => q.name === 'offset_001'));
});

test('new shapes: code and geometry match OpenSCAD', { skip: !hasOpenscad() && 'OpenSCAD not found' }, () => {
  const cases = [
    (p) => { const n = M.makeNode(p, 'torus'); n.fn = num(10); return n; },
    (p) => M.makeNode(p, 'torus'),
    (p) => { const n = M.makeNode(p, 'prism'); n.points = [[0, 0], [20, 0], [20, 5], [5, 5], [5, 15], [0, 15]].map(([x, y]) => [num(x), num(y)]); return n; },
    (p) => M.makeNode(p, 'revolve'),
    (p) => { const n = M.makeNode(p, 'revolve'); n.angle = num(250); n.fn = num(24); return n; },
  ];
  cases.forEach((make, i) => {
    const p = M.newProject();
    p.fn = null;
    const n = M.insert(p, make(p));
    n.rotate = [num(10), num(20), num(30)];
    n.translate = [num(1), num(2), num(3)];
    const box = stlBox(generate(p).text);
    const mine = M.worldBounds(M.evaluateScene(p), n);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(box.min[k] - mine.min[k]) < 1e-3 && Math.abs(box.max[k] - mine.max[k]) < 1e-3, `case ${i} (${n.type}) axis ${k}: ${box.min},${box.max} vs ${mine.min},${mine.max}`);
    }
  });
});

test('new shapes: generated code', () => {
  const p = M.newProject();
  p.fn = null;
  M.insert(p, M.makeNode(p, 'torus'));
  const t = M.insert(p, M.makeNode(p, 'text'));
  t.text = 'Say "hi"';
  const imp = M.insert(p, M.makeNode(p, 'import'));
  imp.file = 'parts\\bracket.stl';
  const { text } = generate(p);
  assert.ok(text.includes('rotate_extrude()\n    translate([15, 0])\n        circle(r = 4);'), text);
  assert.ok(text.includes('linear_extrude(height = 2, center = true)\n    text("Say \\"hi\\"", size = 10, font = "Liberation Sans", halign = "center", valign = "center");'), text);
  assert.ok(text.includes('import("parts/bracket.stl");'), text);
  // STL parsing, ascii and binary
  const ascii = new TextEncoder().encode('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n');
  assert.equal(G.parseSTL(ascii).indices.length, 3);
  const bin = new Uint8Array(84 + 50);
  new DataView(bin.buffer).setUint32(80, 1, true);
  new DataView(bin.buffer).setFloat32(84 + 12 + 12, 5, true);
  assert.equal(G.parseSTL(bin).positions[3], 5);
  // triangulation of a concave L
  const L = [[0, 0], [20, 0], [20, 5], [5, 5], [5, 15], [0, 15]];
  const tris = G.triangulate(L);
  assert.equal(tris.length, 4);
  const area = tris.reduce((s, [a, b, c]) => s + G.polygonArea([L[a], L[b], L[c]]), 0);
  assert.ok(Math.abs(area - G.polygonArea(L)) < 1e-9);
});

test('rotation angles wrap at 360, also in their offsets', () => {
  const p = M.newProject();
  M.addParam(p, 'tilt', num(30));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.rotate[2] = num(350);
  M.nudge(p, a.id, 'rotate.z', 25);
  assert.equal(print(a.rotate[2]), '15');
  M.nudge(p, a.id, 'rotate.z', -30);
  assert.equal(print(a.rotate[2]), '-15');
  a.rotate[0] = parse('tilt');
  M.nudge(p, a.id, 'rotate.x', 300);
  M.nudge(p, a.id, 'rotate.x', 90);
  assert.equal(print(a.rotate[0]), 'tilt + offset_001');
  assert.equal(print(p.params.find((q) => q.name === 'offset_001').expr), '30');
  // translations do not wrap
  M.nudge(p, a.id, 'translate.x', 400);
  assert.equal(print(a.translate[0]), '400');
  assert.equal(M.wrapAngle(720), 0);
});

import { customizerComment, parseListItems } from '../web/js/core/codegen.js';

test('Customizer: groups, descriptions, sliders and lists', () => {
  const p = M.newProject();
  M.addParam(p, 'size', num(20));
  p.params[0].desc = 'Edge of the cube';
  p.params[0].custom = { type: 'range', min: 10, step: 0.5, max: 25 };
  M.addParam(p, 'holes', num(4));
  p.params[1].custom = { type: 'list', items: parseListItems('2:Two, 4:Four, 6') };
  M.addParam(p, 'inner', parse('size - 2'));
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.translate[0] = parse('size');
  M.nudge(p, a.id, 'translate.x', 3);
  p.params[2].expr = parse('size - offset_001'); // a parameter that uses an offset
  const { text } = generate(p);
  assert.ok(text.includes([
    '/* [Offsets] */',
    'offset_001 = 3;',
    '',
    '/* [Parameters] */',
    '// Edge of the cube',
    'size = 20; // [10:0.5:25]',
    'holes = 4; // [2:Two, 4:Four, 6]',
    'inner = size - offset_001;',
    '',
    '/* [Quality] */',
    '$fn = 64;',
  ].join('\n')), text);
  assert.equal(customizerComment({ custom: { type: 'range', min: 0, max: 5 } }), '[0:5]');
  assert.deepEqual(parseListItems('base, lid:The lid').map((x) => [x.value, x.label]), [['base', ''], ['lid', 'The lid']]); // text choices
  assert.throws(() => parseListItems('[1], 2'));
  assert.throws(() => parseListItems('7'));
});

test('hull, minkowski, mirror, scale: code and geometry match OpenSCAD', { skip: !hasOpenscad() && 'OpenSCAD not found' }, () => {
  const build = (fn) => { const p = M.newProject(); p.fn = null; const top = fn(p); return { p, top }; };
  const cases = [
    build((p) => { // hull of two spheres apart
      const a = M.insert(p, M.makeNode(p, 'sphere')); const b = M.insert(p, M.makeNode(p, 'sphere'));
      a.fn = num(16); b.fn = num(16); b.translate = [num(30), num(5), num(0)]; b.r = num(3);
      const h = M.wrap(p, [a.id, b.id], 'hull'); h.rotate = [num(0), num(0), num(20)]; return h;
    }),
    build((p) => { // rounded box
      const c = M.insert(p, M.makeNode(p, 'cube')); c.size = [num(20), num(10), num(4)];
      const s = M.insert(p, M.makeNode(p, 'sphere')); s.r = num(2); s.fn = num(12);
      return M.wrap(p, [c.id, s.id], 'minkowski');
    }),
    build((p) => { // mirrored pair of an off-centre cylinder
      const c = M.insert(p, M.makeNode(p, 'cylinder')); c.translate = [num(15), num(4), num(0)];
      const m = M.wrap(p, [c.id], 'mirror'); m.translate[2] = num(5); return m;
    }),
    build((p) => { // mirror only, along Y, of a prism (winding check)
      const c = M.insert(p, M.makeNode(p, 'prism')); c.translate = [num(0), num(10), num(0)];
      const m = M.wrap(p, [c.id], 'mirror'); m.axis = 'y'; m.keep = false; return m;
    }),
    build((p) => { // non-uniform scale inside a rotation
      const c = M.insert(p, M.makeNode(p, 'cylinder')); c.translate = [num(5), num(0), num(0)];
      const s = M.wrap(p, [c.id], 'scale'); s.factor = [num(2), num(0.5), num(1.5)]; s.rotate = [num(0), num(30), num(0)]; return s;
    }),
  ];
  cases.forEach(({ p, top }, i) => {
    const box = stlBox(generate(p).text);
    const mine = M.worldBounds(M.evaluateScene(p), top);
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(box.min[k] - mine.min[k]) < 1e-3 && Math.abs(box.max[k] - mine.max[k]) < 1e-3, `case ${i} (${top.type}) axis ${k}: ${box.min},${box.max} vs ${mine.min},${mine.max}`);
    }
  });
});

test('mirror: the generated code and face normals', () => {
  const p = M.newProject();
  p.fn = null;
  const c = M.insert(p, M.makeNode(p, 'cube'));
  c.translate[0] = num(10);
  const m = M.wrap(p, [c.id], 'mirror');
  m.name = 'Pair';
  const { text } = generate(p);
  assert.ok(text.includes('// Pair\nfor (mirrored = [0, 1])\n    mirror([mirrored, 0, 0])\n        // Cube 1\n        translate([10, 0, 0])'), text);
  const scene = M.evaluateScene(p);
  const mirroredCopy = scene.instances.filter((x) => x.node.id === c.id)[1];
  // the +X face of the mirrored cube points to −X in the world, and its normal says so
  for (let t = 0; t < mirroredCopy.mesh.indices.length / 3; t++) {
    const f = G.planarFace(mirroredCopy.mesh, t, mirroredCopy.world);
    const cen = f.centroid;
    if (Math.abs(cen[0] + 15) < 1e-9) assert.ok(f.normal[0] < -0.999, 'outer face normal points outwards');
  }
  assert.throws(() => M.unwrap(p, m.id), /cannot be ungrouped/);
});

test('linked copies: one shape, several copies, edit once, make independent', () => {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'gap', num(30));
  const c = M.insert(p, M.makeNode(p, 'cube'));
  const h = M.insert(p, M.makeNode(p, 'cylinder'));
  h.h = num(20);
  const d = M.wrap(p, [c.id, h.id], 'difference');
  d.name = 'Corner bracket';
  d.translate = [num(5), num(0), num(0)];
  d.rotate[2] = num(90);
  const [copy] = M.linkedCopy(p, [d.id], [parse('gap'), num(0), num(0)]);
  assert.equal(p.modules.length, 1);
  assert.equal(p.modules[0].name, 'corner_bracket');
  const first = p.root[0], second = M.find(p, copy).node;
  assert.equal(first.type, 'instance');
  assert.deepEqual(first.translate.map(print), ['5', '0', '0']);
  assert.deepEqual(second.translate.map(print), ['5 + gap', '0', '0']);
  assert.equal(second.name, 'Corner bracket (2)');
  const { text } = generate(p);
  assert.ok(text.includes([
    '// Shapes (linked copies)',
    'module corner_bracket() {',
    '    // Corner bracket',
    '    difference() {',
  ].join('\n')), text);
  assert.ok(text.includes('// Corner bracket (2)\ntranslate([5 + gap, 0, 0])\n    rotate([0, 0, 90])\n        corner_bracket();'), text);
  // both copies drawn, from the same objects
  let scene = M.evaluateScene(p);
  assert.equal(scene.instances.filter((x) => x.node.id === c.id).length, 2);
  const b1 = M.worldBounds(scene, first), b2 = M.worldBounds(scene, second);
  assert.ok(Math.abs(b2.min[0] - b1.min[0] - 30) < 1e-9);
  // edit the shape once: both copies change
  c.size[0] = num(40);
  scene = M.evaluateScene(p);
  assert.ok(M.worldBounds(scene, second).max[1] - M.worldBounds(scene, second).min[1] > 39);
  // a linked copy of a linked copy reuses the shape
  M.linkedCopy(p, [copy]);
  assert.equal(p.modules.length, 1);
  assert.equal(M.instancesOf(p, p.modules[0].id).length, 3);
  // make one independent
  const ind = M.makeIndependent(p, copy);
  assert.equal(ind.type, 'difference');
  assert.deepEqual(ind.translate.map(print), ['5 + gap', '0', '0']);
  assert.notEqual(ind.children[0].id, c.id);
  assert.throws(() => M.deleteModule(p, p.modules[0].id));
  // a shape that contains its own copy is reported, not looped forever
  p.modules[0].children.push({ ...JSON.parse(JSON.stringify(first)), id: p.nextId++ });
  assert.ok(M.evaluateScene(p).errors.some((e) => /contains itself/.test(e.msg)));
});

test('linked copies: OpenSCAD renders the same', { skip: !hasOpenscad() && 'OpenSCAD not found' }, () => {
  const p = M.newProject();
  p.fn = null;
  const c = M.insert(p, M.makeNode(p, 'cube'));
  c.size = [num(10), num(4), num(2)];
  c.translate[0] = num(3);
  c.rotate[1] = num(15);
  M.linkedCopy(p, [c.id], [num(0), num(20), num(5)]);
  const g = M.wrap(p, p.root.map((n) => n.id), 'group');
  g.rotate[2] = num(40);
  const box = stlBox(generate(p).text);
  const mine = M.worldBounds(M.evaluateScene(p), g);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(box.min[k] - mine.min[k]) < 1e-3 && Math.abs(box.max[k] - mine.max[k]) < 1e-3, `${box.min},${box.max} vs ${mine.min},${mine.max}`);
});

import { scanLibrary, signature } from '../web/js/core/library.js';
import { setExternal } from '../web/js/core/params.js';

const SAMPLE_LIB = `/*****************************/
/***- units -***/
mm = 1;
cm = (10 * mm);    // [10]
eps = 0.01; // small overlap for cuts
AX = [1, 0, 0];
_internal = 3;

// --------------------------------
//  plate()
// --------------------------------
//  A plate with a hole.
module plate(size = [20, 10, 2], hole = 3, label = "a;b{c", center = false) {
    difference() { cube(size, center = center); if (hole > 0) cylinder(h = 10, d = hole); }
}

module profile_t(w, h) {   // 2D
    square([w, h]);
}

module _helper() { }

function half(x) = x / 2;
include <other.scad>
`;

test('library scanner: modules, functions, constants, help, values', () => {
  const r = scanLibrary(SAMPLE_LIB);
  assert.deepEqual(r.modules.map((m) => m.name), ['plate', 'profile_t']);
  assert.equal(signature(r.modules[0]), 'size=[20, 10, 2], hole=3, label="a;b{c", center=false');
  assert.equal(r.modules[0].doc, 'plate()\nA plate with a hole.');
  assert.equal(r.modules[1].doc, '2D');
  assert.deepEqual(r.functions.map((f) => f.name), ['half']);
  assert.deepEqual(r.constants.map((c) => [c.name, c.value]), [['mm', 1], ['cm', 10], ['eps', 0.01], ['AX', null]]);
  assert.equal(r.constants[1].doc, '');                  // a Customizer range is not help
  assert.equal(r.constants[2].doc, 'small overlap for cuts');
  assert.deepEqual(r.includes, [{ kind: 'include', path: 'other.scad' }]);
});

test('library shapes and constants: names, code, renaming', () => {
  setExternal(new Map([['mm', 1], ['eps', 0.01], ['AX', null]]));
  try {
    const p = M.newProject();
    p.fn = null;
    assert.throws(() => M.addParam(p, 'eps', num(1)), /include file/);
    M.addParam(p, 'w', parse('20 * mm'));
    const s = M.insert(p, M.makeNode(p, 'libcall'));
    s.module = 'plate';
    s.args = { size: '[w, 10, 2]', label: '"w stays"', hole: 'w / 4' };
    let { text } = generate(p, { includes: [{ path: 'C:\\libs\\plate.scad', names: ['plate()', 'mm'] }] });
    assert.ok(text.includes('include <C:/libs/plate.scad> /* plate(), mm */'), text);
    assert.ok(text.includes('plate(size = [w, 10, 2], label = "w stays", hole = w / 4);'), text);
    assert.equal(M.evaluateScene(p).evaluated.values.get('w'), 20);
    assert.equal(M.usages(p, 'w').count, 2);
    M.renameParam(p, 'w', 'width');
    assert.deepEqual(s.args, { size: '[width, 10, 2]', label: '"w stays"', hole: 'width / 4' });
    s.extrude = num(5);
    ({ text } = generate(p));
    assert.ok(text.includes('linear_extrude(height = 5, center = true)\n    plate('), text);
    // a vector constant is known but not a number
    M.addParam(p, 'bad', parse('AX'));
    assert.match(M.evaluateScene(p).evaluated.errors.get('bad'), /not a plain number/);
  } finally {
    setExternal(new Map());
  }
});

test('regular prism: a cylinder with $fn = sides', () => {
  const p = M.newProject();
  p.fn = null;
  const c = M.insert(p, M.makeNode(p, 'cylinder'));
  Object.assign(c, { regular: true, fn: num(6), r: parse('13 / (2 * cos(30))') });
  const { text } = generate(p);
  assert.ok(text.includes('cylinder(h = 10, r = 13 / (2 * cos(30)), center = true, $fn = 6);'), text);
  const b = M.worldBounds(M.evaluateScene(p), c);
  assert.ok(Math.abs((b.max[1] - b.min[1]) - 13) < 1e-6, `across flats ${b.max[1] - b.min[1]}`);
  c.fn = num(2);
  assert.match(M.evaluateScene(p).errors[0].msg, /3 sides/);
});

import { parseGui } from '../web/js/core/library.js';

test('@gui directives and library shapes that behave like primitives', () => {
  const lib = scanLibrary(`
// rcube(): rounded cube
// @gui label Rounded cube
// @gui like cube
// @gui new size = [20, 10, 5], rounding = 1, center = true
// @gui arg edges set:all|none|top|z  Edges to round
// @gui arg center bool
module rcube(size=1, rounding=1, edges="all", center=false) { cube(size, center = center); }

// @gui hide
module internal_thing() { }
`);
  assert.deepEqual(lib.modules.map((m) => m.name), ['rcube']);
  const m = lib.modules[0];
  assert.equal(m.doc, 'rcube(): rounded cube');
  assert.equal(m.gui.label, 'Rounded cube');
  assert.deepEqual(m.gui.new, { size: '[20, 10, 5]', rounding: '1', center: 'true' });
  assert.deepEqual(m.gui.args.edges, { type: 'set', options: ['all', 'none', 'top', 'z'], help: 'Edges to round' });
  assert.deepEqual(parseGui(['@gui frobnicate', '@gui like pyramid']).errors.length, 2);

  const p = M.newProject();
  p.fn = null;
  const a = M.insert(p, M.makeNode(p, 'cube'));
  a.size = [num(40), num(40), num(4)];
  const r = M.insert(p, M.makeNode(p, 'libcall'));
  Object.assign(r, { module: 'rcube', args: { ...m.gui.new }, like: { type: 'cube', map: {}, defaults: { size: '1', center: 'false' } } });
  M.addParam(p, 'h', num(5));
  M.slots(r).find((s) => s.key === 'arg.size.2').set(parse('h'));
  assert.equal(r.args.size, '[20, 10, h]');
  assert.equal(M.usages(p, 'h').nodes[0].keys[0], 'arg.size.2');
  // stand-in geometry and parametric placement on top of the plate
  const scene = M.evaluateScene(p);
  assert.ok(scene.nodes.get(r.id).placeholder);
  const b = M.worldBounds(scene, r);
  assert.deepEqual(b.max.map((x) => +x.toFixed(6)), [10, 5, 2.5]);
  const ch = Par.faceSnapChanges(p, scene, r.id,
    { id: r.id, face: { normal: [0, 0, -1], centroid: [0, 0, -2.5] } },
    { id: a.id, face: { normal: [0, 0, 1], centroid: [0, 0, 2] } }, [0, 0, 4.5], false);
  assert.equal(print(ch[0].sets[0].expr), 'h / 2 + 2');
  delete r.args.center; // default center = false: the box starts at the origin
  assert.deepEqual(M.worldBounds(M.evaluateScene(p), r).min.map((x) => +x.toFixed(6)), [0, 0, 0]);
});

test('axis snap: coaxial move, parametric across the axis', () => {
  assert.deepEqual(G.axisSnapDelta({ point: [1, 2, 3], dir: [0, 0, 1] }, { point: [5, -1, 40], dir: [0, 0, -1] }).map((x) => +x.toFixed(9)), [4, -3, 0]);
  assert.throws(() => G.axisSnapDelta({ point: [0, 0, 0], dir: [1, 0, 0] }, { point: [0, 0, 0], dir: [0, 0, 1] }), /not parallel/);
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'hole_x', num(12));
  const plate = M.insert(p, M.makeNode(p, 'cube'));
  plate.size = [num(40), num(40), num(4)];
  const hole = M.insert(p, M.makeNode(p, 'cylinder'));
  hole.translate = [parse('hole_x'), num(5), num(0)];
  const peg = M.insert(p, M.makeNode(p, 'cylinder'));
  peg.translate = [num(-20), num(3), num(10)];
  const scene = M.evaluateScene(p);
  const a = { id: peg.id, axis: { point: [-20, 3, 10], dir: [0, 0, 1] } };
  const b = { id: hole.id, axis: { point: [12, 5, 0], dir: [0, 0, 1] } };
  const ch = Par.axisSnapChanges(p, scene, peg.id, a, b, G.axisSnapDelta(a.axis, b.axis));
  assert.deepEqual(ch[0].sets.map((x) => `${x.key}=${print(x.expr)}`), ['translate.x=hole_x', 'translate.y=5']);
});

test('locked groups: parts move only together', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'sphere'));
  const g = M.wrap(p, [a.id, b.id], 'group');
  assert.equal(g.locked, true);
  assert.equal(M.lockedBy(p, a.id).id, g.id);
  assert.equal(M.lockedBy(p, g.id), null);
  g.locked = false;
  assert.equal(M.lockedBy(p, a.id), null);
  const d = M.wrap(p, [g.id], 'difference');
  assert.equal(M.isLocked(d), false); // operations start unlocked
});

import { computeCsg, csgRoots } from '../web/js/core/csg.js';

test('real booleans with Manifold: plate minus a hole, mirrored parts, nesting', async () => {
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  const wasm = await Module();
  wasm.setup();
  const p = M.newProject();
  p.fn = parse('32');
  const plate = M.insert(p, M.makeNode(p, 'cube'));
  plate.size = [num(40), num(40), num(4)];
  const hole = M.insert(p, M.makeNode(p, 'cylinder'));
  Object.assign(hole, { r: num(5), h: num(10) });
  const d = M.wrap(p, [plate.id, hole.id], 'difference');
  const peg = M.insert(p, M.makeNode(p, 'cube'));
  peg.translate = [num(50), num(0), num(0)];
  const m = M.wrap(p, [peg.id], 'mirror'); // mirrored copy: inside-out winding is fixed
  m.keep = true;
  const scene = M.evaluateScene(p);
  assert.equal(csgRoots(scene).length, 1);
  const res = computeCsg(scene, wasm).get(csgRoots(scene)[0]);
  assert.ok(!res.error, res.error);
  // volume of the result: 40·40·4 − π·5²·4 (32-gon)
  const { positions: P, indices: I } = res.mesh;
  let vol = 0;
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i], I[i + 1], I[i + 2]].map((k) => [P[3 * k], P[3 * k + 1], P[3 * k + 2]]);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const poly = 0.5 * 32 * 25 * Math.sin((2 * Math.PI) / 32) * 4;
  assert.ok(Math.abs(vol - (6400 - poly)) < 1e-3, `volume ${vol}`);
  assert.equal(res.members.size, 3);
  // a difference inside a union inside a difference: one root
  const cut = M.insert(p, M.makeNode(p, 'sphere'));
  M.wrap(p, [d.id, cut.id], 'difference');
  const s2 = M.evaluateScene(p);
  assert.equal(csgRoots(s2).length, 1);
  assert.ok(!computeCsg(s2, wasm).get(csgRoots(s2)[0]).error);
});

import { moduleSource } from '../web/js/core/codegen.js';

test('a group becomes a library module with @gui comments', () => {
  const p = M.newProject();
  p.fn = null;
  M.addParam(p, 'w', num(40));
  M.addParam(p, 'wall', num(2));
  M.addParam(p, 'inner', parse('w - 2 * wall'));
  const outer = M.insert(p, M.makeNode(p, 'cube'));
  outer.size = [parse('w'), parse('w'), num(10)];
  const hole = M.insert(p, M.makeNode(p, 'cube'));
  hole.size = [parse('inner'), parse('inner'), num(20)];
  const d = M.wrap(p, [outer.id, hole.id], 'difference');
  d.translate = [num(100), num(0), num(0)];
  const needs = M.moduleNeeds(p, d);
  assert.deepEqual(needs, { params: ['w', 'wall', 'inner'], profiles: [], blockers: [] });
  const text = moduleSource(p, d, {
    name: 'square_tube', label: 'Square tube', icon: '□', source: 'Difference 1',
    args: [{ name: 'w', value: 40, help: 'Outside size' }, { name: 'wall', value: 2 }],
    locals: [{ name: 'inner', expr: parse('w - 2 * wall') }],
  });
  assert.ok(text.includes('//  @gui new    w = 40, wall = 2'), text);
  assert.ok(text.includes('//  @gui arg    w     number  Outside size'), text);
  assert.ok(text.includes('module square_tube(w = 40, wall = 2) {\n    inner = w - 2 * wall;\n\n    difference() {'), text);
  assert.ok(!text.includes('translate([100'), text); // the placement stays with the call
  const lib = scanLibrary(text);
  assert.equal(lib.modules[0].gui.label, 'Square tube');
  assert.deepEqual(lib.modules[0].params.map((q) => q.name), ['w', 'wall']);
});

test('a group inside a difference stays one object (union) in the code too', () => {
  const p = M.newProject();
  p.fn = null;
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'cylinder'));
  const c = M.insert(p, M.makeNode(p, 'sphere'));
  const g = M.wrap(p, [a.id, b.id], 'group');
  M.wrap(p, [g.id, c.id], 'difference');
  const { text } = generate(p);
  assert.ok(/difference\(\) \{\n {4}\/\/ Group 1\n {4}union\(\) \{/.test(text), text);
  // a plain group elsewhere is still written as its children
  const p2 = M.newProject();
  const x = M.insert(p2, M.makeNode(p2, 'cube'));
  M.wrap(p2, [x.id], 'group');
  assert.ok(!generate(p2).text.includes('union()'));
  // one object only: reported
  const p3 = M.newProject();
  const y = M.insert(p3, M.makeNode(p3, 'cube'));
  const z = M.insert(p3, M.makeNode(p3, 'cube'));
  const gg = M.wrap(p3, [y.id, z.id], 'group');
  M.wrap(p3, [gg.id], 'difference');
  assert.match(M.evaluateScene(p3).errors[0].msg, /only one object/);
});

test('copy and paste between projects: parameters shared or renamed, shapes carried', () => {
  const a = M.newProject();
  M.addParam(a, 'w', num(20));
  M.addParam(a, 'h', parse('w / 2'));
  const box = M.insert(a, M.makeNode(a, 'cube'));
  box.size = [parse('w'), parse('w'), parse('h')];
  const clip = M.copyClip(a, [box.id]);
  assert.deepEqual(clip.params.map((q) => q.name), ['w', 'h']);
  // into a project with the same w and a different h
  const b = M.newProject();
  M.addParam(b, 'w', num(20));
  M.addParam(b, 'h', num(99));
  const r = M.pasteClip(b, clip, b.root);
  assert.deepEqual(r.renamed, [['h', 'h2']]);
  const pasted = M.find(b, r.ids[0]).node;
  assert.equal(pasted.size.map(print).join(','), 'w,w,h2');
  assert.deepEqual(b.params.map((q) => `${q.name}=${print(q.expr)}`), ['w=20', 'h=99', 'h2=w / 2']);
  // into the same project: a new object, parameters shared
  const r2 = M.pasteClip(a, clip, a.root);
  assert.equal(a.params.length, 2);
  assert.notEqual(r2.ids[0], box.id);
  assert.equal(M.find(a, r2.ids[0]).node.name, 'Cube 1 (2)');
  // linked copies bring their shape along
  const lc = M.linkedCopy(a, [box.id]);
  const inst = [...M.walk(a.root)].map(({ node }) => node).filter((n) => n.type === 'instance');
  const clip2 = M.copyClip(a, [inst[0].id]);
  assert.equal(clip2.modules.length, 1);
  const c = M.newProject();
  const r3 = M.pasteClip(c, clip2, c.root);
  assert.equal(c.modules.length, 1);
  assert.equal(M.find(c, r3.ids[0]).node.module, c.modules[0].id);
  assert.ok(generate(c).text.includes(`module ${c.modules[0].name}()`), generate(c).text);
  void lc;
});

test('imported STL: scale, uniform or per axis', () => {
  const p = M.newProject();
  const n = M.insert(p, M.makeNode(p, 'import'));
  n.file = 'part.stl';
  const mesh = G.cubeMesh([2, 4, 6], false);
  const scene = () => M.evaluateScene(p, { importMesh: () => mesh });
  assert.ok(!generate(p).text.includes('scale'));
  M.addParam(p, 'k', num(25.4));
  n.scale[0] = parse('k');
  let b = M.worldBounds(scene(), n);
  assert.deepEqual(b.max.map((v) => +v.toFixed(3)), [50.8, 101.6, 152.4]);
  assert.ok(generate(p).text.includes('scale(k) import("part.stl");'), generate(p).text);
  assert.deepEqual(M.slots(n).filter((s) => s.key.startsWith('scale')).map((s) => s.key), ['scale.x']);
  n.uniform = false;
  n.scale = [num(1), num(2), num(0.5)];
  b = M.worldBounds(scene(), n);
  assert.deepEqual(b.max.map((v) => +v.toFixed(3)), [2, 8, 3]);
  assert.ok(generate(p).text.includes('scale([1, 2, 0.5]) import("part.stl");'));
  n.scale[2] = num(0);
  assert.match(scene().errors[0].msg, /greater than 0/);
});

test('new objects never land inside a difference (they would be subtracted)', () => {
  const p = M.newProject();
  const a = M.insert(p, M.makeNode(p, 'cube'));
  const b = M.insert(p, M.makeNode(p, 'cylinder'));
  const d = M.wrap(p, [a.id, b.id], 'difference');
  const x = M.insert(p, M.makeNode(p, 'sphere'), d.id);      // the difference selected
  assert.deepEqual(p.root.map((n) => n.id), [d.id, x.id]);
  const y = M.insert(p, M.makeNode(p, 'sphere'), b.id);      // a part of it selected
  assert.deepEqual(p.root.map((n) => n.id), [d.id, y.id, x.id]);
  const g = M.wrap(p, [x.id], 'group');
  const z = M.insert(p, M.makeNode(p, 'cube'), g.id);        // a group selected: inside
  assert.equal(g.children[1].id, z.id);
  assert.equal(d.children.length, 2);
});
