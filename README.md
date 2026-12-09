# OpenSCAD GUI

A visual construction tool for OpenSCAD: build models from cubes, cylinders, spheres, tori,
extruded polygons, revolved profiles, text and imported STL files,
place and rotate them, combine them with union / difference / intersection, and get a
clean, readable, parametric `.scad` file. OpenSCAD itself stays the engine that renders
and exports the geometry.

Live (browser mode) at  https://droogia.github.io/openscad-gui/

Cheatsheet (shortcuts, tools, colours, files) at  https://droogia.github.io/openscad-gui/web/cheatsheet.html

The browser version can build, save and open projects. Launching OpenSCAD, rendering,
checking and exporting need the desktop application (below), because a web page cannot
start programs.

Status: **v002.4.** All planned milestones, plus menus, section view, libraries, opening OpenSCAD files written by hand, printing aids (lay flat, overhangs, export of a selection), a cheatsheet, OpenSCAD parameter sets, text choices and conditions (see [IMPLEMENTATION.md](IMPLEMENTATION.md)).

## What the generated code looks like

```scad
/* [Parameters] */
base_width = 60;
base_depth = 40;
base_height = 8;
wall_thickness = 3;
hole_diameter = 6;
inner_width = base_width - 2 * wall_thickness;

// Base
difference() {
    // Plate
    cube([base_width, base_depth, base_height]);

    // Hole
    translate([30, 20, -1])
        cylinder(h = base_height + 2, d = hole_diameter);
}

// Wall
translate([base_width + 10, 0, 0])
    rotate([0, 0, 45])
        cube([inner_width, wall_thickness, 20]);
```

Every object is rotated about its own origin first and translated afterwards
(`translate` always outside `rotate`). Zero translations and rotations are left out.

## Usage

