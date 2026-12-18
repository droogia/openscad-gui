// Desktop checks of v002.5: files changed on disk are read again on focus, parameter
// sets from OpenSCAD's Customizer, view snapshot to a PNG. Uses /tmp/g5 (created).
// Needs a test file: cp any small .scad to /tmp/g5/sel.scad first.
(async () => {
  const out = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const app = window.openscadGui;
    const F = await import('./js/ui/files.js');
    const B = await import('./js/ui/backend.js');
    await wait(3000);
    await F.openPath('/tmp/g5/sel.scad');
    await F.save(false);
    out.push(`saved, disk known: ${!!app.file.disk}`);
    // changed outside (as OpenSCAD's editor would), no changes here: reloaded
    const t = await B.readText('/tmp/g5/sel.scad');
    await B.writeText('/tmp/g5/sel.scad', t.replace('cube([20, 20, 5])', 'cube([30, 20, 5])'));
    window.dispatchEvent(new Event('focus')); await wait(1500);
    out.push('after outside edit: ' + JSON.stringify(app.project.root[0].size));
    out.push('messages: ' + app.messages.slice(-2).map((m) => m.text).join(' / '));
    // parameter sets written by the Customizer
    await B.writeText('/tmp/g5/sel.json', JSON.stringify({ parameterSets: { Lid: { part: 'lid', grid: 'true' } }, fileFormatVersion: '1' }));
    window.dispatchEvent(new Event('focus')); await wait(1500);
    out.push('sets: ' + (app.project.sets || []).map((s) => s.name).join(','));
    // unchanged: nothing happens
    const n = app.messages.length;
    window.dispatchEvent(new Event('focus')); await wait(800);
    out.push('no change -> new messages: ' + (app.messages.length - n));
    // snapshot to a file
    const url = app.viewport.snapshot();
    await B.writeBase64('/tmp/g5/view.png', url.slice(url.indexOf(',') + 1));
    out.push('png bytes: ' + (await B.readBase64('/tmp/g5/view.png')).length);
  } catch (e) { out.push(`EXCEPTION ${e.stack || e}`); }
  await window.__TAURI__.core.invoke('selftest_report', { text: out.join('\n') });
})();
