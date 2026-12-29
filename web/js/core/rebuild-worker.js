// The slow parts of the Rebuild tool, away from the window (v004.4): reading the surfaces
// of the template, and comparing the model with it.
//   { id, do: 'read', mesh, world }            → { id, part }… { id, done }
//   { id, do: 'compare', key, T?, X, tol }     → the same; T (the template) only when it changed
//   a newer 'compare' stops the one running

import { recognise } from './recognise.js';
import { compareSteps } from './compare.js';

let kept = { key: null, T: null }, last = 0;
const tris = (f) => { const out = new Array(f.length / 9); for (let i = 0; i < out.length; i++) { const q = i * 9; out[i] = [[f[q], f[q + 1], f[q + 2]], [f[q + 3], f[q + 4], f[q + 5]], [f[q + 6], f[q + 7], f[q + 8]]]; } return out; };

self.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    if (data.do === 'read') {
      let shown = 0;
      const done = recognise(data.mesh, data.world, null, (part) => { const t = performance.now(); if (t - shown > 80) { shown = t; self.postMessage({ id, part }); } });
      self.postMessage({ id, done });
      return;
    }
    last = id;
    if (data.T) kept = { key: data.key, T: tris(data.T) };
    const go = compareSteps(kept.T, tris(data.X), data.tol);
    let t = performance.now();
    for (;;) {
      const r = go.next();
      if (r.done) { const v = r.value; v.missing = Float32Array.from(v.missing); v.extra = Float32Array.from(v.extra); self.postMessage({ id, done: v }, [v.missing.buffer, v.extra.buffer]); return; }
      if (performance.now() - t > 60) {
        self.postMessage({ id, part: r.value });
        await new Promise((f) => { setTimeout(f, 0); }); // a newer one may be waiting
        if (last !== id) { self.postMessage({ id, dropped: true }); return; }
        t = performance.now();
      }
    }
  } catch (e) { self.postMessage({ id, error: String(e.message || e) }); }
};
