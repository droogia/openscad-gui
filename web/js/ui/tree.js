// Object hierarchy (spec §9.2).

import { relatePick, relatePicking } from './relate.js';
import { h } from './dom.js';
import * as M from '../core/model.js';
import { print } from '../core/expr.js';

const ICON = { cube: '▣', cylinder: '⌭', sphere: '◯', torus: '◎', prism: '⬠', revolve: '⏚', text: 'T', import: '⇩', drawing: '✎', surface: '▦', group: '⊞', union: '∪', difference: '∖', intersection: '∩', for: '∀', hull: '⬡', minkowski: '⊕', mirror: '⇋', scale: '⤢', resize: '⤡', module: '❖', instance: '⧈', libcall: '❏', code: '{}' };
const collapsed = new Set();
let dragIds = null;

function clearDrop(root) {
  for (const r of root.querySelectorAll('.drop-before, .drop-after, .drop-inside')) r.classList.remove('drop-before', 'drop-after', 'drop-inside');
}

/** Where a drop lands on a row: before / after it, or inside it (groups and operations). */
function dropWhere(e, row, node) {
  const r = row.getBoundingClientRect();
  const f = (e.clientY - r.top) / r.height;
  if (node.children) return f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'inside';
  return f < 0.5 ? 'before' : 'after';
}

