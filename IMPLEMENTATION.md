# OpenSCAD GUI — Implementation plan

This document records the implementation proposal agreed for
[OpenSCAD GUI Specifications.md](OpenSCAD%20GUI%20Specifications.md) (§16), and the
decisions taken. The specification remains the reference; this file explains *how*.

## Working on this project

Notes for whoever continues the development (a person or a new Claude session).

- **Repository**: `droogia/openscad-gui`, one branch only: `main`. No feature branches.
- **Versions** are `vNNN.N` (`v002.5`) in `APP_VERSION` (`web/js/ui/state.js`); keep
  `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` in step (`2.5.0`). Pushing a
  version with no release yet builds `openscad-gui.exe` and publishes the release (see
  `.github/workflows/build.yml`).
- **Test builds** during a development round: a version with a dash, e.g. `v003.0-dev1`,
  `-dev2`, … (tauri/Cargo: `3.0.0`): published as **pre-releases** named
  `openscad-gui-dev.exe`, so the last stable release stays *Latest* and the two programs
  can sit side by side. The final version of the round drops the dash.
- **Compatibility**: until the next final release the project format, the `.scadgui.json`
  and the preferences may change without migration; a project of another format opens
  from its `.scad`. The user tries test builds on copies of his projects.
- **Every change**: tests (`npm test`) added or updated. README, the GUI cheatsheet
  (`web/cheatsheet.html`, `web/js/ui/shortcuts.js`) and a new section here are updated
  when the user asks (during a development round he says when); the cheatsheet must
  still print on two A4 landscape pages.
- **Checks** before a release: `npm test`; for the reader / generator the corpus and
  round-trip tools; for UI the browser harness and the desktop self-tests
  ([tools/README.md](tools/README.md)).
- **Readability**: the user works on two 4K monitors at 150 %: no small text in the UI.
- **Conversation conventions**: lists as a), b), b.1); long messages end with "What
  changes for you" (exe name, steps, or "nothing"); ask when a request looks cut off;
  discuss before coding when asked for an opinion or a plan.
- **Commit messages** end with the attribution lines the session asks for.

## Contents

