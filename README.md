# OpenSCAD GUI

A visual construction tool for OpenSCAD. Build models from cubes, cylinders, spheres,
tori, extruded polygons (twisted, tapered, offset), revolved profiles, text, imported STL
files, extruded SVG / DXF drawings and PNG height maps; place and rotate them; combine them
with union / difference / intersection; rebuild an imported STL by clicking on it; draw
profiles with curves and holes, trace them from a photo or a scan, or import them from a
drawing; and get a clean, readable, parametric `.scad` file. OpenSCAD itself stays the
engine that renders and exports the geometry.

| | |
|---|---|
| **Live** (browser mode) | https://droogia.github.io/openscad-gui/ |
| **Cheatsheet** (keys, tools, colours, files) | https://droogia.github.io/openscad-gui/web/cheatsheet.html |
| **Desktop application** | `openscad-gui.exe` from the [Releases](https://github.com/droogia/openscad-gui/releases) page (test builds, marked *Pre-release*: `openscad-gui-dev.exe`) |
| **Status** | **v005.0** — see [IMPLEMENTATION.md](IMPLEMENTATION.md) for what each version added |

The browser version builds, saves and opens projects. Launching OpenSCAD, rendering,
checking and exporting need the desktop application, because a web page cannot start
programs.

## Contents

1. [What the generated code looks like](#what-the-generated-code-looks-like)
2. [Quick start](#quick-start)
3. [The window](#the-window)
4. [Building a model](#building-a-model)
5. [Profiles and the Profile tab](#profiles-and-the-profile-tab)
6. [Rebuilding an STL](#rebuilding-an-stl)
7. [Placing objects](#placing-objects)
8. [Parameters and choices](#parameters-and-choices)
9. [Copies, loops and patterns](#copies-loops-and-patterns)
10. [Looking at the model](#looking-at-the-model)
11. [Names and comments](#names-and-comments)
12. [Files](#files)
13. [Opening OpenSCAD files written by hand](#opening-openscad-files-written-by-hand)
14. [Libraries (include files)](#libraries-include-files)
15. [Keyboard and mouse](#keyboard-and-mouse)
16. [Preferences](#preferences)
17. [Installing, building, testing](#openscad)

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

## Quick start

1. **Add** a shape (Add menu, or Ctrl+K and type its name).
2. Set its **sizes** in Properties: numbers, parameter names or expressions
   (`base_height + 2`). **P** next to a value turns it into a named parameter.
3. **Move** it: the arrow buttons, the gizmo (T / R), or snap it to another object (S).
4. Select a few objects and **combine** them (Combine → Difference, Union, …).
5. **Save** (Ctrl+S): `name.scad` plus `name.scadgui.json`. Press **F6** to open it in
   OpenSCAD, **F5** to see OpenSCAD's render here.

## The window

| Area | What it does |
|---|---|
| **Menu bar** (top) | All commands with their icons and shortcuts. On the right: **↗ Open in OpenSCAD** (F6), **⇢ Cura** and **⇢ Bambu Studio** ([send the STL](#files)), **📖 OpenSCAD** (the language cheatsheet) and **📖 GUI** (this program's cheatsheet). The framed box shows the selected object: icon, name, type, main sizes. |
| **Objects** (left, top) | The model tree: select, rename, hide, reorder, drag into groups. See [the object tree](#the-object-tree). |
| **Properties** (left, bottom) | The selected object: sizes, position, rotation, note, colour, condition, modifier. See [properties](#properties). |
| **Viewport** (centre) | The 3D view, with the tool bar under the tabs: gizmo, snapping tools, view options. |
| **OpenSCAD render** (centre tab) | The model as OpenSCAD renders it, from the viewport camera (F5). Desktop only. |
| **Dependencies** (centre tab) | Parameters by level, and the objects that use them. |
| **Messages** (centre, bottom) | Errors and warnings; OpenSCAD checks the source after every change. Click a message to select its object. |
| **Customizer** (right, top) | Quality (`$fn`, `$fa`, `$fs`; folded), parameters (they can be folded by the beginning of their names), parameter sets, Customizer widgets and groups, profiles. See [parameters](#parameters). |
| **SCAD source** (right, bottom) | The generated code; click a line to select its object; ⊟ / ⊞ in the margin fold long lists and `@gui` comment blocks. Clicking a parameter's line shows it in the Customizer. **Edit manually** switches to hand editing, with the same colours and line numbers. |

Drag the thin bars between the panels to resize them (double-click: default size). Sizes
are remembered. Commands that need the desktop application are greyed out in the browser.

**Ctrl+K** opens the **command palette**: type a few letters of any command, or of an
object's name, and press Enter. **Edit → Undo history** lists the last steps by name:
click one to go back (or forward) several steps at once.

### The object tree

- Each row shows the object's **type** — for code the statement it starts with, for a
  library shape its module — and, in grey, the **name** you gave it or the comment it was
  read from: `Cube` *main body*. *View → Object types in the tree* shows the names alone.
- Click to select, Ctrl+click to add, Shift+click for a range; double-click or F2 to
  rename; ◉ to hide or show.
- **Right-click** an object for a few commands: *Show this branch*, Rename, Isolate.
- The **filter** above it (Ctrl+F) keeps only the objects whose name or type contains the
  text, with the groups around them. Enter selects the first match, Esc clears it.
- **Drag** objects to reorder them or to move them into or out of groups and operations
  (drop on the middle of a group's row to put it inside). ▲ ▼ reorder; ⇥ In moves an
  object into the group just above it; ⇤ Out moves it out.

| Tag | Meaning |
|---|---|
| *base* / *−* | In a difference: the base, and the objects subtracted from it |
| *i* | A loop and its variable |
| *2 copies* | A shape and its linked copies |
| *if* | Has a condition; the name is struck through while the condition is false |
| 🔒 | Locked group (click to unlock) |

### Properties

- **Sizes, translation, rotation**, and per type: radius / diameter, Centered, `$fn`
  (`$fa` / `$fs` when a file has them), a loop's variable and values, the points of a
  prism (▸ / ▾ folds the list; folded at first), the text and font, the
  arguments of a library shape, **Edit code…** for OpenSCAD code objects.
- For every object: **Note** (comment lines written above it), **Color** (OpenSCAD
  `color()`), **Show when** (a condition), **Modifier** (`#` highlight, `%` background),
  Visible, and Locked for groups.
- Every field takes a number, a parameter name or an expression, also with comparisons
  and `? :` (`part == "lid" ? 3 : 10`). A name that does not exist yet is offered for
  creation.
- The **arrow buttons** change a value by one step: − + for sizes, ← → ↙ ↗ ↓ ↑ to move
  along X, Y, Z, ↻ ↺ to rotate. Hold them to repeat (one undo step per hold). Shift gives
  ×10 for sizes and moves, 90° for rotations. Angles stay within ±360 (375 → 15).
- **P** turns a value into a named parameter.
- **World** shows where the object really is.

## Building a model

### Shapes (Add menu)

| Shape | Notes |
|---|---|
| Cube, Cylinder, Sphere | Centered on their origin; untick *Centered* to place them by corner / base |
| Regular prism… | 3 or more sides, sized across flats, by corner radius or by side length; a top size makes a frustum (0: a pyramid). Written as `cylinder(…, $fn = 6)`, e.g. `r = nut_af / (2 * cos(30))` |
| Torus | Ring and tube radius |
| Prism | A polygon extruded along Z: its own points (✚ inserts a point half way to the next, ✕ removes one) or a [profile](#profiles-and-the-profile-tab). **Twist** (degrees, clockwise as OpenSCAD), **Top scale** (one factor, or X and Y; 0: a point), **Slices** (empty: as OpenSCAD), **Offset** (see below) |
| Revolved profile | A polygon turned around Z by an angle (x = distance from the axis, y = height): its own points or a profile; Offset too |
| Text | Text, size, height, font (*Choose…* lists the installed fonts, each in its own face), alignment |
| Import STL | A file next to the `.scad`, or any path; the real mesh is shown, so it can be snapped to |
| Extruded drawing… | An SVG or DXF file extruded to a height, **linked**: OpenSCAD reads the file (`linear_extrude(…) import("logo.svg")`), *Reload* after changing it. Twist, Top scale, Slices and Offset as a prism |
| Height map… | A PNG picture as a relief, lighter is higher (OpenSCAD's `surface()`): size X / Y in mm (*⇕ Y from X* keeps the picture's proportions), height, Inverted, Centered |
| OpenSCAD code | Any OpenSCAD statement, drawn by OpenSCAD in the viewport |
| Library shape | A module of your include files: see [libraries](#libraries-include-files) |

**Offset** (prism, revolved profile, extruded drawing): the outline grows (or shrinks,
negative) before it is extruded, by a number or a parameter such as `gap` — a clearance
that follows it. *round (r)* rounds the corners pointing outwards when growing (inwards
when shrinking), *round all* rounds every corner (written as `offset(r = -d) offset(r = 2 * d)`),
*sharp (delta)* keeps them sharp, *chamfer* cuts them. ± step 0.1 (Shift: 1).

**Extruded drawings and height maps follow OpenSCAD 2021** (measured): an SVG's numbers
without a unit are points, without a viewBox one unit is 1 mm, Y = 0 is the bottom of the
page; each shape is filled by its own fill rule (`evenodd` makes holes), the fill colour is
ignored, and all shapes are united. A PNG's grey is its luminance (0.2126 R + 0.7152 G +
0.0722 B), transparency is ignored, and a base 1/100 of the height thick is added under
the darkest pixel. Pictures over 400 pixels a side are shown from a smaller copy; OpenSCAD
uses every pixel (slow over a few hundred).

**Imported STL: scale.** A factor (the same on X, Y, Z, or one per axis), buttons for
files made in cm, inches or metres (×10, ×25.4, ×1000), and **Scale to a size…**: the
factor is written as `50 / 30` (size / file size), so it can follow a parameter.

### Operations (Combine menu)

| Operation | What it does |
|---|---|
| Union, Difference, Intersection | OpenSCAD's booleans. In a difference the first object is the base, the others are subtracted (▲ ▼ change which is first) |
| Group | Objects that move together (`{ … }`) |
| Hull | The convex envelope of the objects inside |
| Minkowski | Sweeps one shape around another (a cube and a small sphere: rounded edges); the viewport is exact for convex shapes |
| Mirror | Across the X, Y or Z plane through the group's origin, optionally keeping the original |
| Scale | Factors per axis |
| Resize | To a size in mm per axis (`resize([x, y, z])`); 0 with *auto* follows the largest factor given, *⟲ Present size* starts from what is there |
| Loop, Loop ×2, Loop ×3 | A `for` loop, or two or three nested ones: see [loops](#loops-and-patterns) |

Select objects that are in the same group and choose the operation. Adding an object
while a group or operation is selected puts it inside.

**Booleans follow OpenSCAD:**
- the base of a difference is its first object *in the model*: a hidden (`*`), background
  (`%`) or switched-off (false condition) object is skipped, and the next one is the base;
- a loop, or a mirror keeping the original, is **one** operand: the union of its copies;
- a group inside a difference counts as one object (written as `union()`). To subtract
  several objects, put them directly in the difference.

A difference with a single object is reported in Messages; grouping all the objects of a
difference offers to group the difference itself instead.

**Where new objects go.** Right after the selected object, or into the selected Group /
Union. Never inside a difference, intersection, hull, minkowski, loop, mirror, scale or resize
(where it would be subtracted, repeated or changed): then after it. To put an object into
one, drag it there in the tree or use ⇥ In.

## Profiles and the Profile tab

### Profiles

A **profile** is a named list of 2D points: written once in the `.scad` as
`name = [[x, y], …];` and used by prisms and revolved profiles as `polygon(name)`. Several
objects can share one profile: change its points and they all follow.

- **In Properties** (prism, revolved profile): *Points* is *its own points* or a profile;
  **Make profile…** turns the object's own points into a profile, **Make inline** gives it
  its own copy back.
- **In the Customizer panel → Profiles**: rename (the objects follow), size (and holes), *Used* (click
  to select the users), **✎** (the Profile tab), **⋯** (the points as text: paste OpenSCAD
  text or two columns from a spreadsheet, decimal commas accepted), delete when unused,
  **+ Add profile…**.
- **In the Profile tab**: **＋ New profile…** (a 10 × 10 square or a copy of the one shown)
  and **✕ Delete profile** (greyed while an object uses it).
- Values may be expressions of parameters (`[wall + 2, h]`); a profile and a parameter
  cannot have the same name.
- **Holes**: a profile can have holes, written as `name_hole1 = […];` and
  `difference() { polygon(name); polygon(name_hole1); }`. In the Profile tab, **Paths**
  chooses the outline or a hole to edit (the others are drawn dim), **＋ Hole** adds one at
  the deepest point inside the outline, **✕ Hole** removes it.
- **Chosen by a parameter**: in Properties, **Chosen by** a text parameter with a list
  (`style = "tall"; // [squat, tall]`) gives a prism or revolved profile one profile per
  value (*another value…* adds one not in the list), with the default for any other:
  `polygon(style == "squat" ? squat_p : tall_p)`.
- In the file, profiles come after the parameters, under `/* [Hidden] */` (the Customizer
  cannot edit lists of points), with the numbers in columns. A shape saved to a library
  carries the profiles it uses inside its module.

### The Profile tab

A 2D editor in the centre, next to Viewport / OpenSCAD render / Dependencies. It edits
the profile chosen in its bar, or what the selected prism / revolved profile uses.
**3D beside** shows the viewport next to it (when the centre column is wide enough), so
the objects follow while you drag.

| On the canvas | Action |
|---|---|
| Drag a point | Move it (snap: the step in the bar; Alt: no snap); the 3D view follows |
| Click an edge | Add a point there (and drag it) |
| Ctrl+click | Add a point to the selection, or take it out (also on the table's numbers) |
| Shift+click | Select the points from the last one clicked to this one, the shorter way round |
| Shift+drag on the background | Select the points inside a rectangle (Ctrl+Shift: added) |
| Ctrl+A | Select all the points |
| Drag one of several selected | Move them together |
| Del, Tab, arrows | Remove the selected points (3 stay), next point, nudge by the snap step (Shift: ×10) |
| S / C / R | Smooth / corner / Fillet… |
| Right-click | A menu: on a point (corner, smooth, Round…, Fillet…, Insert a point after, Make it point 1, Delete), on an edge (Add a point here, Select both ends), on the view (Fit, Select all, Move and scale…, New / Delete profile, Paste picture) |
| Right-drag, Ctrl+Shift+drag | Move the reference picture alone |
| Wheel, drag the background | Zoom about the cursor, pan |
| F | Fit the outline and the picture |
| Esc | End a tool, deselect |

A point holding an expression is drawn hollow and changed in the table only. Under the
table: the **kind** of the selected points (corner / smooth / round + radius; greyed with
none selected), the **checks** (crossing edges in red, no area, two points at the same
place, x < 0 for a revolved profile) and the **tools**: Reverse, Mirror X / Y, **Move… /
Scale…**, Copy (OpenSCAD text), Paste…, Simplify… (tolerance), **Shell…**, Bake curves,
Make profile….

The side panel is in groups: the checks line, **Points** (the table, folded to the
selected point; the kind of the selected points), **Paths** (holes), **Shape** (Reverse,
Mirror, Move / Scale, Simplify, Shell, Bake curves), **Exchange** (Copy, Paste, **⇩ Import
outline…**, Make profile) and the **Picture** steps ① ② ③. Buttons that do not apply are
greyed, not hidden. A round radius too large for its edges is drawn smaller (also in the
file), with an amber note and **↓ Fit the radii**.

**⇩ Import outline…** reads the closed paths of an SVG or DXF file (Inkscape, a CAD
program, a laser-cutting file): the largest is the outline, the paths inside it its holes.
*Into this profile* or *a new profile*, points as corners or smooth, the tolerance of the
curves, a scale factor, and where to place it. **＋ New profile…** can also start from a
drawing.

**Move… and Scale…** open one dialog, with a preview of the outline now and after:
- *Scale*: factors X and Y (numbers or expressions such as `3/4`), 🔗 *Lock ratio*
  (changing one changes the other), *Fit to max* (the largest X or Y to reach), the
  *fixed point* that stays in place;
- *Move* by dX, dY; *Align* the left edge to X = 0 and / or the bottom to Y = 0;
- *Picture*: the reference picture moves and scales too (its placement only).

Scale, then move, then align; round radii scale with the outline. Nothing changes until
**Apply**. With points holding expressions, only Move and Align.

### Curves

A point of a profile is a **corner** (square), **smooth** (circle: the outline passes
through it on a curve) or **round r** (diamond: the corner becomes an arc of radius r,
tangent to both edges, which must be straight). *Segment* and *Max angle* set how fine the
curves are. OpenSCAD has no curves, so the file holds the baked points, with the control
points in a comment that brings the curves back when the file is opened:

```
// @gui profile  step 0.5  angle 10
// @gui points   0 0 round 2, 20 0, 22 10 smooth, 12 30 smooth, 18 50, 0 50
vase = [
    [0, 1.999], [0.586, 0.586], …
];
```

A round point needs straight edges: next to a smooth point it is refused (no point
changes, the reason is in Messages). **◜ Fillet…** (R, or the right-click menu) rounds the
selected corners by a **distance**: a corner point is added on each edge at that distance
(on the straight line to the neighbour, whatever its kind), and the corner becomes round
with the radius whose arc ends on them. The distance is cut to half the shorter edge.

A profile with curves holds plain numbers. If its points are edited by hand so that they
no longer match the comment, it is read as plain points, with a warning. **Bake curves**
turns the curves into plain points; **Make inline** gives an object the baked outline.

### Shell

**◫ Shell…** turns the outline into a wall of a given thickness: a hollow object once
revolved. A revolved profile is the right half of the object: the wall is made on the
whole outline (mirrored about Z) and cut on the axis again. The flat top (and / or
bottom) can be **open**, leaving a rim of the wall's thickness; the bottom can be
thicker. Closed all round, a revolved wall is a sealed hollow; a prism outline needs an
opening. Undo brings the outline back.

### Reference picture

A photo or a scan behind the points, to trace an outline (Picture section of the tab).
**Load…**, **drop** a PNG / JPEG on the tab, or **Ctrl+V** / **📋 Paste**.

The picture file is **never changed**: the project refers to it (relative to the project
folder when it is inside it, with its full path as a fallback), and Perspective, Crop,
Rotate, Straighten and the aspect correction are **steps** applied on screen, replayed
when the project is opened. So the same file can serve several projects. For a profile,
the picture, its placement and its steps are written in the `.scad` too, above the
profile:

```
// @gui picture {"file":"scans/knob.png","x":-12.3,"y":-4,"mm":0.084667,"ops":[…],…}
```

A **pasted** picture has no file: the desktop app saves it in the project folder as
`picture-YYYYMMDD-HHMMSS.png` (at the first save when the project has none yet). The
browser version keeps pasted and loaded pictures in the `.scadgui.json`. Every change to a
picture can be undone.

| Tool | What it does |
|---|---|
| Resolution | A scan's dpi (PNG pHYs, JPEG JFIF or EXIF) gives its real size, bottom-left corner at 0, 0 |
| ✥ Move | Drag the picture and the points together (Ctrl+Shift+drag: the picture alone) |
| ⤢ Scale | Click two points of a known distance, give it |
| ⊞ Cursors | Two vertical and two horizontal lines on known widths and heights; *Lock the aspect ratio* (default) scales both ways, unticked X and Y apart |
| ⊡ Perspective | Click the 4 corners of something rectangular, give its real width and height: the picture is straightened |
| ✂ Crop | Drag a rectangle: what is outside is thrown away; scale and place stay |
| ↻ Rotate… | By an angle |
| ⌖ Find axis | The mirror axis of the object (magenta), with its symmetry % |
| ⟂ Straighten | Turn the picture so the axis is vertical (or horizontal) |
| Axis → Z, Base → 0 | Put the axis on x = 0, the object's lowest point on y = 0 |
| ◩ Profile from picture | Trace the object's outline: tolerance (set beside the button, before tracing), threshold (automatic to start), invert, the right half / the left half (mirrored) closed along Z, or the whole outline, *with holes* (the inner outlines); smooth points or corners; preview in orange; *Replace the points* |
| 💾 Save picture… | A PNG of the picture as shown, with its dpi written in it (the project folder first); it then becomes the picture's file |

A typical revolved object from a photo: Load → ⊡ Perspective or ⊞ Cursors (or a scan's
own dpi) → ⌖ Find axis → ⟂ Straighten → Axis → Z → Base → 0 → ◩ Profile from picture →
◫ Shell….

## Rebuilding an STL

An imported STL can only be scaled and cut. **STL rebuild** (U, or ⟐ STL in the viewport bar)
helps to make it again from primitives, so that it can be changed: the STL is shown
see-through as a template, and each surface clicked on it proposes the object that makes it.
It is meant for mechanical parts: plates, brackets, adapters, holes, pockets.

1. **Add → Template for STL rebuild…** chooses the file. It goes on the bed, with its
   symmetry axis (or the middle of its box) over the origin, and is written as
   `%import(…)`: never part of the model. A heavy STL is shown from a lighter copy.
2. **Make the main solid**: click its largest flat face. *Outline* (the face's shape, with its
   roundings, as a [profile](#profiles)) or *Cube*, then **Add it** (Enter).
3. **Add and cut the rest**: click bosses, pockets and holes, choose, Enter.
4. **Find the round holes…** lists those still to cut; tick and cut them together.
5. Look at the **comparison** until nothing differs, then **Make parametric…**.

| Click | Proposed |
|---|---|
| A flat face | A prism with its outline, a cube, or a regular prism (a hexagon by its size across flats); holes that are not round can stay in the outline. *Cut at*: the height where the outline is read |
| A round wall | A cylinder, a revolved profile (turned parts), or a fillet / rounded edge when it is only part of a circle |
| A wall of a hole or a pocket | The whole hole, to be cut, 1 mm longer at its open ends |
| A cone, a sphere, a ring | A cone, a sphere, a torus, or a dome / rounded end as a revolved profile. A hole takes its countersink with it |

- **Numbers** are rounded to 0.1 mm (*Round to*); the value as measured is beside them when it
  differs, and every one can be changed later in Properties. **Set a side from a face…** (or
  Ctrl+click) takes a side of a cube or a height from another face.
- With `rounded.scad` among the [include files](#libraries-include-files), rounded boxes and
  cylinders become `rcube()` / `rcylinder()`, and roundings `fillet()` / `round_edge()`.
- **Equal ones.** When the STL has more holes or bosses like the one clicked, the card offers
  them as a loop: a row, a grid, a ring, an uneven row (`for (x = [ … ])`), with the pitch and
  the count as parameters; or one by one.
- **Join to / From** chooses the object. A solid that stands where something was cut is
  joined after the cuts.
- **Nothing twice.** A piece that is there already is not added or cut again; a warning
  names it.
- **The template** can be put right: *Face on bed*, *Along X / Y*, *Centre*, *Corner*, *As in
  file*. The slider sets how visible it is.
- **Close** (Esc, U) keeps the template and the work; U goes on from there.

**The comparison** colours what differs from the STL by more than the tolerance: **blue** is
missing, **pink** is too much; below are the share of its surface already rebuilt, the largest
difference and the two volumes. It starts when nothing has changed for 10 seconds
(Preferences), or at once with *Compare now*. **Cut it…**, then a click on a pink place, cuts
the piece that is too much there — for example the rest of a ring of which the STL has only
half — and nothing of the STL.

Free forms and roundings along a curve cannot be rebuilt this way.

### Make parametric

What comes out of a rebuild is right, but made of unrelated numbers. **Make parametric…** (in
the panel when the part is finished, or Tools, for any object made of plain numbers) names and
relates them, without changing the shape (it checks):

- the sizes of the main solid become `body_x`, `body_y`, `body_z`;
- places are written from the middle or from the nearest edge
  (`body_y / 2 - hole_from_end`), so they follow when a size changes; cuts that go through
  follow the thickness;
- equal numbers of the same kind share a parameter;
- mirrored and repeated pieces become loops, equal outlines (also turned or upside down) one
  profile, and the holes of the main outline cuts of their own;
- the part goes to the middle of the bed.

The panel lists the pieces with their parameters: rename them there, or untick a piece to
leave its numbers alone. **Apply** is one undo step.

## Placing objects

| Tool | Key | What it does |
|---|---|---|
| ✥ Move gizmo | T | Arrows and planes in the middle of the object; a drag is one undo step |
| ⟳ Rotate gizmo | R | Rings at the object's own origin, one per angle of OpenSCAD's `rotate([x, y, z])` |
| Snap | | Moves land on multiples of the translation step, turns go by the rotation step |
| ⧉ Face snap | S | Click a face of the selected object, then a face of another: it moves so the two faces lie on one plane (green: parallel, red: not). **Center** also centres them |
| ⊙ Axis snap | A | Click the selected object, then another: it moves across so both share an axis (a peg into a hole). Then X / Y / Z: an axis through the origin instead |
| ⤓ Drop to bed | B | The lowest point goes to Z = 0. Drop to bed, Align and the bed check use the shape after its cuts, not the uncut parts |
| ⊥ Lay flat | L | Click a face: it turns (the smallest turn) to rest on the bed, then drops to Z = 0 |
| Align | | Min, centre or max along X, Y or Z, to the last object selected (one object: to the origin) |
| Arrow keys | ← → ↑ ↓ PgUp PgDn | Move by the translation step along X, Y, Z (Shift: ×10) |

- **Axis snap** uses the own axis of round parts (cylinders, regular prisms, tori,
  revolved profiles, round library shapes); for other parts the line through their
  centre, across the clicked face. The selected object's three centre lines are drawn
  dashed: clicking near one uses it as the axis.
- **Parametric snapping.** Face snap and Align write an expression when they can (primitives
  turned by multiples of 90°, not in loops or turned groups): a peg on a plate gets
  Z = `base_height / 2 + peg_h / 2`, so it follows when the plate changes. Otherwise they
  write numbers (Preferences → Parametric snapping).
- **Selection in the viewport.** A click picks the top-level object (a whole group,
  operation or loop); double-click goes one level inside. The tree always selects exactly
  what you click. **Shift+drag** selects with a box: left to right, the objects inside it
  (green); right to left, the ones it touches (blue); Ctrl adds them to the selection.
- **Several objects** move together with the gizmo and the **Move all** arrows; they can be
  aligned or combined.
- **Locked groups.** A Group is locked when it is made (🔒 in the tree, *Locked* in its
  properties): its parts move and turn only together. Their sizes can still be changed from
  the tree. Operations start unlocked.
- **Origin of a group.** Tools → *Origin to the centre* or *Origin at a point…* (corners
  snap): nothing moves on the screen, but the group now turns about that point.
- **Clearance.** Tools → *Add clearance (fit)* enlarges the selected holes by the
  parameter `fit` (0.2 mm at first): radius `r + fit`, sizes `size + 2 * fit`. Tune `fit`
  once for your printer.
- **Offsets.** Moving a value that is an expression (`base_width + 2`) with the arrows
  keeps the expression and adds an offset parameter: `base_width + 2 + offset001`.
  Rename an offset to make it a normal parameter.

## Parameters and choices

### Parameters

- A parameter holds a number, a text (`part = "lid"`; a bare word typed in the add row
  becomes a text) or `true` / `false` (a check box). `a, b, c` in the add row makes a text
  parameter with that drop-down list.
  Each row shows how many objects use it (click to select them); renaming one follows
  every reference.
- **Insert a name.** The small square button at the left of each parameter writes its name
  where the cursor is, in any field being edited (sizes, positions, conditions, other
  parameters). With no field being edited it copies the name. While the field belongs to an
  object inside a loop, the loop's variables get buttons too.
- **Folding by name.** **By name**, above the list, gathers the parameters whose names begin
  alike: `magnetHoleDiameter` and `magnet_depth` under **magnet**, those without a group at
  the top. Click a heading to fold it: its names stay readable, and clicking one shows that
  parameter. **✎** on the heading renames the beginning of all its names at once, everywhere
  they are used.
- **Groups in the source.** The same groups are kept in the `.scad`, each under a divider
  line. A parameter that needs one of another group is written after it, so a group may be
  split in two; OpenSCAD's Customizer reads the file as before. Preferences → *Parameter
  dividers* turns this off.

  ```scad
  //------------- magnet -------------

  magnet_diameter = 10;
  magnet_depth = 3;

  //------------- wall -------------

  wall_thickness = 2;
  ```

- **⋯** sets a description and a **Customizer** widget: a slider `[min : step : max]` or a
  drop-down list `[10, 20:Medium, 30]` (texts too: `[base, lid:The lid, both]`). They are
  written as the comments OpenSCAD's Customizer reads (`size = 20; // [10:0.5:25]`).
- **⋯** also sets the parameter's Customizer **group** (`/* [Sizes] */`), shown as a
  heading. Offsets and Quality (`$fn`, `$fa`, `$fs`) have their own groups; Quality is the
  first, folded section of the panel (its values shown beside the title). A new project
  starts with `$fn = 120`, `$fa = 3`, `$fs = 0.5` (with `$fn` above 0, OpenSCAD ignores the
  other two).

### Parameter sets

OpenSCAD's Customizer keeps named sets of values in `name.json`, next to `name.scad`. The
GUI reads it with the project (choosing the `.json` itself opens its `.scad`).

- **Set** at the top of the Customizer panel selects one: its values are used in the
  viewport, the render and the export; the `.scad` keeps its own defaults.
- While a set is selected its values are highlighted, and changing one changes the set.
- **+ New…** makes a set from the values shown now; **Rename…** and **Delete** act on the
  selected one.
- Saving writes the sets back to `name.json` in OpenSCAD's format, so OpenSCAD sees the
  same sets. Renaming or deleting a parameter does the same in every set.

### Choices and conditions

To build different parts from one file, use a parameter with a Customizer list and put a
condition on the objects (Properties → **Show when**):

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

- An object with a condition gets an *if* tag; it is struck through while the condition is
  false, and is then left out of the viewport, the render and the export.
- **Show this branch** (right-click in the tree, *Show it* in Properties, or View menu):
  for an object that is not in the model, the GUI sets the parameters its conditions need
  — its own and those of the groups around it — in one undo step (in the selected
  parameter set, when there is one). It works for conditions like `part == "lid"`, `grid`,
  `!grid`, `n > 5`, joined with `&&` / `||`.
- Values can depend on the choice too: `h = part == "lid" ? 3 : 10`.

## Copies, loops and patterns

- **Duplicate** (Ctrl+D): a dialog asks where the copy goes — *move it by* X, Y, Z or
  *place it at* X, Y, Z (numbers, parameters, expressions). Copies are named `Plate (2)`, …
- **Copy and paste** (Ctrl+C / X / V): objects travel with their parameters, also between
  projects. A parameter with the same name and a different expression comes in renamed
  (`h_2`).
- **Linked copies** (Ctrl+Shift+D): copies that share one shape, an OpenSCAD `module`
  listed under *Shapes* at the bottom of the tree. Change the shape once and every copy
  follows; *Make independent* turns a copy back into ordinary objects.

### Loops and patterns

**∀ Loop** wraps the selected objects in a `for` loop. Its values are a range
`[from : step : to]` (at first `[-1 : 1 : 1]`: three copies around the origin), a mirrored pair `[-d, d]` or a list `[a, b, c]`. The loop's
translation and rotation may use the variable (X = `i * 20`), and so may the objects
inside. Every iteration is drawn; clicking a copy selects the template.

**∀ Loop ×2** and **Loop ×3** make nested loops in one step, with the variables `j, i` /
`k, j, i` or `y, x` / `z, y, x`, the outermost loop first (Preferences → *Nested loops* turns
the order round). The innermost loop is selected: its translation can use all the variables
(X = `x * 20`, Y = `y * 20`).

**⁙ Pattern…** builds the common cases with named parameters: *linear* (count, pitch,
axis), *grid*, *circular* (around an axis through the group's origin) and *mirrored pair*.

```scad
for (i = [0 : hole_count - 1])
    // Hole
    translate([-30 + i * hole_pitch, 0, 0])
        cylinder(h = 10, r = 2, center = true);
```

## Looking at the model

- **View:** orbit with the left mouse button, pan with the right one, zoom with the wheel.
  The **view cube** in the corner: click a face, edge or corner to look from there. Fit
  (F), perspective / orthographic, grid.
- **Real booleans:** differences and intersections are shown as OpenSCAD makes them
  (with the Manifold library), live. The subtracted objects stay as red ghosts that can
  still be clicked and snapped to. At the end of the view bar, the check box (G) shows or
  hides them and the slider sets how visible they are, down to nothing; their colour is in
  Preferences.
- **Isolate** (H): only the selection stays visible (H again or Esc: everything).
- **Section view** (View → Cut along X / Y / Z): hides everything beyond a plane; the slider
  moves it, ⇄ shows the other side. It changes the view only.
- **Overhangs** (View): faces steeper than 45° from the vertical (Preferences) are tinted
  orange (the colour is in Preferences), where a print needs supports. Faces resting on the
  bed are not.
- **Printer bed** (View): its outline, centred on the origin, turns red when the model does
  not fit (size in Preferences; default 340 × 320 × 340 mm).
- **Measure** (M): distances and angles between corners, edges, surfaces, holes and points:
  see [measuring](#measuring).
- **Snapshot:** **Ctrl+Shift+C** copies the view to the clipboard as an image; *View → Save
  the view as PNG…* saves it as a file.
- **Viewport colours:** violet for `#` (highlight), a dashed outline for `%` (background), a
  grey box for a library shape or code being drawn by OpenSCAD (it never cuts or adds).

### Measuring

**⟷ Measure** (M) measures the model as drawn, cuts included. What would be picked lights up
under the pointer; click two things and the measure appears on the model and in the list.

| Pick | What it is |
|---|---|
| Corner | A corner, also one made by a cut |
| Edge | A straight edge, or the rim of a round part (with its diameter) |
| Surface | A flat face, or a round wall |
| Centre | The centre of a rim, or the axis of a round wall |
| Point | The very point clicked |

- **When in doubt it asks**: a rim offers *Centre* or *Rim*, a round wall *Axis* or *Round
  surface*. The buttons **All / Corner / Edge / Surface / Centre / Point** limit the choice;
  **right-click** lists everything under the pointer.
- **Each measure** gives the shortest distance, its parts along X, Y and Z, the distances on
  the XY, XZ and YZ planes, and the angle between edges, axes or flat faces. Two holes
  picked by their axes give their true spacing, whatever their heights.
- **Click any value** in the list to keep it as a parameter.
- **The list** keeps the measures of the session, each with its number and colour; the marks
  on the model are faint except those of the one opened. Each can be hidden or deleted, and
  *Copy the list* copies them as text. Opening another project clears them.
- A measure whose parts have changed since is marked *before the change*; undoing the change
  takes the mark away.
- **Esc** goes back one step at a time: the question, the first click, the tool. The
  measures stay (*Clear all*, or Tools → *Clear the measures*, removes them).
- Distances to round surfaces are to the facets, as drawn and printed. Below about
  `$fn = 14` a hole counts as separate flat sides and has no centre.

## Names and comments

Everything below is written to the `.scad` as ordinary `//` comments.

| What | Where to edit it | Written as |
|---|---|---|
| An object's **name** | Double-click or F2 in the tree; Name in Properties | The comment line just above the object |
| An object's **note** | Note in Properties | Comment lines above the name line |
| A parameter's **description** | ⋯ next to the parameter | The comment above it (the Customizer's help) |
| Parameter **groups** | ⋯ next to the parameter | `/* [Group] */` headings |
| The **file comment** | File → File comment… | Comment lines at the top of the file (after the GUI's header) and at its end |

## Files

- **A project is two files** side by side: `name.scad` (plain OpenSCAD) and
  `name.scadgui.json` (the object tree). Open either of them. Parameter sets go to
  OpenSCAD's own `name.json`.
- **Automatic save.** Once saved, the files are written again after every change
  (Preferences → Automatic save), so OpenSCAD can follow along: in OpenSCAD enable
  *Design → Automatic Reload and Preview*.
- **Changed on disk** (desktop). When the window gets the focus again and the `.scad` or
  its parameter sets were changed outside the GUI (in OpenSCAD's editor or Customizer, for
  example), they are read again, keeping the view. With unsaved changes here, the GUI asks
  first (*Keep mine* / *Reload*).
- **Recent files** (desktop): File → Open recent; the last project opens again at start-up
  (can be turned off in the same submenu).
- **Export…** writes STL, 3MF, OFF or AMF through OpenSCAD. **Export selection** writes only
  the selected objects, each where it is in the model (e.g. one part of a multi-part
  project).
- **Send STL to Cura / Bambu Studio** (the ⇢ buttons, File and OpenSCAD menus; desktop):
  OpenSCAD makes the STL of the whole model in a temporary folder and the slicer opens it. A
  Cura started this way also takes the next one in the same window; Bambu Studio follows its
  own settings. Their programs are found in the usual places, or set in Preferences.
- **Edit manually** (SCAD source) lets you type in the source, coloured as you type; **Edit → Apply manual edits**
  reads it back into a tree.

## Opening OpenSCAD files written by hand

Any `.scad` file can be opened, also one written without the GUI or edited outside it
after it was saved.

| In the file | In the GUI |
|---|---|
| cube, sphere, cylinder, `translate` / `rotate`, union, difference, intersection, hull, minkowski, `mirror`, `scale`, text, extruded polygons, revolved profiles, tori, imported STL, `{ … }`, `color(…)` | Objects of the tree |
| `for` over a range, a ± pair or a list of numbers | Loops (several variables: nested loops) |
| `if (…) … else …` | Conditions on the objects |
| `*` / `#` / `%` | Hidden / highlight / background |
| Values at the top (`width = 40;`, `part = "lid";`, `flip = false;`) | Parameters, with their Customizer comments, descriptions and groups |
| `$fn`, `$fa`, `$fs` | The quality settings |
| Lists of 3 or more points of numbers or parameters (`outline = [[0, 0], [w, 0], …];`), with a `// @gui profile` comment for curves | Profiles; `polygon(outline)` in an extrusion is a prism / revolved profile using it |
| A module with no arguments made of known objects | A shape; its calls are linked copies |
| Other modules and functions of the file | Kept word for word as *Library → This file*; their calls are library shapes |
| Files it includes (relative or absolute path) | Read too (desktop), with the files they include: their modules become library shapes |
| Anything else (`offset()`, `projection()`, your module with children, …) | An **OpenSCAD code** object: kept as written, drawn by OpenSCAD, movable, editable |
| Other definitions (strings, lists, `echo`, an `include` in the middle) | Kept as written, before the objects |

**Comments.** The comment lines just above a statement, joined into one, or a comment at the
end of its line (`hull() { // Flange`), become the object's name. A text longer than 120
characters, or a line of code commented out, becomes its note. The comments at the top and
at the end of the file are kept as the file comment; separator lines (`/*******/`) are
left out.

**Saving** rewrites the `.scad` in the GUI's layout, comments kept, and adds its
`.scadgui.json`; the first time, the file as it was is kept as `name.scad.bak`. If a saved
project's `.scad` was edited outside the GUI, the edited file wins: the tree is read again
from it (GUI-only settings such as locked groups are kept by object name). A file with a
syntax error opens as manual source: fix it, then *Edit → Apply manual edits*.

**Not read as objects:** other vectors and indexing (`p = c ? [1, 2] : [3, 4]; p[0]`) and
assignments inside blocks. The objects that use them stay OpenSCAD code; one parameter per
value (`ht = grid ? 0 : 1.3;`) makes them objects.

## Libraries (include files)

*Library → Include files…* lists the `.scad` files you include in your designs, by full
path. They are kept in the preferences and included in every project, in that order:

```scad
include <C:/Portable/openscad/constants.scad> /* mm, cm, inch, M3, M4, eps, … */
include <C:/Portable/openscad/rounded.scad> /* rcube(), rcylinder(), fillet(), round_edge() */
```

Nothing about them is built into the program: everything is read from the files at
start-up (*Library → Read the files again* after editing them).

- **Values** (`mm = 1;`, `M3 = 3;`) can be used in any field, like parameters (`4 * mm`).
  The Library menu lists them; a click copies the name.
- **Modules** become shapes (*Add → Library shape*, or the Library menu). Their properties
  have one field per argument, with the default in grey (empty = default). The comment
  above a module is its help. A 2D module gets *2D shape: extrude*. OpenSCAD draws the real
  shape in the background; a call that makes nothing (`section(0, 0, 0)`) draws nothing,
  without an error, and nothing under a false condition is drawn at all.
- **Functions** are listed for reference.
- **`@gui` comments** in a library tell the GUI how to present its modules: menu name and
  icon, the arguments of a new object, how each argument is edited, and which primitive a
  module behaves like. Full syntax: **[docs/GUI-COMMENTS.md](docs/GUI-COMMENTS.md)**.

  ```scad
  //  @gui label  Rounded cube
  //  @gui like   cube
  //  @gui new    size = [20, 20, 10], rounding = 1, center = true
  //  @gui arg    rounding  number  Radius of the rounded edges (0 = sharp)
  //  @gui arg    except    set:top|bottom|front|back|left|right|x|y|z  Edges to leave sharp
  module rcube(size=1, rounding=1, edges="all", except=[], center=false) { … }
  ```

- **Save selection as library shape…** (Library menu) turns the selected object into a
  module of one of your include files, with the `@gui` lines written for you; the
  parameters it uses can become its arguments. The file is first saved as
  `name.scad.bak`.
- Names starting with `_` are private and not listed.
- In the browser, files cannot be read by path: load their contents once with *Load
  contents…* (kept in that browser).

## Keyboard and mouse

Also in Help → Keyboard shortcuts and in the 📖 GUI cheatsheet.

| Keys | Action |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New, open, save (Ctrl+Shift+S: save as) |
| Ctrl+Z / Ctrl+Y | Undo, redo |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut, paste objects (with their parameters) |
| Ctrl+D / Ctrl+Shift+D | Duplicate, linked copy |
| Ctrl+G, Del | Group, delete |
| F2 | Rename the selected object |
| Ctrl+K | Command palette |
| Ctrl+F | Filter the object tree |
| T / R | Move / rotate gizmo (again: hide it) |
| S / A | Face snap / axis snap |
| L / B | Lay flat on a face / drop to bed |
| M | Measure: corners, edges, surfaces, holes (right-click: everything under the pointer) |
| U | STL rebuild: open / close |
| G | Show / hide the transparent solids |
| H | Isolate the selection (again or Esc: show all) |
| F | Fit all |
| F5 / F6 | Render with OpenSCAD / open in OpenSCAD |
| Ctrl+Shift+C | Copy the view as an image |
| Arrows, Page Up / Down | Move the selection (Shift: ×10) |
| Esc | Stop a tool (Measure: one step back), end isolate, deselect, close a menu |

| Mouse | Action |
|---|---|
| Left drag / right drag / wheel | Orbit / pan / zoom |
| Click / Ctrl+click | Select / add to the selection |
| Double-click | Viewport: go into a group; tree: rename |
| Shift+drag | Box selection |
| Right-click in the tree | Show this branch, rename, isolate |
| Shift + arrow button | Moves and sizes ×10, rotations 90° |

The Profile tab has its own keys and mouse: see [the Profile tab](#the-profile-tab).

## Preferences

File → Preferences, each setting with what it does beside it:

| Part | Settings |
|---|---|
| Programs | Where OpenSCAD, Cura and Bambu Studio are (empty: found automatically; the one found is shown), the address of the OpenSCAD cheatsheet (**Default** restores it) |
| Files | Automatic save and check, binary STL, dividers between the parameters in the `.scad` |
| Editing | Translation and rotation steps (arrow buttons and gizmo snap), face snap tolerance, parametric snapping, order of nested loops |
| View | Text size, grid spacing, real booleans, colour of the transparent solids, overhangs (angle and colour), folded parameters (all the names, or one line) |
| Printer | The bed: shown or not, rectangular or round (delta printers), its size |
| STL rebuild | When to compare with the STL: after a pause (and how long) or only when asked |

The transparent solids' slider and check box and the View menu's choices are remembered too.

## OpenSCAD

Any OpenSCAD from 2021.01 on works; the 2026 development snapshots are recommended
(much faster rendering). On Windows point Preferences to `openscad.exe`; the
`openscad.com` next to it is used for command-line runs.

## Desktop application

Download `openscad-gui.exe` from the
[Releases](https://github.com/droogia/openscad-gui/releases) page: every new version is
built and published there automatically.

- It is a single portable program, no installation: put it in the OpenSCAD folder, next to
  `openscad.exe`. It then finds OpenSCAD by itself.
- It keeps its preferences next to itself, in `openscad-gui-preferences.json` (if that
  folder cannot be written: `%APPDATA%\com.droogia.openscad-gui`; Preferences shows where).
- It needs the Microsoft Edge WebView2 Runtime, which Windows 10 and 11 already have. If it
  is missing, the program says so and explains how to install it (the *Evergreen
  Bootstrapper* from https://developer.microsoft.com/microsoft-edge/webview2/).
- WebView2 keeps a browser cache in `%LOCALAPPDATA%\com.droogia.openscad-gui` (no settings).

The Live page shows a banner with the download of the desktop application and of OpenSCAD
(until dismissed for that version; Help → Desktop version… shows it again).

### Building it yourself

Requires the Rust toolchain (https://rustup.rs) and the Tauri CLI:

```
cargo install tauri-cli --version "^2" --locked
cd src-tauri
cargo tauri build
```

The result is `src-tauri/target/release/openscad-gui.exe`. No Node.js or npm is needed to
build. Builds started by hand are in the Actions tab (*Build* run → artifact
`openscad-gui-windows`).

## Tests

Requires Node 22.2 or newer; no packages to install.

```
npm test
```

The tests cover expressions, parameters, offsets, code generation, project files, the
acceptance test of the specification, reading hand-written files (and the generated code
back, which must come out identical), booleans as OpenSCAD makes them, parameter sets,
conditions and *Show this branch*, parameter groups, measuring, rebuilding an STL, *Make
parametric*, profiles and their curves, shells, and the picture
tools (resolution of PNG / JPEG files, outlines, mirror axis, perspective). When `openscad` is on the PATH (or in the `OPENSCAD`
environment variable) they also compare OpenSCAD's geometry with the viewport's.

## Repository layout

| Path | Content |
|---|---|
| `web/openscad-gui.html` | The application page (desktop window and GitHub Pages) |
| `web/cheatsheet.html` | The cheatsheet (its own window in the desktop application) |
| `web/js/core/` | Model, expressions, code generator, file reader — no UI, unit tested |
| `web/js/ui/` | Panels, viewport, commands |
| `web/vendor/three/` | three.js r187 (MIT) |
| `web/vendor/manifold/` | Manifold 3.5 geometry library, WASM (Apache-2.0) |
| `src-tauri/` | Desktop shell (Rust): OpenSCAD process, files, preferences |
| `tests/` | `node --test` tests |
| `tools/` | Development checks: corpus comparison with OpenSCAD, round trips, desktop self-tests, browser harness ([tools/README.md](tools/README.md)) |
| `docs/GUI-COMMENTS.md` | Specification of the `@gui` comments for libraries |
| `docs/HANDOVER.md` | The prompt that starts a new development session |

## License

MIT, see [LICENSE](LICENSE).
