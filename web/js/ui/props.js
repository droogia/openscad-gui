// Properties of the selected object (spec §5.2, §9.2).

import { checkExpr, commaParts, valueField } from './value-editor.js';
import { h, formDialog, promptText } from './dom.js';
import { parseScad, ScadSyntaxError } from '../core/scadparse.js';
import { print, num, parse, truthy } from '../core/expr.js';
import * as M from '../core/model.js';
import { editInTab } from './profile-editor.js';
import { setPref } from './layout.js';
import { loopButtons } from './param-insert.js';

const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+v.toFixed(4)));

export function renderProps(el, app) {
  const { project, selection } = app;
  el.replaceChildren();
  if (!selection.length) {
    el.append(h('div', { class: 'note', text: 'Select an object in the tree or in the viewport. Ctrl+click selects several.' }));
    return;
  }
  if (selection.length > 1) {
    const names = selection.map((id) => M.find(project, id)?.node.name).filter(Boolean);
    el.append(
      h('div', { class: 'note', text: `${selection.length} objects selected: ${names.join(', ')}` }),
      h('div', { class: 'note', text: M.siblings(project, selection)
        ? 'Use the Combine menu (Union, Difference, Group, …) to combine them. For Difference, the first one in the tree is the base.'
        : 'They are in different groups: move them into the same group to combine them.' }),
    );
    // move them all together (the move gizmo works on all of them too)
    el.append(h('h4', {}, 'Move all ', h('small', { text: `— world axes, by the translation step (${app.prefs.translateStep}; Shift: ×10)` })));
    ['X', 'Y', 'Z'].forEach((a, k) => {
      const go = (sign) => (e) => { const v = [0, 0, 0]; v[k] = sign * app.prefs.translateStep * (e.shiftKey ? 10 : 1); app.moveAll(v); };
      el.append(h('div', { class: 'prop' },
        h('label', { class: `ax-${a.toLowerCase()}`, text: a }),
        h('span', { class: 'tools' },
          h('button', { class: `arrow ax-${a.toLowerCase()}`, title: `Move all −${a}`, onclick: go(-1) }, ['←', '↗', '↓'][k]),
          h('button', { class: `arrow ax-${a.toLowerCase()}`, title: `Move all +${a}`, onclick: go(1) }, ['→', '↙', '↑'][k])),
        h('span')));
    });
    alignSection(el, app);
    return;
  }
  const f = M.find(project, selection[0]);
  if (!f) return;
  const n = f.node;
  const loops = n.type === 'module' ? null : loopButtons(app, n);
  if (loops) el.append(loops);
  const box = h('div', { class: 'props' });
  el.append(box);

  // ---- identity
  box.append(h('h4', { text: 'Object' }));
  const name = h('input', { type: 'text', value: n.name });
  name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== n.name) app.commit('Rename', () => { n.name = v; }); });
  box.append(row('Name', name));
  // the note: comment lines written above the object's name in the .scad
  const note = h('textarea', { class: 'note-box', rows: String(Math.min(6, Math.max(2, (n.note || '').split('\n').length))), spellcheck: 'false',
    placeholder: 'comment lines written above it in the .scad',
    title: 'A note: written as // comment lines above the object (its name is the last line). Empty: none.' });
  note.value = n.note || '';
  note.addEventListener('change', () => {
    const v = note.value.replace(/\s+$/, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n');
    if (v === (n.note || '')) return;
    app.commit(v ? 'Note' : 'No note', () => { if (v) n.note = v; else delete n.note; });
  });
  box.append(row('Note', note));
  if (n.type === 'instance') {
    const def = (app.project.modules || []).find((m) => m.id === n.module);
    box.append(row('Type', h('span', { text: 'Linked copy' })));
    const sel = h('select', {}, (app.project.modules || []).map((m) => h('option', { value: m.id, selected: m.id === n.module ? 'selected' : null }, m.name)));
    sel.addEventListener('change', () => app.commit('Change shape', () => { n.module = Number(sel.value); }));
    box.append(row('Shape', sel));
    box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
      h('button', { title: 'Select the shape definition to change it (all its copies follow)', onclick: () => def && app.select([def.id]) }, 'Edit the shape'),
      h('button', { title: 'Replace this linked copy by an ordinary copy of the shape', onclick: () => app.makeIndependent(n) }, 'Make independent'))));
  } else if (n.type === 'module') {
    const k = M.instancesOf(app.project, n.id);
    box.append(row('Type', h('span', { text: 'Shape (OpenSCAD module)' })));
    const nm = h('input', { type: 'text', value: n.name });
    nm.addEventListener('change', () => {
      const v = nm.value.trim();
      const err = M.validateModuleName(app.project, v, n.id);
      if (err) { nm.value = n.name; app.message('error', `Shape name: ${err}`); return; }
      if (v !== n.name) app.commit('Rename shape', () => { n.name = v; });
    });
    box.querySelector('input').closest('.prop').replaceWith(row('Name', nm));
    box.append(h('div', { class: 'note', text: `Used by ${k.length} linked cop${k.length === 1 ? 'y' : 'ies'}. The objects inside are the shape: change them and every copy follows. Add objects while this shape is selected to put them inside.` }));
    box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
      h('button', { disabled: k.length ? null : true, onclick: () => app.select(k.map((x) => x.id)) }, 'Select the copies'))));
    return;
  } else if (n.type === 'for') {
    box.append(row('Type', h('span', { text: 'For loop' })));
  } else if (n.type === 'mirror') {
    box.append(row('Type', h('span', { text: 'Mirror' })));
    const ax = h('select', {}, ['x', 'y', 'z'].map((a) => h('option', { value: a, selected: a === n.axis ? 'selected' : null }, `${a.toUpperCase()} — across the ${a === 'x' ? 'YZ' : a === 'y' ? 'XZ' : 'XY'} plane`)));
    ax.addEventListener('change', () => app.commit('Mirror axis', () => { n.axis = ax.value; }));
    box.append(row('Axis', ax));
    box.append(flags([check('Keep the original', n.keep, (v) => app.commit('Mirror: keep the original', () => { n.keep = v; }))]));
    box.append(h('div', { class: 'note', text: 'The plane goes through this group’s origin: move the group to move the plane.' }));
  } else if (n.type === 'scale') {
    box.append(row('Type', h('span', { text: 'Scale' })));
    box.append(h('h4', { text: 'Factors' }));
    ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `scale.${a.toLowerCase()}`, () => n.factor[i], (e) => { n.factor[i] = e; }, { arrows: 'factor', axis: a.toLowerCase() })));
  } else if (n.type === 'resize') {
    // v004.0: resize(newsize, auto)
    box.append(row('Type', h('span', { text: 'Resize' })));
    const info = app.scene.nodes.get(n.id);
    const from = info && info.resizeFrom;
    box.append(h('h4', {}, 'New size ', h('small', { text: `— 0: as it is${from ? `; now ${from.map((v) => fmt(v)).join(' × ')} mm` : ''}` })));
    ['X', 'Y', 'Z'].forEach((a, i) => {
      const k = a.toLowerCase();
      const auto = h('input', { type: 'checkbox', checked: !!n.auto[i] });
      auto.addEventListener('change', () => app.commit(`Resize: auto ${a}`, () => { n.auto[i] = auto.checked; }));
      box.append(exprRow(app, n, a, `resize.${k}`, () => n.size[i], (e) => { n.size[i] = e; }, { arrows: 'size', axis: k, title: `Size along ${a} (mm). 0: unchanged — or, with auto, scaled like the largest of the other sizes given` }));
      box.append(flags([h('label', { class: 'mv-check', title: `With ${a} at 0: scaled in proportion (by the largest factor of the sizes given)` }, auto, ` auto ${a}`)]));
    });
    if (from) box.append(flags([h('button', { title: 'Write the present size in the three fields, then change the one you want', onclick: () => app.commit('Resize: present size', () => { n.size = from.map((v) => num(+v.toFixed(3))); }) }, '⟲ Present size')]));
    box.append(h('div', { class: 'note', text: 'OpenSCAD scales what is inside so that its box gets these sizes (about this object’s origin).' }));
  } else if (M.SWITCHABLE.includes(n.type)) {
    const sel = h('select', {}, M.SWITCHABLE.map((t) => h('option', { value: t, selected: t === n.type ? 'selected' : null }, M.TYPE_LABEL[t])));
    sel.addEventListener('change', () => app.commit('Change operation', () => { n.type = sel.value; }));
    box.append(row('Type', sel));
    if (n.type === 'difference') box.append(h('div', { class: 'note', text: 'The first child is the base; the others are subtracted from it. Use ▲ ▼ in the tree header to change the order.' }));
    if (n.type === 'hull') box.append(h('div', { class: 'note', text: 'The convex envelope of the objects inside (shown as ghosts).' }));
    if (n.type === 'minkowski') box.append(h('div', { class: 'note', text: 'Each object is swept around the others: a cube with a small sphere gives rounded edges. The viewport shows the result for convex shapes; with concave ones OpenSCAD’s result is smaller.' }));
  } else {
    box.append(row('Type', h('span', { text: n.regular ? 'Regular prism (cylinder)' : M.TYPE_LABEL[n.type] })));
  }
  if (n.type !== 'module') {
    // color(…): OpenSCAD shows it in its preview; the viewport tints the object
    const col = h('input', { type: 'text', value: n.color || '', placeholder: 'none — "red", "#ff8800", [1, 0.5, 0]', spellcheck: 'false',
      title: 'OpenSCAD color(): a name or "#rrggbb" in quotes, or [r, g, b] from 0 to 1 (optional alpha: "red", 0.5). Empty: no color.' });
    col.addEventListener('change', () => {
      let v = col.value.trim();
      if (/^#?[0-9a-f]{6}$/i.test(v)) v = `"${v.startsWith('#') ? v : `#${v}`}"`;          // a bare hex code
      else if (/^[a-z]+$/i.test(v)) v = `"${v}"`;                                           // a bare name
      if (v === (n.color || '')) return;
      app.commit(v ? 'Color' : 'No color', () => { if (v) n.color = v; else delete n.color; });
    });
    box.append(row('Color', col));
    // a condition: if (…) around the object, e.g. part == "lid"
    const cond = h('input', { type: 'text', value: n.condition ? print(n.condition) : '', list: 'param-names', spellcheck: 'false',
      placeholder: 'always — e.g. part == "lid"', title: 'OpenSCAD if (…): the object is in the model only when this is true (parameters, == != < > && || !). Empty: always.' });
    valueField(cond, { ev: (e) => M.valueOf(app.project, e, app.scene.nodes.get(n.id)?.scope || null), scope: M.scopeOf(app.project, n.id, 'condition') });
    cond.addEventListener('change', () => {
      const t = cond.value.trim();
      if (!t) { if (n.condition) app.commit('No condition', () => { delete n.condition; }); return; }
      app.setExpression('Condition', t, null, (e) => { n.condition = e; }, M.scopeOf(app.project, n.id, 'condition'));
    });
    let state = '';
    if (n.condition) {
      try { state = truthy(M.valueOf(app.project, n.condition, app.scene.nodes.get(n.id)?.scope || null)) ? '= shown' : '= not in the model'; }
      catch (e) { state = `error: ${e.message}`; }
    }
    const off = app.scene.nodes.get(n.id)?.inactive;
    box.append(row('Show when', h('span', { class: 'wide' }, cond, h('span', { class: 'val', text: state, title: state || null }),
      h('button', { class: 'small', text: 'Show it', disabled: off ? null : true, title: off ? 'Show this branch: set the parameters its condition needs (also right-click in the tree)' : 'The object is in the model already', onclick: () => app.run('showBranch', { id: n.id }) }))));
    // OpenSCAD's # (highlight) and % (background) modifiers
    const md = h('select', { title: 'OpenSCAD modifier: # shows the object highlighted in OpenSCAD’s preview; % shows it as a background ghost and leaves it out of the model' },
      [['', 'none'], ['#', '#  highlight'], ['%', '%  background (not in the model)']].map(([v, t]) => h('option', { value: v, selected: (n.modifier || '') === v ? 'selected' : null }, t)));
    md.addEventListener('change', () => app.commit('Modifier', () => { if (md.value) n.modifier = md.value; else delete n.modifier; }));
    box.append(row('Modifier', md));
  }
  box.append(flags([
    check('Visible', n.visible, (v) => app.commit(v ? 'Show' : 'Hide', () => { n.visible = v; })),
    n.children && n.type !== 'module' ? check('Locked', M.isLocked(n), (v) => app.commit(v ? 'Lock' : 'Unlock', () => { n.locked = v; })) : null,
  ].filter(Boolean)));
  if (n.children) {
    box.append(h('div', { class: 'note', text: M.isLocked(n)
      ? 'Locked: the parts inside move and turn only together (the viewport picks the whole; their sizes can still be changed from the object tree).'
      : 'Unlocked: its parts can be moved and turned one by one (double-click in the viewport to reach them).' }));
  }
  const lock = M.lockedBy(app.project, n.id);
  if (lock) box.append(h('div', { class: 'note locked', text: `🔒 Inside the locked group “${lock.name}”: it moves only with the group. Untick Locked there to move it on its own.` }));

  // ---- shape
  if (n.type === 'cube') {
    box.append(h('h4', { text: 'Size' }));
    ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `size.${a.toLowerCase()}`, () => n.size[i], (e) => { n.size[i] = e; }, { arrows: 'size', axis: a.toLowerCase() })));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
  }
  if (n.type === 'cylinder') {
    box.append(h('h4', {}, n.regular ? 'Regular prism ' : 'Cylinder', n.regular ? h('small', { text: '— a cylinder with one facet per side; radius to the corners' }) : null));
    if (n.regular) box.append(exprRow(app, n, 'Sides', 'fn', () => n.fn, (e) => { n.fn = e; }, { title: 'Number of sides (3 or more)' }));
    box.append(exprRow(app, n, 'Height', 'h', () => n.h, (e) => { n.h = e; }, { arrows: 'size' }));
    const word = n.diameter ? 'Diameter' : 'Radius';
    if (n.taper) {
      box.append(exprRow(app, n, `${word} 1`, 'r1', () => n.r1, (e) => { n.r1 = e; }, { title: 'Bottom', arrows: 'size' }));
      box.append(exprRow(app, n, `${word} 2`, 'r2', () => n.r2, (e) => { n.r2 = e; }, { title: 'Top', arrows: 'size' }));
    } else {
      box.append(exprRow(app, n, word, 'r', () => n.r, (e) => { n.r = e; }, { arrows: 'size' }));
    }
    box.append(flags([
      check('Diameter', n.diameter, (v) => app.commit('Radius / diameter', () => convertDiameter(n, v))),
      check('Different top/bottom', n.taper, (v) => app.commit('Taper', () => { if (v && !n.taper) { n.r1 = n.r; n.r2 = n.r; } if (!v && n.taper) n.r = n.r1; n.taper = v; })),
      check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; })),
    ]));
    if (!n.regular) box.append(fnRow(app, n));
    else regularReadout(box, app, n);
  }
  if (n.type === 'sphere') {
    box.append(h('h4', { text: 'Sphere' }));
    box.append(exprRow(app, n, n.diameter ? 'Diameter' : 'Radius', 'r', () => n.r, (e) => { n.r = e; }, { arrows: 'size' }));
    box.append(flags([check('Diameter', n.diameter, (v) => app.commit('Radius / diameter', () => convertDiameter(n, v)))]));
    box.append(fnRow(app, n));
  }

  if (n.type === 'torus') {
    box.append(h('h4', { text: 'Torus' }));
    box.append(exprRow(app, n, 'Ring R', 'r', () => n.r, (e) => { n.r = e; }, { arrows: 'size', title: 'Radius of the ring (centre of the tube)' }));
    box.append(exprRow(app, n, 'Tube r', 'r2', () => n.r2, (e) => { n.r2 = e; }, { arrows: 'size', title: 'Radius of the tube' }));
    box.append(fnRow(app, n));
  }
  if (n.type === 'prism') {
    box.append(h('h4', { text: 'Prism' }, ));
    box.append(exprRow(app, n, 'Height', 'h', () => n.h, (e) => { n.h = e; }, { arrows: 'size' }));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
    extrudeRows(box, app, n);
    offsetRow(box, app, n);
    pointsSection(box, app, n, 'Polygon', 'Corners in the XY plane, in order around the outline.');
  }
  if (n.type === 'revolve') {
    box.append(h('h4', { text: 'Revolved profile' }));
    box.append(exprRow(app, n, 'Angle', 'angle', () => n.angle, (e) => { n.angle = e; }, { title: 'How far the profile turns around Z (360 = a full turn)' }));
    box.append(fnRow(app, n));
    offsetRow(box, app, n);
    pointsSection(box, app, n, 'Profile', 'x = distance from the Z axis (0 or more), y = height. The outline is turned around Z.');
  }
  if (n.type === 'text') {
    box.append(h('h4', {}, 'Text ', h('small', { text: '— the viewport shows a box of about the right size; Render shows the real letters' })));
    const t = h('input', { type: 'text', value: n.text });
    t.addEventListener('change', () => { if (t.value !== n.text) app.commit('Text', () => { n.text = t.value; }); });
    box.append(row('Text', t));
    box.append(exprRow(app, n, 'Size', 'size', () => n.size, (e) => { n.size = e; }, { arrows: 'size', title: 'Letter size (about the height of capitals)' }));
    box.append(exprRow(app, n, 'Height', 'h', () => n.h, (e) => { n.h = e; }, { arrows: 'size', title: 'Extrusion height' }));
    const font = h('input', { type: 'text', value: n.font, list: 'font-names', title: 'Font name as OpenSCAD knows it; add :style=Bold for bold' });
    font.addEventListener('change', () => { if (font.value !== n.font) app.commit('Font', () => { n.font = font.value.trim(); }); });
    const choose = h('button', { title: 'Choose among the fonts of this computer, with a preview', onclick: async () => {
      const { pickFont } = await import('./fonts.js');
      const f = await pickFont(n.font, n.text);
      if (f && f !== n.font) app.commit('Font', () => { n.font = f; });
    } }, 'Choose…');
    box.append(row('Font', h('div', { class: 'font-field' }, font, choose)));
    const sel = (value, opts, set) => {
      const x = h('select', {}, opts.map((o) => h('option', { value: o, selected: o === value ? 'selected' : null }, o)));
      x.addEventListener('change', () => app.commit('Text alignment', () => set(x.value)));
      return x;
    };
    box.append(row('Align H', sel(n.halign, ['left', 'center', 'right'], (v) => { n.halign = v; })));
    box.append(row('Align V', sel(n.valign, ['baseline', 'bottom', 'center', 'top'], (v) => { n.valign = v; })));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
  }
  if (n.type === 'import') {
    box.append(h('h4', {}, 'Imported STL ', h('small', { text: '— path relative to the .scad file, or absolute' })));
    const f = h('input', { type: 'text', value: n.file, placeholder: 'part.stl' });
    f.addEventListener('change', () => { const v = f.value.trim(); if (v !== n.file) app.commit('Import file', () => { n.file = v; }); });
    box.append(row('File', f));
    box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
      h('button', { onclick: () => app.chooseImport(n) }, 'Browse…'),
      h('button', { onclick: () => app.reloadImport(n), title: 'Read the file again' }, 'Reload'),
      n.modifier === '%' ? h('button', { onclick: () => app.run('rebuild'), title: 'Make primitives over it by clicking its faces and holes (U)' }, 'STL rebuild…') : null)));
    box.append(flags([check('Template (see-through, to rebuild over; not in the model)', n.modifier === '%', (v) => app.commit(v ? 'Template' : 'Not a template', () => { if (v) n.modifier = '%'; else delete n.modifier; }))]));
    const info = app.scene.nodes.get(n.id);
    if (info && info.placeholder) box.append(h('div', { class: 'note', text: 'Not loaded: a 10 mm placeholder cube is shown.' }));
    else if (info && info.mesh) box.append(h('div', { class: 'readout', text: `${info.mesh.indices.length / 3} triangles` }));
    scaleSection(box, app, n, info);
  }
  if (n.type === 'drawing' || n.type === 'surface') fileSection(box, app, n);
  if (n.type === 'drawing') {
    box.append(h('h4', { text: 'Extrusion' }));
    box.append(exprRow(app, n, 'Height', 'h', () => n.h, (e) => { n.h = e; }, { arrows: 'size' }));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
    extrudeRows(box, app, n);
    offsetRow(box, app, n);
  }
  if (n.type === 'surface') {
    box.append(h('h4', {}, 'Relief ', h('small', { text: '— lighter pixels are higher (black: the base)' })));
    const px = n.px;
    const sizeRow = (a, i) => exprRow(app, n, `Size ${a}`, `surface.${a.toLowerCase()}`, () => (n.size ? n.size[i] : null), (e) => {
      if (!px) return;
      if (!e) n.size = null;
      else { n.size = n.size || [num(px[0] - 1), num(px[1] - 1)]; n.size[i] = e; }
    }, { allowEmpty: true, placeholder: px ? `${px[i] - 1} (1 mm per pixel)` : 'choose the file', readOnly: !px, arrows: 'size',
      title: 'Size of the relief in mm, from the first to the last pixel. Empty: 1 mm per pixel (as surface() alone)' });
    box.append(sizeRow('X', 0), sizeRow('Y', 1));
    if (px && n.size) {
      box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {}, h('button', {
        title: 'Size Y from size X, with the picture’s proportions',
        onclick: () => app.commit('Height map size', () => { let x; try { x = app.ev(n.size[0]); } catch { return; } n.size[1] = num(+((x * (px[1] - 1)) / (px[0] - 1)).toFixed(3)); }),
      }, '⇕ Y from X (picture proportions)'))));
    }
    box.append(exprRow(app, n, 'Height', 'depth', () => n.depth, (e) => { n.depth = e; }, { arrows: 'size', step: 0.1,
      title: 'Height of white above black, in mm' }));
    box.append(flags([
      check('Inverted', n.invert, (v) => app.commit('Invert', () => { n.invert = v; }), 'Darker is higher'),
      check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }), 'Centred on X and Y (Z unchanged)'),
    ]));
    box.append(h('div', { class: 'note', text: 'Like OpenSCAD, a base under the darkest pixel is added: 1/100 of the height thick. Large pictures are shown smaller in the viewport; OpenSCAD uses every pixel (slow over a few hundred pixels per side).' }));
  }
  if (n.type === 'libcall') libSection(box, app, n);
  if (n.type === 'code') codeSection(box, app, n);
  if (n.type === 'for') loopSection(box, app, n);

  // ---- placement
  const space = f.parent ? `in the space of “${f.parent.name}”` : 'world coordinates';
  const ro = { readOnly: !!lock };
  box.append(h('h4', {}, 'Translation ', h('small', { text: n.type === 'for' ? `— in every iteration, may use ${n.variable}` : `— ${space}` })));
  ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `translate.${a.toLowerCase()}`, () => n.translate[i], (e) => { n.translate[i] = e; }, { arrows: 'move', axis: a.toLowerCase(), ...ro })));
  box.append(h('h4', {}, 'Rotation ', h('small', { text: n.type === 'for' ? `— in every iteration, may use ${n.variable}` : '— degrees, about its own origin (X, then Y, then Z)' })));
  ['X', 'Y', 'Z'].forEach((a, i) => box.append(exprRow(app, n, a, `rotate.${a.toLowerCase()}`, () => n.rotate[i], (e) => { n.rotate[i] = e; }, { arrows: 'rotate', axis: a.toLowerCase(), ...ro })));

  if (!lock) alignSection(box, app);

  // ---- world readout
  const info = app.scene.nodes.get(n.id);
  if (info) {
    const w = info.world;
    const b = M.worldBounds(app.scene, n);
    box.append(h('h4', { text: 'World' }));
    box.append(h('div', { class: 'readout', text: `origin  [${[w[12], w[13], w[14]].map(fmt).join(', ')}]` }));
    if (b) {
      box.append(h('div', { class: 'readout', text: `min     [${b.min.map(fmt).join(', ')}]\nmax     [${b.max.map(fmt).join(', ')}]\nsize    [${b.max.map((v, k) => fmt(v - b.min[k])).join(', ')}]` }));
    }
  }
}