| Area | What it does |
|---|---|
| **Menu bar** (top) | File, Edit, Add, Combine, Tools, View, OpenSCAD, Library, Help; on the right **↗ Open in OpenSCAD** (F6), **📖 OpenSCAD** (the OpenSCAD language cheatsheet; the address is in Preferences) and **📖 GUI** (this program's cheatsheet: keys, mouse, tools, viewport colours, values, files, `@gui` comments; 🖨 Print gives two A4 landscape pages). Each opens in a window of its own in the desktop application, and in a tab in the browser; clicking again brings the same one to the front. Every command is there with its icon and shortcut. The framed box next to the menus is not a menu: it shows the selected object (icon, name, type and main sizes); the file name is on the right. Commands that need the desktop application are shown greyed out in the browser. **Ctrl+K** opens the **command palette**: type a few letters of any command (or of an object's name) and press Enter. **Edit → Undo history** lists the last steps by name: click one to go back (or forward) several steps at once. |
| **Objects** (left, top) | The model tree. Each row shows the object's type (for code the statement it starts with, for a library shape its module) and, in grey, its name when you gave it one or it was read from a comment (`Cube` *main body*); *View → Object types in the tree* shows the names alone. Click to select, Ctrl+click to add to the selection, Shift+click for a range, double-click or F2 to rename, ◉ to hide/show. The **filter** field above it (Ctrl+F) shows only the objects whose name or type contains the text, with the groups around them; Enter selects the first match, Esc clears it. Drag objects to reorder them or to move them into or out of groups and operations (drop on the middle of a group's row to put it inside). ▲ ▼ reorder, ⇥ In moves an object into the group or operation just above it, ⇤ Out moves it out. |
| **Properties** (left, bottom) | Size, translation and rotation of the selected object, and per type: radius / diameter, Centered, `$fn` (with `$fa` / `$fs` when an opened file has them), the loop's variable and values, the points of a prism, the text and font, the arguments of a library shape, **Edit code…** for OpenSCAD code objects. For every object: **Color** (OpenSCAD `color()`), **Modifier** (`#` highlight, `%` background), Visible and, for groups, Locked. Every field takes a number, a parameter name or an expression (`base_height + 2`, also with comparisons and `? :`, e.g. `part == "lid" ? 3 : 10`); a name that does not exist yet is offered for creation. **Show when** puts a condition on any object (`part == "lid"`): it is in the model only while the condition is true, written as OpenSCAD's `if (…)`; in the tree the object gets an *if* tag, struck through while the condition is false. The arrow buttons change the value by one step: − + for sizes, ← → ↙ ↗ ↓ ↑ to move along X, Y, Z, ↻ ↺ to rotate. Hold them to repeat (one undo step per hold); Shift gives ×10 for sizes and moves, 90° for rotations. Rotation angles from the arrows, the gizmo and typed numbers stay within ±360 (375 → 15). **P** turns the value into a named parameter. **Align** moves objects so that their min, center or max along X, Y or Z match the last one selected (or, with one object, the origin: Z ⤓ puts it on the print bed). The World readout shows where the object really is. |
| **Viewport** (centre) | The bar under the tabs: gizmo (Move, Rotate, and Snap for their steps), click tools (Face snap with its Center option, Axis snap, Measure: one at a time; the gizmo comes back when they end), view (Fit, Persp/Ortho, Grid); options that do not apply at the moment are dimmed. Orbit with the left mouse button, pan with the right one, zoom with the wheel. Click an object to select it: objects in a group, operation or loop are selected as a whole (the top-level one), so moving, rotating and duplicating act on the whole group. Double-click to go one level inside; once inside, clicks select at that level until you click elsewhere. The tree always selects exactly what you click. **✥ Move** (T) and **⟳ Rotate** (R) show a gizmo on the selected object (the move arrows in the middle of the object, the rotation rings at its own origin, the point OpenSCAD turns it around): drag an arrow or a plane to move it, a ring to turn it. The rings are a gimbal of OpenSCAD's `rotate([x, y, z])`, so each one changes exactly one angle. A drag is one undo step and follows the same offset rules as the arrow buttons. **Snap** makes moves land on multiples of the translation step and turns go by the rotation step. **⧉ Face** snap (S): click a face of the selected object, then a face of another one; the object moves (without turning) so that the two faces lie on the same plane, resting against each other or flush. The face under the pointer is shown in green when it is parallel, red when it is not. **Center** also centres the first face on the second. **⊙ Axis** snap (A): click the selected object, then another one: the first moves across (not along) the axis so that both share it, e.g. a peg into a hole. Round parts (cylinders, regular prisms, tori, revolved profiles, library shapes like a cylinder) use their own axis; other parts the line through their centre, across the clicked face. The two axes must be parallel. The selected object's three centre lines (through the middle of its box, along X, Y and Z) are drawn dashed: clicking near one of them uses it as the object's axis, whatever it is (a group, a box, …). After the first click, X, Y or Z puts it on that axis through the origin instead. **⤓ Drop to bed** (B, Tools menu): the selected objects move along Z so that their lowest point is at Z = 0 (parametric when it can be). **⊥ Lay flat** (L, Tools menu): click a face of the selected object: it turns (the smallest turn, about its own origin) so that this face rests on the bed, then drops to Z = 0; its rotation becomes numbers. **Isolate** (H, View menu): only the selected objects stay in the viewport (H again, Esc or a click on the banner shows everything). **Overhangs** (View menu): faces that look down more steeply than 45° from the vertical (Preferences) are tinted orange, where a print would need supports; faces lying on the bed are not. Face snap and Align are **parametric** when they can be: for primitives turned by multiples of 90° (not inside loops or turned groups) they write an expression from the other object's parameters, e.g. a peg on a plate gets Z = `base_height / 2 + peg_h / 2`, so it follows when the plate changes; otherwise they write numbers (Preferences → Parametric snapping). The **view cube** in the corner turns with the view: click a face, an edge or a corner to look from there, drag it to turn the view. Fit (F), perspective/orthographic, grid. **Real booleans**: differences and intersections are shown as OpenSCAD makes them (the Manifold geometry library, also used by recent OpenSCAD versions), live while you edit; the subtracted objects stay visible as red ghosts and the parts inside can still be clicked, snapped and measured (View → Real booleans turns it off). The small slider at the end of the view bar sets how transparent the red ghosts are. **Printer bed** (View → Printer bed; size in Preferences, default 340 × 320 × 340 mm): its outline, centred on the origin, turns red when the model does not fit. |
| **OpenSCAD render** (centre tab) | The model as OpenSCAD renders it (the real geometry: differences, hulls, library shapes, text), seen from the viewport camera. Press **⟳ Render with OpenSCAD** in the tab or F5; coming back to the tab after a change renders again. Turn the view in the Viewport tab. Desktop application only. |
| **Messages** (centre, bottom) | Errors and warnings. OpenSCAD is asked to check the source after every change; click a message to select its object. |
| **Parameters** (right, top) | Named values and expressions, how many times each is used (click to select the objects), renaming that follows every reference, and the global `$fn` (with `$fa` / `$fs` when a file has them). A parameter holds a number, a text (`part = "lid"`) or `true` / `false` (shown as a check box). **Set** at the top chooses an OpenSCAD **parameter set** (see below). **⋯** sets a description and an OpenSCAD **Customizer** widget: a slider `[min : step : max]` or a drop-down list `[10, 20:Medium, 30]`. Lists may hold texts too (`[base, lid:The lid, both]`). They are written as the comments the Customizer reads (`size = 20; // [10:0.5:25]`), and the panel shows the same slider or list. **⋯** also sets the parameter's Customizer **group** (`/* [Sizes] */`); the panel shows the groups as headings. Offsets and Quality have their own groups. |
| **Panels** | Drag the thin bars between the panels to resize them; double-click a bar to go back to the default size. Sizes are remembered. |
| **SCAD source** (right, bottom) | The generated code; click a line to select its object. **Edit manually** switches to hand editing (the tree is locked until you discard the edits). |

