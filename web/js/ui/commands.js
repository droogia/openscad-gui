// Menus, commands and keyboard shortcuts.

import * as M from '../core/model.js';
import { bindInsert } from './param-insert.js';
import { renderProfileEditor, applySplit, profilePending, closeProfileWork } from './profile-editor.js';
import { showBranch } from '../core/branch.js';
import { print } from '../core/expr.js';
import * as B from './backend.js';
import { ask, formDialog, h, info } from './dom.js';
import { renderDeps } from './depview.js';
import { currentText, redo, toggleManual, undo } from './app.js';
import { applyManual, newProject, open, openRecent, save } from './files.js';
import { applyLayout, preferences, renderMessages, setPref } from './layout.js';
import { addLibShape, saveAsLibraryShape } from './libraries.js';
import { addPrimitive, copySelection, pasteClipboard, deleteSelection, dropToBed, duplicateSelection, originToCentre, originAtPoint, makeFitting, keyNudge, moveSelection, regularPrismDialog, unwrapSelection, wrapSelection } from './objects.js';
import { autoRender, check, exportModel, exportSelection, launch, render, sendTo } from './openscad.js';
import { openPalette } from './palette.js';
import { SHORTCUTS } from './shortcuts.js';
import { renderTree, renameSelected, treeKey } from './tree.js';
import { patternDialog } from './patterns.js';
import { $, APP_VERSION, DEFAULT_PREFS, app } from './state.js';
import { faceSnap, layFlat, setSection, stopFaceSnap } from './tools.js';
import { clearMeasures, measure, measureEscape, stopMeasure } from './measure.js';
import { makeParametric, relateOn, relatePicking, stopPick, stopRelate } from './relate.js';
import { addTemplate, rebuild, rebuildEnter, rebuildEscape, stopRebuild } from './rebuild.js';

// ---------------------------------------------------------------- menus