function row(label, control, extra = null) {
  return h('div', { class: 'prop' }, h('label', { text: label }), control, extra || h('span'));
}

function flags(items) {
  return h('div', { class: 'prop flags' }, h('label'), h('span', {}, items));
}

function check(label, value, onChange, title = null) {
  const c = h('input', { type: 'checkbox', checked: value });
  c.addEventListener('change', () => onChange(c.checked));
  return h('label', { title }, c, ' ', label);
}

/** A radius ↔ diameter switch keeps the size: wrap the expressions in * 2 or / 2. */
function convertDiameter(n, toDiameter) {
  if (n.diameter === toDiameter) return;
  const conv = (e) => {
    if (e.t === 'num') return num(toDiameter ? e.v * 2 : e.v / 2);
    return { t: 'bin', op: toDiameter ? '*' : '/', a: e.t === 'bin' ? { t: 'paren', a: e } : e, b: num(2) };
  };
  for (const k of ['r', 'r1', 'r2']) if (n[k]) n[k] = conv(n[k]);
  n.diameter = toDiameter;
}

/** The file of a drawing or a height map (v004.0): name, Browse…, Reload, what was read. */
function fileSection(box, app, n) {
  const png = n.type === 'surface';
  box.append(h('h4', {}, png ? 'Picture ' : 'Drawing ', h('small', { text: '— linked: OpenSCAD reads the file; path relative to the .scad file, or absolute' })));
  const f = h('input', { type: 'text', value: n.file, placeholder: png ? 'relief.png' : 'logo.svg' });
  f.addEventListener('change', () => { const v = f.value.trim(); if (v !== n.file) app.commit('File', () => { n.file = v; }); });
  box.append(row('File', f));
  box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
    h('button', { onclick: () => app.chooseFile(n) }, 'Browse…'),
    h('button', { onclick: () => app.reloadImport(n), title: 'Read the file again (after changing it in another program)' }, 'Reload'))));
  const info = app.scene.nodes.get(n.id);
  if (info && info.pending) box.append(h('div', { class: 'note', text: 'Reading the file…' }));
  else if (info && info.placeholder) box.append(h('div', { class: 'note', text: 'Not loaded: a 10 mm placeholder cube is shown.' }));
  else if (png && n.px) box.append(h('div', { class: 'readout', text: `${n.px[0]} × ${n.px[1]} pixels${info && info.approximate ? ' — shown from a smaller copy' : ''}` }));
}