**Box selection**: Shift + drag in the viewport. Dragging left to right takes the
objects entirely inside the box (green box; what counts is the drawn shape, not its
bounding box); right to left, the ones it touches (blue
box). Ctrl when releasing adds them to the selection. Like clicks, it takes whole
top-level objects (groups, operations).

**Several objects** (Ctrl+click or box): the move gizmo and the **Move all** arrows in the
properties move them together (world axes). They can also be aligned to the last one
selected, or combined.

**Groups inside a difference or an intersection** count as one object (the code writes
them as `union()`), in the viewport and in OpenSCAD alike: to subtract several objects,
put them directly in the difference. A difference with a single object is reported in
Messages, and grouping all the objects of a difference offers to group the difference
itself instead.

**Origin of a group.** Tools → **Origin to the centre** moves the origin of a group
(or union, difference, …) to the middle of its objects, and **Origin at a point…** to a
point you click (corners snap). Nothing moves on the screen: the objects inside get the
opposite offset. The origin is the point a group turns around (rotation rings, Rotate
values), so after this it turns in place.

**Clearance.** Tools → **Add clearance (fit)** enlarges the selected cubes, cylinders,
spheres or library shapes (usually the holes) by the project parameter `fit`, created
the first time with 0.2 mm: radius `r + fit`, sizes `size + 2 * fit`. Tune `fit` once
for your printer and every hole follows.

**Where new objects go.** A new (or pasted) object goes right after the selected one,
or into the selected Group / Union. It never goes inside a difference, intersection,
hull, minkowski, loop, mirror or scale (where it would be subtracted, repeated or
changed): then it goes after that operation. To put an object into one, drag it there in
the tree or use ⇥ In.

**Imported STL: scale.** In the properties of an imported STL: a scale factor (the
same on X, Y, Z, or one per axis; numbers, parameters, expressions), buttons for files
made in cm, inches or metres (×10, ×25.4, ×1000), and **Scale to a size…**: give the size
one side (or the largest) should have, the factor is written as `50 / 30` (size / file
size), so it also follows a parameter. The file's size and the scaled size are shown.
The code is `scale(25.4) import("part.stl");`.

