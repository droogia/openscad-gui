// A sign of life (v004.4): a turning dial over the viewport while something takes time, and
// the background worker for the slow parts of the Rebuild tool. The dial turns by a CSS
// transform, which goes on even while a script keeps the window busy.

import { $ } from './state.js';

const jobs = new Map(); // key → text

/** Show (or, without a text, end) a job. `part`: how much is done, 0 – 1. */
export function busy(key, text = null, part = null) {
  if (text === null) jobs.delete(key); else jobs.set(key, `${text}${part === null ? '' : ` ${Math.round(part * 100)}%`}`);
  const el = $('busy');
  el.hidden = !jobs.size;
  document.body.classList.toggle('busy', jobs.size > 0);
  if (jobs.size) el.querySelector('span:last-child').textContent = [...jobs.values()].pop();
}

/** The dial is on the screen after this. */
export const painted = () => new Promise((r) => { const t = setTimeout(r, 200); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(); })); });

let worker = null, next = 0, broken = false;
const waiting = new Map(); // id → { ok, no, tick }

/** Run a job of core/rebuild-worker.js. Null when there are no workers here (a page opened as a file). */
export function background(job, tick = () => {}, transfer = []) {
  if (broken) return null;
  try {
    if (!worker) {
      worker = new Worker(new URL('../core/rebuild-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const w = waiting.get(data.id);
        if (!w) return;
        if (data.part !== undefined) { w.tick(data.part); return; }
        waiting.delete(data.id);
        if (data.error) w.no(new Error(data.error)); else w.ok(data.dropped ? null : data.done);
      };
      worker.onerror = (e) => { broken = true; for (const w of waiting.values()) w.no(Object.assign(new Error(e.message || 'no worker'), { broken: true })); waiting.clear(); };
    }
  } catch { broken = true; return null; }
  const id = ++next;
  return new Promise((ok, no) => { waiting.set(id, { ok, no, tick }); worker.postMessage({ ...job, id }, transfer); });
}
