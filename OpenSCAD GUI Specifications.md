# Project Specification: Visual OpenSCAD Construction GUI

**Project type:** Desktop application  
**Target CAD engine:** OpenSCAD, latest stable 2026 release  
**Primary purpose:** Visual construction and positioning of parametric CSG models for 3D printing.

# 1. Project vision

Develop a lightweight graphical front-end for OpenSCAD, designed to accelerate the construction of simple-to-medium-complexity functional and technical objects.

The application should make it possible to create, position, rotate, align and combine geometric primitives through an interactive 3D interface.

The resulting design must remain a genuine, readable and editable OpenSCAD `.scad` file.

The application is essentially a visual construction tool and source-code generator for OpenSCAD.

It is NOT intended to replace OpenSCAD or become a general-purpose 3D modelling application.

A fundamental design principle is:

**The generated OpenSCAD source code must remain simple, conventional, parametric and understandable by humans.**

# 2. OpenSCAD integration

OpenSCAD must be addressed as an external process.

Do not attempt to embed the OpenSCAD application or its rendering viewport inside the GUI.

The application should:

1. Generate and maintain a `.scad` file.
2. Launch OpenSCAD as an external process.
3. Pass the appropriate file and command-line arguments.
4. Trigger preview or full rendering when requested.
5. Refresh the OpenSCAD view following modifications.
6. Display OpenSCAD errors and warnings.
7. Support STL and other formats through OpenSCAD's export capabilities.

The GUI should provide a convenient way to switch between the visual editor and the OpenSCAD application.

Investigate the available OpenSCAD command-line options and process-control mechanisms before implementation.

The OpenSCAD executable path should be configurable.

# 3. Internal architecture

Use an internal object representation (scene graph or AST) as the authoritative representation of the GUI-created model.

The architecture should separate:

- GUI and user interaction.
- Primitive and object management.
- Parametric variable management.
- Geometric transformations.
- Boolean operations.
- Snapping and alignment.
- OpenSCAD source generation.
- External OpenSCAD process management.

The internal representation must retain the distinction between:
- Primitive geometry.
- Primitive parameters.
- Named parameter references.
- Object transformations.
- Boolean operations.
- Object hierarchy.

The `.scad` source should be generated deterministically from this representation.

Do not use the generated SCAD text as the primary internal representation.

# 4. Parametric primitives and variables

This is a core requirement.

Primitive dimensions must be parametric from the beginning, not merely numerical values that are later converted into variables.

## 4.1 Named parameters

Every dimensional parameter should support two modes:

1. Direct numerical value.
2. Reference to a named, reusable variable.

For example:

```scad
wall_thickness = 3;
base_width = 60;
base_depth = 40;
base_height = 8;
```

A cube could then be defined as:

```scad
cube([base_width, base_depth, base_height]);
```

Another primitive could reuse the same `wall_thickness` variable.

## 4.2 Variable management

Provide a dedicated parameter panel or manager.

It should allow:

- Creating named variables.
- Editing their values.
- Assigning variables to primitive dimensions.
- Reusing variables across different primitives.
- Renaming variables.
- Identifying unused variables.
- Identifying which objects depend on a given variable.
- Preventing accidental duplicate variable names.

Variables should support at least numeric values initially.

Support simple arithmetic expressions where practical, for example:

```scad
inner_width = outer_width - 2 * wall_thickness;
```

The GUI must preserve these expressions rather than evaluating everything into fixed numerical values.

## 4.3 Supported primitives

Initial implementation:

**cube()**
- X dimension.
- Y dimension.
- Z dimension.
- Centered / non-centered positioning.

**cylinder()**
- Height.
- Radius or diameter.
- Optional independent top and bottom radii.
- `$fn` facet count.
- Centered / non-centered positioning.

**sphere()**
- Radius.
- `$fn` facet count.

Additional primitives can be introduced later.

# 5. Object transformations

This section establishes a strict transformation convention.

## 5.1 Mandatory transformation order

**Every object must be rotated first and translated afterwards.**

The generated SCAD structure must follow:

```scad
translate([tx, ty, tz])
    rotate([rx, ry, rz])
        cube([width, depth, height]);
```

Never generate the inverse nesting:

```scad
rotate([rx, ry, rz])
    translate([tx, ty, tz])
        cube([width, depth, height]);
```

The first convention ensures that an object is rotated around its own local origin and subsequently positioned in global space.

The second convention changes the effective translation when the object is rotated, producing undesirable behaviour during ordinary mechanical construction.

This is a strict requirement throughout the application, including objects inside Boolean operations and nested groups.

## 5.2 GUI manipulation

Each object must expose:

- Translation X, Y, Z.
- Rotation X, Y, Z.
- Numerical input for all six values.
- Interactive translation gizmo.
- Interactive rotation gizmo.
- Configurable translation increments.
- Configurable angular increments.

Rotations should be expressed in degrees.

The GUI should clearly distinguish local object coordinates from global/world coordinates.

## 5.3 Transform normalization

Avoid accumulating unnecessary transformation statements.

Consolidate the object's rotation into one rotation representation and its translation into one translation representation.

The resulting source should contain one logical rotation and one logical translation per primitive or transformed group, wherever mathematically possible.

# 6. Object manipulation

The 3D interface should support:

1. Primitive creation.
2. Object selection.
3. Duplicate.
4. Delete.
5. Rename.
6. Hide/show.
7. Numerical parameter editing.
8. Translation.
9. Rotation.
10. Multi-object selection.
11. Grouping and ungrouping.

Selection in the viewport must synchronize with the object hierarchy.

Selected objects should be visually highlighted.

# 7. Geometric alignment and snapping

Implement practical geometric alignment tools.

## 7.1 Basic alignment

Allow alignment of objects using:

- Minimum coordinate.
- Maximum coordinate.
- Center coordinate.

Along X, Y and Z.

## 7.2 Face snapping

Allow one object to be snapped against another using approximately parallel faces.

The snapping mechanism should:

1. Identify candidate planar faces.
2. Calculate face normals.
3. Identify parallel or approximately parallel surfaces.
4. Calculate the translation necessary to make the faces coincident.
5. Allow alignment along the remaining axes.
6. Respect the existing object orientation.

Snapping should work independently of the object's position in the global coordinate system.

## 7.3 Grid snapping

Provide configurable grid increments for translations and rotations.

Geometric face snapping and grid snapping should be independently configurable.

# 8. Boolean operations

Support the main OpenSCAD CSG operations:

- `union()`
- `difference()`
- `intersection()`

Boolean operations should be represented explicitly in the object hierarchy.

The user should be able to select multiple objects and apply an operation through the GUI.

The hierarchy must preserve the identity and editability of individual primitives.

For `difference()`, distinguish clearly between the base object and subtractive objects.

Example:

```scad
difference() {
    cube([base_width, base_depth, base_height]);

    translate([0, 0, -1])
        cylinder(h = base_height + 2, d = hole_diameter);
}
```

The GUI should allow subsequent editing of both the base and subtractive primitives.

# 9. User interface layout

Use three principal areas.

## 9.1 3D construction viewport

The viewport should provide:

- Interactive orbit.
- Pan and zoom.
- Perspective and orthographic projection.
- Standard orthographic views.
- Isometric view.
- Coordinate axes.
- Optional grid.
- Object selection and highlighting.
- Translation and rotation gizmos.
- Visual snapping feedback.

The viewport may use an independent lightweight 3D visualization engine.

It does not need to reproduce OpenSCAD's rendering internally, provided its geometry and transformations remain consistent with the generated SCAD model.

## 9.2 Object hierarchy and properties

A tree displaying the current model structure.

It should expose:
- Individual primitives.
- Groups.
- Boolean operations.
- Object names.
- Relevant parameters.
- Transformations.

Selecting an object should expose its properties in an adjacent panel.

## 9.3 Parameter manager

A dedicated area for managing reusable variables.

Display:
- Variable name.
- Current value or expression.
- Data type.
- Objects using the variable.

Allow direct editing and reassignment.

## 9.4 SCAD source editor

Display the generated OpenSCAD source.

Requirements:
- Syntax highlighting.
- Automatic updates.
- Readable indentation.
- Meaningful names.
- Logical object grouping.
- Minimal nesting.
- No unnecessary transformation statements.

The user must be able to save the generated code as a native `.scad` file.

Direct editing of generated source is desirable, but full bidirectional synchronization is not mandatory for the initial version.

The application should clearly distinguish between GUI-managed source and manually edited source.

# 10. OpenSCAD source generation

The source generator is one of the most important components.

Generated code must:

1. Use conventional OpenSCAD syntax.
2. Preserve named parameters and expressions.
3. Avoid unnecessary hardcoded numerical values.
4. Use meaningful identifiers.
5. Preserve object hierarchy.
6. Use consistent indentation.
7. Follow the mandatory rotate-before-translate convention.
8. Avoid redundant transformations.
9. Remain deterministic.
10. Be easy to edit manually.

Example of expected code style:

