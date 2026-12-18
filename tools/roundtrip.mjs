// Round-trip check: read → generate → read → generate must give the same text twice.
// Prints the totals and the files whose text still changes on the second pass.
//
//   node tools/roundtrip.mjs dir-or-file …
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { importScad } from '../web/js/core/scadimport.js';
import { generate } from '../web/js/core/codegen.js';

const files = [];
const walk = (p) => {
  if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
  else if (p.endsWith('.scad')) files.push(p);
};
for (const p of process.argv.slice(2)) walk(p);
let stable = 0, errors = 0;
const changes = [];
for (const f of files) {
  try {
    const a = generate(importScad(readFileSync(f, 'utf8')).project).text;
    const b = generate(importScad(a).project).text;
    if (a === b) stable++; else changes.push(f);
  } catch (e) { errors++; console.log(`${f}: ERROR ${e.message}`); }
}
console.log(`${files.length} files: ${stable} stable, ${changes.length} changing, ${errors} errors`);
for (const f of changes) console.log(`  changes: ${f}`);