**Copy and paste** (Ctrl+C, Ctrl+X, Ctrl+V; Edit menu): objects travel with the
parameters they use and the project shapes of their linked copies, also between
projects. A parameter that exists with the same expression is shared; one with the same
name and a different expression comes in renamed (`h_2`). Pasted objects go right after
the selected one (in its group), or at the end.

**Keyboard.** The arrow keys move the selection by the translation step along X (←
→) and Y (↑ ↓), Page Up / Page Down along Z; Shift: ×10. All the shortcuts are below and
in the cheatsheet.

**Locked groups.** A Group is **Locked** when it is made (tick box in its properties,
🔒 in the tree; click it to unlock): its parts move and turn only together. The
viewport picks the whole group (double-click does not go inside), the arrows, gizmos,
Align and Face / Axis snap refuse to move a part on its own, and the parts' translation
and rotation are read-only. Their sizes can still be changed by selecting them in the
object tree. Operations (Union, Difference, …) start unlocked, so the parts of a
difference can be placed; tick Locked to freeze them too.

**Combining objects.** Select objects that are in the same group and press Union,
Difference, Intersection or Group. For Difference the first object in the tree is the
base, the others are subtracted; ▲ ▼ change which one is first. As in OpenSCAD, a
hidden object (`*`), a background one (`%`) or one whose condition is false is skipped:
the next one is the base (the tree's *base* / *−* tags follow). A loop (or a mirror that
keeps the original) is **one** operand, the union of its copies. Adding an object while
a group or operation is selected puts it inside.

**Shapes** (Add menu): Cube, Cylinder, Sphere, *Regular prism…* (3 or more sides,
sized across flats, by corner radius or by side length, optionally with a top size for
a frustum or 0 for a pyramid; written as OpenSCAD's own `cylinder(…, $fn = 6)`, e.g.
`r = nut_af / (2 * cos(30))`, and the properties show the resulting across-flats and
side lengths) and
*Torus* (ring and tube radius), *Prism* (a polygon extruded along Z: edit its corners in
the point list, ✚ inserts a point half way to the next, ✕ removes one), *Revolved
profile* (a polygon turned around Z by an angle: x = distance from the axis, y =
height), *Text* (text, size, height, font, alignment; the viewport shows a box of about
the right size, Render shows the letters) and *Import STL* (a file next to the `.scad`
file, or any path; the viewport shows the real mesh, so it can be snapped to).

**Operations** (Combine menu): Union, Difference, Intersection, Group, and *Hull* (the convex envelope of the objects inside: the viewport shows the real
result, the parts as ghosts), *Minkowski* (sweeps one shape around another, e.g. a cube
and a small sphere for rounded edges; the viewport result is exact for convex shapes),
*Mirror* (across the X, Y or Z plane through the group's origin, optionally keeping the
original: `for (mirrored = [0, 1]) mirror([mirrored, 0, 0])`) and *Scale* (factors per
axis).

**Linked copies.** **⧈ Linked copy** (Ctrl+Shift+D) makes copies that share one shape:
the shape becomes an OpenSCAD `module`, listed under *Shapes* at the bottom of the
object tree, and each copy places it with its own translation and rotation. Change the
objects inside the shape once and every copy follows; *Make independent* turns a copy
back into ordinary objects. In the viewport a click selects the copy, a double-click goes
into its shape.

**Section view** (View → Cut along X / Y / Z): the viewport hides everything beyond a
plane; the slider in the corner moves it, ⇄ shows the other side, ✕ ends the cut. It
changes only the view, not the model.

**Libraries (include files).** *Library → Include files…* lists the `.scad` files you
include in your designs, by full path (e.g. `C:/Portable/openscad/constants.scad`); they
are kept in the preferences and included in every project, in that order. In the
browser (Live page) the files cannot be read by path: load their contents once with
*Load contents…* (kept in that browser); library shapes are then drawn as boxes, or as
the primitive they behave like, since OpenSCAD is not available there.

