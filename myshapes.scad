// myshapes.scad — library shapes made with OpenSCAD GUI
// (the "@gui" comment lines tell OpenSCAD GUI how to present each module)

// ---------------------------------------------------------------------
//  quadruple_holes_squaroid()  —  made with OpenSCAD GUI from “Group 2”
// ---------------------------------------------------------------------
//  Test object, a squaroid with 4 holes
//  size (default 15)
//  @gui label  QHS
//  @gui icon   ❏
//  @gui new    size = 15
//  @gui arg    size  number
module quadruple_holes_squaroid(size = 15) {
    // Group 1
    translate([30, 0, 5])
        difference() {
            // Cube 1
            cube([size, size, 10], center = true);

            // Cylinder 1
            cylinder(h = 14, d = 6, center = true);
        }

    // Group 1 (4)
    translate([30, size, 5])
        difference() {
            // Cube 1
            cube([size, size, 10], center = true);

            // Cylinder 1
            cylinder(h = 14, d = 6, center = true);
        }

    // Group 1 (2)
    translate([30 + size, 0, 5])
        difference() {
            // Cube 1
            cube([size, size, 10], center = true);

            // Cylinder 1
            cylinder(h = 14, d = 6, center = true);
        }

    // Group 1 (3)
    translate([30 + size, size, 5])
        difference() {
            // Cube 1
            cube([size, size, 10], center = true);

            // Cylinder 1
            cylinder(h = 14, d = 6, center = true);
        }
}
