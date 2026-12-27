// =====================================================================
//  rounded.scad  v1.1
//  Drop-in rounded versions of cube() and cylinder(), with rounding
//  applied only to the edges you select.
//
//  Usage:   use <rounded.scad>
//
//  Modules
//    rcube(size, rounding, edges="all", except=[], center=false)
//    rcylinder(h, r|d|r1,r2|d1,d2, rounding, edges="all", center=false)
//    fillet(l, r, axis="z", q=[1,1], center=false)      // add to inside corners
//    round_edge(l, r, axis="z", q=[1,1], center=false)  // subtract from outside edges
//
//  Needs OpenSCAD 2021.01 or newer.
//  The "@gui" comment lines tell OpenSCAD GUI how to present each module;
//  OpenSCAD ignores them.
// =====================================================================


// ---------------------------------------------------------------------
//  rcube()
// ---------------------------------------------------------------------
//  size, center : same as cube()
//  rounding     : radius applied to every selected edge (0 = plain cube)
//  edges        : which edges to round. A string or a list of strings:
//                   "all"  "none"
//                   face name -> its 4 edges:
//                       "top" "bottom" "front" "back" "left" "right"
//                   two faces -> the single edge between them:
//                       "top-front", "front-left", "bottom-right", ...
//                   axis -> the 4 edges parallel to it:
//                       "x" "y" "z"   ("vertical" = "z")
//  except       : same syntax; these edges are removed from the selection
//
//  Faces:  front = -Y, back = +Y, left = -X, right = +X,
//          bottom = -Z, top = +Z
//
//  Where three rounded edges meet, the corner becomes a sphere.
//
//  Examples
//    rcube([40,20,5], 2);                            // all 12 edges
//    rcube([40,20,5], 2, edges="z");                 // vertical edges only
//    rcube([40,20,5], 1, except="bottom");           // sits flat on the bed
//    rcube([40,20,5], 3, edges=["z","top-front"]);
// ---------------------------------------------------------------------
//  @gui label  Rounded cube
//  @gui icon   ▢
//  @gui like   cube
//  @gui new    size = [20, 20, 10], rounding = 1, center = true
//  @gui arg    size      xyz     Size along X, Y, Z (as cube())
//  @gui arg    rounding  number  Radius of the rounded edges (0 = sharp)
//  @gui arg    edges     set:all|none|top|bottom|front|back|left|right|x|y|z  Edges to round; for a single edge, type its two faces below, e.g. "top-front"
//  @gui arg    except    set:top|bottom|front|back|left|right|x|y|z  Edges to leave sharp (e.g. bottom: flat on the bed)
//  @gui arg    center    bool
module rcube(size=1, rounding=1, edges="all", except=[], center=false) {
    s = is_list(size) ? size : [size, size, size];
    assert(rounding >= 0, "rcube: rounding must be >= 0");
    translate(center ? [0,0,0] : s/2)
        _rcube_body(s, rounding, edges, except, $fn=_rnd_fn(rounding));
}


// ---------------------------------------------------------------------
//  rcylinder()
// ---------------------------------------------------------------------
//  h, r, d, r1, r2, d1, d2, center : same as cylinder()  (cones work too)
//  rounding : radius for the selected circular edges.
//             Negative value = outward flare instead of rounding:
//               - union it onto a plate to get a fillet at the base
//               - subtract it to get a rounded hole entry
//             You can also pass [bottom, top], e.g. [-2, 1];
//             then `edges` is ignored.
//  edges    : "all" | "top" | "bottom" | "none"
//
//  Flared (negative) ends are lengthened by 0.01 so that they overlap
//  the plate in a union, or break through the surface in a difference.
//
//  Examples
//    rcylinder(h=10, d=20, rounding=2);                  // both ends
//    rcylinder(h=10, d=20, rounding=2, edges="top");
//    rcylinder(h=8, d=10, rounding=[-2, 1]);             // boss: base fillet + round top
//    difference() { cube([30,30,5]); translate([15,15,0]) rcylinder(h=5, d=6, rounding=[0,-1]); }
// ---------------------------------------------------------------------
//  @gui label  Rounded cylinder
//  @gui icon   ◍
//  @gui like   cylinder
//  @gui new    h = 10, r = 5, rounding = 1, center = true
//  @gui arg    h         number  Height
//  @gui arg    r         number  Radius (or give d)
//  @gui arg    d         number  Diameter (instead of r)
//  @gui arg    r1        number  Bottom radius, for a cone
//  @gui arg    r2        number  Top radius, for a cone
//  @gui arg    d1        number  Bottom diameter, for a cone
//  @gui arg    d2        number  Top diameter, for a cone
//  @gui arg    rounding  raw     Radius of the rounded ends; negative = flare; [bottom, top] for different ends
//  @gui arg    edges     choice:all|top|bottom|none  Ends to round
//  @gui arg    center    bool
module rcylinder(h=1, r, r1, r2, d, d1, d2, rounding=1, edges="all", center=false) {
    R  = is_num(d) ? d/2 : is_num(r) ? r : 1;
    R1 = is_num(d1) ? d1/2 : is_num(r1) ? r1 : R;
    R2 = is_num(d2) ? d2/2 : is_num(r2) ? r2 : R;
    rr = is_list(rounding) ? rounding
       : [ _rnd_cyl_has(edges, "bottom") ? rounding : 0,
           _rnd_cyl_has(edges, "top")    ? rounding : 0 ];
    n = _rnd_fn(max(abs(rr[0]), abs(rr[1])));
    translate([0, 0, center ? -h/2 : 0])
        rotate_extrude()
            polygon(_rnd_cyl_profile(R1, R2, h, rr[0], rr[1], n));
}