/** Prism (v004.0): twist, top scale (one factor or X and Y), slices — greyed when they do not apply. */
function extrudeRows(box, app, n) {
  box.append(exprRow(app, n, 'Twist °', 'twist', () => n.twist, (e) => { n.twist = e; }, {
    allowEmpty: true, placeholder: 'none', arrows: 'size', step: 5, start: 0, title: 'Degrees the top turns, clockwise seen from above (as OpenSCAD). Empty: no twist',
  }));
  const sx = exprRow(app, n, 'Top scale', 'scaleTop.x', () => (n.scaleTop ? n.scaleTop[0] : null), (e) => { n.scaleTop = e ? [e, n.scaleTop ? n.scaleTop[1] : null] : null; }, {
    allowEmpty: true, placeholder: '1', arrows: 'factor', step: 0.1, start: 1, title: 'The top is this size of the bottom (0.5: half; 0: a point). Empty: the same size',
  });
  const sy = exprRow(app, n, 'Top scale Y', 'scaleTop.y', () => (n.scaleTop ? n.scaleTop[1] : null), (e) => { if (n.scaleTop) n.scaleTop[1] = e; }, {
    allowEmpty: true, placeholder: n.scaleTop ? 'same as X' : '1', readOnly: !n.scaleTop, arrows: 'factor', step: 0.1, start: n.scaleTop ? 1 : null, title: 'A different top scale along Y (the first one is then along X). Empty: the same as X',
  });
  const sl = exprRow(app, n, 'Slices', 'slices', () => n.slices, (e) => { n.slices = e; }, {
    allowEmpty: true, placeholder: 'auto', readOnly: !n.twist && !n.scaleTop && !n.slices, arrows: 'size', step: 1,
    title: 'Steps from the bottom to the top of a twist or a scale. Empty: as OpenSCAD chooses (from the twist and $fn / $fa / $fs)',
  });
  box.append(sx, sy, sl);
}