```scad
include <C:/Portable/openscad/constants.scad> /* mm, cm, inch, M3, M4, eps, … */
include <C:/Portable/openscad/rounded.scad> /* rcube(), rcylinder(), fillet(), round_edge() */
```

Nothing about them is built into the program: everything is read from the files when
the program starts (*Library → Read the files again* after editing them).
a) **Values** defined in the files (`mm = 1;`, `M3 = 3;`, `eps = 0.01;`) can be used in
   any field and expression, like parameters (`4 * mm`, `M3 + eps`); the Library menu
   lists them with their value, a click copies the name.
b) **Modules** become shapes: *Add → Library shape* or the file's submenu in the Library
   menu. Their properties have one field per argument, read from the module's
   definition, with the default shown in grey (empty = default; any OpenSCAD value:
   numbers, parameters, vectors, strings). The comment above a module is shown as its
   help. A module that makes a 2D shape gets *2D shape: extrude* (`linear_extrude`).
   The viewport shows the real shape, drawn by OpenSCAD in the background (a grey box
   while it is being drawn, and in the browser; the grey box never cuts or adds in a
   difference); it can be moved, rotated, snapped and combined like any other object.
   A call that makes nothing (e.g. `section(0, 0, 0)`) draws nothing, as in OpenSCAD:
   it is not an error. Under a false condition it is not drawn by OpenSCAD at all.
c) **Functions** are listed for reference (they can be used in hand-written code).
d) **`@gui` comments** in a library tell this program how to present its modules:
   name and icon in the menus, the arguments of a new object, how each argument is
   edited (number and X/Y/Z fields, check boxes, drop-down lists, option sets), and
   which primitive a module behaves like (`@gui like cube`: instant preview, sizes and
   parametric snapping as for a cube). They are ordinary comments for OpenSCAD. The
   full syntax is in **[docs/GUI-COMMENTS.md](docs/GUI-COMMENTS.md)**; example:

   ```scad
   //  @gui label  Rounded cube
   //  @gui like   cube
   //  @gui new    size = [20, 20, 10], rounding = 1, center = true
   //  @gui arg    rounding  number  Radius of the rounded edges (0 = sharp)
   //  @gui arg    except    set:top|bottom|front|back|left|right|x|y|z  Edges to leave sharp
   module rcube(size=1, rounding=1, edges="all", except=[], center=false) { … }
   ```

e) **Save selection as library shape…** (Library menu) turns the selected object —
   usually a group — into a module of one of your include files (or of a new library
   file, added to the include files), with the `@gui` lines
   written for you: name, menu label, icon, help, and which of the parameters it uses
   become arguments (default = their current value; the others are written inside the
   module). The file is saved first as `name.scad.bak`. The object can then be replaced
   by the new library shape, in the same place and still driven by the same parameters.
   In the browser the module goes into the browser's copy of the file and is shown for
   you to paste into the real one.

Names starting with `_` are treated as private and not listed.

**Measure** (⟷, M): click two points (corners snap when the pointer is near one): the
panel shows the distance and ΔX/ΔY/ΔZ, plus the gap between the two faces when they are
parallel or the angle between them otherwise. **→ P** keeps a value as a parameter.

**Dependencies** (centre tab): parameters in columns by level, the objects that use them
on the right. Click a parameter to see what it changes (green) and what it depends on
(blue); click an object to select it.