- [Working on this project](#working-on-this-project)
- [1. Technology](#1-technology)
- [2. Architecture](#2-architecture)
- [3. Internal representation](#3-internal-representation)
- [4. Transformations (spec §5, §17.1)](#4-transformations-spec-5-171)
- [5. Offsets (decision)](#5-offsets-decision)
- [6. Files (decision)](#6-files-decision)
- [7. OpenSCAD integration (spec §2)](#7-openscad-integration-spec-2)
- [8. Technical risks](#8-technical-risks)
- [9. Milestones](#9-milestones)
- [10. Loops (`for`) — implemented in v000.6](#10-loops-for--implemented-in-v0006)
- [11. Menus, section view, libraries — v001.1](#11-menus-section-view-libraries--v0011)
- [12. `@gui` directives — v001.4](#12-gui-directives--v0014)
- [13. Axis snap, locked groups — v001.5](#13-axis-snap-locked-groups--v0015)
- [14. Real booleans, printer bed, library shapes from the project — v001.6](#14-real-booleans-printer-bed-library-shapes-from-the-project--v0016)
- [15. Origin, clearance, keyboard, recent files, fonts — v001.10](#15-origin-clearance-keyboard-recent-files-fonts--v00110)
- [16. Reading OpenSCAD files written by hand — v001.14](#16-reading-openscad-files-written-by-hand--v00114)
- [17. More of OpenSCAD read as objects — v001.15](#17-more-of-openscad-read-as-objects--v00115)
- [18. Quality of life — v001.16](#18-quality-of-life--v00116)
- [19. Cheatsheets; stable release — v002.0](#19-cheatsheets-stable-release--v0020)
- [20. Parameter sets, choices, conditions — v002.2](#20-parameter-sets-choices-conditions--v0022)
- [21. Booleans as OpenSCAD, fixes from real files — v002.3](#21-booleans-as-openscad-fixes-from-real-files--v0023)
- [22. Object types in the tree, comment names — v002.4](#22-object-types-in-the-tree-comment-names--v0024)
- [23. Branches, snapshots, comments, files changed on disk — v002.5](#23-branches-snapshots-comments-files-changed-on-disk--v0025)
- [24. Profiles — v003.0](#24-profiles--v0030)
- [25. The Profile tab — v003.0](#25-the-profile-tab--v0030)
- [26. Curves — v003.0](#26-curves--v0030)
- [27. Reference pictures — v003.0](#27-reference-pictures--v0030)
- [28. Profile from a picture, Shell — v003.0](#28-profile-from-a-picture-shell--v0030)
- [29. Pictures as file references — v003.0](#29-pictures-as-file-references--v0030)
- [30. Editing profiles: Fillet, Move and scale, menus, selection — v003.0](#30-editing-profiles-fillet-move-and-scale-menus-selection--v0030)
- [31. Twist, scale, offset; holes; profiles chosen by a parameter — v004.0](#31-twist-scale-offset-holes-profiles-chosen-by-a-parameter--v0040)
- [32. Import outline, Resize, drawings, height maps — v004.0](#32-import-outline-resize-drawings-height-maps--v0040)
- [33. Parameter groups, nested loops, speed — v004.3](#33-parameter-groups-nested-loops-speed--v0043)
- [34. Measure — v004.3](#34-measure--v0043)
- [35. STL rebuild — v005.0](#35-stl-rebuild--v0050)
- [36. Make parametric, slicers, Preferences — v005.0](#36-make-parametric-slicers-preferences--v0050)

## 1. Technology

| Area | Choice | Why |
|---|---|---|
| Desktop shell | **Tauri 2** (Rust) | HTML/JS UI with a small Rust backend for what a browser cannot do: launching OpenSCAD, reading its stderr, real file paths, preferences. Uses the system WebView (WebView2 on Windows 10/11), so the executable is small. |
| UI | Plain HTML + ES modules, no bundler, no framework | Readable, no npm build step. |
| 3D viewport | three.js (vendored in `web/vendor/three`) | Orbit/pan/zoom, perspective/orthographic cameras, transform gizmos. |
| Boolean display | Manifold (WASM, vendored) since v001.6 — see §14 | At first (spec §14, §17.3) the viewport had no geometry engine: a `difference()` base drawn solid, subtractive objects as translucent red ghosts. Since v001.6 differences and intersections are computed with Manifold, the kernel of recent OpenSCAD versions; the subtracted objects stay as red ghosts. OpenSCAD remains the authoritative geometry: the **OpenSCAD render** tab shows a PNG rendered by OpenSCAD from the current source and camera. |
| SCAD view | Own lightweight highlighter | Avoids bundling a code-editor library. |
| Tests | `node --test` (built into Node ≥ 22) | The core modules have no DOM or three.js dependency, so they are tested directly. |

**Browser mode.** The same `web/openscad-gui.html` also runs in a plain browser (and on
GitHub Pages). Without the Tauri backend it cannot launch OpenSCAD: saving downloads the
two project files, and the OpenSCAD commands are disabled.

**Target OpenSCAD.** The official stable release is still 2021.01; the 2026 builds are
development snapshots. Generated code uses only syntax accepted by both. The executable
path is configurable; on Windows the console wrapper `openscad.com` (next to
`openscad.exe`) is used for command-line runs so that warnings and errors can be read.

## 2. Architecture

```
web/
  openscad-gui.html      main page (the Tauri window and GitHub Pages both load it)
  css/app.css
  js/core/               pure logic, no DOM, no three.js — unit tested
    expr.js              expression AST: parse, print, evaluate, rename
    params.js            parameter table: validation, ordering, evaluation, usage
    model.js             scene graph: nodes, operations, offsets, undo history
    geometry.js          OpenSCAD-compatible tessellation, matrices, bounding boxes
    codegen.js           deterministic .scad generator + line → node source map
    project.js           .scadgui.json (de)serialisation and source hash
    messages.js          parser for OpenSCAD warnings and errors
    linear.js            linear forms of expressions (parametric snapping)
    csg.js               booleans with Manifold, kept between refreshes
    meshkey.js           the key of a mesh, for the caches
    measure.js           corners, edges, surfaces of a mesh; distances and angles
    recognise.js, forms.js     the surfaces of an STL: flat, round, cone, sphere, ring
    rebuild.js, formed.js      from a surface to the object that makes it
    outline.js, fit.js         sections of the STL as profiles, read as lines and arcs
    pattern.js, symmetry.js    equal holes as loops; where an STL is symmetric
    compare.js, tree.js        the model against the STL (rebuild-worker.js: in a worker)
    excess.js, twice.js        cutting what is too much; pieces that are there already
    simplify.js                a lighter copy of an oversampled STL
    relate.js                  Make parametric
    parametric.js        expressions for Align / Face snap / Axis snap
    library.js           scanner of include files, @gui comments
  js/ui/                 DOM and three.js
    state.js             the shared `app` object, preferences defaults, version
    app.js               refresh, selection, undo, source, start-up
    commands.js          menus, commands, keyboard
    objects.js           add / combine / duplicate …, arrow buttons
    tools.js             section view, face and axis snap
    measure.js           the Measure tool and its list
    rebuild.js           the STL rebuild tool and its panel
    relate.js            the Make parametric panel
    busy.js              the dial for slow work
    param-insert.js      the buttons that write a name at the cursor
    files.js             new, open, save, import
    openscad.js          OpenSCAD detection, check, render, export, launch, slicers
    libraries.js         include files, Library menu, library shapes
    imports.js           imported STL files
    patterns.js          loops with presets
    layout.js            preferences, panels, view settings
    viewport.js          three.js scene built from the model
    tree.js, props.js, params-panel.js, source-panel.js, depview.js, menu.js
    backend.js           Tauri commands, or browser fallbacks
src-tauri/               Rust: OpenSCAD process manager, slicers, file I/O, preferences
tests/                   node --test
```

## 3. Internal representation

The scene graph is the master copy; the `.scad` text is always generated from it and
never parsed back (spec §3).

* **Expressions** (spec §17.2). Every dimension, translation and rotation value is an
  AST: `num` (keeps its literal text), `var`, `bin` (`+ - * / % ^`), `neg`, `call`
  (`sin`, `sqrt`, `min`, … — trigonometry in degrees, as in OpenSCAD) and `paren`
  (keeps the user's parentheses). Text typed by the user is parsed into the AST; the
  generator prints it back; the viewport evaluates it.
* **Parameters**: ordered list of `{name, expr, kind}` where `kind` is `user` or
  `offset`. Names are validated (OpenSCAD identifier, not a keyword or built-in, no
  duplicates). They are written in dependency order (stable topological sort), because
  OpenSCAD evaluates assignments in sequence. Cycles are reported as errors.
* **Nodes**: `{id, type, name, visible, translate[3], rotate[3], …}` with types `cube`,
  `cylinder`, `sphere`, `group`, `union`, `difference`, `intersection`. A difference's
  first child is the base, the others are subtractive.

## 4. Transformations (spec §5, §17.1)

Each node stores its rotation and its translation as two separate expression triples,
never as a matrix. The rotation is applied about the object's own origin, the
translation places it in its parent's space (world space for top-level objects). The
generator therefore always writes:

```scad
translate([tx, ty, tz])
    rotate([rx, ry, rz])
        shape();
```

A translation or rotation that is literally `[0, 0, 0]` is omitted; the order never
changes. OpenSCAD's `rotate([x, y, z])` rotates about X, then Y, then Z
(matrix `Rz·Ry·Rx`); `geometry.js` builds exactly that matrix and the viewport uses the
matrices computed there, so the viewport cannot drift from the generated code.

## 5. Offsets (decision)

When a gizmo drag or a nudge button moves an axis whose value is an expression, the
expression is kept and a named offset parameter is added:

* X = `base_width + 2`, moved by 7.5 → `offset001 = 7.5`, X = `base_width + 2 + offset001`.
  Offsets are numbered globally and never reused, and can be renamed (a renamed offset
  becomes an ordinary parameter).
* A later move of an axis that already ends in `+ offsetNNN` changes that parameter.
  If the offset has other clients, the user is **asked** whether to move all of them
  (update the shared offset) or only this object (add a new offset).
* A plain number is simply changed.
* An auto-named offset that returns to 0 and has no other client is removed.
* In the `.scad` file offsets have their own `// Offsets` block.

## 6. Files (decision)

A project is a pair of files in the same folder: `name.scad` (clean, conventional
OpenSCAD) and `name.scadgui.json` (the scene graph, the master copy). The JSON stores a
hash of the `.scad` it last wrote; if the `.scad` no longer matches, the project opens
as **manually edited** and the user decides which one wins. A `.scad` without a sidecar
opens as plain code (no object tree). The JSON has a `format` number; older formats are
not kept loadable while the project is in development.

## 7. OpenSCAD integration (spec §2)

| Action | Command |
|---|---|
| Detect version | `openscad --version` |
| Check (warnings/errors, after each change, debounced) | `openscad -o check.echo file.scad` |
| Render PNG with the viewport camera | `openscad --render -o view.png --imgsize=W,H --camera=eye,center --projection=p\|o` |
| Export | `openscad -o out.stl\|.3mf\|.off\|.amf\|.obj file.scad` |
| Send to a slicer | the export above into the temporary folder, then `UltiMaker-Cura --single-instance name.stl` / `bambu-studio name.stl` |
| Open in OpenSCAD | `openscad file.scad` (one tracked process; enable *Design → Automatic Reload and Preview* there) |

Runs are asynchronous and can be cancelled. Error line numbers are mapped back to tree
nodes through the generator's source map.

## 8. Technical risks

1. Rotation order (OpenSCAD X→Y→Z = Euler `ZYX`) — covered by tests against OpenSCAD.
2. Gizmo rotations converted back to three angles: gimbal lock near ±90° on Y,
   `44.99999`-style noise — round to the angle snap.
3. Tessellation: the viewport uses OpenSCAD's own `$fn/$fa/$fs` formulas, so facets match.
4. Face snapping on rotated faces: floating-point build-up — tolerances, snapping last.
5. Error lines mapped to the wrong object — source map built while generating.
6. Hand-edited code drifting from the model — sidecar hash, explicit manual state.
7. CLI differences between OpenSCAD 2021.01 and the 2026 snapshots — version detection.
8. WebView rendering on weak integrated graphics — low triangle counts, browser mode
   for testing.
9. Packaging — GitHub Actions builds the Windows executable.

## 9. Milestones

| | Content |
|---|---|
| **M1** ✓ | Tauri shell, layout, model, expressions, parameters, cube/cylinder/sphere, numeric transforms with nudge buttons (offsets), groups, union/difference/intersection, generator, save/open, OpenSCAD check/launch/render/export, undo/redo, viewport picking, the §17 acceptance test |
| M2 | Messages ↔ tree linking polish, OpenSCAD render tab polish, duplicate/delete refinements |
| M3 ✓ | Translation/rotation gizmos (one undo step per drag), grid snapping, basic alignment. The rotation gizmo is a gimbal of `rotate([x, y, z])`: the X ring turns about the object's own X axis, the Y ring about the axis after the Z rotation, the Z ring about the parent's Z axis, so each ring changes one angle only |
| M4 ✓ | Face-to-face snapping with visual feedback: pick a face of the selected object, then a face of another; the object is translated (never rotated) so that the planes coincide, optionally centred. Planar faces = all coplanar triangles of the picked mesh. Also: navigation view cube |
| M5 (part) ✓ | Parametric snapping (linear forms of bounding features, checked against the geometry), torus / prism / revolved profile / text / imported STL (meshes follow OpenSCAD's facets, including rotate_extrude starting at 180° for a full turn and truncating the steps of a partial one), resizable panels, rotation angles wrapped at ±360 |
| v001.0 ✓ | Hull and Minkowski (result meshes from a convex hull in the core; Minkowski exact for convex shapes), mirror (with "keep the original") and scale; linked copies as OpenSCAD modules (shape definitions in the tree, instances with their own placement, make independent); measure tool; dependency view |
| Later | Experimental source → model sync, live loop / linked copies during gizmo drags, colours (postponed: colour changes belong to the slicer, by layer) |

## 10. Loops (`for`) — implemented in v000.6

Decisions: generic For node plus presets; values are a range or the pair `[-d, d]`
(the only list in regular use); presets create named parameters. A loop's translation
and rotation are applied in each iteration; when a loop only translates a single object,
its translation is folded into the object's (`translate([-30 + i * pitch, 0, 0])`).
Loop variables must differ from parameter names and from the loops around or inside
them; separate loops can all use `i`.

**Node.** A new container, *For*, in the object tree. Its properties are a loop variable
name (`i`, then `j` for a nested loop) and a range: start, end and step, each an
expression (`[0 : 1 : hole_count - 1]`). Its children are the template: their values can
use the loop variable, e.g. translate X = `i * hole_pitch`.

**Generated code.** Plain OpenSCAD, with the usual transform order outside the loop:

```scad
// Holes
for (i = [0 : 1 : hole_count - 1])
    translate([i * hole_pitch, 0, -1])
        cylinder(h = base_height + 2, d = hole_diameter, center = true);
```

Inside a `difference()` a loop subtracts all its instances (OpenSCAD unites the
iterations), so hole patterns work directly.

**Presets.** *Linear pattern* (count, pitch, axis), *Grid pattern* (two nested loops)
and *Circular pattern* (count, angle: `rotate([0, 0, i * 360 / count])`) only fill in
the expressions: the result is an ordinary For node that can be edited further.

**Viewport.** Every iteration is drawn. The first instance is the template: clicking any
instance selects the child; gizmos and arrow buttons act on the template values, so with
`i * pitch + offset001` all instances follow. Iterations shown are capped (e.g. 500) to
keep the viewport responsive; OpenSCAD still renders them all.

**Scope.** The loop variable exists only inside its loop: it is offered in the fields of
the loop's descendants, not in the global parameter list; the expression evaluator gets
scoped variables.

**Not in the first step.** Loops over explicit lists of values or vectors,
`intersection_for`, `let`, conditions.

## 11. Menus, section view, libraries — v001.1

- a) **Menu bar** (`ui/menu.js`): hierarchical menus built from one description in
   `commands.js` (`menus()`); every item is a command of `COMMANDS`, run through `app.run`,
   enabled by `cmdState()`. Items marked `desktop` are greyed out in the browser. The
   info area on the menu line shows the selection (icon, type, main sizes).
- b) **Section view**: three.js local clipping planes on the viewport materials; display
   only, nothing is written to the model or the code.
- c) **Libraries** (`core/library.js`): a small scanner of OpenSCAD source (comments,
   strings and brackets aware) lists the top-level modules (with parameters and
   defaults), functions and assignments of each configured include file; the comment
   block right above a definition (or at the end of its line) is its help. Numeric
   values are evaluated in file order and registered as external names
   (`params.setExternal`), so expressions can use them and parameters cannot shadow
   them. Nothing is hard-wired: the menus and property fields come from the scan.
- d) **Library shapes** (node type `libcall`): `module(name = value, …)` with arguments
   kept as OpenSCAD text (vectors, strings…), renamed with the parameters they use;
   optional `linear_extrude` for 2D modules. Their mesh comes from OpenSCAD: a temporary
   file with the includes, the parameters the call needs, the loop values and the call,
   exported as binary STL; results are cached by text hash and rendered one at a time.
   OpenSCAD's "not a 3D object" message tells a 2D module.

## 12. `@gui` directives — v001.4

Comment lines `@gui …` in a module's help block (`library.parseGui`) give its menu
label and icon, the arguments of new objects, the editor of each argument and the
primitive it behaves like. Arguments stay OpenSCAD text in the node; those that parse
as expressions or vectors of expressions are also exposed as slots (`arg.size.0`), so
the arrow buttons, P, offsets, renaming and the dependency view work on them. `like`
is stored on the node (`{ type, map, defaults }`, refreshed when the files are read
again); `model.likeNode` builds a pseudo primitive from it, used for the stand-in mesh
and by the parametric snapping (always checked against OpenSCAD's real mesh).

## 13. Axis snap, locked groups — v001.5

- a) **Axis snap** shares the face-snap picking (`snapState.mode = 'axis'`). The axis of a
   clicked part: round primitives (and library shapes `like cylinder`) use their own Z
   axis through their origin; anything else the line through its box centre along the
   clicked face's normal. The move is the offset between the axes with the component
   along them removed (`geometry.axisSnapDelta`). When the axes run along a world axis,
   `parametric.axisSnapChanges` writes `center` features as expressions, after checking
   that each part's centre is on its axis.
- b) **Locked containers**: `node.locked` (default true for groups, false for operations;
   `model.isLocked`, `model.lockedBy`). The UI refuses independent moves of parts
   (nudge, gizmo, align, snaps), makes their placement read-only and does not drill into
   a locked container in the viewport.

## 14. Real booleans, printer bed, library shapes from the project — v001.6

- a) **Real booleans** (`core/csg.js`): every evaluated instance knows the instance it is
   in (`up`). For each difference / intersection not inside another one, the parts are
   converted to Manifold solids in world coordinates (faces reversed under mirroring),
   combined, and the result is drawn as one solid. The solid parts inside stay in the
   scene with an invisible material, so picking, face / axis snap and measuring work on
   them; subtracted parts stay as ghosts. The WASM module is loaded once, in the
   background; on failure the old ghost display is used for that object.
- b) **Printer bed**: an outline and a dashed box in the viewport (not part of the model),
   red when the bounds of the drawn objects leave it. **Drop to bed** writes
   `Z − (lowest point)` with the parametric `min` feature when it is exact.
- c) **Save as library shape**: `model.moduleNeeds` finds the parameters an object needs
   (closure, dependency order) and what prevents it; `codegen.moduleSource` writes the
   module (placement left to the call) with its `@gui` lines; the UI appends it to an
   include file (after a `.bak` copy), reads the files again and replaces the object by a
   library shape whose arguments are the parameter names.
- d) **Browser libraries**: file contents loaded through a file input and kept in
   localStorage by file name; the include lines keep the paths typed by the user.

## 15. Origin, clearance, keyboard, recent files, fonts — v001.10

- a) **Origin of a container**: for a new origin `c` (in its own axes) the children's
   translations get `− c` and the container's `+ R·c` (R: its rotation), so the world
   placement is unchanged; expressions keep their form (`dx − 96`).
- b) **Clearance**: a project parameter `fit`; primitives get `r + fit` / `size + 2 * fit`
   (non-centred cubes also `translate − fit`), library shapes through their `like` map.
- c) **Fonts**: the Rust command `list_fonts` reads the name tables (family and style,
   IDs 1 and 2, as fontconfig) of the font files in the system font folders
   (ttf-parser); the browser uses `queryLocalFonts` when allowed, else a fixed list.
- d) **Recent files**: in the preferences (`recent`, `reopenLast`).

## 16. Reading OpenSCAD files written by hand — v001.14

- a) **Parser** (`core/scadparse.js`): a tokenizer (names may start with a digit, as in
   OpenSCAD) and a statement parser that keeps every statement's source span. Expressions
   are not parsed here: each argument is kept as text with its span. Comments are
   attached as `lead` (between the previous statement and this one), `trail` (same
   line), file `header` (up to the last blank line before the first statement) and
   `footer`.
- b) **Conversion** (`core/scadimport.js`), in order:
   - b.1) top level sorted into includes, assignments, module/function definitions,
        objects; an `include` after other statements stays in place (with the
        definitions), since what it defines may depend on what comes before;
   - b.2) parameters: numeric assignments whose names all resolve to other candidates or
        to numeric library values (iterated until stable); the rest, `$` variables and
        `echo`/`assert`, go to `project.defs` verbatim;
   - b.3) modules: parameterless ones made only of convertible statements → project
        shapes; the others → `project.localLib` verbatim;
   - b.4) statements → nodes; transforms fold into the node (`translate` + `rotate` in the
        GUI's order), a `for` takes the transforms directly inside it, the pattern
        `for (m = [0, 1]) mirror([m, 0, 0])` is a mirror that keeps the original;
        anything that does not convert (an `Opaque` exception) → a `code` node holding
        the statement's text.
- c) **Code nodes**: rendered like library shapes, by OpenSCAD in the background, with the
   includes, the parameters they need (also through the file's definitions and
   modules), `defs` and `localLib`; relative `include`, `import` and `surface` paths are
   made absolute for the temporary file. A 2D result is rendered again inside
   `linear_extrude(0.5, center = true)`.
- d) **Code generation**: a plain group is a bare block `{ … }` (no geometry of its own)
   so that it is read back as a group; the file's header and footer comments, its
   definitions and its modules are written back.
- e) **Round trip**: generate → read → generate gives the same text (test in
   `tests/import.test.js`). Checked against OpenSCAD on the 48 example files shipped
   with OpenSCAD and 212 files of MCAD, Mendel90, PrusaMendel, obiscad and threads-scad
   (all 260 are parsed and read): the original and the regenerated code export the same
   geometry (volume and bounds; SVG for 2D; echo output for files with no geometry) for
   all 48 examples and 189 of the 212 files, no file differs; the other 23 are Mendel90
   whole-machine assemblies too slow to render for the comparison.
- f) **Color**: `node.color` holds the arguments of `color()` as OpenSCAD text; it is the
   outermost statement of the object (before translate / rotate, which it commutes
   with). The viewport tints solid objects and boolean results with the nearest color
   up the tree (CSS / SVG names, `#rrggbb`, `[r, g, b]`).

## 17. More of OpenSCAD read as objects — v001.15

- a) `$fa` / `$fs` on spheres, cylinders, revolved profiles and tori: kept (`node.fa`,
   `node.fs`), editable when present; the viewport derives the facets from them as
   OpenSCAD does when there is no `$fn` (object or global).
- b) Cylinders mixing radii and diameters: written as radii (a diameter halved).
- c) `rotate(a, v)` with v = ±X, ±Y, ±Z: the same rotation as `rotate([a, 0, 0])` etc.
- d) `for (x = …, y = …)`: nested loops. A loop over a list of numbers or expressions:
   loop mode `list` (`node.values`); a list of vectors stays code (the expressions are
   numbers only).
- e) Modifiers `#` and `%`: `node.modifier`, written before the object's first statement.
   The viewport draws `#` in violet (a translucent violet ghost inside a boolean or a
   hull) and `%` as pale dashed edges; `%` objects are left out of the viewport
   booleans, as OpenSCAD leaves them out of the model.
- f) The red ghosts' transparency: a small slider in the view tools (preference
   `ghostOpacity`); it changes the materials in place, without rebuilding the scene.

## 18. Quality of life — v001.16

- a) **Lay flat** (`tools.js` layFlat / finishLayFlat): the face snap's picking with mode
   `flat`. In the parent's frame, `G.rotationBetween` turns the face normal onto −Z
   (half a turn about a perpendicular axis when it already faces up); the result is
   R = Q · rotate(current), written as euler angles (the simpler of the two equivalent
   sets). The object's meshes, moved by W_new · W_old⁻¹, give the lowest point; one
   change sets the rotation and moves the object down to Z = 0. Not inside loops or
   shapes (one placement for several copies).
- b) **Overhangs**: a colour per vertex (white material colour) on solid meshes and boolean
   results; a triangle is orange when its world normal points down by more than
   sin(angle) and it does not lie on the bed (|z| < 0.02).
- c) **Export selection** (`M.selectionProject`): a copy of the project whose top level is,
   for each selected object, the chain of containers around it: groups, loops, mirrors
   and scales keep their kind; booleans and hulls become plain groups with their
   placement; the object itself is kept whole. The normal export runs on it.
- d) **Command palette** (`palette.js`): built from `menus()` (submenus included: recent
   files, library shapes, …) and the object tree; every typed word must match the label,
   the menu path or the detail, label matches first; disabled commands are shown dimmed.
- e) **Isolate**: `viewport.isolate` (a set of node ids); an instance is drawn when it or a
   container around it is in the set; boolean results only for isolated roots.
- f) **Undo history**: `History` keeps a label per step (`labels`, `futureLabels`); the
   Edit menu lists them and undoes / redoes several steps at once.
- g) **Tree filter** and **F2 rename** (`tree.js`): the filter keeps the matching objects
   and the containers around them, opened; F2 opens the rename field of the selected row.

## 19. Cheatsheets; stable release — v002.0

- a) **📖 OpenSCAD**: opens `prefs.cheatsheetUrl` (default: the OpenSCAD cheatsheet of the
   2026.03.01 snapshot). Desktop: `open_scad_cheatsheet` shows it in a window of its own
   (label `scadsheet`, an external page with no access to the program: that label is not
   in the capabilities), reused on the next click and sent to the new address if the
   preference changed; the system's browser cannot be asked to reuse a tab. Browser: a
   named tab (`openscad-language-cheatsheet`). Other `http` links clicked in the desktop
   app go to the system's browser through `open_url` (ShellExecute on Windows, xdg-open
   / open elsewhere; anything but http/https is refused).
- b) **📖 GUI**: `web/cheatsheet.html`, a static page. The desktop app opens it in a second
   window (`open_cheatsheet`: a WebviewWindow labelled `cheatsheet`, focused again when
   it is already open); closing the main window ends the program, cheatsheet included.
   In the browser it opens in a named tab, and it has its own address on GitHub Pages.
   Both window commands are `async`: on Windows, creating a window from a synchronous
   command deadlocks WebView2 (v002.0 opened a blank window and froze).
