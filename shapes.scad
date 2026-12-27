/****************************************************/ 
/* [Shapes Global parameters] */
// Center around origin
// @gui hide
centerAxis = true; // ["true", "false"]
// Render Test
// @gui hide
renderTest = false; //  ["true", "false"]
/****************************************************/ 
/* [Test parameters ] */
// (named test_* so that they do not replace X, Y, Z of constants.scad when both are included)
// @gui hide
test_X = 50; // [1 : 1 : 100]
// @gui hide
test_Y = 50; // [1 : 1 : 100]
// @gui hide
test_Z = 10; // [2 : 2 :  50]
// @gui hide
test_R = 10; // [1 : 1 :  25]
/****************************************************/ 

// cubeoid(): a box with rounded vertical edges (hull of four cylinders).
// sides = [x, y, z], radius = radius of the vertical edges (limited to half the
// shorter side). Always centered in X and Y; center_ centers it in Z too.
// @gui label  Rounded box (vertical edges)
// @gui icon   ▢
// @gui like   cube size=sides center=center_
// @gui new    sides = [40, 30, 10], radius = 5, center_ = true
// @gui arg    sides    xyz     Size along X, Y, Z
// @gui arg    radius   number  Radius of the vertical edges
// @gui arg    center_  bool    Center in Z too (always centered in X and Y)
module cubeoid(sides=[100, 100, 50], radius=10, center_ = centerAxis) {
    sX = sides[0];
    sY = sides[1];
    sZ = sides[2];

    // Check radius consistency
    minSide = min(sX, sY);
      rad = radius > minSide/2 ? minSide/2 :
            radius <=    0     ? 0.01      : radius;
    
    echo(rad); echo(radius); echo(minSide); 
    hull(){
        {
        for(ofsX = [-sX/2+rad, +sX/2-rad])
            for(ofsY = [-sY/2+rad, +sY/2-rad])
                translate([ofsX, ofsY, 0])
                    cylinder(h = sZ, r = rad, center = center_);
                    }
    }

}

// --- Render Test ---
// This only runs if this file is the "top level" file being rendered

if (renderTest /*$parent_modules == 0*/) {
    cubeoid([test_X, test_Y, test_Z], radius = test_R, center_ = centerAxis);
}