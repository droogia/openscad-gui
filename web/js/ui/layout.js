// Preferences, resizable panels and view settings.

import * as M from '../core/model.js';
import { num } from '../core/expr.js';
import * as B from './backend.js';
import { formDialog, h, info } from './dom.js';
import { detectOpenscad } from './openscad.js';
import { setGhostColor, setGhostOpacity, setOverhangColor } from './viewport.js';
import { $, DEFAULT_PREFS, app } from './state.js';

// ---------------------------------------------------------------- preferences

export function applyPrefs() {
  const p = app.prefs;
  document.documentElement.style.setProperty('--ui', `${p.uiSize}px`);
  if (app.viewport) {
    app.viewport.setGridUnit(p.gridUnit);
    app.viewport.setSnap({ on: p.snap, move: p.translateStep, rotate: p.rotateStep });
    app.viewport.setGizmoMode(p.gizmo);
  }
  applyLayout();

  if (app.viewport) {
    app.viewport.snapTolerance = p.snapTolerance;
    const ov = { on: !!p.overhangShow, angle: p.overhangAngle ?? 45 };
    const was = app.viewport.overhang;
    app.viewport.overhang = ov;
    if (was && (was.on !== ov.on || was.angle !== ov.angle) && app.refresh) app.refresh();
  }
  const ghostNow = () => (p.ghostOff ? 0 : p.ghostOpacity);
  setGhostColor(p.ghostColor);
  setOverhangColor(p.overhangColor);
  setGhostOpacity(ghostNow());
  if (app.viewport) app.viewport.setTemplateOpacity(p.templateOpacity);
  const ghost = document.getElementById('ghost-op');
  if (ghost && !ghost.dataset.bound) {
    ghost.dataset.bound = '1';
    ghost.addEventListener('input', () => { app.prefs.ghostOpacity = +ghost.value; app.prefs.ghostOff = false; document.getElementById('ghost-on').checked = true; ghost.classList.remove('off'); setGhostOpacity(ghost.value); app.viewport.refreshGhosts(); });
    ghost.addEventListener('change', () => B.savePrefs(app.prefs).catch(() => {}));
  }
  const ghostOn = document.getElementById('ghost-on');
  if (ghostOn) {
    ghostOn.checked = !p.ghostOff;
    ghostOn.onchange = () => { app.run('toggleGhosts'); ghostOn.blur(); };
  }
  if (ghost) { ghost.value = p.ghostOpacity; ghost.classList.toggle('off', !!p.ghostOff); }
  syncToolButtons();
  const bedKey = JSON.stringify(p.bed);
  if (app.viewport && app.viewport.bedKey !== bedKey) { app.viewport.bedKey = bedKey; app.viewport.setBed(p.bed); }
}

// ---------------------------------------------------------------- resizable panels

export const SPLITS = {
  // column widths
  left: { css: '--col-left', axis: 'x', min: 280, max: 0.45, from: 'left' },
  right: { css: '--col-right', axis: 'x', min: 320, max: 0.5, from: 'right' },
  // panel heights (the panel above or below the gutter gets a fixed height)
  tree: { panel: 'tree-panel', axis: 'y', min: 90 },
  msg: { panel: 'msg-panel', axis: 'y', min: 60, below: true },
  params: { panel: 'params-panel', axis: 'y', min: 90 },
};

/**
 * The sizes are kept per tab (v005.1): the Viewport and the OpenSCAD render share theirs, so
 * that the two pictures fall on the same place; the Profile tab has one with 3D beside and one
 * without.
 */