// ---------------------------------------------------------------------
//  fillet()  -  concave fillet for an INSIDE corner (use with union)
// ---------------------------------------------------------------------
//  The corner line runs along `axis` through the origin.
//  The fillet fills quadrant q of the other two axes, in XYZ order
//  (axis "z" -> q=[x,y], "y" -> q=[x,z], "x" -> q=[y,z]).
//  The walls are on the other side of the two planes.
//
//        Y                   q = [1,1]   (axis "z", seen from above)
//        |\                  wall at X<0, floor at Y<0,
//   wall | \_                fillet in the empty +X/+Y corner
//        |___\___ X
//          floor
//
//  Example: L-bracket inner fillet along Y
//    union() {
//        cube([40,30,4]);                           // floor
//        cube([4,30,25]);                           // wall
//        translate([4,0,4]) fillet(30, 3, axis="y");
//    }
// ---------------------------------------------------------------------
//  @gui label  Fillet (inside corner)
//  @gui icon   ◣
//  @gui new    l = 20, r = 2, axis = "z"
//  @gui arg    l       number  Length along the axis
//  @gui arg    r       number  Radius
//  @gui arg    axis    choice:x|y|z  Direction of the corner line
//  @gui arg    q       raw     Quadrant to fill, [±1, ±1] (see the help)
//  @gui arg    center  bool
module fillet(l, r, axis="z", q=[1,1], center=false) {
    _rnd_axis(axis)
        linear_extrude(l, center=center)
            scale([q[0], q[1]]) _rnd_edge_profile(r, $fn=_rnd_fn(r));
}


// ---------------------------------------------------------------------
//  round_edge()  -  rounding mask for an OUTSIDE edge (use with difference)
// ---------------------------------------------------------------------
//  Same placement as fillet(), but q is the quadrant where the SOLID is.
//  Meant for edges that exist only after unions, where rcube/rcylinder
//  cannot reach. Slightly longer than l at both ends to cut cleanly.
//
//  Example: round the top outer edge of the L-bracket wall above
//    difference() {
//        ...bracket...
//        translate([0,0,25]) round_edge(30, 2, axis="y", q=[1,-1]);
//    }
// ---------------------------------------------------------------------
//  @gui label  Edge rounding mask
//  @gui icon   ◜
//  @gui new    l = 20, r = 2, axis = "z"
//  @gui arg    l       number  Length along the axis
//  @gui arg    r       number  Radius
//  @gui arg    axis    choice:x|y|z  Direction of the edge
//  @gui arg    q       raw     Quadrant where the solid is, [±1, ±1] (see the help)
//  @gui arg    center  bool
module round_edge(l, r, axis="z", q=[1,1], center=false) {
    e = _RND_EPS;
    _rnd_axis(axis)
        translate([0, 0, center ? 0 : -e])
            linear_extrude(l + 2*e, center=center)
                scale([q[0], q[1]]) _rnd_edge_profile(r, $fn=_rnd_fn(r));
}


// =====================================================================
//  Internals (prefixed _rnd)
// =====================================================================
_RND_EPS = 0.01;