**Duplicating.** Duplicate (Ctrl+D) copies the selected objects or groups, with
everything inside them. A dialog asks where the copy goes: *move the copy by* X, Y, Z
(added to the original's translation; 0, 0, 0 leaves it on top of the original) or
*place the copy at* X, Y, Z. Numbers, parameter names and expressions are accepted
(`pitch`, `base_width + 5`). The copy is named `Plate (2)`, `Plate (3)`, … and stays
selected, ready to be moved further. Copies use the same parameters as the original.

**New objects** are centered on their origin (cube and cylinder `center = true`, like a sphere); untick *Centered* to place them by their corner / base instead.

**Loops and patterns.** **∀ Loop** wraps the selected objects in a `for` loop; its
properties are the loop variable (`i`; nested loops get `j`, …) and its values: a range
`[from : step : to]`, a mirrored pair `[-d, d]` or a list `[a, b, c]` (numbers or expressions). The loop's translation and rotation are
applied in every iteration and may use the variable (X = `i * 20`); the objects inside
can use it too. **⁙ Pattern…** builds the common cases and creates named parameters for
them (prefix of your choice): *linear* (count, pitch, axis), *grid* (two nested loops),
*circular* (count around an axis through the group's origin; place the object away from
the centre first) and *mirrored pair* (±d along an axis). Every iteration is drawn;
clicking any copy selects the template. Inside a Difference a loop subtracts all its
copies:

```scad
for (i = [0 : hole_count - 1])
    // Hole
    translate([-30 + i * hole_pitch, 0, 0])
        cylinder(h = 10, r = 2, center = true);
```

**Offsets.** Moving with the arrow buttons a value that is an expression (for example
`base_width + 2`) keeps the expression and adds a named offset parameter:
`base_width + 2 + offset001`, with `offset001 = 1`. Further moves change the offset.
If the offset is also used elsewhere you are asked whether to move all its users or
only this object. Rename an offset to make it a normal parameter.

**Files.** A project is two files side by side: `name.scad` (plain OpenSCAD) and
`name.scadgui.json` (the object tree). Open either of them. Once saved, the files are
written again after every change (Preferences → Automatic save), so OpenSCAD can follow
along: in OpenSCAD enable **Design → Automatic Reload and Preview**.

**OpenSCAD files written by hand.** Any `.scad` file can be opened, also one written
without the GUI or edited outside it after it was saved:

a) what the GUI knows becomes objects of the tree: cube, sphere, cylinder (cones, `d =`,
   `$fa` / `$fs`), `translate` / `rotate` (also about X, Y or Z: `rotate(a, [0, 1, 0])`),
   union, difference, intersection, hull, minkowski, `mirror`, `scale`, `for` loops
   over a range, a ± pair or a list of numbers (several variables: nested loops), text,
   extruded polygons, revolved profiles and tori, imported STL files (with their scale),
   `{ … }` blocks (groups), `color(…)`, the modifiers `*` (hidden), `#` (highlight,
   violet in the viewport) and `%` (background: dashed outline, left out of the model),
   `if (…) … else …` (conditions on the objects);
b) the values at the top of the file (`width = 40;`, `part = "lid";`, `flip = false;`,
   `h = part == "lid" ? 3 : 10;`) become parameters, with their Customizer comments
   (`// [20:100]`, `// [base, lid]`), descriptions and groups (`/* [Sizes] */`); `$fn`,
   `$fa` and `$fs` become the quality, with theirs; the file's parameter sets
   (`name.json`) come along;
c) modules written in the file:
   c.1) a module with no arguments made only of known objects becomes a **shape**, and
        its calls **linked copies**;
   c.2) any other module or function is kept word for word as a library of the file
        (**Library → This file**, also in **Add → Library shape**): its calls become
        library shapes with editable arguments;
   c.3) the files it includes are read too (desktop; by a relative or an absolute path,
        except the include files already in the preferences), and the files those include: their modules are library shapes as well, their numbers known
        values (Library → *Included by the project file* when there are many);
d) anything else (`offset()`, `projection()`, `if`, your own module with
   children, …) becomes an **OpenSCAD code** object: kept as written, drawn by OpenSCAD
   in the viewport (like an imported STL; a 2D result as a thin plate), movable and
   turnable like any object, its code editable in its properties (**Edit code…**);
   **Add → OpenSCAD code** makes a new one;
