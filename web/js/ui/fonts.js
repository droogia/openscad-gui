// Text font picker: the fonts of this computer, each shown in its own face.

import * as B from './backend.js';
import { formDialog, h } from './dom.js';
import { app } from './state.js';

let cache = null; // [{ family, styles }]

// fonts OpenSCAD ships or that are common, for the browser without font access
const COMMON = ['Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'Arial', 'Arial Black', 'Calibri', 'Cambria', 'Consolas',
  'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'DejaVu Sans', 'DejaVu Serif', 'DejaVu Sans Mono']
  .map((family) => ({ family, styles: ['Regular', 'Bold', 'Italic', 'Bold Italic'] }));

async function fonts() {
  if (cache) return cache;
  if (B.isDesktop) {
    try { cache = await B.listFonts(); } catch (e) { app.message('warning', `Fonts: ${e.message || e}`); }
  } else if (window.queryLocalFonts) {
    // Chromium: asks for permission the first time
    try {
      const map = new Map();
      for (const f of await window.queryLocalFonts()) {
        if (!map.has(f.family)) map.set(f.family, []);
        if (!map.get(f.family).includes(f.style)) map.get(f.family).push(f.style);
      }
      cache = [...map].sort((a, b) => a[0].localeCompare(b[0])).map(([family, styles]) => ({ family, styles }));
    } catch { /* refused: the common list */ }
  }
  if (!cache || !cache.length) cache = COMMON;
  return cache;
}

/** "Family:style=Bold" → { family, style } */
export function splitFont(text) {
  const m = /^([^:]*)(?::style=(.*))?$/.exec(String(text || '').trim());
  return { family: (m && m[1].trim()) || 'Liberation Sans', style: (m && m[2] && m[2].trim()) || 'Regular' };
}

const cssFor = (family, style) => {
  const s = style.toLowerCase();
  const weight = /black|heavy/.test(s) ? 900 : /extra ?bold|ultra ?bold/.test(s) ? 800 : /semi ?bold|demi/.test(s) ? 600 : /bold/.test(s) ? 700
    : /medium/.test(s) ? 500 : /extra ?light|ultra ?light/.test(s) ? 200 : /light/.test(s) ? 300 : /thin|hairline/.test(s) ? 100 : 400;
  return `font-family: "${family.replace(/"/g, '')}", sans-serif; font-weight: ${weight}; font-style: ${/italic|oblique/.test(s) ? 'italic' : 'normal'};`;
};

/** The picker: returns the OpenSCAD font text ("Family" or "Family:style=Style"), or null. */
export async function pickFont(current, sample) {
  const list = await fonts();
  const cur = splitFont(current);
  const text = (sample || '').trim() || 'AaBbCc 0123';
  return formDialog('Font', (form) => {
    const search = h('input', { type: 'text', placeholder: 'Search…', spellcheck: 'false' });
    const box = h('div', { class: 'font-list' });
    const styles = h('select', {});
    const preview = h('div', { class: 'font-preview', text });
    let chosen = list.find((f) => f.family === cur.family) || list[0];
    let style = cur.style;
    const showStyles = () => {
      styles.replaceChildren(...chosen.styles.map((s) => h('option', { value: s, selected: s === style ? 'selected' : null }, s)));
      if (!chosen.styles.includes(style)) style = chosen.styles[0];
      styles.value = style;
      preview.setAttribute('style', cssFor(chosen.family, style));
    };
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      box.replaceChildren(...list.filter((f) => !q || f.family.toLowerCase().includes(q)).map((f) => {
        const row = h('div', { class: `font-row${f === chosen ? ' on' : ''}`, title: `${f.family} (${f.styles.length} styles)` },
          h('span', { class: 'font-name', text: f.family }),
          h('span', { class: 'font-sample', text, style: cssFor(f.family, 'Regular') }));
        row.addEventListener('click', () => { chosen = f; for (const x of box.children) x.classList.remove('on'); row.classList.add('on'); showStyles(); });
        return row;
      }));
      const on = box.querySelector('.font-row.on');
      if (on) on.scrollIntoView({ block: 'center' });
    };
    search.addEventListener('input', fill);
    styles.addEventListener('change', () => { style = styles.value; preview.setAttribute('style', cssFor(chosen.family, style)); });
    form.append(
      search,
      box,
      h('label', { text: 'Style' }), styles,
      preview,
      h('div', { class: 'hint', text: B.isDesktop
        ? `${list.length} font families installed on this computer. OpenSCAD on another PC needs the same font.`
        : (list === COMMON ? 'The browser cannot list your fonts here: common fonts are shown (the preview works only for those installed).' : `${list.length} font families of this computer.`) }),
    );
    showStyles();
    setTimeout(fill, 0);
    return () => (style === 'Regular' ? chosen.family : `${chosen.family}:style=${style}`);
  }, 'Use this font');
}
