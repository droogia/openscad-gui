# `@gui` comments — specification

Version 1 (OpenSCAD GUI v001.4 and later).

OpenSCAD GUI reads the library files configured in *Library → Include files…* and
offers their modules as shapes. Nothing about any library is built into the program:
what it shows comes from the files themselves. By default a module is offered with
one text field per argument. **`@gui` comments** let the author of a library say more:
the name in the menus, the arguments of a new object, how each argument is edited, and
which OpenSCAD primitive the module behaves like.

They are ordinary comments for OpenSCAD: a library with `@gui` comments works exactly
as before in OpenSCAD and in any other program.

## 1. Where they go

`@gui` lines belong to the **definition right below them**: they are part of the comment
block directly above a `module` (or above a value, a `function`), as its help text is.

```scad
// rcube(): a cube with rounded edges.
//   size, center : same as cube()
// @gui label  Rounded cube
// @gui like   cube
// @gui new    size = [20, 20, 10], center = true
module rcube(size = 1, rounding = 1, edges = "all", except = [], center = false) {
    ...
}
```

a) The block is the comment lines immediately above the definition. A blank line ends
   it: a comment separated from the definition by an empty line is not part of it.
b) Both `//` lines and `/* … */` blocks work. Leading `*` decorations are ignored.
c) A line is a directive when, after the comment marker and spaces, it starts with
   `@gui`: `// @gui …`, `//@gui …` and `//  @gui …` are the same.
d) `@gui` lines are not shown in the module's help; the other lines of the block are.
e) One directive per line. Words are separated by spaces; the number of spaces does
   not matter, so the lines can be aligned.
f) Names starting with `_` are private: they are never offered, whatever the comments say.

## 2. Directives for modules

| Directive | Meaning |
|---|---|
| `@gui label TEXT` | Name in the menus, and of new objects. Default: the module name. |
| `@gui icon C` | Icon in the menus: one character (a symbol or an emoji). Default: `❏`. |
| `@gui new ARGUMENTS` | Arguments of a new object, written as in a call: `size = [20, 20, 10], rounding = 1, center = true`. Arguments not listed are left out of the call (the module's defaults apply). Several `new` lines add up. |
| `@gui like SHAPE [MAP…]` | The module behaves like an OpenSCAD primitive: `cube`, `cylinder` or `sphere`. See §4. |
| `@gui arg NAME TYPE [HELP]` | How the argument `NAME` is edited, and a one-line help shown under it. See §3. |
| `@gui 2d` | The module makes a 2D shape: new objects are extruded (`linear_extrude`), which can be turned off in their properties. |
| `@gui hide` | Not offered in the menus (helpers, test modules, …). The module still works in code written by hand. |

## 3. Argument types (`@gui arg`)

`@gui arg NAME TYPE HELP` — `NAME` is the argument's name in the module definition;
`HELP` is everything after the type (optional).

| Type | Editor | Written as |
|---|---|---|
| `number` | One value field with − + arrows, **P** (make it a parameter) and the offset rules. Numbers, parameter names and expressions are accepted. | `h = base_h + 2` |
| `xyz` | One field per component, labelled X, Y, Z, each with arrows and **P**. A single value can be expanded to `[x, y, z]` with a button. | `size = [20, w, 5]` |
| `vector` | Like `xyz`, for vectors of any length (labelled 1, 2, …). | `q = [1, -1]` |
| `bool` | A check box. Unticked writes `false`, ticked `true`; matching the module's default leaves the argument out. | `center = true` |
| `text` | A text field; the value is quoted for you. | `label = "M3"` |
| `choice:A\|B\|C` | A drop-down list of the options (plus *default*). Numbers and `true`/`false` are written as they are, anything else as a string. | `axis = "y"` · `x = 1` |
| `set:A\|B\|C` | One check box per option, plus a text field for other values. One option ticked writes `"A"`, several write `["A", "B"]`, none leaves the argument out. | `except = ["bottom", "z"]` |
| `raw` | A text field for any OpenSCAD value. This is the default for arguments without `@gui arg`. | `rounding = [-2, 1]` |
| `hide` | Not shown (unless a value was already given). | — |

Options of `choice` and `set` are separated by `|`, with no spaces: `choice:x|y|z`.

Whatever the type, a value that is a number, an expression or a vector of them can be
used with parameters: renaming a parameter renames it in the argument, the Parameters
panel counts it as a use, and the Dependencies tab shows the link.

## 4. Behaving like a primitive (`@gui like`)

`@gui like cube`, `@gui like cylinder` or `@gui like sphere` says that the module makes
a solid with the same size and placement as that primitive would with the same
arguments (a rounded cube, a chamfered cylinder, …). Then:

a) The viewport shows the primitive at once, while OpenSCAD draws the real shape in the
   background (and always in the browser, where OpenSCAD is not available).