export function menus() {
  const p = app.prefs;
  return [
    { title: 'File', items: [
      { cmd: 'new', icon: '🗋', label: 'New', key: 'Ctrl+N' },
      { cmd: 'open', icon: '📂', label: 'Open…', key: 'Ctrl+O', hint: 'A .scadgui.json project, or a .scad file' },
      { label: 'Open recent', icon: '🕘', desktop: true, sub: () => recentItems() },
      { cmd: 'save', icon: '💾', label: 'Save', key: 'Ctrl+S' },
      { cmd: 'saveAs', label: 'Save As…', key: 'Ctrl+Shift+S' },
      '-',
      { cmd: 'export', icon: '⇪', label: 'Export STL / 3MF…', desktop: true },
      { cmd: 'exportSelection', icon: '⇪', label: 'Export selection…', desktop: true, detail: 'only the selected objects' },
      { cmd: 'sendCura', icon: '⇢', label: 'Send STL to Cura', desktop: true },
      { cmd: 'sendBambu', icon: '⇢', label: 'Send STL to Bambu Studio', desktop: true },
      '-',
      { cmd: 'fileComment', label: 'File comment…', detail: 'the comment lines at the top and at the end', hint: 'Edit the // comment lines written at the top of the .scad (after the GUI’s header) and at its end' },
      { cmd: 'prefs', icon: '⚙', label: 'Preferences…' },
    ] },
    { title: 'Edit', items: [
      { cmd: 'undo', icon: '↶', label: 'Undo', key: 'Ctrl+Z' },
      { cmd: 'redo', icon: '↷', label: 'Redo', key: 'Ctrl+Y' },
      { label: 'Undo history', icon: '🕘', sub: () => historyItems() },
      '-',
      { cmd: 'palette', icon: '⌕', label: 'Command palette…', key: 'Ctrl+K', detail: 'any command or object by name' },
      { cmd: 'renameSelected', label: 'Rename', key: 'F2' },
      { cmd: 'filterObjects', label: 'Filter objects', key: 'Ctrl+F' },
      '-',
      { cmd: 'cut', icon: '✂', label: 'Cut', key: 'Ctrl+X' },
      { cmd: 'copy', icon: '⎘', label: 'Copy', key: 'Ctrl+C', detail: 'with its parameters' },
      { cmd: 'paste', icon: '📋', label: 'Paste', key: 'Ctrl+V', detail: 'here or in another project' },
      '-',
      { cmd: 'duplicate', icon: '⧉', label: 'Duplicate…', key: 'Ctrl+D' },
      { cmd: 'linkedCopy', icon: '⧈', label: 'Linked copy…', key: 'Ctrl+Shift+D', hint: 'Copies that share one shape: change it once, all follow' },
      { cmd: 'delete', icon: '✕', label: 'Delete', key: 'Del' },
      '-',
      { cmd: 'copySource', label: 'Copy the SCAD source' },
      { cmd: 'toggleManual', label: app.manual ? 'Discard manual edits' : 'Edit the source manually…' },
      { cmd: 'applyManual', label: 'Apply manual edits (rebuild the tree)', enabled: !!app.manual, hint: 'Read the edited source into an object tree again' },
    ] },
    { title: 'Add', items: [
      { cmd: 'addCube', icon: '▣', label: 'Cube' },
      { cmd: 'addCylinder', icon: '⌭', label: 'Cylinder', detail: 'or cone' },
      { cmd: 'addSphere', icon: '◯', label: 'Sphere' },
      { cmd: 'addTorus', icon: '◎', label: 'Torus' },
      '-',
      { cmd: 'addRegular', icon: '⬢', label: 'Regular prism…', detail: 'n sides, or pyramid' },
      { cmd: 'addPrism', icon: '⬠', label: 'Prism', detail: 'any outline' },
      { cmd: 'addRevolve', icon: '⏚', label: 'Revolved profile' },
      { cmd: 'addText', icon: 'T', label: 'Text' },
      '-',
      { cmd: 'addImport', icon: '⇩', label: 'Import STL…' },
      { cmd: 'addTemplate', icon: '⇩', label: 'Template for STL rebuild…', detail: 'see-through, not in the model', hint: 'An STL shown see-through, to be rebuilt with primitives by clicking its faces and holes (Tools → STL rebuild)' },
      { cmd: 'addDrawing', icon: '✎', label: 'Extruded drawing…', detail: 'SVG / DXF', hint: 'An SVG or DXF file extruded to a height; OpenSCAD reads the file itself (linked)' },
      { cmd: 'addSurface', icon: '▦', label: 'Height map…', detail: 'PNG', hint: 'A PNG picture as a relief: lighter is higher (OpenSCAD’s surface())' },
      { label: 'Library shape', icon: '❏', sub: () => libraryItems('modules'), hint: 'Modules of the configured include files' },
      { cmd: 'addCode', icon: '{}', label: 'OpenSCAD code', detail: 'any statements', hint: 'A block of OpenSCAD code, drawn by OpenSCAD' },
    ] },
    { title: 'Combine', items: [
      { cmd: 'wrapUnion', icon: '∪', label: 'Union' },
      { cmd: 'wrapDifference', icon: '∖', label: 'Difference', detail: 'first = base' },
      { cmd: 'wrapIntersection', icon: '∩', label: 'Intersection' },
      { cmd: 'wrapHull', icon: '⬡', label: 'Hull' },
      { cmd: 'wrapMinkowski', icon: '⊕', label: 'Minkowski' },
      '-',
      { cmd: 'wrapGroup', icon: '⊞', label: 'Group', key: 'Ctrl+G' },
      { cmd: 'unwrap', label: 'Ungroup' },
      '-',
      { cmd: 'wrapFor', icon: '∀', label: 'Loop' },
      ...[[2, 'ijk'], [2, 'xyz'], [3, 'ijk'], [3, 'xyz']].map(([depth, letters]) => ({
        cmd: `wrapFor${depth}${letters === 'xyz' ? 'xyz' : ''}`, icon: '∀', label: `Loop ×${depth}`, detail: `nested: ${M.loopNames(depth, letters, p.loopOrder).join(', ')}`,
        hint: `${depth} nested loops around the selection, the outermost first (Preferences → Nested loops). The innermost is selected: its position can use all the variables`,
      })),
      { cmd: 'pattern', icon: '⁙', label: 'Pattern…', detail: 'row, grid, circle, pair' },
      { cmd: 'wrapMirror', icon: '⇋', label: 'Mirror' },
      { cmd: 'wrapScale', icon: '⤢', label: 'Scale' },
      { cmd: 'wrapResize', icon: '⤡', label: 'Resize' },
    ] },
    { title: 'Tools', items: [
      { cmd: 'gizmoMove', icon: '✥', label: 'Move gizmo', key: 'T', check: () => p.gizmo === 'move' },
      { cmd: 'gizmoRotate', icon: '⟳', label: 'Rotate gizmo', key: 'R', check: () => p.gizmo === 'rotate' },
      { cmd: 'toggleSnap', label: 'Snap to steps', check: () => p.snap },
      '-',
      { cmd: 'faceSnap', icon: '⧉', label: 'Face snap', key: 'S' },
      { cmd: 'axisSnap', icon: '⊙', label: 'Axis snap', key: 'A', detail: 'coaxial; X/Y/Z: origin axis' },
      { cmd: 'dropToBed', icon: '⤓', label: 'Drop to bed', key: 'B', detail: 'lowest point at Z = 0' },
      { cmd: 'layFlat', icon: '⊥', label: 'Lay flat on a face', key: 'L', detail: 'click the face to rest on the bed' },
      { cmd: 'originCentre', icon: '⊕', label: 'Origin to the centre', detail: 'of a group: it turns in place' },
      { cmd: 'originPoint', icon: '⊹', label: 'Origin at a point…', detail: 'click where it should turn' },
      { cmd: 'makeFit', icon: '⇲', label: 'Add clearance (fit)', detail: 'holes: r + fit, size + 2·fit' },
      { cmd: 'toggleCenter', label: 'Face snap: centre too', check: () => p.snapCenter },
      { cmd: 'measure', icon: '⟷', label: 'Measure', key: 'M', detail: 'corners, edges, surfaces, holes' },
      { cmd: 'rebuild', icon: '⟐', label: 'STL rebuild', key: 'U', detail: 'primitives from the faces you click' },
      { cmd: 'relate', icon: '𝑓', label: 'Make parametric…', detail: 'names for the numbers of an object, places from its edges' },
      { cmd: 'clearMeasures', label: 'Clear the measures' },
      '-',
      { cmd: 'moveUp', icon: '▲', label: 'Move up in the tree' },
      { cmd: 'moveDown', icon: '▼', label: 'Move down in the tree' },
      { cmd: 'moveIn', icon: '⇥', label: 'Into the group above' },
      { cmd: 'moveOut', icon: '⇤', label: 'Out of its group' },
    ] },
    { title: 'View', items: [
      { cmd: 'fit', icon: '⤢', label: 'Fit all', key: 'F' },
      { cmd: 'toggleProj', label: 'Orthographic', check: () => app.viewport.isOrtho },
      { cmd: 'toggleGrid', label: 'Grid', check: () => app.viewport.grid.visible },
      { cmd: 'toggleInches', label: 'Grid in inches', detail: '1/4, 1/16; else cm, 5 mm, 1 mm', check: () => app.prefs.gridUnit === 'in' },
      { cmd: 'toggleBed', label: 'Printer bed', detail: app.prefs.bed.round ? `⌀ ${app.prefs.bed.d ?? 200} × ${app.prefs.bed.z} mm` : `${app.prefs.bed.x} × ${app.prefs.bed.y} × ${app.prefs.bed.z} mm`, check: () => app.prefs.bed.show },
      { cmd: 'toggleCsg', label: 'Real booleans', detail: 'differences as OpenSCAD makes them', check: () => app.prefs.csgPreview },
      { cmd: 'toggleGhosts', label: 'Transparent solids', key: 'G', detail: 'what the differences subtract', check: () => !p.ghostOff },
      { cmd: 'toggleOverhang', label: 'Overhangs', detail: `steeper than ${app.prefs.overhangAngle ?? 45}° (Preferences)`, check: () => !!app.prefs.overhangShow },
      { cmd: 'toggleTreeTypes', label: 'Object types in the tree', detail: 'the type first, the name in grey', check: () => app.prefs.treeTypes !== false },
      { cmd: 'copyImage', icon: '📷', label: 'Copy the view as an image', key: 'Ctrl+Shift+C', hint: 'The viewport as a PNG picture, ready to paste' },
      { cmd: 'saveImage', label: 'Save the view as PNG…' },
      '-',
      { cmd: 'showBranch', label: 'Show this branch', detail: 'set the parameters its condition needs', enabled: !!(app.primary && app.scene.nodes.get(app.primary)?.inactive), hint: 'The selected object is not in the model (its condition, or a group’s around it, is false): set the parameters so that it is' },
      { cmd: 'isolate', label: 'Isolate the selection', key: 'H', detail: 'show only it; H again: all', check: () => !!app.viewport.isolate },
      '-',
      { heading: 'Section' },
      { cmd: 'sectionOff', label: 'No section', check: () => !app.viewport.section },
      { cmd: 'sectionX', label: 'Cut along X', check: () => app.viewport.section?.axis === 0 },
      { cmd: 'sectionY', label: 'Cut along Y', check: () => app.viewport.section?.axis === 1 },
      { cmd: 'sectionZ', label: 'Cut along Z', check: () => app.viewport.section?.axis === 2 },
      { cmd: 'sectionFlip', label: 'Keep the other side', enabled: !!app.viewport.section },
      '-',
      { cmd: 'tabViewport', label: 'Viewport', check: () => activeTab() === 'viewport' },
      { cmd: 'tabRender', label: 'OpenSCAD render', check: () => activeTab() === 'render' },
      { cmd: 'tabDeps', label: 'Dependencies', check: () => activeTab() === 'deps' },
      { cmd: 'tabProfile', label: 'Profile editor', check: () => activeTab() === 'profile' },
    ] },
    { title: 'OpenSCAD', items: [
      { cmd: 'launch', icon: '↗', label: 'Open in OpenSCAD', key: 'F6', desktop: true },
      { cmd: 'render', icon: '▶', label: 'Render', key: 'F5', desktop: true, hint: 'OpenSCAD renders the model from the viewport camera' },
      { cmd: 'check', icon: '✓', label: 'Check', desktop: true },
      { cmd: 'export', icon: '⇪', label: 'Export STL / 3MF…', desktop: true },
      { cmd: 'exportSelection', icon: '⇪', label: 'Export selection…', desktop: true, detail: 'only the selected objects' },
      { cmd: 'sendCura', icon: '⇢', label: 'Send STL to Cura', desktop: true },
      { cmd: 'sendBambu', icon: '⇢', label: 'Send STL to Bambu Studio', desktop: true },
    ] },
    { title: 'Library', items: [
      { cmd: 'libraries', icon: '⚙', label: 'Include files…', hint: 'The .scad files included in every project' },
      { cmd: 'rescanLibraries', icon: '⟲', label: 'Read the files again' },
      { cmd: 'saveLibShape', icon: '⇪', label: 'Save selection as library shape…', detail: 'group → module with @gui' },
      '-',
      ...libraryMenu(),
    ] },
    { title: 'Help', items: [
      { cmd: 'guiCheatsheet', icon: '📖', label: 'OpenSCAD GUI cheatsheet', detail: 'in a window of its own' },
      { cmd: 'scadCheatsheet', icon: '📖', label: 'OpenSCAD cheatsheet', detail: 'the language, in a window of its own' },
      { cmd: 'shortcuts', icon: '⌨', label: 'Keyboard shortcuts' },
      { cmd: 'desktopInfo', icon: '⬇', label: B.isDesktop ? 'Downloads (new versions, OpenSCAD)…' : 'Desktop version…', detail: B.isDesktop ? '' : 'what needs it, how to install' },
      { cmd: 'about', icon: 'ⓘ', label: 'About' },
    ] },
  ];
}

