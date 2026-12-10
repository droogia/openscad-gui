// Menu bar: File, Edit, Add, … with icons, shortcuts, check marks and submenus.
// Items are { cmd, label, icon, key, desktop, check, hint, sub } or '-' (separator).
// `cmd` runs app.run(cmd); `sub()` returns the items of a submenu (built when opened).

import { h } from './dom.js';

export class MenuBar {
  /**
   * @param host    element for the menu titles
   * @param menus   () => [{ title, items }]
   * @param ctx     { run(cmd, item), enabled(cmd) → bool, desktop: bool }
   */
  constructor(host, menus, ctx) {
    this.host = host;
    this.menus = menus;
    this.ctx = ctx;
    this.open = null; // index of the open menu
    this.render();
    document.addEventListener('pointerdown', (e) => { if (this.open !== null && !e.target.closest('.mb')) this.close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.open !== null) { e.stopPropagation(); this.close(); } }, true);
  }

  render() {
    this.host.replaceChildren(...this.menus().map((m, i) => {
      const t = h('button', { class: `mb-title${this.open === i ? ' on' : ''}` }, m.title);
      t.addEventListener('click', () => (this.open === i ? this.close() : this.show(i)));
      t.addEventListener('pointerenter', () => { if (this.open !== null && this.open !== i) this.show(i); });
      const wrap = h('span', { class: 'mb' }, t);
      if (this.open === i) wrap.append(this.panel(m.items));
      return wrap;
    }));
  }

  show(i) { this.open = i; this.render(); }

  /** A context menu at (x, y): the same items as the menus. */
  popup(items, x, y) {
    this.closePopup();
    const p = this.panel(items);
    p.classList.add('mb-popup');
    document.body.append(p);
    const r = p.getBoundingClientRect();
    p.style.left = `${Math.max(0, Math.min(x, innerWidth - r.width - 4))}px`;
    p.style.top = `${Math.max(0, Math.min(y, innerHeight - r.height - 4))}px`;
    const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !p.contains(e.target)) this.closePopup(); };
    setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', off, true); });
    this.popupEl = p;
    this.popupOff = off;
  }

  closePopup() {
    if (!this.popupEl) return;
    this.popupEl.remove();
    document.removeEventListener('pointerdown', this.popupOff, true);
    document.removeEventListener('keydown', this.popupOff, true);
    this.popupEl = null;
  }

  close() { this.closePopup(); this.open = null; this.render(); }

  panel(items) {
    const p = h('div', { class: 'mb-panel' });
    for (const it of items) {
      if (it === '-') { p.append(h('div', { class: 'mb-sep' })); continue; }
      if (it.heading) { p.append(h('div', { class: 'mb-head', text: it.heading })); continue; }
      const deskOnly = it.desktop && !this.ctx.desktop;
      const enabled = !deskOnly && (it.sub ? true : it.enabled !== undefined ? it.enabled : !it.cmd || this.ctx.enabled(it.cmd));
      const checked = it.check ? it.check() : null;
      const row = h('div', {
        class: `mb-item${enabled ? '' : ' off'}${it.sub ? ' has-sub' : ''}`,
        title: deskOnly ? 'Available in the desktop application' : it.hint || null,
      },
      h('span', { class: 'mb-check', text: checked === true ? '✓' : '' }),
      h('span', { class: 'mb-icon', text: it.icon || '' }),
      h('span', { class: 'mb-label' }, it.label, it.detail ? h('small', { text: ` ${it.detail}` }) : null),
      h('span', { class: 'mb-key', text: it.sub ? '▸' : it.key || '' }));
      if (it.sub && enabled) {
        let subPanel = null;
        row.addEventListener('pointerenter', () => {
          for (const x of p.querySelectorAll(':scope > .mb-item > .mb-panel')) x.remove();
          subPanel = this.panel(it.sub());
          subPanel.classList.add('mb-sub');
          row.append(subPanel);
        });
      } else if (deskOnly && this.ctx.desktopOnly) {
        // greyed out in the browser, but a click says how to get it
        row.addEventListener('click', (e) => { e.stopPropagation(); this.close(); this.ctx.desktopOnly(it.label); });
      } else if (enabled) {
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          this.close();
          this.ctx.run(it.cmd, it);
        });
      }
      if (!it.sub) row.addEventListener('pointerenter', () => { for (const x of p.querySelectorAll(':scope > .mb-item > .mb-panel')) x.remove(); });
      p.append(row);
    }
    return p;
  }
}
