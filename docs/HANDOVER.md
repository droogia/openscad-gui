# Handover prompt for a new session

Paste the block below (or just: "Work on droogia/openscad-gui: read docs/HANDOVER.md
first and follow it") at the start of a new session.

```
Work on my GitHub repo droogia/openscad-gui (single branch: main).

WHAT IT IS
OpenSCAD GUI is a visual construction tool for OpenSCAD: I build models from primitives,
place and combine them, and it writes a clean, readable, parametric .scad file. OpenSCAD
stays the engine for rendering and export.
- Stack: Tauri 2 (Rust) desktop shell + plain ES modules (no bundler, no framework) +
  three.js; Manifold (WASM) computes the booleans in the viewport.
- It also runs in the browser (GitHub Pages); there OpenSCAD features are disabled.
- Live: https://droogia.github.io/openscad-gui/

CURRENT STATE
- Stable version: v005.0 (released 2026-12-30, "Latest"; its test builds were
  v004.4-devN, there is no v004.4 release; I use its openscad-gui.exe for real work
  and print parts designed with it, so it must stay untouched). Test builds of the next
  round are vNNN.N-devN pre-releases (openscad-gui-dev.exe, black and yellow icon).
- Project format 4 (reads 2, 3, 4). npm test: 209 tests pass. Corpus round trip: 265 of
  268 files stable (the same 3 known ones).
- v005.0 (IMPLEMENTATION.md §35–§36): STL rebuild (U): an imported STL as a see-through
  template, rebuilt by clicking its surfaces (outlines, cubes, cylinders, prisms, cones,
  spheres, rings, whole holes with countersinks, rcube / rcylinder / fillet / round_edge from
  my rounded.scad); equal ones as loops; Find the round holes; live comparison (blue missing,
  pink too much), Cut it… for the excess; duplicates refused. Make parametric: sizes and
  places of a finished object as related parameters. Send STL to Cura / Bambu Studio.
  Preferences in three columns. Project format unchanged. Tested on my real parts: a speaker
  riser, an Adax panel, a Loop Mixer bracket (Riser, Panel and Bracket.stl in
  STL_Rebuild_examples_for_Claude/).
- v004.0 (IMPLEMENTATION.md §31–§32): prism twist / top scale / slices; offset on prisms,
  revolved profiles and drawings (round, round all, sharp, chamfer: a clearance); profile
  holes (difference() of name_holeN lists); a profile chosen by a text parameter
  (ternary in polygon()); Import outline from SVG / DXF in the Profile tab; Resize;
  Extruded drawing (linked SVG / DXF via linear_extrude + import); Height map (PNG via
  surface(), own PNG decoder); the Parameters panel renamed Customizer (Quality first and
  folded); point lists folded by default; greyed fields instead of hidden ones; folding in
  the SCAD source panel.
- v004.1: round printer bed for delta printers (Preferences → Printer bed: diameter and
  height; red when any point is outside the circle). Not in the docs, by choice.
- v004.3 (IMPLEMENTATION.md §33–§34): buttons that write a parameter's name at the cursor;
  parameters folded by the beginning of their names, and gathered with // dividers in the
  .scad; Loop ×2 / ×3; new loops from -1 to 1; faster viewport (booleans and geometry
  kept); Drop to bed / Align / bed check on the cut shapes; coloured manual editor; colours
  of transparent solids and overhangs; the new Measure tool. Project format unchanged.
- v003.0 added profiles (named lists of points for prisms and revolved profiles), the
  Profile tab (2D editor with curves: smooth and rounded points, Fillet, Move and scale,
  right-click menus, range / rectangle selection), Shell, and reference pictures (a file
  referred to, never changed; scan dpi, crop, perspective, measuring cursors, mirror axis
  as replayed steps; profile traced from a picture). IMPLEMENTATION.md §24–§30.
- It opens hand-written .scad files. Parameter sets (OpenSCAD's name.json), Customizer
  groups/lists, conditions (if/else, ternaries), "Show this branch", notes and the file
  comment, reload when files change on disk, and a view snapshot all work.
- Known limit, by choice: vectors and indexing (p = c ? [..] : [..]; p[0]) and
  assignments inside blocks stay as code blocks; I adapt my files instead (one parameter
  per value).

BEFORE ANYTHING ELSE
1. Clone the repo and read IMPLEMENTATION.md, starting with "Working on this project",
   then the version sections (§24–§36 are the recent ones), then README.md and
   tools/README.md.
2. Run npm test (Node 22.2+; install OpenSCAD in the sandbox for the geometry tests).
3. Tell me in a few lines what you understood, then wait for my description of the new
   functions. Don't write code yet.

HOW WE WORK
- One branch only: main. No feature branches, no PRs.
- Before coding a new function: give me your take and a short plan (options and
  trade-offs where there are real choices). Code only after I agree. If I ask for an
  opinion or say "don't generate code yet", just analyse.
- If one of my messages looks cut off mid-sentence, ask whether it is complete.
- Versions:
  - APP_VERSION in web/js/ui/state.js, kept in step with src-tauri/tauri.conf.json and
    src-tauri/Cargo.toml.
  - Test builds: vNNN.N-devN (tauri/Cargo N.N.0). CI publishes them as pre-releases
    named openscad-gui-dev.exe, so the stable release stays "Latest" and both exes can
    sit next to each other.
  - The final version of the round drops the dash.
  - CI (.github/workflows) builds and makes the GitHub release from APP_VERSION on every
    push to main: don't push tags yourself. A session cannot edit releases on GitHub:
    when I want release notes, give me the text to paste.
- With each dev build, give me a short list of things to test.
- Compatibility: you may break the project format, .scadgui.json and preferences until
  the next final release; I try test builds on copies of my projects.
- With every change, update the tests. During development, update README.md (keep the
  Live link and the current formatting style), the GUI cheatsheet (web/cheatsheet.html,
  web/js/ui/shortcuts.js — it must still print on two A4 landscape pages) and a new
  section in IMPLEMENTATION.md only when I ask (usually at the final release).
- OpenSCAD compatibility is the main goal: every new field must be plain OpenSCAD that
  the reader (core/scadimport.js) reads back. When the viewport must imitate OpenSCAD,
  measure OpenSCAD 2021 (installed in the sandbox) instead of guessing, and put the
  measured values in a test (tests/files2d.test.js, tests/extrude.test.js are examples).
- UI choices I made: point lists folded by default; greyed-out fields rather than fields
  that appear and disappear; profiles are zero-based, offsets / clearances go on objects.
- Before a release, run the checks in tools/:
  - corpus comparison with OpenSCAD and round trips, for the file reader and the code
    generator;
  - the Playwright browser harness (tools/browser/harness.py; desktop.py adds a stand-in
    for the desktop backend) and the desktop self-tests (xvfb), for the UI.
- UI: I work on two 28" 4K monitors at 150 % scaling: no small text, captions and grey
  text must stay readable.
- Commit messages end with the attribution lines the session gives you.

OPEN AND CLOSED IDEAS
- Offered, not decided: in Make parametric, choosing the pieces of a "foot" so that they move
  together with one parameter; in STL rebuild, proposing simple shapes instead of odd
  outlines while clicking. Both explained in docs/HANDOVER-ADDENDUM.md.
- To hear from me: whether Send STL works with my real Cura and Bambu Studio (it was tried
  only with stand-ins).
- STL rebuild stays click by click: no fully automatic rebuild (I know it gives awful results).
- Postponed (big changes): a 2D mode; 3MF export with separate parts; profiles in
  parameter sets and profiles from include files.
- Dropped, don't propose again: library profiles (I copy points instead), projection,
  polyhedron, multmatrix, roof.
- Colours stay at slicer level, not per object.

HOW I LIKE ANSWERS
- Lists as a), b), c), with sub-items b.1), b.2), so I can refer to them.
- Long messages end with "What changes for you:" (exe to download, steps, or "nothing").
- Short and to the point: no recap of steps, just what came out and what to try.

MY ENVIRONMENT (for context)
- Windows 10/11; the GUI exe lives next to openscad.exe in C:/Portable/OpenSCAD/.
- My include libraries are in C:/Portable/openscad/ (included by full path).
- I print on a Bambu Lab H2S; slicers: Bambu Studio and Cura.
- I use OpenSCAD's Customizer with parameters and selector values that switch branches
  via if() or the ternary operator.
```
