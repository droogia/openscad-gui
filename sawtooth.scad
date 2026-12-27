/****************************************************/ 
/* [SawTooth Global parameters] */
// Center around origin
// @gui hide
centerAxis = true; // ["true", "false"]
// Render Test
// @gui hide
renderTest = false; //  ["true", "false"]
/****************************************************/ 

// --- 1. The 2D Sawtooth Module (F6 Optimized) ---
// A row of `count` right-triangle teeth along X, each `period` long and
// `amplitude` high; centered on the origin when centerAxis is true.
// @gui label  Sawtooth (2D)
// @gui icon   ⩘
// @gui 2d
// @gui new    period = 10, amplitude = 5, count = 5
// @gui arg    period     number  Length of one tooth (along X)
// @gui arg    amplitude  number  Height of the teeth (along Y)
// @gui arg    count      number  Number of teeth
module sawtooth2d(period, amplitude, count) {
    // A tiny overlap (0.001mm) to ensure the mesh is "closed" for CGAL
    delta = 0.01;

    translate([centerAxis ? -period*count/2 : 0, centerAxis ? -amplitude/2 : 0, 0])
    for (i = [0 : count - 1]) {
        // We stretch the width by 'delta' so the teeth physically intersect
        translate([i * period, 0])
        polygon([
            [0, 0],
            [period + delta, amplitude],
            [period + delta, 0]
        ]);
    }
}

// --- 2. The 3D Sawtooth Module ---
// sawtooth2d() extruded by `thickness` along Z.
// @gui label  Sawtooth
// @gui icon   ⩘
// @gui new    period = 10, amplitude = 5, count = 5, thickness = 10
// @gui arg    period     number  Length of one tooth (along X)
// @gui arg    amplitude  number  Height of the teeth (along Y)
// @gui arg    count      number  Number of teeth
// @gui arg    thickness  number  Thickness (along Z)
module sawtooth3d(period, amplitude, count, thickness) {
    // Using union() here explicitly helps the renderer
    // treat the overlapping triangles as one solid hull
    union() {
        translate([0, 0, centerAxis ? -thickness/2 : 0])
            linear_extrude(height = thickness) {
                sawtooth2d(period, amplitude, count);
        }
    }
}
// --- Render Test ---
// This only runs if this file is the "top level" file being rendered

if (renderTest /*$parent_modules == 0*/) {
    sawtooth3d(period = 10, amplitude = 5, count = 5, thickness = 10);
}