e) other definitions (strings, lists, `$fa`, `echo`, an `include` in the middle of the
   file) are kept as written, in their order, before the objects;
f) a comment at the end of a statement's line (`hull() { // Flange`) or the comment
   lines right above it, joined into one, are the object's name (a text longer than 120
   characters, or a line of code commented out, becomes its note); the comments at the top (also above the includes) and at the end of the file
   are kept; separator lines (`/*******/`) are left out.

Saving rewrites the `.scad` in the GUI's layout (comments kept) and adds its
`.scadgui.json`; the first time, the file as it was is kept as `name.scad.bak`. If a saved project's `.scad` was edited outside the GUI, the edited file
wins: the tree is read again from it (locked groups and other GUI-only settings are kept
by object name). A file with a syntax error opens as manual source: fix it, then **Edit →
Apply manual edits (rebuild the tree)**, which also turns any hand-edited source back
into a tree.

**Parameter sets.** OpenSCAD's Customizer keeps named sets of parameter values in
`name.json`, next to `name.scad`. The GUI reads that file when it opens the project
(choosing the `.json` itself opens its `.scad`). **Set** at the top of the Parameters
panel selects one: its values replace the parameters' values in the viewport, the
OpenSCAD render and the export; the `.scad` keeps its own defaults. While a set is selected
its values are highlighted, and changing one changes the set. **+ New…** makes a set from
the values shown now (every parameter with a plain value, and `$fn` / `$fa` / `$fs`),
**Rename…** and **Delete** act on the selected one. Saving writes the sets back to
`name.json` in OpenSCAD's own format, so OpenSCAD's Customizer sees the same sets. Renaming
or deleting a parameter does the same in every set.

**Choices and conditions.** To build different parts from one file, use a text parameter
with a Customizer list and conditions on the objects:

```scad
/* [Part] */
part = "both"; // [base, lid, both]

// Base
if (part == "base" || part == "both")
    cube([40, 40, 10]);

// Lid
if (part == "lid" || part == "both")
    translate([50, 0, 0])
        cube([40, 40, 3]);
```

The list is a drop-down in the Parameters panel, each part's condition is set in its
properties (**Show when**), and a parameter set can choose the part. Values can also
depend on it: `h = part == "lid" ? 3 : 10`.

**Color.** Any object can have an OpenSCAD `color()` (properties → *Color*: a name, `"#rrggbb"`
or `[r, g, b]`, optionally with an alpha): it is written around the object and the
viewport shows it.

**Export selection** (File / OpenSCAD menu): only the selected objects, each where it is in the model, to STL / 3MF, e.g. one part of a multi-part project.

**Open in OpenSCAD** starts OpenSCAD on the project. **Export…** writes STL, 3MF, OFF or
AMF through OpenSCAD.

**Recent files** (desktop): File → Open recent; the last project opens again at
start-up (it can be turned off in the same submenu).

**Text font**: *Choose…* next to the font name lists the fonts installed on the computer,
each shown in its own face, with their styles and a preview of the text (in the
browser, where fonts cannot be listed, a list of common fonts).

**Shortcuts** (also Help → Keyboard shortcuts and the 📖 GUI cheatsheet):

| Keys | Action |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New, open, save (Ctrl+Shift+S: save as) |
| Ctrl+Z / Ctrl+Y | Undo, redo (Edit → Undo history: several steps at once) |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut, paste objects (with their parameters) |
| Ctrl+D / Ctrl+Shift+D | Duplicate, linked copy |
| Ctrl+G, Del | Group, delete |
| F2 | Rename the selected object |
| Ctrl+K | Command palette |
| Ctrl+F | Filter the object tree |
| T / R | Move / rotate gizmo (again: hide it) |
| S / A | Face snap / axis snap |
| L / B | Lay flat on a face / drop to bed |
| M | Measure |
| H | Isolate the selection (again or Esc: show all) |
| F | Fit all |
| F5 / F6 | Render with OpenSCAD / open in OpenSCAD |
| Arrows, Page Up / Down | Move the selection (Shift: ×10) |
| Esc | Stop a tool, end isolate, deselect, close a menu |