- c) The shortcut tables come from `ui/shortcuts.js`, the same list as Help → Keyboard
   shortcuts. The rest is written in the page. A print stylesheet makes it white, A4
   landscape, three columns (two pages).
- d) **v002.0** marks the first stable release, following the versioning of the author's
   other projects (a new major number for a stable state). v002.2 reopened development
   (parameter sets, choices, conditions) and changed the project format to 2; from the
   next release declared final, the project files (`.scadgui.json`), the preferences and
   the `.scad` layout stay compatible: every later version opens what an earlier one
   saved, converting it when a format changes. A project file of another format is
   opened from its `.scad` (with a message).

## 20. Parameter sets, choices, conditions — v002.2

- a) **Expressions** (`core/expr.js`) also have texts (`"lid"`), `true` / `false`,
   comparisons (`== != < <= > >=`), `&& || !` and `c ? a : b`, with OpenSCAD's
   precedence; printing adds the parentheses OpenSCAD needs. Values are numbers, texts
   or booleans: the fields of objects still need numbers (an error says which value is
   not one), parameters and conditions may hold any of them. Truth is OpenSCAD's
   (false, 0 and "" are false). Mixed-type comparisons are false.
- b) **Conditions**: `node.condition` (an Expr, a slot like the others, so renames and
   usage counts follow). Evaluated in the scope around the object (loop variables
   included); false → the object and what is inside it are not visible (not in the
   booleans either). Written as `if (…)` around the object (`if (…) { … }` for a plain
   group). Reading: `if (c) A else B` → A with `c`, B with `!c`; an `else if` chain
   combines its conditions; a condition with unknown names keeps the whole `if` as code.