const OFFSET_MODES = [['', 'none'], ['r', 'round (r)'], ['round', 'round all'], ['delta', 'sharp (delta)'], ['chamfer', 'chamfer']];

/** Offset (v004.0) of a prism / revolved profile: the outline grows (or shrinks, negative) before it is extruded. */
function offsetRow(box, app, n) {
  const o = n.offset;
  const mode = h('select', { title: 'OpenSCAD’s offset() around the outline. Round (r): the corners pointing outwards round when growing, inwards when shrinking. Round all: every corner rounded, written as offset(r = -d) offset(r = 2 * d). Sharp (delta), chamfer (cut corners). For a clearance: a parameter such as gap' },
    OFFSET_MODES.map(([v, l]) => h('option', { value: v, selected: (o ? o.mode : '') === v ? 'selected' : null }, l)));
  mode.addEventListener('change', () => app.commit('Offset', () => {
    n.offset = mode.value ? { mode: mode.value, v: o ? o.v : num(0.2) } : null;
  }));
  const value = exprRow(app, n, 'by', 'offset', () => (o ? o.v : null), (e) => { if (n.offset && e) n.offset.v = e; }, {
    placeholder: '0.2', readOnly: !o, arrows: o ? 'size' : null, step: 0.1, title: 'mm (negative: smaller). A parameter such as gap makes a clearance that follows it',
  });
  box.append(row('Offset', mode), value);
}

function fnRow(app, n) {
  const fn = exprRow(app, n, '$fn', 'fn', () => n.fn, (e) => { n.fn = e; }, {
    allowEmpty: true, placeholder: 'global', title: 'Facet count. Empty: use the global $fn (Customizer panel)',
  });
  if (!n.fa && !n.fs) return fn;
  // $fa / $fs (from an opened file): used when there is no $fn
  const out = h('div', { class: 'rows' }, fn);
  for (const [k, label, title] of [['fa', '$fa', 'Minimum angle of a facet (degrees); used when $fn is empty. Empty: removed'], ['fs', '$fs', 'Minimum size of a facet; used when $fn is empty. Empty: removed']]) {
    if (n[k]) out.append(exprRow(app, n, label, k, () => n[k], (e) => { if (e) n[k] = e; else delete n[k]; }, { allowEmpty: true, title }));
  }
  return out;
}

const ARROWS = {
  move: { x: ['←', '→'], y: ['↗', '↙'], z: ['↓', '↑'] }, // Y: as seen in the default view
  rotate: { x: ['↻', '↺'], y: ['↻', '↺'], z: ['↻', '↺'] },
  size: ['−', '+'],
  factor: ['−', '+'],
};

function arrowTitle(kind, axis, sign, step) {
  const A = axis ? axis.toUpperCase() : '';
  if (kind === 'move') return `${sign < 0 ? '−' : '+'}${step} along ${A}`;
  if (kind === 'rotate') return `${sign < 0 ? '−' : '+'}${step}° about ${A} (${sign < 0 ? 'clockwise' : 'counter-clockwise'} seen from +${A})`;
  if (kind === 'factor') return `${sign < 0 ? 'Smaller' : 'Larger'} factor by ${step}`;
  return `${sign < 0 ? 'Smaller' : 'Larger'} by ${step}`;
}

