// A key for the contents of a mesh (v004.2): equal meshes — the 66 holes of a grid, the
// same object after a change elsewhere — share the work done on them.

const keys = new WeakMap(); // mesh object → key

/** Two 32-bit hashes of the vertices (as 32-bit floats) and the triangles, with their counts. */
export function meshKey(mesh) {
  let k = keys.get(mesh);
  if (k) return k;
  const P = mesh.positions instanceof Float32Array ? mesh.positions : Float32Array.from(mesh.positions);
  const bits = new Uint32Array(P.buffer, P.byteOffset, P.length);
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const add = (v) => {
    a = Math.imul(a ^ v, 0x01000193); a ^= a >>> 15;
    b = Math.imul(b ^ v, 0x85ebca6b); b = (b << 13) | (b >>> 19);
  };
  for (let i = 0; i < bits.length; i++) add(bits[i]);
  const I = mesh.indices;
  for (let i = 0; i < I.length; i++) add(I[i]);
  k = `${P.length}.${I.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
  keys.set(mesh, k);
  return k;
}