- c) **Parameter sets** (`model.js`): `project.sets = [{ name, values: { param: text } }]`
   and `project.activeSet`. The texts are OpenSCAD's (a text parameter's value without
   quotes). `effectiveParams` / `effectiveGlobal` give the values with the selected set;
   scene evaluation, the background renders of library shapes and code, the OpenSCAD
   render and the export use them (`withSet` makes the copy written to the temporary
   file); the syntax check uses the file's defaults so its line numbers match. The
   sets are read from and written to OpenSCAD's `name.json` (`readSetsFile`,
   `writeSetsFile`), not stored in `.scadgui.json`, which keeps only the selected set's
   name. Renaming / deleting a parameter updates every set.
- d) **Customizer groups**: `param.group` (none = "Parameters"); the generator writes a
   group marker whenever the group changes, in dependency order. `$fn`, `$fa`, `$fs`:
   `project.fn / fa / fs`, their descriptions and widgets in `project.quality`, their
   group in `qualityGroup`, before the other parameters when the file had them first
   (`qualityFirst`). The viewport uses the global `$fa` / `$fs` when no `$fn` applies.
- e) **Reading** (`scadparse.js`, `scadimport.js`): a comment at the end of a line that
   opens a block or a chain names that statement (not the first one inside); a comment
   at the end of a statement's line is preferred as its name over the ones above, which
   become its note; separator lines (only `* / - = # ~ _ + .`) are dropped; a commented-out
   line of code (ending in `;`, `{` or `}`) is a note, not a name; the comments above the
   includes at the top of the file belong to the header.