/**
 * An expression input with its evaluated value, "make parameter" and optional arrow
 * buttons (hold to repeat, Shift = ×10).
 */
function exprRow(app, n, label, key, get, set, opts = {}) {
  const cur = get();
  const input = h('input', { type: 'text', 'data-key': key, value: cur ? print(cur) : '', list: 'param-names', placeholder: opts.placeholder || '', title: opts.title || null, disabled: opts.readOnly ? true : null });
  if (!opts.readOnly) valueField(input, { ev: app.evFor(n), scope: M.scopeOf(app.project, n.id, key) });
  const val = h('span', { class: 'val' });
  let curValue = null;
  if (cur) {
    try { curValue = app.evFor(n)(cur); val.textContent = `= ${fmt(curValue)}`; val.title = val.textContent; } catch (e) { val.textContent = 'error'; val.title = e.message; val.classList.add('bad'); input.classList.add('bad'); }
  }
  const commit = () => {
    const text = input.value.trim();
    if (cur && text === print(cur)) return;
    if (!text) {
      if (opts.allowEmpty) { app.commit(`Change ${label}`, () => set(null)); return; }
      input.value = cur ? print(cur) : '';
      return;
    }
    // a plain number typed as a rotation angle is reduced modulo 360
    const setter = opts.arrows === 'rotate' ? (e, p) => set(e.t === 'num' ? num(M.wrapAngle(e.v)) : e, p) : set;
    app.setExpression(`${n.name} · ${label}`, text, curValue, setter, M.scopeOf(app.project, n.id, key));
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = cur ? print(cur) : ''; input.blur(); } });

  const tools = [];
  if (opts.arrows && !cur && opts.start != null && !opts.readOnly) {
    // an empty value (v004.0): − / + start it from its default (twist 0, scale 1)
    const step = opts.step ?? (opts.arrows === 'factor' ? 0.1 : app.prefs.translateStep);
    [-1, 1].forEach((sign, i) => {
      tools.push(h('button', { class: 'arrow', title: `Start at ${fmt(opts.start + sign * step)} (Shift ×10)`,
        onclick: (e) => app.commit(`${n.name} · ${label}`, () => set(num(+(opts.start + sign * step * (e.shiftKey ? 10 : 1)).toFixed(6)))) }, ARROWS[opts.arrows === 'factor' ? 'factor' : 'size'][i]));
    });
  }
  if (opts.arrows && cur && !opts.readOnly) {
    const kind = opts.arrows;
    const icons = kind === 'size' || kind === 'factor' ? ARROWS[kind] : ARROWS[kind][opts.axis];
    const base = opts.step ?? (kind === 'rotate' ? app.prefs.rotateStep : kind === 'factor' ? 0.1 : app.prefs.translateStep);
    [-1, 1].forEach((sign, i) => {
      const shiftText = kind === 'rotate' ? 'Shift: 90°' : 'Shift ×10';
      const b = h('button', { class: `arrow${opts.axis ? ` ax-${opts.axis}` : ''}`, title: `${arrowTitle(kind, opts.axis, sign, base)} — hold to repeat, ${shiftText}` }, icons[i]);
      const delta = (e) => sign * (kind === 'rotate' ? (e.shiftKey ? 90 : base) : base * (e.shiftKey ? 10 : 1));
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        // a value being typed in another field is committed first
        const active = document.activeElement;
        if (active && (active.matches('.ve-text') || (active.tagName === 'INPUT' && active.closest('#props')))) { active.blur(); return; }
        app.nudge(n.id, key, delta(e), true);
      });
      b.addEventListener('click', (e) => { if (e.detail === 0) app.nudge(n.id, key, delta(e), false); }); // keyboard
      tools.push(b);
    });
  }
  if (cur && !opts.readOnly) tools.push(h('button', { title: 'Make this value a named parameter', onclick: () => app.makeParameter(n, key, get, set) }, 'P'));
  return h('div', { class: 'prop' }, h('label', { text: label, class: opts.axis ? `ax-${opts.axis}` : null }), h('span', { class: 'expr' }, input, ...tools), val);
}

/** Align min / center / max along X, Y, Z (spec §7.1). */
function alignSection(box, app) {
  const multi = app.selection.length > 1;
  const ref = multi ? M.find(app.project, app.primary)?.node : null;
  box.append(h('h4', {}, 'Align ', h('small', { text: multi ? `— to “${ref ? ref.name : '?'}” (the last one selected)` : '— to the origin' })));
  const grid = h('div', { class: 'align-grid' }, h('span'), h('span', { text: 'Min' }), h('span', { text: 'Center' }), h('span', { text: 'Max' }));
  ['X', 'Y', 'Z'].forEach((a, k) => {
    grid.append(h('span', { class: `ax-${a.toLowerCase()}`, text: a }));
    for (const mode of ['min', 'center', 'max']) {
      grid.append(h('button', {
        title: multi
          ? `Move the others so that their ${mode} ${a} matches “${ref ? ref.name : ''}”`
          : `Move so that the object's ${mode} ${a} is 0${a === 'Z' && mode === 'min' ? ' (on the print bed)' : ''}`,
        onclick: () => app.align(k, mode),
      }, { min: a === 'Z' ? '⤓' : '⇤', center: '⇹', max: a === 'Z' ? '⤒' : '⇥' }[mode]));
    }
  });
  box.append(grid);
}

/** The loop itself: variable, values (spec: generic loop, ranges and ±pairs). */
function loopSection(box, app, n) {
  box.append(h('h4', {}, 'Loop ', h('small', { text: '— the objects inside are repeated' })));
  const v = h('input', { type: 'text', value: n.variable });
  v.addEventListener('change', () => {
    const to = v.value.trim();
    if (to && to !== n.variable) app.commit('Rename loop variable', (p) => M.renameLoopVar(p, n.id, to));
  });
  box.append(row('Variable', v));
  const mode = h('select', {},
    h('option', { value: 'range', selected: n.mode === 'range' ? 'selected' : null }, 'Range  [from : step : to]'),
    h('option', { value: 'pair', selected: n.mode === 'pair' ? 'selected' : null }, 'Pair  [−d, +d]'),
    h('option', { value: 'list', selected: n.mode === 'list' ? 'selected' : null }, 'List  [a, b, c, …]'));
  mode.addEventListener('change', () => app.commit('Loop values', () => {
    // a new list starts from the values the loop takes now
    if (mode.value === 'list' && !(n.values && n.values.length)) {
      try { n.values = M.loopValues(n, app.evFor(n, true)).slice(0, 20).map((x) => num(+x.toFixed(6))); } catch { n.values = [num(0), num(10)]; }
    }
    n.mode = mode.value;
  }));
  box.append(row('Values', mode));
  if (n.mode === 'list') {
    const inp = h('input', { type: 'text', value: (n.values || []).map(print).join(', '), list: 'param-names',
      title: 'Numbers or expressions separated by commas (parameters can be used)' });
    const info = { ev: app.evFor(n, true), scope: M.scopeOf(app.project, n.id) };
    valueField(inp, { ...info, check: (t) => { const all = commaParts(t).map((x) => checkExpr(app.project, x, info)), no = all.find((x) => x.error || x.info); return no || { value: `${all.length} value${all.length > 1 ? 's' : ''}: ${all.map((x) => x.value).join(', ')}` }; } });
    inp.addEventListener('change', () => {
      let values;
      try { values = commaParts(inp.value).map((x) => parse(x)); } catch (e) { inp.classList.add('bad'); inp.title = e.message; return; }
      if (!values.length) { inp.value = (n.values || []).map(print).join(', '); return; }
      app.commit('Loop values', () => { n.values = values; });
    });
    box.append(row('List', inp));
  } else if (n.mode === 'pair') {
    box.append(exprRow(app, n, '± d', 'value', () => n.value, (e) => { n.value = e; }));
  } else {
    box.append(exprRow(app, n, 'From', 'start', () => n.start, (e) => { n.start = e; }));
    box.append(exprRow(app, n, 'To', 'end', () => n.end, (e) => { n.end = e; }));
    box.append(exprRow(app, n, 'Step', 'step', () => n.step, (e) => { n.step = e; }));
  }
  let text;
  try {
    const vals = M.loopValues(n, app.evFor(n, true));
    text = `${vals.length} iteration${vals.length === 1 ? '' : 's'}: ${n.variable} = ${vals.slice(0, 8).map(fmt).join(', ')}${vals.length > 8 ? ', …' : ''}`;
  } catch (e) {
    text = `error: ${e.message}`;
  }
  box.append(h('div', { class: 'readout', text }));
}

