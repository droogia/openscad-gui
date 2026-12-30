# Development tools

Checks used while developing; none of them is needed to build or use the program.

| Tool | What it checks | How to run |
|---|---|---|
| `npm test` (repo root) | Unit and integration tests (`tests/`) | Node 22.2+; with `openscad` on the PATH also the geometry tests |
| `fetch-corpus.sh` | Downloads the corpus: OpenSCAD's examples plus MCAD, Mendel90, PrusaMendel, obiscad, threads-scad (≈ 265 files) into `corpus/` (ignored by git) | `tools/fetch-corpus.sh` |
| `corpus.mjs` | For each file: read as the GUI does → generate → render both with OpenSCAD → compare volume and bounds (2D: SVG; no geometry: echo). Every line should say `SAME` | `RT=45000 node tools/corpus.mjs $(find corpus -name '*.scad')` |
| `roundtrip.mjs` | Read → generate → read → generate gives the same text (v002.5: 262 of 265 stable; the other 3 only move a group's name comment) | `node tools/roundtrip.mjs corpus` |
| `selftest/run.sh` | Runs a script inside the real desktop app under `xvfb-run` (Linux): the app evaluates it 4 s after start-up; it reports with `selftest_report`, which prints and quits | `tools/selftest/run.sh tools/selftest/open-and-list.js` |
| `selftest/open-and-list.js` | Opens a `.scad` (set `FILE`), waits for OpenSCAD's drawings, lists instances, booleans and errors | as above |
| `selftest/reload-on-change.js` | Files changed on disk, Customizer sets, snapshot to PNG | as above |
| `browser/harness.py` | Playwright harness: serves the repo at `http://app.local/`, opens the app page; `window.openscadGui` is the app | `from harness import open_app` |
| `browser/desktop.py` | The same with a stand-in for the desktop backend: OpenSCAD runs, real files, slicers logged. As a program: STL rebuild on a file | `CHROME=… python3 tools/browser/desktop.py part.stl` |
| `browser/example_branch.py` | Example: Show this branch, Note, PNG download | `CHROME=/path/to/chrome python3 tools/browser/example_branch.py` |

The desktop self-tests need the Rust toolchain, the Tauri system libraries (WebKitGTK) and
`xvfb`; OpenSCAD 2021 or newer on the PATH. The full corpus run takes a long time: run it
in parts (one file per `node` call keeps a crash from stopping the rest).