- f) **Project format 2**: the format number changed (groups, sets, conditions, global
   `$fa` / `$fs`). A file of another format is not converted: the project opens from its
   `.scad` instead.

## 21. Booleans as OpenSCAD, fixes from real files — v002.3

- a) **Base of a difference**: the first child that is in the model — not hidden (`*`),
   not background (`%`), its condition true in the scope of the difference
   (`M.isOperand` + the condition). The roles (`evaluateScene`), the real booleans
   (`csg.js`), the bounds and the tree's *base* / *−* tags use the same rule. A base
   that makes nothing (empty code, a loop with no values) empties the difference, as
   OpenSCAD 2021 does.
- b) **Operands are child objects**: `computeCsg` groups the instances under a boolean by
   the child node they come from; the copies of a loop (or of a mirror keeping the
   original) are unioned into one operand before the difference / intersection.
- c) **Placeholders** (library shapes and code not drawn yet, or in the browser) are not
   operands: they are drawn on their own, grey, and never cut or add.
- d) **Empty results**: OpenSCAD's "top level object is empty" is `{ empty: true }`: no
   mesh, no placeholder, no error. Objects under a false condition (`info.inactive`,
   inherited by what is inside) are not sent to OpenSCAD.
- e) **Reading**: the GUI's own section headings (`// Definitions`, `// Modules and
   functions of this file`) are dropped from the leads, also before raw definitions;
   a comment that a code block already holds is not written again as its name or note,
   and a note line equal to the name is dropped (round trips are stable: 262 of 265
   corpus files give the same text on the second pass, against 28 before). A
   commented-out line of code above a parameter is not its description: it goes to the
   file's header comment. The file's own includes are read whatever the form of their
   path (relative or absolute), except those configured in the preferences.
- f) **Not supported (unchanged)**: vectors and indexing (`p = c ? [..] : [..]; p[0]`) and
   assignments inside blocks keep the objects that use them as code. Writing one
   parameter per value (`ht = grid ? 0 : 1.3;`) makes them objects.

## 22. Object types in the tree, comment names — v002.4

- a) **Tree rows** (`ui/tree.js`): the type (`TYPE_LABEL`; code: its first keyword;
   library shape: `module()`), then the name in grey (`.cmt`) unless the name is the
   default one (the type, optionally with a number). Toggle: `prefs.treeTypes`
   (View → Object types in the tree, on by default). The filter also matches the type.
- b) **Names from comments** (`scadimport.js`): in a file written by hand, the comment
   lines above an object are joined into one name (up to 120 characters; longer: a
   note). In a file written by this program (its header line), the last line is the
   name and the lines above it are the note, as the generator writes them. A comment
   holding commented-out code is still a note.

## 23. Branches, snapshots, comments, files changed on disk — v002.5

- a) **Show this branch** (`core/branch.js`): for an object not in the model, the
  conditions on its path (its own and its groups') that are false are solved for
  parameter values: `var` / `!var` (boolean, or 0 / 1 for a number), `var == lit`,
  `var != lit`, `var < k` (k − 1), `<=` / `>=` (k), `>` (k + 1), `&&` (both sides),
  `||` (the first side that can be solved); parts already true are left alone. The result
  is checked by evaluating the conditions again. Constants (`if (0)`), loop variables and
  arithmetic are refused with a message. `applyBranch` commits all the values in one
  step, in the selected parameter set when the parameter holds a plain value.
  Reached from a tree context menu (`MenuBar.popup`), *Show it* in Properties, and the
  View menu.
- b) **Snapshot**: `Viewport.snapshot()` draws a frame and reads the canvas at once (the
  canvas keeps no image between frames, so no `preserveDrawingBuffer`). Copy uses
  `navigator.clipboard.write` with a PNG `ClipboardItem`; Save uses the Rust command
  `write_base64` (desktop) or a download (browser).
- c) **Changed on disk** (`files.js`): after opening and after every write,
  `rememberDisk()` keeps the text of the `.scad` and of `name.json`. On the window's
  `focus` event `checkDisk()` compares them; a change reopens the project by path
  (`openPath`, so a hand-edited `.scad` is read again as usual) keeping the camera. With
  unsaved changes (or manual source) it asks first; *Keep mine* records the new state so
  the same change is not asked about again. Nothing is checked while the GUI itself is
  writing.
- d) **Notes and file comment**: the Note box in Properties edits `node.note`; File →
  File comment… edits `project.note` (top, after the generated header) and
  `project.endNote` (end of the file). Both existed already for files read from disk;
  codegen and the reader are unchanged, so the comments round-trip.


## 24. Profiles — v003.0

- a) **Model** (`core/model.js`): `project.profiles = [{ name, points: [[Expr, Expr, kind?]],
  note?, res? }]`. A prism / revolved profile has either `points` (its own) or `profile`
  (a name). `nodePoints(p, n)` gives the points an object uses (baked for curves).
  Profiles share OpenSCAD's variable names with parameters: `varList(p)` (params +
  profiles) is what `validateName` checks against. `usages()` counts profiles that use a
  parameter; `renameParam` renames inside profiles; `renameProfile` follows into objects,
  code, library-shape arguments, the file's definitions and modules (`renameRaw`).
  `makeProfile` / `makeInline` / `useProfile`; `profileUsers`; `deleteProfile` refuses a
  used one. Copy / paste carry the profiles (the same name and points: shared; else
  renamed `name_2`). `moduleNeeds` returns the profiles a library shape needs; they are
  written inside the module (`moduleSource` `opts.profiles`).
- b) **Generator** (`codegen.js`): after the parameters (and quality), before the file's
  definitions: `/* [Hidden] */` (unless the last group already is), `// Profiles`, then
  each profile (`profileLines`): one line when short, else as many points per line as
  fit, numbers right-aligned in columns when they are at most 5 characters. Objects
  write `polygon(name);`. Code blocks rendered in the background get the profiles they
  name (`libraries.js` `libScad`).
- c) **Reader** (`scadimport.js`): a top-level `name = [[a, b], …]` with 3 or more pairs of
  numeric expressions is a profile when its names are parameters or numeric library
  values; otherwise it stays a definition. `polygon(name)` / `polygon(points = name)` in
  `linear_extrude` / `rotate_extrude` use it. The comment above it is its note (`@gui`
  lines apart, §26).
- d) **Project format 3** (format 2 files still open: `FORMATS_READ`).
- e) **UI**: Properties (`props.js` `pointsSection`: source drop-down, Make profile… /
  Make inline, the table edits the profile); Parameters panel (`params-panel.js`
  `profilesSection`: rename, size, used by, ✎, ⋯ text dialog via `parsePointList` —
  OpenSCAD text or two columns, tab / `;` separated cells may have decimal commas —,
  delete, add); Dependencies tab (`depview.js`: profiles are items like parameters, box
  class `profile`).

## 25. The Profile tab — v003.0

- a) `ui/profile-editor.js`, a centre tab (`#profile-page`). The target is
  `{ kind: 'profile', name }` or `{ kind: 'node', id }`; it follows the selected prism /
  revolved profile when the selection changes (`target()`); `listIn(p, t)` gives the
  points list in any project copy (used inside `app.commit`).