/**
 * The points of a prism or revolved profile: its own, or a profile (a named list of points
 * shared by several objects, written once in the .scad).
 */
function pointsSection(box, app, n, title, hint) {
  const p = app.project;
  const profiles = p.profiles || [];
  box.append(h('h4', {}, `${title} `, h('small', { text: `— ${hint}` })));
  const src = h('select', { title: 'Its own points, or a profile: a named list of points that several objects can share (Customizer panel, Profiles)' },
    h('option', { value: '' }, 'its own points'),
    profiles.map((pr) => h('option', { value: pr.name, selected: pr.name === n.profile ? 'selected' : null }, `profile  ${pr.name}`)));
  if (n.profile && !M.findProfile(p, n.profile)) src.prepend(h('option', { value: n.profile, selected: 'selected' }, `profile  ${n.profile} (missing)`));
  src.addEventListener('change', () => {
    const v = src.value || null;
    if (v === (n.profile || null)) return;
    app.commit(v ? `${n.name} uses profile ${v}` : `${n.name}: own points`, (q) => M.useProfile(q, n.id, v));
  });
  box.append(row('Points', src));
  choiceRows(box, app, n);
  const pr = n.profile ? M.findProfile(p, n.profile) : null;
  box.append(flags([
    h('button', { title: 'Edit these points on the 2D canvas of the Profile tab', onclick: () => editInTab(n.profile ? { kind: 'profile', name: M.activeProfile(app.project, n) || n.profile } : { kind: 'node', id: n.id }) }, '✎ Profile tab'),
    n.profile
      ? h('button', { title: 'Give this object its own copy of the profile’s points (the profile stays for the others)', disabled: pr ? null : true, onclick: () => app.commit(`${n.name}: profile made inline`, (q) => M.makeInline(q, n.id)) }, 'Make inline')
      : h('button', { title: 'Turn these points into a named profile, written once in the .scad and usable by other objects', onclick: () => makeProfileDialog(app, n) }, 'Make profile…'),
  ]));
  if (n.profile) {
    if (!pr) { box.append(h('div', { class: 'note bad', text: `The profile ${n.profile} does not exist: choose another one, or add it in the Customizer panel.` })); return; }
    const k = M.profileUsers(p, pr.name).nodes.length;
    box.append(h('div', { class: 'note', text: k > 1 ? `Profile ${pr.name}, shared by ${k} objects: changing the points changes all of them.` : `Profile ${pr.name}: written once in the .scad as ${pr.name} = [[x, y], …];` }));
    if (M.isCurved(pr)) box.append(h('div', { class: 'note', text: 'It has curves (smooth or rounded points: ~ ◠): these are its control points. The Profile tab shows the curves.' }));
    pointsList(box, app, pr.points, () => pointsGrid(box, app, pr.points, `profile ${pr.name}`, (q) => M.findProfile(q, pr.name).points, [], app.ev));
  } else {
    pointsList(box, app, n.points, () => pointsGrid(box, app, n.points, n.name, (q) => M.find(q, n.id).node.points, M.scopeOf(p, n.id, 'pt'), app.evFor(n)));
  }
}

/**
 * A profile chosen by a text parameter (v004.0): the parameter, then a profile for each of
 * its values (the Points profile above is used for the others). Greyed without a profile.
 */
function choiceRows(box, app, n) {
  const p = app.project;
  const texts = p.params.filter((q) => q.expr && q.expr.t === 'str');
  const c = n.choice;
  const by = h('select', {
    disabled: n.profile && texts.length ? null : true,
    title: !n.profile ? 'Choose a profile above first' : texts.length ? 'A text parameter (one with a drop-down list in the Customizer) picks the profile; parameter sets switch it' : 'No text parameter yet: add one in the Customizer panel, e.g. style = "tall" with the values tall, squat',
  }, h('option', { value: '' }, 'nothing (always this profile)'), texts.map((q) => h('option', { value: q.name, selected: c && c.param === q.name ? 'selected' : null }, q.name)));
  by.addEventListener('change', () => app.commit(`${n.name}: profile chosen by ${by.value || 'nothing'}`, (q) => M.setChoice(q, n.id, by.value || null)));
  box.append(row('Chosen by', by));
  if (!c) return;
  const q = p.params.find((x) => x.name === c.param);
  const listed = q && q.custom && q.custom.type === 'list' ? q.custom.items.map((it) => it.value) : [];
  const values = [...new Set([...listed, ...c.cases.map((x) => x.value)])];
  if (!values.length) box.append(h('div', { class: 'note', text: `${c.param} has no list of values: give it one in the Customizer panel (e.g. tall, squat), or type a value below.` }));
  for (const v of values) {
    const cur = (c.cases.find((x) => x.value === v) || {}).profile || '';
    const sel = h('select', { title: `The profile used when ${c.param} is "${v}"` },
      h('option', { value: '' }, `${n.profile} (the default)`),
      (p.profiles || []).filter((pr) => pr.name !== n.profile).map((pr) => h('option', { value: pr.name, selected: pr.name === cur ? 'selected' : null, disabled: pr.holes && pr.holes.length ? true : null }, `${pr.name}${pr.holes && pr.holes.length ? ' (has holes)' : ''}`)));
    sel.addEventListener('change', () => app.commit(`${n.name}: ${c.param} = "${v}" → ${sel.value || n.profile}`, (qq) => M.setChoiceCase(qq, n.id, v, sel.value || null)));
    box.append(row(`when “${v}”`, sel));
  }
  const add = h('input', { type: 'text', placeholder: 'another value…', title: 'A value of the parameter not in its list' });
  add.addEventListener('change', () => { const v = add.value.trim().replace(/^"(.*)"$/, '$1'); if (v) app.commit(`${n.name}: value ${v}`, (qq) => { const x = M.find(qq, n.id).node; if (!x.choice.cases.some((k) => k.value === v)) x.choice.cases.push({ value: v, profile: n.profile }); }); });
  if (!listed.length) box.append(row('', add));
  const now = M.activeProfile(p, n);
  box.append(h('div', { class: 'note', text: `Now: ${now}. Any other value: ${n.profile}. Written as polygon(${c.param} == … ? … : ${n.profile}); a parameter set can switch it.` }));
}

/** The list of points, collapsible (v003.0): open by default up to 12 points; the choice is remembered. */
function pointsList(box, app, pts, grid) {
  const open = !!app.prefs.propsPointsOpen;
  const num = pts.every((pt) => pt[0].t === 'num' && pt[1].t === 'num');
  let size = '';
  if (num && pts.length) {
    const xs = pts.map((pt) => pt[0].v), ys = pts.map((pt) => pt[1].v);
    const f = (v) => String(+v.toFixed(3));
    size = ` · ${f(Math.max(...xs) - Math.min(...xs))} × ${f(Math.max(...ys) - Math.min(...ys))}`;
  }
  box.append(h('button', { class: 'pts-toggle', title: open ? 'Hide the list of points' : 'Show the list of points', onclick: () => { setPref('propsPointsOpen', !open); app.refresh(); } },
    `${open ? '▾' : '▸'} ${pts.length} points${size}`));
  if (open) grid();
}

