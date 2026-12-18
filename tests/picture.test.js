// v003.0-dev4: reference pictures — resolution, PNG writing, object mask, mirror axis.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import * as PIC from '../web/js/core/picture.js';

function crc32(b) {
  let c = 0xffffffff;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** A tiny grey PNG, with an optional pHYs (pixels per metre). */
function png(w, h, ppm) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (ppm) { const p = Buffer.alloc(9); p.writeUInt32BE(ppm, 0); p.writeUInt32BE(ppm, 4); p[8] = 1; parts.push(chunk('pHYs', p)); }
  parts.push(chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)));
  return new Uint8Array(Buffer.concat(parts));
}

test('resolution: PNG pHYs, written and read back; none without it', () => {
  assert.equal(PIC.readDpi(png(4, 4)), null);
  const r = PIC.readDpi(png(4, 4, 23622)); // 600 dpi
  assert.ok(Math.abs(r.dpiX - 600) < 0.01 && r.source === 'PNG');
  const set = PIC.setPngDpi(png(4, 4, 3780), 300);
  assert.ok(Math.abs(PIC.readDpi(set).dpiX - 300) < 0.02);
  // one pHYs only, and the chunks stay valid (CRC of the new one)
  const s = Buffer.from(set);
  assert.equal(s.toString('latin1').split('pHYs').length - 1, 1);
  const i = s.indexOf('pHYs') - 4;
  assert.equal(s.readUInt32BE(i + 17), crc32(s.subarray(i + 4, i + 17)));
});

test('resolution: JPEG JFIF density (dpi, dots per cm) and EXIF', () => {
  const jfif = (unit, x, y) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, x >> 8, x & 255, y >> 8, y & 255, 0, 0, 0xff, 0xd9]);
  assert.equal(PIC.readDpi(jfif(1, 300, 300)).dpiX, 300);
  assert.ok(Math.abs(PIC.readDpi(jfif(2, 118, 118)).dpiX - 299.72) < 1e-6);
  assert.equal(PIC.readDpi(jfif(0, 1, 1)), null);       // an aspect ratio only
  // EXIF (little-endian): XResolution 400/1, YResolution 400/1, unit inch
  const t = Buffer.alloc(8 + 2 + 3 * 12 + 4 + 16);
  t.write('II', 0); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4); t.writeUInt16LE(3, 8);
  const ent = (k, tag, type, val) => { const e = 10 + k * 12; t.writeUInt16LE(tag, e); t.writeUInt16LE(type, e + 2); t.writeUInt32LE(1, e + 4); t.writeUInt32LE(val, e + 8); };
  ent(0, 0x011a, 5, 50); ent(1, 0x011b, 5, 58); ent(2, 0x0128, 3, 2);
  t.writeUInt32LE(400, 50); t.writeUInt32LE(1, 54); t.writeUInt32LE(400, 58); t.writeUInt32LE(1, 62);
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const len = app1.length + 2;
  const jpg = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255]), app1, Buffer.from([0xff, 0xd9])]));
  assert.deepEqual(PIC.readDpi(jpg), { dpiX: 400, dpiY: 400, source: 'EXIF' });
});

/** A vase-like silhouette, symmetric about a line tilted by `tilt` degrees (as findAxis gives it). */
function vase(w, h, tilt) {
  const m = new Uint8Array(w * h);
  const a = (tilt * Math.PI) / 180, c = [w / 2, h / 2];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // into the vase's own frame: v along the axis, u across it
      const px = x - c[0], py = y - c[1];
      const v = px * Math.sin(a) + py * Math.cos(a), u = px * Math.cos(a) - py * Math.sin(a);
      const half = 30 + 15 * Math.sin((v + 60) / 25) + (v > 0 ? 0.2 * v : 0);
      if (Math.abs(v) < 70 && Math.abs(u) < half) m[y * w + x] = 1;
    }
  }
  return m;
}

test('object mask: Otsu threshold, the object is what the border is not', () => {
  const w = 20, h = 10, g = new Uint8Array(w * h).fill(240);
  for (let y = 3; y < 7; y++) for (let x = 5; x < 15; x++) g[y * w + x] = 30;
  const o = PIC.otsu(g);
  assert.ok(o.threshold >= 30 && o.threshold < 240);
  assert.ok(o.contrast > 0.8);
  const m = PIC.objectMask(g, w, h, o.threshold);
  assert.deepEqual(PIC.maskBox(m, w, h), { x0: 5, y0: 3, x1: 14, y1: 6 });
  // light object on a dark background: found the same way
  const inv = g.map((v) => 255 - v);
  assert.deepEqual(PIC.maskBox(PIC.objectMask(inv, w, h, PIC.otsu(inv).threshold), w, h), { x0: 5, y0: 3, x1: 14, y1: 6 });
  // invert: the other one
  assert.deepEqual(PIC.maskBox(PIC.objectMask(g, w, h, o.threshold, true), w, h), { x0: 0, y0: 0, x1: 19, y1: 9 });
  assert.ok(PIC.otsu(new Uint8Array(100).fill(128)).contrast < 0.01);
});