- b) **Canvas**: world ↔ canvas by `st.view` (`ox, oy, s`); grid steps 1-2-5; for a
  revolved user the Z axis and the forbidden side. Points: square corner, circle smooth,
  diamond round; hollow when holding an expression (not draggable). Checks from
  `core/polygon2d.js` (`area`, `crossings`, `duplicates`).
- c) **Editing**: a drag changes the project in place, `app.refreshScene()` (scene,
  booleans, viewport only) follows on animation frames, the release pushes one undo step
  (`st.drag.before`). Edge click inserts and drags. Selection: `st.sel` + `st.multi`
  (Ctrl+click; valid while it holds `st.sel`): set kinds, drag, nudge, delete together.
  `movedPt` keeps a point's kind. Keys are handled on the focused canvas and stopped
  there (F, S, C, Del, Tab, arrows, Esc, Enter in crop; Ctrl+V reaches the page's paste
  event — `commands.js` lets Ctrl+V through on this tab).
- d) **3D beside**: `.view-body.pe-split` shows `#viewport` next to the tab when the
  centre column is at least 1150 px (`applySplit`, ResizeObserver).
- e) Preferences: `profileSnap`, `profileNumbers`, `profileSplit`, `profileStraighten`,
  `profileCursorLock`, `profileTraceTol`, `profileTraceSmooth`, `profileShellWall`.

## 26. Curves — v003.0

- a) `core/curves.js`. A control point's third element is its kind: `'s'` smooth,
  `'r<radius>'` round. Smooth segments: centripetal Catmull-Rom; at a corner end the
  missing neighbour is the reflection of the other end, so the curve leaves along the
  chord. Pieces of equal length along the curve, by segment length and by maximum turn
  (`res = { step, angle }`, default 0.5 mm, 10°). Round: an arc tangent to both edges,
  which must be straight (else left sharp, with a warning); a radius too large is
  reduced to fit (an edge shared by two rounded corners gives each half). Output to 3
  decimals.
- b) **In the file**: the baked points as the profile's value, the control points in
  `// @gui profile  step S  angle A` and `// @gui points   x y [smooth|round r], …`
  lines (`guiLines` / `readGuiLines`). The reader bakes the comment again and compares
  with the file (`samePoints`, 6e-4): equal → the curves; different → plain points and a
  warning. Curves need plain numbers (`setPointKind` refuses otherwise; the table too).
- c) `bakeCurves`, `makeInline` (the baked outline), `simplify` (nearest-first, keeps
  points that must stay), `fitSmooth` (§28).

## 27. Reference pictures — v003.0

(a and b as of dev3–dev9; dev10 replaced the stored pixels with a file and steps: §29.)

- a) **Storage**: `project.pictures[key]` (`'profile:name'` / `'node:id'`) holds the
  placement and the rest (`id, w, h, mm, x, y, opacity, name, dpi?, axis?, file?,
  invert?`): part of the project, so Undo covers every picture change (`imageChanged`
  pushes `st.base`, the project as it was at the last refresh). The pixels are in
  `app.pictureData[id]` (JPEG data URLs, at most 3000 px), saved as `pictureData` in the
  `.scadgui.json` (only the ids in use); a new id for every new set of pixels, so Undo
  finds the old ones. Files of dev3–dev6 (`refImages`) are split on opening
  (`deserialize`). A picture follows its profile in the model (rename, make, delete).
- b) **Full detail**: the pixels of the session are kept as canvases (`originals`, by id);
  crop, turn, perspective and the aspect correction work on them, then `setOriginal`
  makes the stored copy.
- c) **Resolution** (`core/picture.js` `readDpi`): PNG `pHYs` (unit metre), JPEG JFIF
  density (dpi or dots per cm), else EXIF X/YResolution (72 dpi ignored). `setPngDpi`
  writes `pHYs` (Save picture: Rust `write_base64` or a download).
- d) **Loading**: Load… (`B.pickBinary`), the page's `drop` event (browser), the Tauri
  webview's `onDragDropEvent` (desktop: paths, read with `readBase64`), the page's
  `paste` event and `navigator.clipboard.read()` (📋 Paste). A paste with no picture
  runs the usual Paste of objects.
- e) **Mirror axis**: grey levels → Otsu's threshold → object mask (the class less present
  along the border; `invert` flips it) → centroid and main directions (second moments)
  → each candidate refined by the match of the object with its reflection (`findAxis`).
  Straighten turns the pixels (`straightenTurn`), the axis turning with them; within
  0.5° counts as straight.
- f) **Cursors**: two x and two y lines in world units; Apply scales X and Y (one factor
  when the ratio is locked), resampling the pixels to square ones.
- g) **Perspective**: 4 clicked corners (ordered TL, TR, BR, BL by `quadOrder`) and a real
  size → `homography`; the whole picture is resampled (bilinear) into the rectified
  frame, at most one rectangle beyond each side and 6000 px a side; the bottom-left
  corner stays in place.

## 28. Profile from a picture, Shell — v003.0

- a) **Trace**: the mask on a copy of at most 1500 px → `contours` (edges between object
  and background pixels, chained with the object on the left, through the middles of the
  pixel edges; at a diagonal corner the turn towards the object keeps pixels apart) →
  `outerOutline` (the largest) → world → the right half (`polygon2d.clipRight`, cut on
  x = 0), the left half (mirrored first) or the whole outline → corners
  (`simplifyClosed`: Douglas–Peucker on a closed outline) or smooth points (`fitSmooth`:
  Douglas–Peucker at 1.5 × the tolerance, smooth points except sharp turns and axis
  points, then the traced point farthest from the baked curve is added until all are
  within the tolerance). The slider previews corners; the smooth fit runs on release.
- b) **Shell** (`core/shell.js`, Manifold `CrossSection`, `app.manifold`): the outline
  (mirrored for a revolved profile) extended beyond its flat top / bottom edge for an
  opening, offset inwards (miter), a thicker bottom by cutting the inside, subtracted
  from the outline, cut at x = 0 again; the largest piece; a ring (prism outline closed
  all round) is refused; points within 0.01 mm of a line are dropped.

## 29. Pictures as file references — v003.0

- a) **Record**: `project.pictures[key] = { src, ops, id, w, h, mm, x, y, opacity, name,
  dpi?, axis?, invert?, save? }`. `src` is `{ file, abs }` (a PNG / JPEG file, `file`
  relative to the project folder when inside it, `abs` its full path as a fallback) or
  `{ data }` (a copy in `app.pictureData`, saved in the `.scadgui.json`: the browser, or a
  pasted picture before the project has a folder). The file is never written.
- b) **Steps** (`ops`, replayed in order by `applyOp`): `persp {H, box}` (inverse
  homography and output box, bilinear), `crop {x, y, w, h}`, `turn {deg}`, `stretch {h}`
  (square pixels after the cursors, or Move and scale with different factors), `flip
  {x, y}` (negative factors). Pixel coordinates refer to the canvas at that step, so a
  stored copy is kept at the size it was edited at (≤ 3000 px) and a file is used at full
  size. `sources` caches the decoded sources (or 'loading' / 'missing'), `originals` the
  results by `id` (a new id per change, so Undo finds the old one; a miss replays).
- c) **Loading**: desktop Load… uses `openDialog` (a path); a dropped file has its path; a
  paste is written as `picture-YYYYMMDD-HHMMSS.png` in the project folder, or kept as
  `{ data }` with `save: true` and written by `flushPictures` before the next save
  (`app.flushPictures`, called by `writeAll`, which also makes paths relative when the
  project moved). Save picture writes the shown picture with its dpi and makes it the
  source (`ops` emptied).
- d) **In the `.scad`** (`core/picref.js`): above a profile, `// @gui picture {JSON}` with
  `file, abs, name, x, y, mm, w, h, opacity, ops, dpi, axis` (6 decimals, the homography
  kept whole); only for a picture with a file. `scadimport` reads it back into
  `project.pictures` (the `.scadgui.json` wins when there is one). An object's own points
  keep their picture in the `.scadgui.json` only.
- e) **Older projects**: a record without `src` is read as `{ data: id }` with no steps.

## 30. Editing profiles: Fillet, Move and scale, menus, selection — v003.0

