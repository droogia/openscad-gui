// Shared state of the application.

import * as M from '../core/model.js';

export const APP_VERSION = 'v005.1-dev9';
export const DEFAULT_PREFS = {
  ghostColor: '#ff4040',  // the transparent parts a difference subtracts
  ghostOff: false,        // hidden for now (G), keeping the slider's value
  ghostOpacity: 0.28,  // the red ghosts of subtracted parts
  overhangShow: false, // View → Overhangs
  treeTypes: true,     // View → Object types in the tree (type first, the name / comment after it in grey)
  cheatsheetUrl: 'https://openscad.org/cheatsheet/snapshot.html?version=2026.03.01',
  overhangColor: '#ff8c1a',
  overhangAngle: 45,   // from the vertical
  openscadPath: '',
  curaPath: '',        // the slicers the STL is sent to ('': looked for in the usual places)
  bambuPath: '',
  translateStep: 1,
  rotateStep: 15,
  uiSize: 16,
  autoCheck: true,
  autoWrite: true,
  binaryStl: true,
  gridUnit: 'cm',         // the grid of the viewport: 'cm' (5 mm, 1 mm) or 'in' (1/4, 1/16)
  autoRender: true,       // the OpenSCAD render tab renders by itself
  snap: true,
  gizmo: 'move',
  snapCenter: false,
  snapTolerance: 3,
  parametricSnap: true,
  csgPreview: true,       // real booleans in the viewport (Manifold)
  recent: [],             // recently opened / saved projects (desktop), newest first
  reopenLast: true,       // open the last project at start-up (desktop)
  bed: { show: true, x: 340, y: 320, z: 340, round: false, d: 200 }, // printer build volume, centred on the origin (round: a delta printer, diameter d, height z)
  libraries: [],   // full paths of the include files (OpenSCAD libraries)
  profileSnap: 0.5,       // Profile tab: dragged points land on multiples of this (0: no snap)
  profileTrials: [5, 5, 5], // Profile tab: the trial values of a stretch, x, y, radius (mm)
  profileScope: 'own',    // Profile tab: new parameters are of this profile ('own') or 'shared'
  profileNumbers: true,   // Profile tab: point numbers
  profileSplit: true,     // Profile tab: the 3D viewport beside the editor
  profileStraighten: 'vertical', // Profile tab: Straighten makes a picture's axis vertical or horizontal
  profileCursorLock: true, // Profile tab: the measuring cursors keep the picture's aspect ratio
  profileFilletDist: 2,   // Profile tab: the last distance of Fillet (mm)
  propsPointsOpen: null,
  profileLockScale: true, // Profile tab: Move and scale keeps the ratio of the factors  // Properties: the list of points shown (null: when 12 or fewer)
  profileShellWall: 2,    // Profile tab: the last wall thickness of Shell (mm)
  profileTraceTol: 0.2,
  profileTraceSmooth: true, // Profile tab: Profile from picture makes smooth points (else corners)   // Profile tab: Profile from picture keeps every traced point within this (mm)
  paramPrefixes: true,    // Customizer: parameters gathered by the beginning of their names
  paramWrap: true,        // Customizer: a folded group shows all its names, on several lines
  paramDividers: true,    // .scad: the parameters gathered by the beginning of their names, with dividers
  rebuildStep: 0.1,       // Rebuild: sizes are rounded to this (0: as measured)
  rebuildCompare: true,   // Rebuild: colour what differs from the template
  rebuildTol: 0.1,        // … when it is more than this (mm)
  rebuildWhen: 'pause',   // … again: 'pause' after a pause, 'ask' only when asked
  rebuildPause: 10,       // … that pause: seconds without changes
  relateLoops: true, relateProfiles: true, relateCentre: true, relateNear: 1, // Make parametric
  rebuildLoops: true,     // … the round holes found: equal ones as loops
  templateOpacity: 0.3,   // how visible an STL template is
  loopOrder: 'zyx',       // nested loops: the outermost first — z, y, x (k, j, i) or x, y, z (i, j, k)
  layouts: {}, // per tab, and with -window for a window that is not maximized (viewport, deps, profile, profile3d): left, right (columns), tree, msg, params (heights), pe, check, split (Profile tab)
};
export const $ = (id) => document.getElementById(id);
export const app = {
  project: M.guiNewProject(),
  history: new M.History(),
  selection: [],
  primary: null,
  manual: null,              // { text, noModel } while the source is edited by hand
  file: { name: 'untitled', scadPath: null, jsonPath: null, dirty: false },
  prefs: { ...DEFAULT_PREFS },
  messages: [],              // last OpenSCAD check
  log: [],                   // application messages
  openscad: { exe: null, version: null },
  job: null,
  scene: null,
  gen: null,
  ev: null,
  keepSourceScroll: false,
  folds: new Set(),          // Customizer: the folded groups of parameters (saved in the .scadgui.json)
  pictureData: {},           // profile editor: the pixels of the reference pictures by id (project.pictures holds the rest; saved in the .scadgui.json)
};
window.openscadGui = app; // handy for debugging from the WebView console