// filled in by the library section below
export function libraryMenu() { return app.libraryMenu ? app.libraryMenu() : [{ heading: 'No include files configured' }]; }
export function libraryItems(kind) { return app.libraryItems ? app.libraryItems(kind) : [{ heading: 'No include files configured' }]; }

export function activeTab() { return document.querySelector('.tab.active')?.dataset.tab; }

export function shortcutsDialog() {
  const rows = SHORTCUTS.flatMap((g) => g.rows);
  formDialog('Keyboard shortcuts', (form) => {
    for (const [k, v] of rows) form.append(h('label', { text: k }), h('span', { text: v }));
    return () => true;
  }, 'Close');
}

export function aboutDialog() {
  info('About OpenSCAD GUI', `OpenSCAD GUI ${APP_VERSION}\n\nA visual construction tool that writes readable, parametric OpenSCAD code.\n\nhttps://github.com/droogia/openscad-gui\nLive: https://droogia.github.io/openscad-gui/\n\n${B.isDesktop ? `OpenSCAD: ${app.openscad.version || 'not found'}` : 'Browser mode: OpenSCAD features need the desktop application.'}`);
}

export function showTab(name, auto = true) {
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.tab === name);
  for (const p of document.querySelectorAll('.tab-page')) p.classList.toggle('active', p.dataset.page === name);
  $('view-tools').style.visibility = name === 'viewport' ? 'visible' : 'hidden';
  $('render-bar').hidden = name !== 'render';
  applyLayout(); // (each tab has its own sizes)
  if (name === 'viewport') app.viewport.resize();
  if (name === 'deps') renderDeps($('deps-page'), app);
  if (name === 'profile') renderProfileEditor();
  applySplit();
  // the render tab: again after a change of the model or of the view
  if (name === 'render' && auto) autoRender();
}