test('mirror axis: found within a fraction of a degree, straightened the short way', () => {
  for (const tilt of [0, 7, -12]) {
    const w = 260, h = 260;
    const r = PIC.findAxis(vase(w, h, tilt), w, h);
    const want = ((tilt % 180) + 180) % 180;
    const err = Math.min(Math.abs(r.angle - want), 180 - Math.abs(r.angle - want));
    assert.ok(err < 0.6, `tilt ${tilt}: found ${r.angle}`);
    assert.ok(r.score > 0.95);
    assert.ok(Math.abs(PIC.straightenTurn(r.angle) - tilt) < 0.6);
  }
  assert.equal(PIC.straightenTurn(80, 'horizontal'), -10);
  assert.equal(PIC.straightenTurn(170), -10);
  assert.equal(PIC.findAxis(new Uint8Array(100), 10, 10), null);
});

import * as P2 from '../web/js/core/polygon2d.js';
import * as CV from '../web/js/core/curves.js';

test('outline of the object: the largest loop, holes ignored; the half right of the axis', () => {
  const w = 12, h = 10, m = new Uint8Array(w * h);
  for (let y = 2; y < 8; y++) for (let x = 2; x < 10; x++) m[y * w + x] = 1;   // 8 × 6 block
  m[4 * w + 5] = 0; m[4 * w + 6] = 0;                                         // a hole
  m[0 * w + 0] = 1;                                                           // a speck
  const loops = PIC.contours(m, w, h);
  assert.equal(loops.length, 3);
  const o = PIC.outerOutline(m, w, h);
  assert.equal(o.length, 8);                       // the corners cut at 45°
  assert.equal(Math.abs(P2.area(o)), 47.5);
  const xs = o.map((p) => p[0]), ys = o.map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [2, 10, 2, 8]);
  // the vase of the axis test: its right half, cut along its axis
  const v = vase(200, 200, 0);
  const out = PIC.outerOutline(v, 200, 200).map(([x, y]) => [x - 100, 200 - y]);
  const half = P2.clipRight(out, 0);
  assert.ok(half.every((p) => p[0] >= 0));
  assert.ok(Math.abs(Math.abs(P2.area(half)) - Math.abs(P2.area(out)) / 2) < Math.abs(P2.area(out)) * 0.01);
  const keep = CV.simplify(half, 0.7);
  assert.ok(keep.length < half.length / 3 && keep.length > 8);
  // diagonal neighbours: two loops, not a figure of eight
  const d = new Uint8Array(16); d[0] = 1; d[5] = 1;
  assert.equal(PIC.contours(d, 4, 4).length, 2);
});

test('simplifying a traced outline: every left-out point within the tolerance', () => {
  const v = vase(200, 200, 0);
  const o = PIC.outerOutline(v, 200, 200);
  for (const tol of [0.6, 1.5]) {
    const keep = P2.simplifyClosed(o, tol);
    const s = keep.map((i) => o[i]);
    assert.ok(keep.length < o.length / 2);
    for (const p of o) {
      let d = Infinity;
      for (let i = 0; i < s.length; i++) d = Math.min(d, P2.segmentDistance(p, s[i], s[(i + 1) % s.length]).d);
      assert.ok(d <= tol + 1e-9);
    }
  }
});

test('perspective: the homography takes the 4 points where they belong; order of a quad', () => {
  const src = [[110, 52], [390, 80], [420, 330], [70, 300]];
  const dst = [[0, 0], [300, 0], [300, 200], [0, 200]];
  const H = PIC.homography(src, dst);
  for (let i = 0; i < 4; i++) {
    const q = PIC.applyH(H, src[i]);
    assert.ok(Math.abs(q[0] - dst[i][0]) < 1e-6 && Math.abs(q[1] - dst[i][1]) < 1e-6);
  }
  // straight lines stay straight: the middle of an edge lands on the edge
  const m = PIC.applyH(H, [(110 + 390) / 2, (52 + 80) / 2]);
  assert.ok(Math.abs(m[1]) < 1e-6);
  assert.equal(PIC.homography([[0, 0], [1, 1], [2, 2], [3, 3]], dst), null);
  assert.deepEqual(PIC.quadOrder([[70, 300], [390, 80], [110, 52], [420, 330]]), src);
});