b) The menu line shows its sizes (`20 × 20 × 10`).
c) **Align** and **Face snap** write expressions, as for the primitive: a rounded cube
   resting on a plate gets `Z = plate_h / 2 + h / 2`. Each result is checked against the
   real shape drawn by OpenSCAD; when they do not match, plain numbers are used.
d) **Axis snap** uses the module's own Z axis when it behaves like a cylinder.

The arguments are found by name:

| Shape | Arguments used |
|---|---|
| `cube` | `size` (a number or `[x, y, z]`), `center` |
| `cylinder` | `h`, `r` or `d`, `r1`/`r2` or `d1`/`d2`, `center` |
| `sphere` | `r` or `d` |

When the module uses other names, map them after the shape, as `primitive=module`
pairs: `@gui like cube size=sides center=center_`.

Missing arguments take the module's defaults. Values that are not plain numbers (a
string, a value computed from a library setting) cannot be followed: the object is
then treated as an ordinary library shape.

## 5. Directives for values and functions

| Directive | Meaning |
|---|---|
| `@gui hide` | The value (or function) is not listed in the Library menu. A hidden value can still be used in expressions. |

Values are top-level assignments such as `M3 = 3 * mm;`. Numeric values can be used in
any field of the program, like parameters, and are listed in the Library menu with the
help text above them. A Customizer range comment (`// [10:1:50]`) is not taken as help.

## 6. Modules written by OpenSCAD GUI

*Library → Save selection as library shape…* writes a module in this format: a header
block, `@gui label`, `@gui icon`, `@gui new` with the current values and one
`@gui arg NAME number` line per argument. It can be edited by hand like any other.

## 7. Errors

Unknown directives, unknown argument types and unknown `like` shapes are reported in
*Messages* when the files are read (at start-up and with *Library → Read the files
again*). The rest of the file is still used.

## 8. Example

From `rounded.scad`:

```scad
// ---------------------------------------------------------------------
//  rcube()
// ---------------------------------------------------------------------
//  size, center : same as cube()
//  rounding     : radius applied to every selected edge (0 = plain cube)
//  ...
//  @gui label  Rounded cube
//  @gui icon   ▢
//  @gui like   cube
//  @gui new    size = [20, 20, 10], rounding = 1, center = true
//  @gui arg    size      xyz     Size along X, Y, Z (as cube())
//  @gui arg    rounding  number  Radius of the rounded edges (0 = sharp)
//  @gui arg    edges     set:all|none|top|bottom|front|back|left|right|x|y|z  Edges to round
//  @gui arg    except    set:top|bottom|front|back|left|right|x|y|z  Edges to leave sharp
//  @gui arg    center    bool
module rcube(size=1, rounding=1, edges="all", except=[], center=false) { ... }
```

A 2D profile, extruded when it is added:

```scad
// @gui label  Round tube profile (2D)
// @gui icon   ◯
// @gui 2d
// @gui new    diameter = 20, wall = 2
// @gui arg    diameter  number  Outside diameter
// @gui arg    wall      number  Wall thickness
module profile_tube(diameter, wall) { ... }
```