// ---------------------------------------------------------------- commands and keys

async function loop(depth, letters) {
  if (!(await wrapSelection('for', depth, letters))) return;
  const node = M.find(app.project, app.primary).node;
  const vars = [...M.pathTo(app.project, node.id)].slice(-depth).map((n) => n.variable);
  const xyz = app.prefs.loopOrder === 'xyz' ? vars : [...vars].reverse(); // the one for X first
  app.message('info', depth === 1
    ? `Loop created: use its variable in the loop's translation or rotation (e.g. X = ${vars[0]} * 20), or try Pattern….`
    : `${depth} nested loops created (${vars.join(', ')}): the innermost is selected, use the variables in its translation (${xyz.map((v, k) => `${'XYZ'[k]} = ${v} * 20`).join(', ')}).`);
}

/** The unit of the grid drawn (only the drawing: every measure stays in mm). Choosing one shows the grid. */
function setGridUnit(u) {
  setPref('gridUnit', u);
  if (!app.viewport.grid.visible) COMMANDS.toggleGrid();
}

export const COMMANDS = {
  new: newProject, open, save: () => save(false), saveAs: () => save(true),
  undo, redo,
  addCube: () => addPrimitive('cube'), addCylinder: () => addPrimitive('cylinder'), addSphere: () => addPrimitive('sphere'),
  addTorus: () => addPrimitive('torus'), addPrism: () => addPrimitive('prism'), addRegular: () => regularPrismDialog(), addRevolve: () => addPrimitive('revolve'),
  addText: () => addPrimitive('text'),
  addCode: () => { const n = addPrimitive('code'); if (n) app.editCode(n); },
  applyManual,
  addDrawing: async () => { const n = addPrimitive('drawing'); if (n && !(await app.chooseFile(n))) app.message('info', 'Choose the SVG or DXF file in the properties (Browse…).'); },
  addSurface: async () => { const n = addPrimitive('surface'); if (n && !(await app.chooseFile(n))) app.message('info', 'Choose the PNG picture in the properties (Browse…).'); },
  addImport: async () => { const n = addPrimitive('import'); if (n && !(await app.chooseImport(n))) app.message('info', 'Choose the STL file in the properties (Browse…).'); },
  wrapUnion: () => wrapSelection('union'), wrapDifference: () => wrapSelection('difference'),
  wrapIntersection: () => wrapSelection('intersection'), wrapGroup: () => wrapSelection('group'),
  wrapHull: () => wrapSelection('hull'), wrapMinkowski: () => wrapSelection('minkowski'),
  wrapMirror: () => wrapSelection('mirror'), wrapScale: () => wrapSelection('scale'), wrapResize: () => wrapSelection('resize'),
  wrapFor: () => loop(1), wrapFor2: () => loop(2), wrapFor3: () => loop(3), wrapFor2xyz: () => loop(2, 'xyz'), wrapFor3xyz: () => loop(3, 'xyz'),
  toggleGhosts: () => { setPref('ghostOff', !app.prefs.ghostOff); app.viewport.refreshGhosts(); },
  pattern: () => patternDialog(),
  unwrap: unwrapSelection, duplicate: () => duplicateSelection(false), linkedCopy: () => duplicateSelection(true), delete: deleteSelection,
  moveUp: () => moveSelection(-1), moveDown: () => moveSelection(1),
  moveOut: () => app.primary != null && app.commit('Move out', (p) => M.moveOut(p, app.primary)),
  moveIn: () => app.primary != null && app.moveTo(M.topmost(app.project, app.selection), null, 'into-previous'),
  launch, render, check: () => check(false), export: exportModel, prefs: preferences,
  clearMessages: () => { app.log = []; app.messages = []; renderMessages(); },
  copySource: async () => {
    try { await navigator.clipboard.writeText(currentText()); app.message('ok', 'Source copied to the clipboard.'); }
    catch { app.message('error', 'The clipboard is not available.'); }
  },
  toggleManual,
  fit: () => app.viewport.fit(),
  toggleProj: () => { $('proj-btn').textContent = app.viewport.toggleProjection() === 'ortho' ? 'Ortho' : 'Persp'; },
  toggleBed: () => setPref('bed', { ...app.prefs.bed, show: !app.prefs.bed.show }),
  toggleCsg: () => { setPref('csgPreview', !app.prefs.csgPreview); app.refresh(); },
  dropToBed: () => dropToBed(),
  copy: () => copySelection(false),
  cut: () => copySelection(true),
  paste: () => pasteClipboard(),
  desktopInfo: () => { if (!B.isDesktop) app.showBanner(true); app.desktopDialog(); },
  originCentre: () => originToCentre(),
  originPoint: () => originAtPoint(),
  makeFit: () => makeFitting(),
  openRecent: (item) => openRecent(item.path),
  toggleReopen: () => setPref('reopenLast', !app.prefs.reopenLast),
  gridCm: () => setGridUnit('cm'), gridIn: () => setGridUnit('in'), toggleInches: () => setGridUnit(app.prefs.gridUnit === 'in' ? 'cm' : 'in'),
  toggleGrid: () => { const on = !app.viewport.grid.visible; $('grid-btn').classList.toggle('on', on); app.viewport.setGrid(on); },
  gizmoMove: () => gizmoCommand('move'),
  gizmoRotate: () => gizmoCommand('rotate'),
  toggleSnap: () => setPref('snap', !app.prefs.snap),
  faceSnap: () => faceSnap(),
  axisSnap: () => faceSnap('axis'),
  toggleCenter: () => setPref('snapCenter', !app.prefs.snapCenter),
  addTemplate: () => addTemplate(), rebuild: () => rebuild(),
  measure: () => measure(), clearMeasures: () => clearMeasures(),
  tabViewport: () => showTab('viewport'), tabRender: () => showTab('render'), tabDeps: () => showTab('deps'), tabProfile: () => showTab('profile'),
  sectionOff: () => setSection(null), sectionX: () => setSection(0), sectionY: () => setSection(1), sectionZ: () => setSection(2),
  sectionFlip: () => setSection(app.viewport.section?.axis ?? null, true),
  shortcuts: shortcutsDialog, about: aboutDialog,
  libraries: () => app.librariesDialog && app.librariesDialog(),
  addLib: (item) => addLibShape(item),
  copyName: async (item) => {
    try { await navigator.clipboard.writeText(item.name); app.message('ok', `“${item.name}” copied: paste it in any value field.`); }
    catch { app.message('info', `Library value: ${item.name}`); }
  },
  rescanLibraries: () => app.scanLibraries && app.scanLibraries(true),
  saveLibShape: () => saveAsLibraryShape(),
  layFlat: () => layFlat(),
  guiCheatsheet: () => B.openCheatsheet().catch((e) => app.message('error', `Cheatsheet: ${e.message || e}`)),
  scadCheatsheet: () => B.openScadCheatsheet(app.prefs.cheatsheetUrl || DEFAULT_PREFS.cheatsheetUrl).catch((e) => app.message('error', `OpenSCAD cheatsheet: ${e.message || e}`)),
  exportSelection: () => exportSelection(),
  sendCura: () => sendTo('cura'), sendBambu: () => sendTo('bambu'),
  relate: () => makeParametric(),
  toggleOverhang: () => setPref('overhangShow', !app.prefs.overhangShow),
  toggleTreeTypes: () => { setPref('treeTypes', app.prefs.treeTypes === false); app.refresh(); },
  isolate: () => isolate(),
  copyImage: () => copyImage(),
  fileComment: () => fileComment(),
  saveImage: () => saveImage(),
  showBranch: (item) => applyBranch(item && item.id != null ? item.id : app.primary),
  palette: () => openPalette(),
  renameSelected: () => renameSelected(app),
  filterObjects: () => { const f = $('tree-filter'); f.focus(); f.select(); },
  undoTo: (item) => undo(item.steps),
  redoTo: (item) => redo(item.steps),
};

