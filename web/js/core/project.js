// Project files (decision §6): name.scad + name.scadgui.json.

import { FORMAT, FORMATS_READ } from './model.js';

/** FNV-1a 32-bit hash of the text with line endings normalised. */
export function hashText(text) {
  const s = text.replace(/\r\n?/g, '\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** `extra`: more top-level fields, outside the project (e.g. pictureData: the pixels of the profile editor's reference pictures). */
export function serialize(project, scadText, scadName, extra = {}) {
  return JSON.stringify({
    app: 'openscad-gui',
    format: FORMAT,
    scad: scadName,
    scadHash: hashText(scadText),
    project,
    ...extra,
  }, null, 1);
}

/**
 * Read a .scadgui.json. Returns { project, scad, scadHash }.
 * Throws for files of another format (older formats are not kept loadable during
 * development).
 */
export function deserialize(json) {
  const d = typeof json === 'string' ? JSON.parse(json) : json;
  if (d.app !== 'openscad-gui') throw new Error('not an OpenSCAD GUI project file');
  if (!FORMATS_READ.includes(d.format)) throw new Error(`project format ${d.format} is not supported (this version reads formats ${FORMATS_READ.join(', ')})`);
  const project = d.project;
  if (project && !project.profiles) project.profiles = [];
  if (project) project.format = FORMAT;
  const obj = (x) => (x && typeof x === 'object' ? x : {});
  const pictureData = { ...obj(d.pictureData) };
  // v003.0-dev3…dev6 kept whole pictures outside the project (refImages): split them
  if (project) {
    if (!project.pictures) project.pictures = {};
    for (const [key, r] of Object.entries(obj(d.refImages))) {
      if (!r || !r.data || project.pictures[key]) continue;
      const { data, ...rest } = r;
      const id = `pic${Object.keys(pictureData).length + 1}old`;
      pictureData[id] = data;
      project.pictures[key] = { ...rest, id };
    }
  }
  // the folded groups of the Customizer panel (v004.3): how the project is shown, not part of it
  const folds = Array.isArray(d.folds) ? d.folds.filter((x) => typeof x === 'string') : [];
  return { project, scad: d.scad, scadHash: d.scadHash, pictureData, folds };
}

/** Base name without .scad / .scadgui.json. */
export function baseName(path) {
  const file = path.split(/[\\/]/).pop();
  return file.replace(/\.scadgui\.json$/i, '').replace(/\.scad$/i, '');
}

export function dirName(path) {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i < 0 ? '' : path.slice(0, i + 1);
}