```scad
// Parameters
base_width = 60;
base_depth = 40;
base_height = 8;
wall_thickness = 3;
hole_diameter = 5;

// Base
translate([0, 0, 0])
    rotate([0, 0, 0])
        difference() {
            cube([base_width, base_depth, base_height]);

            translate([0, 0, -1])
                cylinder(
                    h = base_height + 2,
                    d = hole_diameter
                );
        }
```

The actual implementation should avoid unnecessary zero-valued transformations where possible, provided the transformation-order convention is maintained.

# 11. Undo, redo and editing reliability

Provide a basic undo/redo mechanism.

GUI operations should be transactional.

For example:
- Changing a dimension is one operation.
- Moving an object is one operation.
- Applying a Boolean operation is one operation.

Avoid generating dozens of undo steps during a single continuous gizmo drag. Treat a drag as one logical operation.

# 12. File management

Support:

- New project.
- Open `.scad`.
- Save `.scad`.
- Save As.
- Automatic preview refresh.
- STL export through OpenSCAD.
- Configurable OpenSCAD executable location.
- Persistent GUI preferences.

Initially, importing arbitrary existing SCAD code into the editable object hierarchy is not required.

Existing SCAD files may be opened in OpenSCAD independently.

# 13. Development roadmap

## Phase 1 — Functional foundation

Implement:

1. Application framework and main window.
2. Internal object representation.
3. Cube and cylinder primitives.
4. Parametric dimensions and reusable variables.
5. Numerical translation and rotation.
6. Strict rotate-before-translate code generation.
7. Basic object hierarchy.
8. `union()` and `difference()`.
9. SCAD source editor.
10. External OpenSCAD process integration.
11. Save and export functionality.

The result must already be usable for simple mechanical designs.

## Phase 2 — Interactive construction

Implement:

1. Viewport object selection.
2. Translation gizmos.
3. Rotation gizmos.
4. Duplicate and delete.
5. Basic alignment.
6. Grid snapping.
7. Face-to-face snapping.
8. `intersection()`.
9. Undo and redo.

## Phase 3 — Improved parametric workflow

Implement:

1. Advanced variable management.
2. Arithmetic expressions.
3. Dependency visualization.
4. Improved object grouping.
5. Better source-code organization.
6. Direct source editing and synchronization where feasible.
7. Additional primitives.

# 14. Technology selection

Before implementation, investigate suitable technologies.

The preferred solution should offer:

- Cross-platform desktop support.
- Reliable interactive 3D visualization.
- Good numerical input controls.
- Easy integration with external processes.
- Efficient rendering of simple CSG preview geometry.
- Straightforward application packaging.

Evaluate suitable GUI frameworks and 3D libraries before committing to an implementation.

Do not introduce a separate full-featured CAD geometry engine unless there is a compelling technical reason.

# 15. Non-goals

The initial project does not aim to provide:

- Freeform modelling.
- Mesh sculpting.
- STL mesh editing.
- Full mechanical CAD functionality.
- Constraint-based sketching.
- Assembly simulation.
- Finite element analysis.
- A replacement for OpenSCAD.

Keep the application focused on parametric primitives, transformations and CSG operations.

# 16. Implementation instructions

Before writing code:

1. Analyze the requirements.
2. Propose the software architecture.
3. Evaluate the GUI and visualization technologies.
4. Explain the external OpenSCAD integration strategy.
5. Define the internal object representation.
6. Explain how parametric variables and expressions will be managed.
7. Explain how transformations will be normalized.
8. Identify technical risks.
9. Present a phased implementation plan.

Do not start by implementing every feature.

Build a small, working foundation first and expand incrementally.

Prioritize correctness, simplicity, maintainability and a useful workflow over feature count.

# 17. Three implementation details to enforce
1. Rotation semantics: store the object's rotation and translation separately. The scene graph should use a local object coordinate system, with rotation applied locally and translation in world coordinates. This prevents the GUI's behaviour from becoming dependent on SCAD nesting accidents.
2. Parametric expressions: do not store dimensions as floating-point numbers only. Use a small expression representation supporting literals, variable references and arithmetic. Otherwise, reusable parameters will become difficult to implement correctly later.
3. OpenSCAD preview: since OpenSCAD is external, the GUI's own viewport should be considered an interaction preview, while OpenSCAD remains the authoritative geometry and rendering engine. This avoids making every mouse movement dependent on a full OpenSCAD render.

One particularly important acceptance test: create two cubes using the same wall_thickness variable, rotate one by 45°, translate it, and verify that the generated SCAD has the correct transformation order and that changing wall_thickness updates both objects. If that works, the architectural foundation is sound.


**Final guiding principle: The application should make constructing OpenSCAD models visually faster without making the resulting OpenSCAD code any less understandable or maintainable.**