/** File → File comment…: the comment lines at the top of the .scad and at its end. */
async function fileComment() {
  const tidy = (t) => t.replace(/\s+$/, '').split('\n').map((l) => l.replace(/^\s*\/\/ ?/, '').replace(/\s+$/, '')).join('\n');
  const r = await formDialog('File comment', (form) => {
    const box = (text, rows) => h('textarea', { rows: String(rows), spellcheck: 'false', class: 'wide-text' }, text || '');
    const top = box(app.project.note, 8), end = box(app.project.endNote, 3);
    form.append(
      h('div', { class: 'hint', text: 'Written as // comment lines in the .scad (without the //). OpenSCAD GUI’s own three header lines come first.' }),
      h('label', { text: 'At the top of the file' }), top,
      h('label', { text: 'At the end of the file' }), end);
    setTimeout(() => top.focus());
    return () => ({ note: tidy(top.value), endNote: tidy(end.value) });
  });
  if (!r) return;
  if (r.note === (app.project.note || '') && r.endNote === (app.project.endNote || '')) return;
  app.commit('File comment', (p) => {
    if (r.note) p.note = r.note; else delete p.note;
    if (r.endNote) p.endNote = r.endNote; else delete p.endNote;
  });
}

/** View → Copy the view as an image: the viewport as a PNG in the clipboard. */
async function copyImage() {
  try {
    const blob = await (await fetch(app.viewport.snapshot())).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    app.message('ok', 'The view is in the clipboard as an image.');
  } catch (e) {
    app.message('warning', `The image could not be copied (${e.message || e}): View → Save the view as PNG… instead.`);
  }
}