// Fragment count as OpenSCAD computes it, rounded up to a multiple of 4
// so arcs start and end exactly on the flat faces (no seams).
function _rnd_fn(r) =
    let(n = $fn > 0 ? max($fn, 3)
                    : ceil(max(min(360/$fa, max(r,0.001)*2*PI/$fs), 5)))
    4 * ceil(n/4);

// The 12 edges of a box: position sign vectors with a 0 on the edge's axis
_RND_EDGES = [ for (a=[0:2], s1=[-1,1], s2=[-1,1])
                 let(o = a==0 ? [1,2] : a==1 ? [0,2] : [0,1])
                 [ for (m=[0:2]) m==a ? 0 : m==o[0] ? s1 : s2 ] ];

function _rnd_split(s, i=0, cur="", acc=[]) =
    i == len(s)  ? concat(acc, [cur]) :
    s[i] == "-"  ? _rnd_split(s, i+1, "", concat(acc, [cur])) :
                   _rnd_split(s, i+1, str(cur, s[i]), acc);

function _rnd_face(name) =
    name == "right"  ? [ 1, 0, 0] : name == "left"   ? [-1, 0, 0] :
    name == "back"   ? [ 0, 1, 0] : name == "front"  ? [ 0,-1, 0] :
    name == "top"    ? [ 0, 0, 1] : name == "bottom" ? [ 0, 0,-1] :
    assert(false, str("rcube: unknown edge name \"", name, "\"")) [0,0,0];

function _rnd_on_face(P, f) =
    let(k = f[0] != 0 ? 0 : f[1] != 0 ? 1 : 2) P[k] == f[k];

function _rnd_match1(P, tok) =
    tok == "all"  ? true  :
    tok == "none" || tok == "" ? false :
    tok == "x"    ? P[0] == 0 :
    tok == "y"    ? P[1] == 0 :
    tok == "z" || tok == "vertical" ? P[2] == 0 :
    [ for (p = _rnd_split(tok)) if (!_rnd_on_face(P, _rnd_face(p))) 1 ] == [];

function _rnd_match(P, spec) =
    is_string(spec) ? _rnd_match1(P, spec)
                    : len([ for (t = spec) if (_rnd_match1(P, t)) 1 ]) > 0;

function _rnd_sel(P, edges, except) =
    _rnd_match(P, edges) && !_rnd_match(P, except);

// Orient a local frame: local Z -> axis, local X/Y -> the other two axes in XYZ order
module _rnd_axis(axis) {
    if      (axis == "x" || axis == 0) rotate([90,0,90]) children();
    else if (axis == "y" || axis == 1) mirror([0,1,0]) rotate([90,0,0]) children();
    else                               children();
}

// Square with one corner at the origin, minus the disk at the opposite corner
module _rnd_edge_profile(r) {
    difference() {
        translate([-_RND_EPS, -_RND_EPS]) square(r + _RND_EPS);
        translate([r, r]) circle(r);
    }
}

// Rectangle (centered) with selected corners rounded.
// c = flags for corners (-,-) (+,-) (-,+) (+,+)
module _rnd_rrect(w, h, r, c) {
    hull() for (k = [0:3]) {
        su = k % 2 == 0 ? -1 : 1;
        sv = k < 2 ? -1 : 1;
        if (c[k]) translate([su*(w/2 - r), sv*(h/2 - r)]) circle(r);
        else      translate([su*(w/2 - _RND_EPS/2), sv*(h/2 - _RND_EPS/2)])
                      square(_RND_EPS, center=true);
    }
}

// Prism along axis a, its profile rounded at the edges parallel to a
module _rnd_prism(a, s, r, edges, except) {
    o = a == 0 ? [1,2] : a == 1 ? [0,2] : [0,1];
    c = [ for (k = [0:3])
            let(su = k % 2 == 0 ? -1 : 1, sv = k < 2 ? -1 : 1)
            _rnd_sel([ for (m=[0:2]) m==a ? 0 : m==o[0] ? su : sv ], edges, except) ];
    if (len([ for (f = c) if (f) 1 ]) > 0)
        assert(r <= min(s[o[0]], s[o[1]]) / 2,
               str("rcube: rounding ", r, " too large for size ", s));
    _rnd_axis(a)
        linear_extrude(s[a] + 2, center=true)
            _rnd_rrect(s[o[0]], s[o[1]], r, c);
}