- a) **Fillet** (`curves.filletCorners`): for each selected corner, a corner point on each
  edge at distance d (cut to half the shorter edge) on the straight line to the
  neighbour, whatever its kind; the corner becomes `r = d · tan(α/2)`, α the angle between
  the edges, so the arc ends on the new points. Refused: not a corner, edges in line. Two
  corners cut on a shared edge share its midpoint. `bake` accepts a round that fits with
  6-decimal rounding.
- b) **Kind rule** (`curves.kindProblems`): a round point next to a smooth one. A change of
  kinds that adds a problem is refused whole, with the reason in Messages.
- c) **Move and scale** (`transformDialog`): factors parsed as expressions (`app.ev`), lock
  ratio (pref `profileLockScale`), fit to the largest X / Y (`f = (target − c) / (max −
  c)`), fixed point, dX / dY, align min X / min Y to 0; scale → move → align. Round radii
  × √|fx·fy|. Picture too (`movePictureRef`): the frame through the same scale, a flip /
  stretch step when needed, the axis transformed. Preview on a canvas fitted to the
  outlines. Points with expressions: move and align only (`addExpr`).
- d) **Mouse**: right button down → a click opens `popupMenu` (`dom.js`; it blocks
  `contextmenu`, which Windows sends after the release, over the menu), a drag moves the
  picture alone (or pans without one). Shift+click: range the shorter way round
  (`rangeTo`); Shift+drag on the background: rectangle (`boxSelect`); Ctrl+A.
- e) **Profiles in the tab**: ＋ New profile… (a square or a copy, with the same curve
  settings) and ✕ Delete profile (refused while used: `profileUsers`).
- f) **Also**: `guiNewProject` (`$fn` 120, `$fa` 3, `$fs` 0.5; the core's `newProject` is
  unchanged for the tests), the Properties point list folds (pref `propsPointsOpen`,
  null: open up to 12 points), the trace tolerance next to ◩ Profile from picture.

## 31. Twist, scale, offset; holes; profiles chosen by a parameter — v004.0

Project format 4 (reads 2, 3, 4). OpenSCAD compatibility first: every new field is a plain
OpenSCAD argument or statement, read back by `scadimport`.

- a) **Prism**: `twist`, `scaleTop` (`[x, y|null]`), `slices` (null: OpenSCAD's choice),
  written as `linear_extrude` arguments. Viewport as OpenSCAD 2021 (measured): the twist is
  clockwise; each slice turns, then scales; default slices = `max(ceil(fragments(rmax) ·
  |twist| / 360), 1)`; a non-flat side quad is split along its shorter diagonal
  (`geometry.extrudeMesh`, `shape2d.twistedMesh`; Manifold's own extrude splits it the
  other way, so it is used only without twist and scale).
- b) **Offset** on objects, profiles stay as drawn: `{ mode: 'r' | 'round' | 'delta' |
  'chamfer', v }` on prisms, revolved profiles and drawings, written as `offset(r)` /
  `offset(delta[, chamfer = true])`; *round* (all corners) is `offset(r = -d) offset(r =
  2 * d)` (`codegen.roundAllArgs`; d < 0 the other way round) and is read back from that
  pair. Viewport: Manifold `CrossSection.offset` (`shape2d.offsetContours`).
- c) **Holes**: `profile.holes = [{ points }]`, each with its own curves, written as
  `name_holeN` lists and `difference() { polygon(name); polygon(name_hole1); … }`. The
  reader merges `name_holeN` lists into their profile; a profile with holes used without
  them is read as code. Viewport: even-odd `CrossSection`. Editor: `st.path` chooses the
  path; point kinds, transforms and checks act per path (`setPointKind(…, path)`); ＋ Hole
  at the deepest inside point (largest distance to the edges on a grid); Shell refuses
  holes; tracing a picture finds the inner outlines (`picture.outlineWithHoles`, pref
  `profileTraceHoles`).
- d) **Profile chosen by a parameter**: `node.choice = { param, cases: [{ value, profile }] }`
  with `node.profile` as the default, written as nested `? :` in `polygon(…)` and read back
  (`readChoice`); `activeProfile` evaluates the parameter (texts included) for the
  viewport and the editor. Renames, users and module needs include the cases.
- e) **UI**: Properties rows greyed rather than hidden (Top scale Y, Slices, Offset by);
  ± with `step` / `start` on empty fields; point lists folded by default (prefs
  `propsPointsOpen`, `profileTableOpen`); the Profile tab side panel in groups (checks,
  Points, Paths, Shape, Exchange, Picture ①②③); reduced round radii as amber notes with
  *Fit the radii* (`bake` returns `reduced`). The Parameters panel is now **Customizer**:
  Quality first and folded (pref `qualityOpen`), then Parameters, then Profiles; a bare
  word typed as a value becomes a text, `a, b, c` a list parameter. The source panel folds
  multi-line lists and `@gui` blocks (`foldRegions`).

## 32. Import outline, Resize, drawings, height maps — v004.0

- a) **Import outline** (`core/vector-import.js`): SVG (a small tag scanner, transforms,
  every path command flattened to a tolerance; rect, circle, ellipse, polygon, polyline,
  path) and DXF (LWPOLYLINE / POLYLINE with bulges, LINE and ARC chained into loops,
  CIRCLE, ELLIPSE, `$INSUNITS`). `organize` makes the largest loop the outline and the
  loops inside it holes. Into the profile shown or a new one; corners or smooth points.
- b) **Resize**: a container `{ size, auto[3] }` written as `resize([x, y, z], auto = …)`.
  Viewport in two passes: measure the children, then draw them through the factors; an
  axis at 0 with auto takes the largest given factor (as OpenSCAD).
- c) **Extruded drawing** (`drawing`: `file, h, center`, twist / scaleTop / slices /
  offset): `linear_extrude(…) [offset(…)] import("x.svg")`, the file linked. The viewport
  reads it with `svgLoops(…, { page: true })`, OpenSCAD 2021's placement (measured on 8
  header styles): a plain number is in pt, px = 25.4/96 mm; with a viewBox the page is
  `width × height` (a viewBox alone: its size in pt), without one a user unit is 1 mm;
  `y = (pageH − y) · k` (the page bottom is 0). Each element is filled by its fill rule
  (`elems: [{ loops, rule }]`), then all are united (`shape2d.drawingContours`); fill
  colours are ignored. DXF: one even-odd element.
- d) **Height map** (`surface`: `file, size | null, depth, invert, center, px`):
  `scale([sx / (W − 1), sy / (H − 1), depth / 100]) surface(file = …)`, read back from that
  form (`px` from the divisors) or from `surface()` alone (1 mm per pixel, depth 100).
  `geometry.heightMapMesh` is OpenSCAD's mesh: pixel (i, j) at x = i, y = H − 1 − j, z =
  grey · 100 (invert: 100/255 − grey · 100, as measured), each cell four triangles meeting
  at the average of its corners, base 1 below the lowest point. `core/png.js` decodes PNG
  itself (all colour types and depths, filters; interlaced refused) because a canvas loses
  the colour of transparent pixels: grey = 0.2126 R + 0.7152 G + 0.0722 B, alpha ignored
  (measured). `shrinkGrey` keeps at most 400 points a side for the viewport (`approx`).
- e) **Files** (`ui/imports.js`): `fileCache` by resolved path, filled by `loadFiles` on
  the desktop (`readBase64`) or by Browse… in the browser (that session only);
  `fileData(n)` is passed to `evaluateScene`. A new height map gets size 100 mm × the
  picture's proportions. Tests compare volumes with OpenSCAD (`tests/files2d.test.js`).

## 33. Parameter groups, nested loops, speed — v004.3

Developed as v004.2-dev1 … dev5; there is no v004.2. Project format unchanged (4), so v004.1
still opens the projects.

- a) **Insert buttons** (`ui/param-insert.js`): `mousedown` is cancelled so that the edited
  field keeps the focus and is not committed. Fields: value inputs (`list="param-names"`),
  `data-insert` ones, the manual editor. A name that would make a circle (`dependents`), or
  a loop variable outside its loop, is refused with the reason. With no field: copied.