**Preferences** (File → Preferences): OpenSCAD location (found automatically in the usual
places), translation and rotation steps (arrow buttons and gizmo snap), grid spacing
(drawn grid only, independent of the snap), face snap tolerance, parametric snapping,
printer bed size and outline, real booleans, overhang angle (and showing overhangs), UI
text size, automatic check and save, binary STL, the address of the OpenSCAD cheatsheet
(**Default** restores it). The transparency of the red ghosts (the slider in the view bar)
is remembered too.

## OpenSCAD

Any OpenSCAD from 2021.01 on works; the 2026 development snapshots are recommended
(much faster rendering). On Windows point Preferences to `openscad.exe`; the
`openscad.com` next to it is used for command-line runs.

## Live page and desktop application

The Live page shows a banner (until dismissed for that version; Help → Desktop
version… shows it again) with the download of the desktop application for the same
version and of OpenSCAD; trying any command that needs them explains how to install
them.

## Desktop application

Download `openscad-gui.exe` from the
[Releases](https://github.com/droogia/openscad-gui/releases) page: every new version
(`v002.2`, …) is built and published there automatically. It is a single portable
program, no installation: put it in the OpenSCAD folder, next to `openscad.exe`. It
then finds OpenSCAD by itself and keeps its preferences next to it, in
`openscad-gui-preferences.json` (if that folder cannot be written, they go to the
user's `%APPDATA%\com.droogia.openscad-gui` folder instead; Preferences shows where).
Builds started by hand are in the Actions tab (*Build* run → artifact
`openscad-gui-windows`).

It needs the Microsoft Edge WebView2 Runtime, which Windows 10 and 11 already have. If
it is missing, the program says so at start-up and explains how to install it by hand
(the *Evergreen Bootstrapper* from
https://developer.microsoft.com/microsoft-edge/webview2/). WebView2 keeps its browser
cache in `%LOCALAPPDATA%\com.droogia.openscad-gui`: only a cache, no settings.

### Building it yourself

Requires the Rust toolchain (https://rustup.rs) and the Tauri CLI:

```
cargo install tauri-cli --version "^2" --locked
cd src-tauri
cargo tauri build
```

The result is `src-tauri/target/release/openscad-gui.exe`. No Node.js or npm is needed to build.

## Tests

Requires Node 22.2 or newer; no packages to install.

```
npm test
```

The tests cover expressions, parameters, offsets, code generation, project files and the
acceptance test of the specification (§17). When `openscad` is on the PATH (or in the
`OPENSCAD` environment variable) they also export models with OpenSCAD and check that
its geometry matches the viewport's: rotation order and the facets of cylinders and
spheres. The import tests read hand-written files and GUI-generated code back into a
tree (the generated code must come back identical), and with OpenSCAD compare the
geometry of a hand-written file with the code generated from it. Further tests cover lay
flat's rotation, the export of a selection, the undo history, expressions with texts and
conditions, parameter sets in OpenSCAD's format, and reading Customizer groups and comments.

## Repository layout

| Path | Content |
|---|---|
| `web/openscad-gui.html` | The application page (desktop window and GitHub Pages) |
| `web/cheatsheet.html` | The cheatsheet (its own window in the desktop application) |
| `web/js/core/` | Model, expressions, code generator — no UI, unit tested |
| `web/js/ui/` | Panels, viewport, commands |
| `web/vendor/three/` | three.js r187 (MIT) |
| `web/vendor/manifold/` | Manifold 3.5 geometry library, WASM (Apache-2.0) |
| `src-tauri/` | Desktop shell (Rust): OpenSCAD process, files, preferences |
| `tests/` | `node --test` tests |
| `docs/GUI-COMMENTS.md` | Specification of the `@gui` comments for libraries |

## License

MIT, see [LICENSE](LICENSE).