function layoutKey() {
  const tab = document.querySelector('.tab.active')?.dataset.tab;
  return tab === 'deps' ? 'deps' : tab === 'profile' ? (app.prefs.profileSplit ? 'profile3d' : 'profile') : 'viewport';
}
// (a window that is not maximized has sizes of its own; until one is set, those of the other)
const sizeKey = () => `${layoutKey()}${app.windowed ? '-window' : ''}`;
const sizes = () => app.prefs.layouts?.[sizeKey()] || app.prefs.layouts?.[layoutKey()] || app.prefs.layout || {};
/** Set one size of the tab shown (null: the default again). */
export function setSize(key, v, keep = true) {
  const L = { ...sizes() };
  if (v == null) delete L[key]; else L[key] = Math.round(v);
  app.prefs.layouts = { ...(app.prefs.layouts || {}), [sizeKey()]: L };
  applyLayout();
  if (keep) saveSizes();
}
const saveSizes = () => B.savePrefs(app.prefs).catch(() => {});

/** `el` resizes something: value(event) gives the size of `key` while it is dragged; a double click: the default. */
export function resizer(el, key, value) {
  el.addEventListener('dblclick', () => setSize(key, null));
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
    document.body.classList.add('resizing');
    const get = value(e);
    const move = (ev) => setSize(key, get(ev), false);
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.classList.remove('dragging');
      document.body.classList.remove('resizing');
      saveSizes();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end, { once: true });
    el.addEventListener('pointercancel', end, { once: true });
  });
}

// inside the Profile tab: the width of its panel, the height of the checks, the place of the 3D view
const INNER = { pe: ['--pe-w', 'px'], check: ['--pe-check', 'px'], split: ['--pe-split', '%'] };

export function applyLayout() {
  const L = sizes();
  for (const [k, [css, unit]] of Object.entries(INNER)) { if (L[k]) $('main').style.setProperty(css, `${L[k]}${unit}`); else $('main').style.removeProperty(css); }
  const main = $('main');
  for (const [k, sp] of Object.entries(SPLITS)) {
    if (sp.css) {
      if (L[k]) main.style.setProperty(sp.css, `${L[k]}px`); else main.style.removeProperty(sp.css);
    } else {
      const el = $(sp.panel);
      if (L[k]) { el.style.flex = 'none'; el.style.height = `${L[k]}px`; } else { el.style.flex = ''; el.style.height = ''; }
    }
  }
}

export function bindGutters() {
  for (const g of document.querySelectorAll('.gutter')) {
    const key = g.dataset.split, sp = SPLITS[key];
    resizer(g, key, () => {
      const main = $('main').getBoundingClientRect(), panel = sp.panel ? $(sp.panel) : null, col = panel ? panel.parentElement.getBoundingClientRect() : null;
      return (ev) => {
        if (sp.axis === 'x') {
          const v = sp.from === 'left' ? ev.clientX - main.left - 6 : main.right - ev.clientX - 6;
          return Math.max(sp.min, Math.min(v, main.width * sp.max));
        }
        const v = sp.below ? col.bottom - ev.clientY - 3 : ev.clientY - panel.getBoundingClientRect().top - 3;
        return Math.max(sp.min, Math.min(v, col.height - 140));
      };
    });
  }
}

export function setPref(key, value) {
  app.prefs[key] = value;
  applyPrefs();
  B.savePrefs(app.prefs).catch(() => {});
}

