// Parse OpenSCAD's console output into messages.

const LEVELS = ['ERROR', 'WARNING', 'DEPRECATED', 'TRACE', 'ECHO'];

/**
 * @returns [{ level: 'error'|'warning'|'echo'|'info', text, line: number|null }]
 * Only messages whose line refers to `fileName` (when given) get a line number.
 */
export function parseOutput(text, fileName = null) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([A-Z]+):\s*(.*)$/.exec(line);
    let level = 'info', msg = line;
    if (m && LEVELS.includes(m[1])) {
      level = m[1] === 'ERROR' ? 'error' : m[1] === 'ECHO' ? 'echo' : m[1] === 'TRACE' ? 'info' : 'warning';
      msg = m[2];
    }
    if (level === 'info' && /^(Parsing|Compiling|Rendering|Geometries in cache|Geometry cache|CGAL|Total rendering|Top level|Simple|Vertices|Halfedges|Edges|Facets|Volumes|Normalized|Manifold|Status|Exporting|Saving|Current top level|Used file cache|Rendering finished)/i.test(msg)) continue;
    let lineNo = null;
    const lm = /in file "?([^",]*)"?,\s*line (\d+)/.exec(msg) || /line (\d+)/.exec(msg);
    if (lm) {
      const file = lm.length > 2 ? lm[1] : null;
      const n = Number(lm[lm.length - 1]);
      if (!fileName || !file || file.endsWith(fileName)) lineNo = n;
    }
    out.push({ level, text: msg, line: lineNo });
  }
  return out;
}

/** "OpenSCAD version 2021.01" → { text, year } */
export function parseVersion(text) {
  const m = /OpenSCAD version\s+(\S+)/i.exec(text || '');
  if (!m) return null;
  return { text: m[1], year: Number(m[1].slice(0, 4)) || null };
}