/** A table of 2D points: X, Y (expressions), insert after, remove. `locate(project)` gives the list in a project. */
function pointsGrid(box, app, list, what, locate, scope, ev) {
  const grid = h('div', { class: 'points' }, h('span'), h('span', { class: 'hd', text: 'X' }), h('span', { class: 'hd', text: 'Y' }), h('span'), h('span'));
  list.forEach((pt, i) => {
    const cell = (k) => {
      const inp = valueField(h('input', { type: 'text', value: print(pt[k]), list: 'param-names' }), { ev, scope });
      inp.addEventListener('change', () => {
        const t = inp.value.trim();
        if (!t || t === print(pt[k])) { inp.value = print(pt[k]); return; }
        app.setExpression(`${what} · point ${i + 1}`, t, null, (e, p) => { locate(p)[i][k] = e; }, scope);
      });
      return inp;
    };
    grid.append(
      h('span', { text: String(i + 1) }), cell(0), cell(1),
      h('button', {
        title: 'Insert a point after this one (half way to the next)',
        onclick: () => {
          // half way to the next point, with the values as they are now
          const v = (e) => { try { return ev(e); } catch { return 0; } };
          const a = list[i], b = list[(i + 1) % list.length];
          const mid = [num(+((v(a[0]) + v(b[0])) / 2).toFixed(6)), num(+((v(a[1]) + v(b[1])) / 2).toFixed(6))];
          app.commit('Add point', (p) => { locate(p).splice(i + 1, 0, mid); });
        },
      }, '✚'),
      h('button', {
        title: 'Remove this point', disabled: list.length <= 3 ? true : null,
        onclick: () => app.commit('Remove point', (p) => { locate(p).splice(i, 1); }),
      }, '✕'),
    );
  });
  box.append(grid);
}

/** Name the inline points of an object as a profile. */
async function makeProfileDialog(app, n) {
  const name = await promptText('Make profile', 'Name of the profile (an OpenSCAD variable holding the list of points)', M.freeName(app.project, 'Profile', 2),
    (v) => M.validateProfileName(app.project, v.trim()));
  if (!name) return;
  app.commit(`Profile ${name.trim()}`, (q) => M.makeProfile(q, n.id, name.trim()));
}

// ---- a module of an include file: one field per argument, read from the file; the
// @gui comments of the module choose the kind of field (see core/library.js)
function libSection(box, app, n) {
  const found = app.findModule ? app.findModule(n.module) : null;
  const gui = found ? found.module.gui : null;
  const file = found ? found.lib.name : (n.file ? String(n.file).split(/[\\/]/).pop() : '?');
  box.append(h('h4', {}, `${n.module}() `, h('small', { text: `— from ${file}${n.like ? `, behaves like a ${n.like.type}` : ''}` })));
  if (!found) box.append(h('div', { class: 'note', text: app.libs && app.libs.length ? `${n.module}() is not in the include files: Library → Include files…` : 'The include files are not loaded (desktop application only): the arguments can still be edited.' }));
  const names = found ? found.module.params.map((q) => q.name) : [];
  for (const k of Object.keys(n.args)) if (!names.includes(k)) names.push(k);
  const defs = new Map(found ? found.module.params.map((q) => [q.name, q.def]) : []);
  const setArg = (k, v, what = `${n.module}: ${k}`) => app.commit(what, () => { if (v === null || v === '') delete n.args[k]; else n.args[k] = v; });
  for (const k of names) {
    const spec = gui && gui.args[k] ? gui.args[k] : { type: 'raw', options: [], help: '' };
    if (spec.type === 'hide' && !(k in n.args)) continue;
    const d = defs.get(k);
    const dflt = d === null || d === undefined ? '(required)' : d;
    const cur = n.args[k];
    const parts = M.argParts(cur);
    const title = spec.help || null;
    const slot = (key) => M.slots(n).find((x) => x.key === key);
    const exprField = (label, key, axis) => {
      const sl = slot(key);
      return exprRow(app, n, label, key, () => slot(key)?.get() ?? sl.get(), (e) => slot(key).set(e), { arrows: 'size', title, axis });
    };
    if ((spec.type === 'number' || spec.type === 'raw') && parts && !parts.vec) {
      box.append(exprField(k, `arg.${k}`));
    } else if ((spec.type === 'xyz' || spec.type === 'vector' || spec.type === 'raw') && parts && parts.vec) {
      const labels = parts.exprs.length === 3 ? ['X', 'Y', 'Z'] : parts.exprs.map((_, i) => String(i + 1));
      box.append(h('div', { class: 'prop sub' }, h('label', { text: k, title }), h('span', { class: 'note', text: spec.help || '' }), h('span')));
      parts.exprs.forEach((_, i) => box.append(exprField(`  ${labels[i]}`, `arg.${k}.${i}`, parts.exprs.length === 3 ? 'xyz'[i] : null)));
    } else if (spec.type === 'bool') {
      const on = String(cur ?? d ?? 'false').trim() === 'true';
      box.append(flags([check(k, on, (v) => setArg(k, String(v) === String(d ?? 'false').trim() ? null : String(v)))]));
    } else if (spec.type === 'choice' && spec.options.length) {
      const now = String(cur ?? '').trim().replace(/^"|"$/g, '');
      const sel = h('select', { title }, [h('option', { value: '' }, `default (${dflt})`), ...spec.options.map((o) => h('option', { value: o, selected: o === now ? 'selected' : null }, o))]);
      // numbers, true/false and names are written as they are, anything else as a string
      const lit = (o) => (/^-?\d+(\.\d+)?$/.test(o) || o === 'true' || o === 'false' ? o : JSON.stringify(o));
      sel.addEventListener('change', () => setArg(k, sel.value ? lit(sel.value) : null));
      box.append(row(k, sel));
    } else if (spec.type === 'set' && spec.options.length) {
      const chosen = new Set([...String(cur ?? '').matchAll(/"([^"]*)"/g)].map((x) => x[1]));
      const write = () => {
        const list = spec.options.filter((o) => chosen.has(o));
        setArg(k, !list.length ? null : list.length === 1 ? JSON.stringify(list[0]) : `[${list.map((o) => JSON.stringify(o)).join(', ')}]`);
      };
      const boxes = spec.options.map((o) => {
        const c = h('input', { type: 'checkbox', checked: chosen.has(o) });
        c.addEventListener('change', () => { if (c.checked) chosen.add(o); else chosen.delete(o); write(); });
        return h('label', { class: 'opt' }, c, o);
      });
      box.append(h('div', { class: 'prop' }, h('label', { text: k, title }), h('span', { class: 'optset' }, boxes), h('span')));
      box.append(rawRow(app, n, `  ${k} =`, k, dflt, title, setArg));
    } else if (spec.type === 'text') {
      const inp = h('input', { type: 'text', value: cur ? String(cur).replace(/^"|"$/g, '') : '', placeholder: dflt, title });
      inp.addEventListener('change', () => setArg(k, inp.value ? JSON.stringify(inp.value) : null));
      box.append(row(k, inp));
    } else {
      box.append(rawRow(app, n, k, k, dflt, title, setArg));
      if ((spec.type === 'xyz') && parts && !parts.vec) {
        box.append(flags([h('button', { onclick: () => setArg(k, `[${[0, 1, 2].map(() => String(cur).trim()).join(', ')}]`), title: 'Edit X, Y and Z separately' }, `${k} → [x, y, z]`)]));
      }
    }
    if (spec.help && !['xyz', 'vector'].includes(spec.type)) box.append(h('div', { class: 'note arghelp', text: spec.help }));
  }
  const extra = h('input', { type: 'text', 'data-insert': '1', placeholder: 'name = value', spellcheck: 'false', title: 'An argument not listed above' });
  extra.addEventListener('change', () => {
    const m = /^\s*([A-Za-z_$][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/.exec(extra.value);
    if (!m) { app.message('error', 'Write the argument as name = value'); return; }
    setArg(m[1], m[2]);
  });
  box.append(row('+ argument', extra));
  box.append(flags([check('2D shape: extrude', !!n.extrude, (v) => app.commit('Extrude', () => { n.extrude = v ? num(10) : null; }))]));
  if (n.extrude) {
    box.append(exprRow(app, n, 'Height', 'extrude', () => n.extrude, (e) => { n.extrude = e; }, { arrows: 'size', title: 'linear_extrude height' }));
    box.append(flags([check('Centered', n.center, (v) => app.commit('Center', () => { n.center = v; }))]));
  }
  if (found && found.module.doc) {
    const det = h('details', { class: 'libdoc' }, h('summary', { text: `Help of ${n.module}()` }), h('pre', { text: found.module.doc }));
    box.append(det);
  }
  const st = app.libStatus ? app.libStatus(n) : '';
  if (st) box.append(h('div', { class: 'note', text: st }));
}

// OpenSCAD code kept as it was written (from an opened file): shown, edited in a dialog
function codeSection(box, app, n) {
  box.append(h('h4', {}, 'OpenSCAD code ', h('small', { text: '— kept as written: OpenSCAD draws it' })));
  box.append(h('pre', { class: 'codeview', text: n.code }));
  box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
    h('button', { onclick: () => editCode(app, n), title: 'Change the code (Ctrl+Enter: OK)' }, 'Edit code…'))));
  const st = app.libStatus ? app.libStatus(n) : '';
  if (st) box.append(h('div', { class: 'note', text: st }));
  box.append(h('div', { class: 'note', text: 'It can use the parameters and the modules of the file. Moving or turning it here adds a translate / rotate around it.' }));
}