export async function preferences() {
  const p = app.prefs;
  let where = '';
  if (B.isDesktop) { try { where = await B.prefsLocation(); } catch { /* not important */ } }
  const r = await formDialog('Preferences', (form) => {
    /** The path of a program: empty, the one found is shown. */
    const program = (value, title, find) => {
      const input = h('input', { type: 'text', value: value || '', placeholder: 'automatic', spellcheck: 'false' });
      if (B.isDesktop) find().then((f) => { input.placeholder = f ? `automatic: ${f}` : 'automatic: not found'; input.title = f || ''; }).catch(() => {});
      return [input, h('div', { class: 'wide' }, input,
        B.isDesktop ? h('button', { type: 'button', onclick: async () => { const f = await B.openDialog([], title); if (f) input.value = f; } }, 'Browse…') : null)];
    };
    const [path, pathRow] = program(p.openscadPath, 'OpenSCAD executable', B.findOpenscad);
    const [cura, curaRow] = program(p.curaPath, 'Cura executable', () => B.findSlicer('cura'));
    const [bambu, bambuRow] = program(p.bambuPath, 'Bambu Studio executable', () => B.findSlicer('bambu'));
    const num = (v, step) => h('input', { type: 'number', value: v, step, min: 0 });
    const tStep = num(p.translateStep, 0.1), rStep = num(p.rotateStep, 1), ui = num(p.uiSize, 1), tol = num(p.snapTolerance, 0.5);
    const cb = (v) => h('input', { type: 'checkbox', checked: v });
    const autoCheck = cb(p.autoCheck), autoWrite = cb(p.autoWrite), bin = cb(p.binaryStl), param = cb(p.parametricSnap);
    const bed = p.bed || DEFAULT_PREFS.bed;
    const bx = num(bed.x, 1), by = num(bed.y, 1), bz = num(bed.z, 1), bshow = cb(bed.show), csg = cb(p.csgPreview);
    const bd = num(bed.d ?? 200, 1);
    const bshape = h('select', {}, h('option', { value: 'box', text: 'Rectangular' }), h('option', { value: 'round', text: 'Round (delta)' }));
    bshape.value = bed.round ? 'round' : 'box';
    const greyBed = () => { const r = bshape.value === 'round'; bx.disabled = r; by.disabled = r; bd.disabled = !r; };
    bshape.addEventListener('change', greyBed);
    greyBed();
    const ovA = num(p.overhangAngle ?? 45, 1), ovShow = cb(!!p.overhangShow);
    const gcol = h('input', { type: 'color', value: p.ghostColor || DEFAULT_PREFS.ghostColor });
    const gcolRow = h('div', { class: 'wide' }, gcol, h('button', { type: 'button', title: 'Back to the default red', onclick: () => { gcol.value = DEFAULT_PREFS.ghostColor; } }, 'Default'));
    const ocol = h('input', { type: 'color', value: p.overhangColor || DEFAULT_PREFS.overhangColor });
    const ocolRow = h('div', { class: 'wide' }, ocol, h('button', { type: 'button', title: 'Back to the default orange', onclick: () => { ocol.value = DEFAULT_PREFS.overhangColor; } }, 'Default'));
    const wrap = cb(p.paramWrap !== false), dividers = cb(p.paramDividers !== false);
    const lorder = h('select', {}, h('option', { value: 'zyx', text: 'z, y, x — k, j, i' }), h('option', { value: 'xyz', text: 'x, y, z — i, j, k' }));
    lorder.value = p.loopOrder === 'xyz' ? 'xyz' : 'zyx';
    const cwhen = h('select', {}, h('option', { value: 'pause', text: 'after a pause' }), h('option', { value: 'ask', text: 'when I ask' })), cwait = num(p.rebuildPause ?? 10, 1);
    cwhen.value = p.rebuildWhen === 'ask' ? 'ask' : 'pause';
    const greyWait = () => { cwait.disabled = cwhen.value === 'ask'; };
    cwhen.addEventListener('change', greyWait);
    greyWait();
    const sheet = h('input', { type: 'text', value: p.cheatsheetUrl || DEFAULT_PREFS.cheatsheetUrl, spellcheck: 'false' });
    const sheetRow = h('div', { class: 'wide' }, sheet, h('button', { type: 'button', title: 'Back to the default address', onclick: () => { sheet.value = DEFAULT_PREFS.cheatsheetUrl; } }, 'Default'));
    form.classList.add('prefs');
    let rows = null;
    const part = (title, cls = '') => { rows = h('div', { class: `part ${cls}` }); form.append(h('h4', { text: title }), rows); };
    // the name, the setting, and what it is about at its right (for a check box: also to click)
    const row = (name, control, text = '') => {
      const check = control.type === 'checkbox', id = `pref-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
      if (check) control.id = id;
      rows.append(h('label', check ? { text: name, for: id } : { text: name }), h('div', { class: 'ctl' }, control), check ? h('label', { class: 'about', for: id, text }) : h('div', { class: 'about', text }));
    };
    part('Programs', 'paths');
    row('OpenSCAD', pathRow, 'Empty: next to this program first, then in the usual places. On Windows choose openscad.exe (openscad.com next to it is used for command-line runs).');
    row('Cura', curaRow, 'For Send STL to Cura. Empty: the newest one in the usual places.');
    row('Bambu Studio', bambuRow, 'For Send STL to Bambu Studio. Empty: looked for in the usual places.');
    row('OpenSCAD cheatsheet', sheetRow, 'The address the 📖 OpenSCAD button opens: e.g. the cheatsheet of the version you use.');
    part('Files');
    row('Automatic save', autoWrite, 'Write the project files after every change (once saved)');
    row('Automatic check', autoCheck, 'Check the source with OpenSCAD after every change');
    row('Binary STL', bin, 'Smaller files, for Export and for the slicers');
    row('Parameter dividers', dividers, 'In the .scad, gather the parameters by the beginning of their names, with a divider line above each group');
    part('Editing');
    row('Translation step', tStep, 'Of the arrow buttons, and of the gizmos with Snap on: a plain number lands on a multiple of it.');
    row('Rotation step (°)', rStep, 'The same, for rotations.');
    row('Face snap tolerance (°)', tol, 'How far from parallel two faces may be. Face snap places faces exactly, with or without Snap.');
    row('Parametric snapping', param, 'Face / axis snap, Align and Drop to bed write expressions (base_height / 2 + 5) when they can');
    row('Nested loops', lorder, 'The order of the variables of Combine → Loop ×2 and ×3, the outermost loop first.');
    part('View');
    row('Text size (px)', ui, 'Of the whole window.');
    row('Real booleans', csg, 'Show differences and intersections as OpenSCAD makes them');
    row('Transparent solids', gcolRow, 'The colour of the parts a difference subtracts. How transparent: the slider above the viewport (G hides and shows them).');
    row('Show overhangs', ovShow, 'Tint the faces that would need supports (also View → Overhangs)');
    row('Overhang angle (°)', ovA, 'From the vertical: faces that look down more steeply are tinted. Slicers usually use 45°–55°.');
    row('Overhang colour', ocolRow);
    row('Folded parameters', wrap, 'Show all the names of a folded group, on several lines');
    part('Printer');
    row('Show the bed', bshow, 'Centred on the origin, red when the model does not fit');
    row('Bed shape', bshape);
    row('Bed X, Y, height Z', h('div', { class: 'xyz' }, bx, by, bz), 'In mm. The height is also that of a round bed.');
    row('Bed diameter', bd, 'In mm, for a round bed (delta printers).');
    part('STL rebuild');
    row('Compare with the STL', cwhen, 'Compare now, in the panel, does not wait.');
    row('Pause (s)', cwait, 'The comparison starts when nothing has changed for this many seconds.');
    if (where) form.append(h('div', { class: 'hint where', text: `These preferences are saved in ${where}` }));
    return () => ({
      openscadPath: path.value.trim(), curaPath: cura.value.trim(), bambuPath: bambu.value.trim(),
      translateStep: Math.max(Number(tStep.value) || 1, 0.001),
      rotateStep: Math.max(Number(rStep.value) || 15, 0.001),
      uiSize: Math.min(Math.max(Number(ui.value) || 16, 10), 32),
      snapTolerance: Math.min(Math.max(Number(tol.value) || 3, 0.01), 45),
      autoCheck: autoCheck.checked, autoWrite: autoWrite.checked, binaryStl: bin.checked, parametricSnap: param.checked,
      bed: { show: bshow.checked, x: Math.max(Number(bx.value) || 340, 1), y: Math.max(Number(by.value) || 320, 1), z: Math.max(Number(bz.value) || 340, 1),
        round: bshape.value === 'round', d: Math.max(Number(bd.value) || 200, 1) },
      csgPreview: csg.checked,
      ghostColor: gcol.value, overhangColor: ocol.value, paramWrap: wrap.checked, paramDividers: dividers.checked, loopOrder: lorder.value,
      rebuildWhen: cwhen.value, rebuildPause: Math.min(Math.max(cwait.value === '' ? 10 : Number(cwait.value), 0), 600),
      overhangAngle: Math.min(Math.max(Number(ovA.value) || 45, 1), 89), overhangShow: ovShow.checked,
      cheatsheetUrl: /^https?:\/\//.test(sheet.value.trim()) ? sheet.value.trim() : DEFAULT_PREFS.cheatsheetUrl,
    });
  }, 'Save');
  if (!r) return;
  app.prefs = { ...app.prefs, ...r };
  applyPrefs();
  try { await B.savePrefs(app.prefs); } catch (e) { app.message('error', `Preferences: ${e.message || e}`); }
  await detectOpenscad();
  app.refresh();
}

// ---------------------------------------------------------------- view

export function renderMessages() {
  const el = $('messages');
  if (!el || !app.scene) return;
  const items = [];
  for (const e of app.scene.errors) {
    const n = e.id != null ? M.find(app.project, e.id)?.node : null;
    items.push({ level: 'error', text: `${n ? n.name : 'Global'} · ${e.key}: ${e.msg}`, id: e.id });
  }
  for (const [name, msg] of app.scene.evaluated.errors) items.push({ level: 'error', text: `Parameter ${name}: ${msg}` });
  for (const m of app.messages) items.push({ ...m, text: `OpenSCAD: ${m.text}${m.line ? ` (line ${m.line})` : ''}` });
  for (const m of app.log) items.push(m);
  el.replaceChildren(...items.map((m) => {
    const target = m.id ?? (m.line && !app.manual ? app.gen.lineToNode[m.line] : null);
    return h('div', {
      class: `msg ${m.level}${target != null ? ' link' : ''}`,
      onclick: target != null ? () => app.select([target]) : null,
    }, m.text);
  }));
  el.scrollTop = el.scrollHeight;
}

export function updateTitle() {
  document.title = `${app.file.name}${app.file.dirty ? ' •' : ''} — OpenSCAD GUI`;
  $('st-file').textContent = `${app.file.scadPath || `${app.file.name}.scad (not saved)`}${app.file.dirty ? ' • modified' : ''}`;
}

/** Which commands can run now: { cmd: bool }. */
export function cmdState() {
  const sel = app.selection.length;
  const f = app.primary != null ? M.find(app.project, app.primary) : null;
  const locked = !!app.manual;
  const scad = B.isDesktop && !!app.openscad.exe;
  return {
    undo: !locked && app.history.past.length > 0,
    redo: !locked && app.history.future.length > 0,
    addCube: !locked, addCylinder: !locked, addSphere: !locked,
    addTorus: !locked, addPrism: !locked, addRegular: !locked, addRevolve: !locked, addText: !locked, addImport: !locked, addTemplate: !locked, rebuild: !locked, addDrawing: !locked, addSurface: !locked,
    wrapUnion: !locked && sel > 0, wrapDifference: !locked && sel > 1, wrapIntersection: !locked && sel > 1, wrapGroup: !locked && sel > 0,
    wrapFor: !locked && sel > 0, wrapFor2: !locked && sel > 0, wrapFor3: !locked && sel > 0, wrapFor2xyz: !locked && sel > 0, wrapFor3xyz: !locked && sel > 0, pattern: !locked && sel > 0,
    wrapHull: !locked && sel > 0, wrapMinkowski: !locked && sel > 1, wrapMirror: !locked && sel > 0, wrapScale: !locked && sel > 0,
    unwrap: !locked && !!(f && f.node.children),
    duplicate: !locked && sel > 0, linkedCopy: !locked && sel > 0, delete: !locked && sel > 0,
    moveUp: !locked && !!f, moveDown: !locked && !!f, moveOut: !locked && !!(f && f.parent),
    moveIn: !locked && !!(f && f.index > 0 && f.list[f.index - 1].children),
    launch: scad, render: scad, check: scad, export: scad, sendCura: scad, sendBambu: scad,
    layFlat: !locked && sel === 1, exportSelection: scad && sel > 0 && !locked, isolate: sel > 0 || !!(app.viewport && app.viewport.isolate),
    renameSelected: !locked && sel === 1, undoTo: !locked, redoTo: !locked,
    faceSnap: !locked && sel === 1, axisSnap: !locked && sel === 1, dropToBed: !locked && sel > 0, clearMeasures: !!(app.measures && app.measures.length), saveLibShape: !locked && sel === 1, originCentre: !locked && sel === 1, originPoint: !locked && sel === 1, makeFit: !locked && sel > 0, openRecent: true, toggleReopen: true, desktopInfo: true, copy: sel > 0 && !locked, cut: sel > 0 && !locked, paste: !locked, measure: true,
  };
}

app.enabled = (cmd) => cmdState()[cmd] !== false;

/**
 * The viewport bar: one tool at a time. Move and Rotate are the gizmo; Face, Axis and
 * Measure are click tools, which hide the gizmo while they run (it comes back after).
 * Snap only matters for the gizmo and Center only for Face snap: dimmed otherwise.
 */
export function syncToolButtons() {
  $('grid-cm').classList.toggle('on', app.prefs.gridUnit !== 'in');
  $('grid-in').classList.toggle('on', app.prefs.gridUnit === 'in');
  $('render-auto').checked = app.prefs.autoRender !== false;
  $('render-btn').disabled = app.prefs.autoRender !== false;
  $('render-btn').title = app.prefs.autoRender !== false ? 'Not needed with Automatic on. F5 still renders again' : 'Let OpenSCAD render the model (F5)';
  const vp = app.viewport;
  const tool = vp ? (vp.measureState ? (vp.measureState.pick ? 'point' : vp.measureState.tool || 'measure') : vp.snapState ? vp.snapState.mode : null) : null;
  const gz = tool ? 'off' : app.prefs.gizmo;
  $('gz-move').classList.toggle('on', gz === 'move');
  $('gz-rotate').classList.toggle('on', gz === 'rotate');
  $('facesnap-btn').classList.toggle('on', tool === 'face');
  $('axissnap-btn').classList.toggle('on', tool === 'axis');
  $('measure-btn').classList.toggle('on', tool === 'measure');
  $('rebuild-btn').classList.toggle('on', tool === 'rebuild');
  $('snap-btn').classList.toggle('on', app.prefs.snap);
  $('snap-btn').classList.toggle('dim', gz === 'off');
  $('snapcenter-btn').classList.toggle('on', app.prefs.snapCenter);
  $('snapcenter-btn').classList.toggle('dim', tool !== 'face');
}
app.syncToolButtons = syncToolButtons;

export function updateButtons() {
  syncToolButtons();
  for (const [cmd, on] of Object.entries(cmdState())) {
    for (const b of document.querySelectorAll(`[data-cmd="${cmd}"]`)) b.disabled = !on;
  }
  renderInfo();
}

/** The menu line: the selected object at a glance, and the project file. */
export function renderOpenscadButton() {
  const b = $('mb-openscad');
  if (!b) return;
  for (const [id, cmd] of [['mb-cura', 'sendCura'], ['mb-bambu', 'sendBambu']]) $(id).disabled = B.isDesktop && !app.enabled(cmd);
  if (!B.isDesktop) { b.disabled = false; b.title = 'Needs the desktop application: click for how to get it'; return; }
  const ok = app.enabled('launch');
  b.disabled = !ok;
  b.title = !B.isDesktop ? 'Available in the desktop application' : !app.openscad?.exe ? 'OpenSCAD was not found (File → Preferences)' : 'Open the project in OpenSCAD (F6); it follows every change when Design → Automatic Reload and Preview is on';
}

export function renderInfo() {
  renderOpenscadButton();
  const info = $('menu-info');
  if (!info) return;
  const fmtv = (e) => { try { return String(+app.evFor(n)(e).toFixed(3)); } catch { return '?'; } };
  let n = null;
  if (app.selection.length === 1) n = M.find(app.project, app.selection[0])?.node;
  info.classList.toggle('empty', !app.selection.length);
  if (app.selection.length > 1) info.replaceChildren(h('span', { class: 'mi-cap', text: 'selected' }), h('span', { class: 'mi-name', text: `${app.selection.length} objects` }));
  else if (!n) info.replaceChildren(h('span', { class: 'mi-dim', text: 'nothing selected' }));
  else {
    const parts = [];
    if (n.type === 'cube') parts.push(n.size.map(fmtv).join(' × '));
    if (n.regular) parts.push(`${fmtv(n.fn)} sides`);
    if (n.type === 'cylinder') parts.push(`h ${fmtv(n.h)}`, n.taper ? `${n.diameter ? 'd' : 'r'} ${fmtv(n.r1)}→${fmtv(n.r2)}` : `${n.diameter ? 'd' : 'r'} ${fmtv(n.r)}`);
    if (n.type === 'sphere') parts.push(`${n.diameter ? 'd' : 'r'} ${fmtv(n.r)}`);
    if (n.type === 'torus') parts.push(`R ${fmtv(n.r)}`, `r ${fmtv(n.r2)}`);
    if (n.type === 'for') parts.push(`${n.variable} = ${n.mode === 'pair' ? `±${fmtv(n.value)}` : n.mode === 'list' ? `[${(n.values || []).slice(0, 4).map(fmtv).join(', ')}${(n.values || []).length > 4 ? ', …' : ''}]` : `${fmtv(n.start)}…${fmtv(n.end)}`}`);
    if (n.type === 'libcall') {
      parts.push(`${n.module}()`);
      const like = M.likeNode(n);
      if (like && like.type === 'cube') parts.push(like.size.map(fmtv).join(' × '));
      if (like && like.type === 'cylinder') parts.push(`h ${fmtv(like.h)}`, like.taper ? `r ${fmtv(like.r1)}→${fmtv(like.r2)}` : `r ${fmtv(like.r1)}`);
      if (like && like.type === 'sphere') parts.push(`r ${fmtv(like.r)}`);
    }
    if (n.type === 'instance') parts.push(`→ ${(app.project.modules || []).find((m) => m.id === n.module)?.name || '?'}`);
    if (n.children && n.type !== 'for') parts.push(`${n.children.length} inside`);
    const t = n.translate && n.translate.some((e) => !(e.t === 'num' && e.v === 0)) ? `at [${n.translate.map(fmtv).join(', ')}]` : '';
    info.replaceChildren(...[
      h('span', { class: 'mi-cap', text: 'selected' }),
      h('span', { class: 'mi-icon', text: n.regular ? '⬢' : ICONS[n.type] || '' }),
      h('span', { class: 'mi-name', text: n.name }),
      h('span', { class: 'mi-type', text: n.regular ? 'Regular prism' : M.TYPE_LABEL[n.type] || n.type }),
      parts.length ? h('span', { class: 'mi-par', text: parts.join('  ') }) : null,
      t ? h('span', { class: 'mi-par', text: t }) : null,
    ].filter(Boolean));
  }
  $('menu-file').textContent = `${app.file.name}.scad/.json${app.file.dirty ? ' •' : ''}`;
  $('menu-file').title = `The project: ${app.file.name}.scad and ${app.file.name}.scadgui.json${app.file.dirty ? '. • It has changes that are not saved' : ''}${app.file.scadPath ? `\n${app.file.scadPath}` : ''}`;
}

export const ICONS = {
  cube: '▣', cylinder: '⌭', sphere: '◯', torus: '◎', prism: '⬠', revolve: '⏚', text: 'T', import: '⇩', drawing: '✎', surface: '▦', libcall: '❏', code: '{}',
  group: '⊞', union: '∪', difference: '∖', intersection: '∩', for: '∀', hull: '⬡', minkowski: '⊕', mirror: '⇋', scale: '⤢', resize: '⤡', module: '❖', instance: '⧈',
};

