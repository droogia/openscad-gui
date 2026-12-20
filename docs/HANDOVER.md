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
- Stable version: v003.0 (released; I use its openscad-gui.exe for real work, so it must
  stay untouched). Test builds of the next round are vNNN.N-devN pre-releases
  (openscad-gui-dev.exe).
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
   then the version sections (§24–§30 are the recent ones), then README.md and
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
- Compatibility: you may break the project format, .scadgui.json and preferences until
  the next final release; I try test builds on copies of my projects.
- With every change, update the tests. During development, update README.md (keep the
  Live link and the current formatting style), the GUI cheatsheet (web/cheatsheet.html,
  web/js/ui/shortcuts.js — it must still print on two A4 landscape pages) and a new
  section in IMPLEMENTATION.md only when I ask.
- Before a release, run the checks in tools/:
  - corpus comparison with OpenSCAD and round trips, for the file reader and the code
    generator;
  - the Playwright browser harness and the desktop self-tests (xvfb), for the UI.
- UI: I work on two 28" 4K monitors at 150 % scaling: no small text, captions and grey
  text must stay readable.
- Commit messages end with the attribution lines the session gives you.

HOW I LIKE ANSWERS
- Lists as a), b), c), with sub-items b.1), b.2), so I can refer to them.
- Long messages end with "What changes for you:" (exe to download, steps, or "nothing").
- Short and to the point: no recap of steps, just what came out and what to try.

MY ENVIRONMENT (for context)
- Windows 10/11; the GUI exe lives next to openscad.exe in C:/Portable/OpenSCAD/.
- My include libraries are in C:/Portable/openscad/ (included by full path).
- I print on a Bambu Lab H2S.
- I use OpenSCAD's Customizer with parameters and selector values that switch branches
  via if() or the ternary operator.
```