export function renderTree(el, app) {
  const { project, selection, scene } = app;
  const errIds = new Set(scene.errors.map((e) => e.id));
  el.replaceChildren();
  if (!project.root.length) {
    el.append(h('div', { class: 'empty-hint', text: 'Empty project. Add a cube, cylinder, sphere… from the Add menu.' }));
    return;
  }

  // the type of an object: for code the statement it starts with, for a library shape
  // its module; a name that is only the type (and a number) is the default one
  const typeWord = (n) => {
    if (n.type === 'code') { const w = /^[!#%*\s]*([A-Za-z_$][\w$]*)/.exec(n.code || ''); return w ? w[1] : 'Code'; }
    if (n.type === 'libcall' && n.module) return `${n.module}()`;
    return M.TYPE_LABEL[n.type] || n.type;
  };
  // the filter: the matching objects and the groups around them (opened)
  const words = String(app.treeFilter || '').toLowerCase().split(/\s+/).filter(Boolean);
  let keep = null, hits = null;
  if (words.length) {
    keep = new Set(); hits = new Set();
    const rec = (list, up) => {
      for (const n of list) {
        const text = `${n.name} ${n.type} ${typeWord(n)}`.toLowerCase();
        if (words.every((w) => text.includes(w))) { hits.add(n.id); keep.add(n.id); for (const a of up) keep.add(a); }
        if (n.children) rec(n.children, [...up, n.id]);
      }
    };
    rec([...project.root, ...(project.modules || [])], []);
    if (!keep.size) { el.append(h('div', { class: 'empty-hint', text: `No object matches “${app.treeFilter}”.` })); return; }
  }
  const isDefault = (n) => {
    const words = [M.TYPE_LABEL[n.type], typeWord(n), typeWord(n).replace(/\(\)$/, '')].filter(Boolean);
    return words.some((w) => new RegExp(`^${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\d+)?$`).test(n.name));
  };
  const showTypes = app.prefs.treeTypes !== false;
  const nameEl = (n) => {
    if (!hits || !hits.has(n.id)) return n.name;
    const low = n.name.toLowerCase();
    const w = words.find((x) => low.includes(x));
    if (!w) return n.name;
    const i = low.indexOf(w);
    return [n.name.slice(0, i), h('mark', { text: n.name.slice(i, i + w.length) }), n.name.slice(i + w.length)];
  };
  const build = (list, parent) => h('ul', {}, list.filter((n) => !keep || keep.has(n.id)).map((n) => {
    const sel = selection.includes(n.id);
    let tag = null;
    // base / − of a difference: the base is the first child in the model (OpenSCAD skips
    // hidden (*) and background (%) children, and those under a false condition)
    let role = null;
    if (parent && parent.type === 'difference') {
      const own = (c) => { const x = scene.nodes.get(c.id); return !!(x && x.inactive && !(x.up && x.up.inactive)); };
      const base = parent.children.find((c) => M.isOperand(c) && !own(c));
      role = n === base ? h('span', { class: 'tag base', text: 'base' })
        : M.isOperand(n) && !own(n) ? h('span', { class: 'tag sub', text: '−' }) : null;
    }
    if (n.type === 'for') tag = h('span', { class: 'tag loop', text: n.variable, title: `Loop variable ${n.variable}` });
    else if (n.type === 'instance') {
      const def = (project.modules || []).find((m) => m.id === n.module);
      tag = h('span', { class: 'tag link', text: def ? def.name : '?', title: 'Linked copy of this shape' });
    } else if (n.type === 'module') {
      const k = M.instancesOf(project, n.id).length;
      tag = h('span', { class: 'tag link', text: `${k} cop${k === 1 ? 'y' : 'ies'}`, title: 'Linked copies of this shape' });
    }
    if (role) tag = tag ? [role, tag] : role;
    if (n.condition) {
      const c = print(n.condition);
      tag = [h('span', { class: 'tag cond', text: 'if', title: `Shown when ${c}` }), tag];
    }
    const info = scene.nodes.get(n.id);
    const inactive = n.condition && n.visible && info && !info.visible && (!info.up || info.up.visible);
    const label = showTypes && !isDefault(n) ? [h('span', { class: 'kind', text: typeWord(n) }), ' ', h('span', { class: 'cmt' }, nameEl(n))] : nameEl(n);
    const name = h('span', { class: 'name', title: `${n.name} (${typeWord(n)})${n.condition ? `\nShown when ${print(n.condition)}${inactive ? ' — not now' : ''}` : ''}` }, label);
    const row = h('div', {
      class: `row${sel ? ' sel' : ''}${app.primary === n.id ? ' primary' : ''}${n.visible ? '' : ' hidden'}${errIds.has(n.id) ? ' err' : ''}${hits && !hits.has(n.id) ? ' dim' : ''}${inactive ? ' inactive' : ''}`,
      'data-id': n.id,
      onclick: (e) => (relatePicking() ? relatePick(n.id) : app.select([n.id], { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey })),
      ondblclick: () => rename(row, name, n, app),
      // right-click: a few commands for this object
      oncontextmenu: (e) => {
        e.preventDefault();
        if (!selection.includes(n.id)) app.select([n.id]);
        app.menubar.popup([
          { cmd: 'showBranch', id: n.id, label: 'Show this branch', detail: 'set the parameters its condition needs', enabled: !!(info && info.inactive),
            hint: info && info.inactive ? 'Not in the model now: set the parameters that bring it in' : 'It is in the model already' },
          '-',
          { cmd: 'renameSelected', label: 'Rename', key: 'F2' },
          { cmd: 'isolate', label: 'Isolate', key: 'H' },
        ], e.clientX, e.clientY);
      },
      draggable: 'true',
      ondragstart: (e) => {
        dragIds = selection.includes(n.id) ? [...selection] : [n.id];
        e.dataTransfer.setData('text/plain', String(n.id));
        e.dataTransfer.effectAllowed = 'move';
      },
      ondragend: () => { dragIds = null; clearDrop(el); },
      ondragover: (e) => {
        if (!dragIds) return;
        e.preventDefault();
        e.stopPropagation();
        clearDrop(el);
        row.classList.add(`drop-${dropWhere(e, row, n)}`);
      },
      ondrop: (e) => {
        if (!dragIds) return;
        e.preventDefault();
        e.stopPropagation();
        const ids = dragIds, where = dropWhere(e, row, n);
        dragIds = null;
        clearDrop(el);
        if (ids.includes(n.id)) return;
        app.moveTo(ids, n.id, where);
      },
    },
    h('span', {
      class: 'caret',
      text: n.children ? (collapsed.has(n.id) ? '▸' : '▾') : '',
      onclick: (e) => { if (!n.children) return; e.stopPropagation(); collapsed.has(n.id) ? collapsed.delete(n.id) : collapsed.add(n.id); renderTree(el, app); },
    }),
    h('span', {
      class: `eye${n.visible ? '' : ' off'}`, text: n.visible ? '◉' : '○', title: n.visible ? 'Hide' : 'Show',
      onclick: (e) => { e.stopPropagation(); app.commit(n.visible ? 'Hide' : 'Show', () => { n.visible = !n.visible; }); },
    }),
    h('span', { class: 'icon', text: n.regular ? '⬢' : ICON[n.type] }),
    name, tag,
    M.isLocked(n) ? h('span', {
      class: 'lock', text: '🔒', title: 'Locked: the parts move only together. Click to unlock.',
      onclick: (e) => { e.stopPropagation(); app.commit('Unlock', () => { n.locked = false; }); },
    }) : null);
    return h('li', {}, row, n.children && (keep || !collapsed.has(n.id)) ? build(n.children, n) : null);
  }));
  const tree = build(project.root, null);
  tree.className = 'tree';
  el.append(tree, h('div', { class: 'tree-end', title: 'Drop here to move to the top level' }));
  if ((project.modules || []).length) {
    const shapes = build(project.modules, null);
    shapes.className = 'tree';
    el.append(h('div', { class: 'tree-section', text: 'Shapes (linked copies)', title: 'Change a shape here and all its linked copies follow' }), shapes);
  }
  // dropping below the last row moves to the end of the top level
  el.ondragover = (e) => { if (dragIds) { e.preventDefault(); clearDrop(el); el.classList.add('drop-end'); } };
  el.ondragleave = (e) => { if (e.target === el) el.classList.remove('drop-end'); };
  el.ondrop = (e) => {
    el.classList.remove('drop-end');
    if (!dragIds) return;
    e.preventDefault();
    const ids = dragIds;
    dragIds = null;
    app.moveTo(ids, null, 'inside');
  };
  el.querySelector('.row.primary')?.scrollIntoView({ block: 'nearest' });
}

// where a selection made with Shift began, and where it is now
let anchor = null, cursor = null;

/**
 * A key pressed while the object list has the focus (v005.1): Up / Down, Page Up / Down, Home
 * and End go to another row (Shift: select up to it), Left closes a group or goes to the one
 * around, Right opens it or goes to its first object. Returns whether the key was one of these.
 */
export function treeKey(el, app, e) {
  if (e.ctrlKey || e.metaKey || e.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return false;
  const rows = [...el.querySelectorAll('.row')], ids = rows.map((r) => Number(r.dataset.id));
  // (while the pieces of a feature are being chosen the selection shows them: it stays)
  if (!rows.length || relatePicking()) return true;
  // the row of the last selected object, or of the closed group that holds it
  const path = app.primary == null ? [] : M.pathTo(app.project, app.primary).map((n) => n.id);
  let at = -1;
  for (let i = path.length - 1; i >= 0 && at < 0; i--) at = ids.indexOf(path[i]);
  const last = rows.length - 1, node = at < 0 ? null : M.find(app.project, ids[at])?.node, caret = at < 0 ? '' : rows[at].querySelector('.caret').textContent;
  const page = Math.max(1, Math.floor(el.clientHeight / (rows[0].offsetHeight || 1)) - 1);
  const go = (i, range = false) => {
    const id = ids[Math.max(0, Math.min(last, i))];
    if (!range || at < 0) { anchor = cursor = id; app.select([id]); return; }
    if (cursor !== app.primary || !ids.includes(anchor)) anchor = ids[at];
    const a = ids.indexOf(anchor), b = ids.indexOf(id), list = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    cursor = id;
    app.select([...list.filter((x) => x !== id), id]);
  };
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (at < 0) { go(0); return true; }
    const open = e.key === 'ArrowRight', filtered = !!app.treeFilter;
    if (node?.children && !filtered && (open ? caret === '▸' : caret === '▾' && node.children.length)) {
      if (open) collapsed.delete(node.id); else collapsed.add(node.id);
      renderTree(el, app);
    } else if (open) { if (node?.children?.some((c) => c.id === ids[at + 1])) go(at + 1); } else {
      const up = ids.indexOf(M.pathTo(app.project, ids[at]).at(-2)?.id);
      if (up >= 0) go(up);
    }
    return true;
  }
  const to = { ArrowUp: at < 0 ? last : at - 1, ArrowDown: at + 1, PageUp: at - page, PageDown: Math.max(at, 0) + page, Home: 0, End: last }[e.key];
  go(to, e.shiftKey);
  return true;
}

/** F2: rename the selected object in the tree. */
export function renameSelected(app) {
  if (app.primary == null || app.manual) return;
  const row = document.querySelector(`#tree .row[data-id="${app.primary}"]`);
  const f = M.find(app.project, app.primary);
  if (!row || !f) return;
  row.scrollIntoView({ block: 'nearest' });
  rename(row, row.querySelector('.name'), f.node, app);
}

function rename(row, nameEl, n, app) {
  const input = h('input', { type: 'text', class: 'rename', value: n.name });
  let done = false;
  const finish = (ok, byKey = true) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (ok && v && v !== n.name) app.commit('Rename', () => { n.name = v; });
    else app.refresh();
    // (the keys go on in the list, unless something else was clicked)
    if (byKey) document.getElementById('tree').focus({ preventScroll: true });
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); e.stopPropagation(); });
  input.addEventListener('blur', () => finish(true, false));
  input.addEventListener('click', (e) => e.stopPropagation());
  row.draggable = false;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
}

/** Ids of all nodes in display order (for shift-click ranges). */
export function displayOrder(project) {
  const out = [];
  const rec = (list) => { for (const n of list) { out.push(n.id); if (n.children && !collapsed.has(n.id)) rec(n.children); } };
  rec(project.root);
  return out;
}
