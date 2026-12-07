// Object hierarchy (spec §9.2).

import { h } from './dom.js';

const ICON = { cube: '▣', cylinder: '⌭', sphere: '◯', group: '⊞', union: '∪', difference: '∖', intersection: '∩' };
const collapsed = new Set();

export function renderTree(el, app) {
  const { project, selection, scene } = app;
  const errIds = new Set(scene.errors.map((e) => e.id));
  el.replaceChildren();
  if (!project.root.length) {
    el.append(h('div', { class: 'empty-hint', text: 'Empty project. Add a cube, cylinder or sphere from the toolbar.' }));
    return;
  }

  const build = (list, parent) => h('ul', {}, list.map((n, i) => {
    const sel = selection.includes(n.id);
    let tag = null;
    if (parent && parent.type === 'difference') tag = i === 0 ? h('span', { class: 'tag base', text: 'base' }) : h('span', { class: 'tag sub', text: '−' });
    const name = h('span', { class: 'name', text: n.name, title: `${n.name} (${n.type})` });
    const row = h('div', {
      class: `row${sel ? ' sel' : ''}${app.primary === n.id ? ' primary' : ''}${n.visible ? '' : ' hidden'}${errIds.has(n.id) ? ' err' : ''}`,
      'data-id': n.id,
      onclick: (e) => app.select([n.id], { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey }),
      ondblclick: () => rename(row, name, n, app),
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
    h('span', { class: 'icon', text: ICON[n.type] }),
    name, tag);
    return h('li', {}, row, n.children && !collapsed.has(n.id) ? build(n.children, n) : null);
  }));
  const tree = build(project.root, null);
  tree.className = 'tree';
  el.append(tree);
  el.querySelector('.row.primary')?.scrollIntoView({ block: 'nearest' });
}

function rename(row, nameEl, n, app) {
  const input = h('input', { type: 'text', class: 'rename', value: n.name });
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (ok && v && v !== n.name) app.commit('Rename', () => { n.name = v; });
    else app.refresh();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); e.stopPropagation(); });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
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