/** View → Save the view as PNG…: next to the project, or downloaded in the browser. */
async function saveImage() {
  const url = app.viewport.snapshot();
  try {
    if (!B.isDesktop) { B.downloadUrl(`${app.file.name}.png`, url); return; }
    const start = app.file.scadPath ? app.file.scadPath.replace(/\.scad$/i, '.png') : `${app.file.name}.png`;
    let path = await B.saveDialog(start, [{ name: 'PNG image', extensions: ['png'] }], 'Save the view as PNG');
    if (!path) return;
    if (!/\.png$/i.test(path)) path += '.png';
    await B.writeBase64(path, url.slice(url.indexOf(',') + 1));
    app.message('ok', `Saved ${path}.`);
  } catch (e) {
    app.message('error', `Save the view: ${e.message || e}`);
  }
}

/**
 * View → Show this branch: the parameter values that bring an object into the model
 * (its condition and those of the groups around it), in one step; in the selected
 * parameter set when there is one.
 */
export function applyBranch(id) {
  if (id == null) return;
  const r = showBranch(app.project, id);
  if (r.error) { app.message('warning', r.error); return; }
  if (!r.changes.length) { app.message('info', 'It is in the model already.'); return; }
  const set = M.activeSet(app.project);
  const text = r.changes.map((c) => `${c.name} = ${print(c.expr)}`).join(', ');
  app.commit(`Show branch: ${text}`, (p) => {
    for (const c of r.changes) {
      const q = p.params.find((x) => x.name === c.name);
      if (set && M.isPlainValue(q.expr)) M.activeSet(p).values[c.name] = M.setValueText(c.expr);
      else q.expr = c.expr;
    }
  });
  app.message('ok', `Shown: ${text}${set ? ` (in the set “${set.name}”)` : ''}.`);
}

/** Edit → Undo history: the last steps, newest first; a click goes back (or forward) to it. */
function historyItems() {
  const H = app.history;
  const past = H.labels.slice(-15).reverse(), future = H.futureLabels.slice(-10).reverse();
  if (!past.length && !future.length) return [{ heading: 'Nothing to undo yet' }];
  const items = [];
  if (future.length) {
    items.push({ heading: 'Redo (newest last)' });
    future.slice().reverse().forEach((label, k, all) => items.push({ cmd: 'redoTo', steps: all.length - k, icon: '↷', label, detail: `${all.length - k} step${all.length - k === 1 ? '' : 's'}` }));
    items.push('-');
  }
  items.push({ heading: 'Undo (newest first)' });
  past.forEach((label, k) => items.push({ cmd: 'undoTo', steps: k + 1, icon: '↶', label, detail: k ? `${k + 1} steps back` : 'last step' }));
  if (H.labels.length > past.length) items.push({ heading: `… ${H.labels.length - past.length} older` });
  return items;
}