- b) **Groups by name** (`core/params.js`): `namePrefix` is the lowercase beginning before a
  capital, `_` or digit; `prefixGroups` makes a group of two or more; ungrouped ones come
  first. `renamePrefix` (`model.js`) renames them all in one step; `renameParam` also covers
  profile holes, definitions, module copies and `choice.param`. The folds are kept in the
  `.scadgui.json` (`folds`), without marking the project as changed.
- c) **Groups in the source**: `generate(p, { sections: true })`. `paramSections` orders the
  sections; a parameter that needs one of another section waits, so a section may come back
  after it with its divider again. The order must be a fixed point (reading the file back
  and writing it gives the same text). The divider is `//------------- name -------------`
  followed by an empty line, and is dropped by the reader. **Not `/*--- … ---*/`**: OpenSCAD
  2021 ends the Customizer group there (measured), and without the empty line the divider
  becomes the description of the next parameter.
- d) **Nested loops**: `wrapLoops(p, ids, depth, letters, order)`, names from `loopNames`,
  skipping those in use. A new loop is `[-1 : 1 : 1]`.
- e) **Speed**. `CsgCache` (`core/csg.js`): a boolean's key is made of its parts' `meshKey`
  and their matrices *relative to the result's frame*, so moving a whole boolean, or
  repeating it in a loop, computes nothing; the result carries its rigid `frame`. The
  viewport shares geometry by mesh key. Library shapes are drawn once per different call,
  up to 4 OpenSCAD processes at a time. On the user's model: selecting 1.3 → 0.1 s, a
  change 1.2 → 0.07 s.
- f) **Real sizes**: `worldBounds` uses the computed booleans (rounded to 1e-4 mm: Manifold
  works in 32-bit floats), for Drop to bed, Align, sizes and the bed check. Before, a part
  whose lowest piece was cut away was lifted by the uncut shape. A face within `BED_EPS` of
  the bed is not an overhang.
- g) **Manual editor**: a transparent `textarea` over the coloured source, block comments
  included, with line numbers.
- h) Preferences: `ghostColor`, `ghostOff`, `ghostOpacity` (0–0.9), `overhangColor`,
  `paramWrap`, `paramDividers`, `loopOrder`.

## 34. Measure — v004.3

- a) **Topology** (`core/measure.js`, no DOM): `topology(mesh, world)` joins the triangles
  into flat faces, then the flat faces into round walls (cylinders) and other curved
  surfaces, and the borders into straight edges, rims and arcs (`splitCurve`, `circle3`).
  Limits, tuned on real parts: an edge is sharp from 25°; a curve turns less than 26° per
  segment (`$fn` ≥ 14); a round wall needs at least 4 facets of similar size, turning
  consistently with one radius (so that spheres and rounded edges are not taken for walls).
- b) **What is measured**: the results of the booleans (`scene.csg`), so corners made by a
  cut exist; parts that are not cut are measured as they are.
- c) `measureBetween(a, b)`: the shortest distance (exact on the facets), its vector, the
  plane distances and the angle. Two axes: line to line. `facts` is what one thing says
  alone (length, diameter, area, position).
- d) `candidates` gives what is under the pointer, in order; near-identical ones (`sameThing`,
  coaxial rims) are merged, and equal names get their positions.
- e) **Tool** (`ui/measure.js`): one object for hover, click, Esc and paint; the marks are
  drawn on a 2D canvas over the viewport (`.view-overlay`, `projector()`), so their size
  does not depend on the zoom. A measure stores its parts' keys: when they are no longer in
  the scene it is *before the change*. The measures are not saved with the project.
- f) *Origin at a point…* still uses the viewport's own point pick (`startPointPick`).

## 35. STL rebuild — v005.0

Developed as v004.4-dev1 … dev9; there is no v004.4. Project format unchanged (4), so v004.3
still opens the projects. Meant for mechanical parts; an automatic rebuild was ruled out: the
user clicks, the tool proposes.

- a) **Template**: an `import` node with the modifier `%` (`isTemplate`). `recognise(mesh,
  world)` (`core/recognise.js`) welds the vertices and reads the surfaces in world
  coordinates: `flat`, `round` (axis, radius, span, hole; `sides` for a regular prism) and
  `curved`; `nameForms` (`core/forms.js`) gives the curved ones a `form`: cone, sphere, ring.
  Real files are rough: a cone may come as 40 strips, partly read as flat faces (they are
  gathered first), an axis may lean by a hundredth (straightened when it cannot be told from
  X, Y or Z).
- b) **Oversampled files** (`simplify.js`): the template alone is lightened with Manifold;
  the file and what OpenSCAD draws stay as they are.
- c) **Proposals** (`rebuild.js`, `formed.js`, `outline.js`): `{ shape, cut, sizes, at,
  numbers: [{ label, measured, value }], notes }`, made into nodes by `nodesFrom` (one more
  node per countersink) and put in the tree by `place` (a solid goes to the base of the
  difference, or after the cuts when it stands where something was cut). `snapValue` rounds
  to the step, or finer when that is more than 0.02 mm off.
- d) **Outlines**: `section` cuts the template by a plane; `outlineFrom` / `holeAt` read the
  loops from the surfaces met (exact lines and arcs, `mend`, `joined`: arcs meet on the line
  between their centres) or, for traced shapes, with `fitLoop` (`fit.js`). The result is a
  profile with `r` points. `bake` gives two rounded corners half of the side between them
  each, so a plain point is added where one needs more.
- e) **Equal pieces** (`pattern.js`): the same hole or boss elsewhere, as a row, slanted row,
  grid, ring or list; `placePattern` writes the GUI's own loops with pitch / count
  parameters. `roundHoles` is the list of *Find the round holes…*, `toCut` in the UI tells
  whether something is still there to cut.
- f) **Comparison** (`compare.js`, in `rebuild-worker.js`): by distances between surfaces, not
  booleans, in steps so that a newer one stops it. Started by `compareSoon` after the pause.
- g) **Too much** (`excess.js`): model − template sliced at the point clicked, along the axis
  where the piece is largest; the cut is a rectangle around it (else its hull, else its
  offset) minus the template's projection over its height, so it cannot enter the template by
  more than the rounding (0.04 mm); a plain cube when four sides are enough.
- h) **Duplicates** (`twice.js`): the pieces are first added to a copy of the project; those
  equal to an older one (box, volume, centroid, second moments) with the same role in the
  same difference are left out. A solid outside a difference is no duplicate of one inside.
- i) **Placement** (`symmetry.js`): the mirror plane found when 80 % of the surface mirrors
  goes over the origin, else the middle of the box. No overhangs are shown while rebuilding.
- j) **UI** (`ui/rebuild.js`): one tool object as Measure (`viewport.measureState`), state
  `S`, `kindsFor` → `proposeOne` → `card` → `make`; `busy.js` shows the dial.
- k) Known limits: free forms and roundings along a curve are not proposed; a loop that also
  makes a piece added singly only warns; equal pieces are looked for along X, Y, Z.

## 36. Make parametric, slicers, Preferences — v005.0

- a) **Make parametric** (`core/relate.js`): `relate(p, id, { names, skip, loops, profiles,
  centre })` works on a copy and returns the pieces, parameters and notes; `apart(p, q)`
  compares what the two projects draw, and *Apply* needs a difference under 0.06 mm. Only
  plain numbers are touched. Places are written from the middle or the nearest edge of the
  main solid; loops from mirrored, repeated and adjacent pieces; `knownProfile` reuses an
  outline turned or mirrored.
- b) **Slicers** (`src-tauri/src/slicers.rs`, `openscad.sendTo`): `find_slicer` looks in
  Program Files and `%LOCALAPPDATA%\Programs`, the newest version first; `launch_program`
  starts and forgets. Cura gets `--single-instance` (known since 4.x), so that one started
  this way takes the next file; Bambu Studio is started with the file alone and
  left to its own settings. Prefs `curaPath`, `bambuPath`.
- c) **Preferences**: sections of three columns (name, setting, description), from `part` /
  `row` in `layout.preferences`; a check box is also clicked by its description.