module _rcube_body(s, r, edges, except) {
    nsel = len([ for (P = _RND_EDGES) if (_rnd_sel(P, edges, except)) 1 ]);
    if (r == 0 || nsel == 0) {
        cube(s, center=true);
    } else {
        difference() {
            // Intersection of three prisms, one per axis; each prism's
            // profile has the corners rounded for the edges parallel to it.
            intersection() {
                _rnd_prism(0, s, r, edges, except);
                _rnd_prism(1, s, r, edges, except);
                _rnd_prism(2, s, r, edges, except);
            }
            // Corners where three rounded edges meet: make them spherical
            for (Q = [ for (x=[-1,1], y=[-1,1], z=[-1,1]) [x,y,z] ])
                if (_rnd_sel([0,Q[1],Q[2]], edges, except) &&
                    _rnd_sel([Q[0],0,Q[2]], edges, except) &&
                    _rnd_sel([Q[0],Q[1],0], edges, except))
                    translate([ for (m=[0:2]) Q[m] * (s[m]/2 - r) ])
                        mirror([Q[0] < 0 ? 1 : 0, 0, 0])
                        mirror([0, Q[1] < 0 ? 1 : 0, 0])
                        mirror([0, 0, Q[2] < 0 ? 1 : 0])
                            difference() {
                                cube(r + _RND_EPS);
                                // revolved sphere: its facets line up with the
                                // edge arcs when $fn is a multiple of 4
                                rotate_extrude()
                                    intersection() {
                                        circle(r);
                                        translate([0, -r]) square([r, 2*r]);
                                    }
                            }
        }
    }
}

function _rnd_cyl_has(edges, name) =
    is_string(edges) ? (edges == "all" || edges == name)
                     : len([ for (e = edges) if (e == "all" || e == name) 1 ]) > 0;

// Tangent arc in the corner at V between unit directions u and w
function _rnd_arc(V, u, w, rho, n) =
    let(theta = acos(max(-1, min(1, u*w))),
        t     = rho / tan(theta/2),
        bis   = (u + w) / norm(u + w),
        c     = V + bis * rho / sin(theta/2),
        p0    = V + u*t,
        p1    = V + w*t,
        a0    = atan2(p0[1]-c[1], p0[0]-c[0]),
        a1    = atan2(p1[1]-c[1], p1[0]-c[0]),
        d0    = a1 - a0,
        da    = d0 > 180 ? d0 - 360 : d0 < -180 ? d0 + 360 : d0,
        steps = max(1, ceil(abs(da) / 360 * n)))
    [ for (k = [0:steps]) c + rho * [cos(a0 + da*k/steps), sin(a0 + da*k/steps)] ];

function _rnd_tlen(u, w, rho) = rho / tan(acos(max(-1, min(1, u*w))) / 2);

// Half cross-section (x = radius, y = height) for rotate_extrude
function _rnd_cyl_profile(R1, R2, H, rb, rt, n) =
    let(e     = _RND_EPS,
        side  = [R2 - R1, H],
        L     = norm(side),
        up    = side / L,                       // bottom corner -> top corner
        ub    = rb >= 0 ? [-1, 0] : [1, 0],     // along bottom face (inward / outward)
        ut    = rt >= 0 ? [-1, 0] : [1, 0],     // along top face
        tb    = rb == 0 ? 0 : _rnd_tlen(ub, up, abs(rb)),
        tt    = rt == 0 ? 0 : _rnd_tlen(-up, ut, abs(rt)))
    assert(rb <= 0 || tb <= R1 + 1e-9, "rcylinder: bottom rounding too large for the radius")
    assert(rt <= 0 || tt <= R2 + 1e-9, "rcylinder: top rounding too large for the radius")
    assert(tb + tt <= L + 1e-9,        "rcylinder: rounding too large for the height")
    let(bot = rb == 0 ? [[R1, 0]] : _rnd_arc([R1, 0], ub,  up, abs(rb), n),
        top = rt == 0 ? [[R2, H]] : _rnd_arc([R2, H], -up, ut, abs(rt), n),
        b0  = rb < 0 ? [[0, -e], [bot[0][0], -e]] : [[0, 0]],
        t0  = rt < 0 ? [[top[len(top)-1][0], H + e], [0, H + e]] : [[0, H]])
    concat(b0, bot, top, t0);