/** View → Isolate (H): only the selected objects in the viewport; H again shows all. */
export function isolate(off = false) {
  const vp = app.viewport;
  if (vp.isolate || off) vp.isolate = null;
  else if (app.selection.length) vp.isolate = new Set(M.topmost(app.project, app.selection));
  let b = $('iso-banner');
  if (vp.isolate) {
    if (!b) { b = h('div', { id: 'iso-banner', title: 'Click (or H, Esc) to show everything again', onclick: () => isolate(true) }); $('viewport').append(b); }
    const n = vp.isolate.size;
    b.textContent = `Isolated: ${n === 1 ? `“${M.find(app.project, [...vp.isolate][0])?.node.name}”` : `${n} objects`} — H or Esc: show all`;
  } else if (b) b.remove();
  app.refresh();
}

/** Run a command (menus, buttons, keys) if it is available now. */
app.run = function run(cmd, item) {
  if (!COMMANDS[cmd] || !app.enabled(cmd)) return;
  if (/^add[A-Z]/.test(cmd) || ['paste', 'duplicate', 'linkedCopy'].includes(cmd)) { runAdd(cmd, item); return; }
  COMMANDS[cmd](item);
};

/**
 * A command that makes objects (v005.1): they must be seen, so the Viewport comes forward,
 * unless it is there already beside the Profile tab. What is being done in the Profile tab
 * is closed first, when the user agrees.
 */
async function runAdd(cmd, item) {
  const doing = profilePending();
  if (doing) {
    const go = await ask('Add an object', `In the Profile tab, ${doing} is still open and not applied.`, [{ label: 'Don’t add', value: false }, { label: 'Close it and add', value: true, primary: true }]);
    if (!go) return;
    closeProfileWork();
  }
  const count = () => [...M.walk(app.project.root)].length, before = count();
  const show = () => { if (count() > before && activeTab() !== 'viewport' && !document.querySelector('.view-body').classList.contains('pe-split')) showTab('viewport'); };
  const done = COMMANDS[cmd](item);
  show(); // at once, before a file is asked for
  await done;
  show();
}

