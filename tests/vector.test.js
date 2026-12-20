// v004.0: outlines from SVG and DXF files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { svgLoops, dxfLoops, vectorLoops, organize, polyArea, parseTransform } from '../web/js/core/vector-import.js';

const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const box = (l) => { const xs = l.map((p) => p[0]), ys = l.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };

const SVG = `<?xml version="1.0"?>
<!-- Inkscape-like: a plate 40 × 20 mm with a round hole and a rounded-rect hole -->
<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20">
  <defs><rect id="x" width="99" height="99"/></defs>
  <g transform="translate(0, 0)">
    <path d="M 0 0 H 40 V 20 H 0 Z"/>
    <circle cx="10" cy="10" r="4"/>
    <rect x="22" y="6" width="12" height="8" rx="2"/>
    <path d="M 50 50 L 60 50"/>
    <text x="1" y="1">label</text>
  </g>
</svg>`;

test('SVG: units from width / viewBox, Y up, shapes, defs and open paths left out', () => {
  const r = svgLoops(SVG, 0.02);
  assert.equal(r.loops.length, 3);
  assert.ok(r.notes.some((n) => /1 open path/.test(n)));
  assert.ok(r.notes.some((n) => /<text>/.test(n)));
  const o = organize(r.loops);
  assert.deepEqual(box(o.outline).map((v) => +v.toFixed(6)), [0, -20, 40, 0]);
  assert.equal(o.holes.length, 2);
  assert.ok(polyArea(o.outline) > 0 && o.holes.every((h) => polyArea(h) < 0));
  const areas = o.holes.map((h) => Math.abs(polyArea(h))).sort((a, b) => a - b);
  assert.ok(near(areas[0], Math.PI * 16, 0.3), `circle ${areas[0]}`);
  assert.ok(near(areas[1], 12 * 8 - (4 - Math.PI) * 4, 0.3), `rounded rect ${areas[1]}`);
});

test('SVG: path commands (relative, curves, arcs), transforms, px units', () => {
  const svg = `<svg width="96" height="96"><g transform="scale(2)"><path d="m 0 0 l 48 0 c 0 10 0 10 0 20 s 0 10 0 28 h -24 a 24 24 0 0 1 -24 -24 z"/></g></svg>`;
  const r = svgLoops(svg, 0.01);
  assert.equal(r.loops.length, 1);
  const b = box(r.loops[0]);
  // 96 px wide = 25.4 mm; scale(2) of a 48-wide path
  assert.ok(near(b[2] - b[0], 25.4, 1e-6) && near(b[3] - b[1], 25.4, 1e-6), JSON.stringify(b));
  const M = parseTransform('rotate(90 10 0) translate(1, 2)');
  assert.deepEqual(M.map((v) => +v.toFixed(9)), [0, 1, -1, 0, 8, -9]);
});

const DXF = (units, ents) => ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(units), '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF'].join('\n');

test('DXF: closed polyline with a bulge, lines and arcs chained, circle, inches', () => {
  // a 20 × 10 rectangle whose right side is a half circle (bulge 1), a circle hole, and a
  // triangle hole made of three LINEs
  const ents = [
    '0', 'LWPOLYLINE', '70', '1', '10', '0', '20', '0', '10', '20', '20', '0', '42', '1', '10', '20', '20', '10', '10', '0', '20', '10',
    '0', 'CIRCLE', '10', '5', '20', '5', '40', '2',
    '0', 'LINE', '10', '12', '20', '3', '11', '16', '21', '3',
    '0', 'LINE', '10', '14', '20', '7', '11', '12', '21', '3',
    '0', 'LINE', '10', '16', '20', '3', '11', '14', '21', '7',
  ];
  const r = dxfLoops(DXF(4, ents), 0.01);
  const o = organize(r.loops);
  assert.equal(o.holes.length, 2);
  assert.ok(near(Math.abs(polyArea(o.outline)), 200 + (Math.PI * 25) / 2, 0.1), String(polyArea(o.outline)));
  assert.ok(near(box(o.outline)[2], 25, 1e-3), 'the bulge goes outwards to x = 25');
  // in inches: 25.4 times larger
  const ri = dxfLoops(DXF(1, ents.slice(0, 22)), 0.01);
  assert.ok(near(box(ri.loops[0])[2], 25 * 25.4, 0.05));
  assert.equal(vectorLoops(DXF(4, ents)).loops.length, 3);
  assert.throws(() => vectorLoops('hello'), /neither/);
});