export async function editCode(app, n) {
  const code = await formDialog(`Code of “${n.name}”`, (form) => {
    const ta = h('textarea', { class: 'libcode', rows: 20, spellcheck: 'false' });
    ta.value = n.code;
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); }
    });
    form.append(h('div', { class: 'hint', text: 'One or more OpenSCAD statements. Ctrl+Enter: OK.' }), ta);
    setTimeout(() => ta.focus(), 0);
    return () => {
      try { parseScad(ta.value); } catch (e) { return { error: e instanceof ScadSyntaxError ? `Syntax error: ${e.message}` : String(e.message || e) }; }
      return ta.value.replace(/\s+$/, '');
    };
  });
  if (code == null || code === n.code) return;
  app.commit(`Edit code of ${n.name}`, () => { n.code = code; });
}

// any OpenSCAD text
function rawRow(app, n, label, k, dflt, title, setArg) {
  const inp = h('input', { type: 'text', 'data-insert': '1', value: n.args[k] ?? '', placeholder: dflt, spellcheck: 'false', title: title || 'Any OpenSCAD value: numbers, parameters, vectors [x, y, z], "strings", true/false. Empty = the default.' });
  inp.addEventListener('change', () => { const v = inp.value.trim(); if (v !== (n.args[k] ?? '')) setArg(k, v || null); });
  return row(label, inp);
}
// across flats / side length of a regular prism, for reference
function regularReadout(box, app, n) {
  const info = app.scene.nodes.get(n.id);
  if (!info || !info.mesh) return;
  try {
    const ev = app.evFor(n);
    const sides = Math.round(ev(n.fn));
    const k = n.diameter ? 0.5 : 1;
    const rs = n.taper ? [ev(n.r1) * k, ev(n.r2) * k] : [ev(n.r) * k];
    const a = Math.PI / sides;
    const lines = rs.map((r, i) => `${rs.length > 1 ? (i ? 'top     ' : 'bottom  ') : ''}across flats ${fmt(2 * r * Math.cos(a))}  side ${fmt(2 * r * Math.sin(a))}`);
    box.append(h('div', { class: 'readout', text: lines.join('\n') }));
  } catch { /* errors are shown elsewhere */ }
}

// ---- scale of an imported STL: one factor or three, unit presets, a size to reach
function scaleSection(box, app, n, info) {
  if (!n.scale) n.scale = [num(1), num(1), num(1)];
  box.append(h('h4', {}, 'Scale ', h('small', { text: '— about the STL file\'s own origin' })));
  const setAll = (e) => { for (let k = 0; k < 3; k++) n.scale[k] = JSON.parse(JSON.stringify(e)); };
  if (n.uniform !== false) {
    box.append(exprRow(app, n, 'Factor', 'scale.x', () => n.scale[0], (e) => { n.scale[0] = e; }, { arrows: 'factor', title: 'The same factor along X, Y and Z' }));
  } else {
    ['X', 'Y', 'Z'].forEach((a, k) => box.append(exprRow(app, n, a, `scale.${a.toLowerCase()}`, () => n.scale[k], (e) => { n.scale[k] = e; }, { arrows: 'factor', axis: a.toLowerCase() })));
  }
  box.append(flags([check('Same factor on X, Y, Z', n.uniform !== false, (v) => app.commit('Scale', () => {
    n.uniform = v;
    if (!v) setAll(n.scale[0]); // starting from the common factor
  }))]));
  const units = [['mm', '1'], ['cm → mm', '10'], ['inch → mm', '25.4'], ['m → mm', '1000']];
  box.append(h('div', { class: 'prop flags' }, h('label', { text: 'File in' }), h('span', {},
    ...units.map(([label, f]) => h('button', { title: `The file is in ${label.split(' ')[0]}: scale ×${f}`, onclick: () => app.commit('Scale', () => { n.uniform = true; setAll(parse(f)); }) }, label)))));
  if (info && info.raw) {
    const raw = info.raw.max.map((v, k) => v - info.raw.min[k]);
    const b = M.worldBounds(app.scene, n);
    const fmtv = (v) => String(+v.toFixed(3));
    box.append(h('div', { class: 'readout', text: `file size   ${raw.map(fmtv).join(' × ')}\nscaled      ${info.mesh ? (() => { const m = info.mesh.positions; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < m.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m[i + k]); hi[k] = Math.max(hi[k], m[i + k]); } return hi.map((v, k) => fmtv(v - lo[k])).join(' × '); })() : '?'}` }));
    void b;
    box.append(h('div', { class: 'prop flags' }, h('label'), h('span', {},
      h('button', { title: 'Scale (the same on X, Y, Z) so that one dimension gets the size you give', onclick: () => sizeDialog(app, n, raw) }, 'Scale to a size…'))));
  }
}

async function sizeDialog(app, n, raw) {
  const { formDialog } = await import('./dom.js');
  const r = await formDialog('Scale to a size', (form) => {
    const axis = h('select', {}, ['X', 'Y', 'Z', 'largest'].map((a, k) => h('option', { value: String(k) }, k < 3 ? `${a} (now ${+raw[k].toFixed(3)} in the file)` : `the largest side (${+Math.max(...raw).toFixed(3)})`)));
    axis.value = '3';
    const size = h('input', { type: 'text', value: '', placeholder: 'e.g. 50, or a parameter: bed_w / 2', list: 'param-names' });
    form.append(h('label', { text: 'Side' }), axis, h('label', { text: 'Size' }), size,
      h('div', { class: 'hint', text: 'The factor is written as size / file size (e.g. 50 / 87.3), so it follows a parameter you use here.' }));
    return () => {
      const t = size.value.trim();
      if (!t) return { error: 'Give a size' };
      try { parse(t); } catch (e) { return { error: e.message }; }
      return { k: Number(axis.value), t };
    };
  }, 'Scale');
  if (!r) return;
  const base = r.k < 3 ? raw[r.k] : Math.max(...raw);
  if (!(base > 0)) { app.message('warning', 'That side of the file has no size.'); return; }
  let res;
  const top = /^[\w.]+$/.test(r.t) ? r.t : `(${r.t})`;
  try { res = await app.resolve([`${top} / ${+base.toFixed(6)}`]); } catch (e) { app.message('error', `Scale: ${e.message}`); return; }
  if (!res) return;
  app.commit('Scale to a size', (p) => {
    for (const d of res.defs) M.addParam(p, d.name, d.expr);
    const node = M.find(p, n.id).node;
    node.uniform = true;
    for (let k = 0; k < 3; k++) node.scale[k] = JSON.parse(JSON.stringify(res.exprs[0]));
  });
}