export function bindUi() {
  bindInsert(app);
  $('mb-openscad').addEventListener('click', () => (B.isDesktop ? app.run('launch') : app.desktopDialog('Open in OpenSCAD')));
  for (const [id, cmd, what] of [['mb-cura', 'sendCura', 'Send STL to Cura'], ['mb-bambu', 'sendBambu', 'Send STL to Bambu Studio']]) $(id).addEventListener('click', () => (B.isDesktop ? app.run(cmd) : app.desktopDialog(what)));
  $('mb-scadsheet').addEventListener('click', () => app.run('scadCheatsheet'));
  $('mb-guisheet').addEventListener('click', () => app.run('guiCheatsheet'));
  // desktop: web links open in the system's browser (the app's window is not a browser)
  if (B.isDesktop) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="http"]');
      if (!a) return;
      e.preventDefault();
      B.openUrl(a.href).catch((err) => app.message('error', `Link: ${err.message || err}`));
    }, true);
  }
  $('render-btn').addEventListener('click', () => render());
  $('render-auto').addEventListener('change', () => { setPref('autoRender', $('render-auto').checked); autoRender(); });
  const VIEW_CMD = {
    fit: 'fit', proj: 'toggleProj', grid: 'toggleGrid', 'grid-cm': 'gridCm', 'grid-in': 'gridIn', 'gizmo-move': 'gizmoMove', 'gizmo-rotate': 'gizmoRotate',
    snap: 'toggleSnap', facesnap: 'faceSnap', axissnap: 'axisSnap', measure: 'measure', rebuild: 'rebuild', snapcenter: 'toggleCenter',
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b && !b.disabled) app.run(b.dataset.cmd);
    const v = e.target.closest('[data-view]');
    if (v && VIEW_CMD[v.dataset.view]) app.run(VIEW_CMD[v.dataset.view]);
    const t = e.target.closest('.tab');
    if (t) showTab(t.dataset.tab);
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (cmd) => { e.preventDefault(); app.run(cmd); };
    if (e.key === 'F5' || (ctrl && k === 'r')) return run('render'); // never reload the page
    if (e.key === 'F6') return run('launch');
    if (ctrl && k === 's') return run(e.shiftKey ? 'saveAs' : 'save');
    if (ctrl && k === 'o') return run('open');
    if (ctrl && k === 'n') return run('new');
    if (ctrl && k === 'k' && !document.querySelector('.modal-bg')) return run('palette');
    if (ctrl && k === 'f' && !document.querySelector('.modal-bg')) return run('filterObjects');
    if (typing || document.querySelector('.modal-bg')) return;
    if (e.key === 'F2') return run('renameSelected');
    if (ctrl && k === 'z') return run(e.shiftKey ? 'redo' : 'undo');
    if (ctrl && k === 'y') return run('redo');
    if (ctrl && k === 'd') return run(e.shiftKey ? 'linkedCopy' : 'duplicate');
    if (ctrl && k === 'g') return run('wrapGroup');
    if (ctrl && e.shiftKey && k === 'c') return run('copyImage');
    if (ctrl && !e.shiftKey && k === 'c') { if (window.getSelection()?.toString()) return; return run('copy'); } // copying text stays text
    if (ctrl && !e.shiftKey && k === 'x') return run('cut');
    // on the Profile tab, Ctrl+V lets the page's paste event look for a picture first (profile-editor.js)
    if (ctrl && !e.shiftKey && k === 'v') { if (activeTab() === 'profile') return; return run('paste'); }
    if (e.key === 'Delete') return run('delete');
    if (e.key === 'Escape') { if (relatePicking()) stopPick(); else if (relateOn()) stopRelate(); else if (app.viewport.measureState?.tool === 'rebuild') rebuildEscape(); else if (app.viewport.measureState) measureEscape(); else if (app.viewport.snapState) stopFaceSnap(); else if (app.viewport.isolate) isolate(true); else app.select([]); return; }
    if (!ctrl && 'xyz'.includes(k) && k.length === 1 && app.viewport.snapState?.mode === 'axis') {
      if (!app.viewport.axisSnapToOrigin('xyz'.indexOf(k))) app.message('info', 'Axis snap: first click the selected object, then press X, Y or Z.');
      return;
    }
    if (e.key === 'Enter' && !e.target.closest?.('button') && rebuildEnter()) { e.preventDefault(); return; }
    if (!ctrl && k === 'u') return run('rebuild');
    if (!ctrl && k === 'b') return run('dropToBed');
    if (!ctrl && k === 'l') return run('layFlat');
    if (!ctrl && k === 'h') return run('isolate');
    if (!ctrl && k === 'g') return run('toggleGhosts');
    // the arrows go through the object list when it has the focus, else they move the selection
    if (e.target.closest?.('#tree-panel') && treeKey($('tree'), app, e)) { e.preventDefault(); return; }
    const nudge = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 1], ArrowDown: [1, -1], PageUp: [2, 1], PageDown: [2, -1] }[e.key];
    if (nudge && !ctrl && app.selection.length) { e.preventDefault(); keyNudge(nudge[0], nudge[1], e.shiftKey); return; }
    if (!ctrl && k === 'm') { measure(); return; }
    if (!ctrl && k === 's') { faceSnap(); return; }
    if (!ctrl && k === 'a') { faceSnap('axis'); return; }
    if (!ctrl && k === 'f') { app.viewport.fit(); }
    if (!ctrl && k === 't') gizmoCommand('move');
    if (!ctrl && k === 'r') gizmoCommand('rotate');
  });

  // a click gives the keys to the object list, or to the viewport
  $('tree').addEventListener('pointerdown', (e) => { if (e.target.tagName !== 'INPUT') $('tree').focus({ preventScroll: true }); });
  app.viewport.renderer.domElement.addEventListener('pointerdown', () => { if (document.activeElement?.closest?.('#tree-panel')) document.activeElement.blur(); });

  // the object tree's filter
  const filter = $('tree-filter'), clear = $('tree-filter-clear');
  const setFilter = (v) => { app.treeFilter = v; clear.hidden = !v; renderTree($('tree'), app); };
  filter.addEventListener('input', () => setFilter(filter.value.trim()));
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { filter.value = ''; setFilter(''); filter.blur(); }
    if (e.key === 'ArrowDown' && treeKey($('tree'), app, e)) { e.preventDefault(); $('tree').focus({ preventScroll: true }); }
    if (e.key === 'Enter') {
      // Enter: select the first match
      const first = document.querySelector('#tree .row:not(.dim)');
      if (first) app.select([Number(first.dataset.id)]);
    }
  });
  clear.addEventListener('click', () => { filter.value = ''; setFilter(''); $('tree').focus({ preventScroll: true }); });

  window.addEventListener('beforeunload', (e) => {
    if (app.file.dirty && !B.isDesktop) { e.preventDefault(); e.returnValue = ''; }
  });
}


/** Move / Rotate: ends a click tool (face, axis snap, measure) if one is running. */
function gizmoCommand(mode) {
  const tool = app.viewport.measureState || app.viewport.snapState;
  if (app.viewport.measureState?.tool === 'rebuild') stopRebuild();
  if (app.viewport.measureState) stopMeasure();
  if (app.viewport.snapState) stopFaceSnap();
  setPref('gizmo', !tool && app.prefs.gizmo === mode ? 'off' : mode);
}

/** File → Open recent. */
function recentItems() {
  const list = app.prefs.recent || [];
  if (!list.length) return [{ heading: 'No recent projects yet' }];
  return [
    ...list.map((path) => ({ cmd: 'openRecent', path, icon: '📄', label: path.split(/[\\/]/).pop().replace(/\.scad$/i, ''), detail: path.replace(/[\\/][^\\/]*$/, ''), hint: path })),
    '-',
    { cmd: 'toggleReopen', label: 'Open the last project at start-up', check: () => !!app.prefs.reopenLast },
  ];
}
