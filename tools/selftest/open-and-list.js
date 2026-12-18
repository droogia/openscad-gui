// Opens a .scad in the desktop app, waits for OpenSCAD to draw the library shapes and
// code, then lists every instance (role, position, mesh), the real booleans and errors.
// Set FILE below, then: tools/selftest/run.sh tools/selftest/open-and-list.js
const FILE = '/path/to/file.scad';
(async () => {
  const out = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const app = window.openscadGui;
    const F = await import('./js/ui/files.js');
    const L = await import('./js/ui/libraries.js');
    for (let i = 0; i < 40 && !app.openscad.exe; i++) await wait(250);
    await wait(3000);
    await F.openPath(FILE);
    out.push(`opened: ${app.file.name}`); out.push('extraLibs: ' + (app.extraLibs||[]).map((l) => l.path).join(', '));
    for (let i = 0; i < 120 && (L.libBusy || L.libQueue.length || [...app.scene.nodes.values()].some((x) => x.pending)); i++) { await wait(500); app.refresh(); }
    await wait(500); app.refresh();
    for (const i of app.scene.instances) {
      if (!i.visible) continue;
      const W = i.world;
      out.push(`${i.node.type} “${i.node.name}” role=${i.role || '-'} at [${[W[12], W[13], W[14]].map((v) => +v.toFixed(2))}] ${i.mesh ? `${i.mesh.indices.length / 3} tris${i.placeholder ? ' PLACEHOLDER' : ''}` : 'no mesh'}${i.pending ? ' pending' : ''}${i.error ? ' ERR ' + i.error : ''}`);
    }
    for (const [r, v] of (app.scene.csg || new Map())) out.push(`CSG “${r.node.name}”: ${v.error ? 'ERROR ' + v.error : v.mesh ? (v.mesh.indices.length/3) + ' tris' : 'empty'}`);
    out.push(`errors: ${(app.scene.errors || []).map((e) => JSON.stringify(e)).join(' | ').slice(0, 600)}`);
  } catch (e) { out.push(`EXCEPTION ${e.stack || e}`); }
  await window.__TAURI__.core.invoke('selftest_report', { text: out.join('\n') });
})();
