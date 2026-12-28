// Keyboard and mouse shortcuts: one list for Help → Keyboard shortcuts and the cheatsheet.

export const SHORTCUTS = [
  { group: 'Files and editing', rows: [
    ['Ctrl+N / Ctrl+O / Ctrl+S', 'New, open, save (Ctrl+Shift+S: save as)'],
    ['Ctrl+Z / Ctrl+Y', 'Undo, redo (Edit → Undo history: several steps at once)'],
    ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut, paste objects (with their parameters; also between projects)'],
    ['Ctrl+D / Ctrl+Shift+D', 'Duplicate, linked copy'],
    ['Ctrl+G', 'Group'],
    ['Del', 'Delete'],
    ['F2', 'Rename the selected object'],
    ['Ctrl+K', 'Command palette: any command or object by name'],
    ['Ctrl+F', 'Filter the object tree (Enter: select the first match, Esc: clear)'],
  ] },
  { group: 'Tools', rows: [
    ['T / R', 'Move / rotate gizmo (again: hide it)'],
    ['S', 'Face snap: a face of the selected object, then a face of another'],
    ['A', 'Axis snap (then X / Y / Z: an axis through the origin)'],
    ['L', 'Lay flat: click the face to rest on the bed'],
    ['B', 'Drop to bed (lowest point at Z = 0)'],
    ['M', 'Measure: click two things (right-click: everything under the pointer)'],
    ['Arrows, Page Up / Down', 'Move the selection by the translation step (Shift: ×10)'],
    ['Esc', 'Stop a tool (Measure: one step back); end isolate; deselect; close a menu'],
  ] },
  { group: 'View', rows: [
    ['F', 'Fit all'],
    ['H', 'Isolate the selection (again or Esc: show all)'],
    ['G', 'Show / hide the transparent solids'],
    ['F5', 'Render with OpenSCAD'],
    ['F6', 'Open in OpenSCAD'],
    ['Ctrl+Shift+C', 'Copy the view as an image (View → Save the view as PNG…: a file)'],
  ] },
  { group: 'Profile tab', rows: [
    ['Drag · click an edge', 'Move a point (Alt: no snap) · add one; Ctrl+click: select several'],
    ['Shift+click · Shift+drag · Ctrl+A', 'Select the points between · inside a rectangle · all'],
    ['Right-click · right-drag', 'Menu (point, edge or view) · move the picture alone'],
    ['Del · Tab · arrows · S / C · R', 'Remove · next · nudge (Shift ×10) · smooth / corner · fillet…'],
    ['Ctrl+V, drop · Ctrl+Shift+drag', 'A picture behind the points · move the picture alone'],
  ] },
  { group: 'Mouse', rows: [
    ['Left drag / right drag / wheel', 'Orbit / pan / zoom'],
    ['Click', 'Select (a group is picked as a whole); Ctrl+click: add to the selection'],
    ['Double-click', 'Viewport: go into a group (not a locked one); tree: rename'],
    ['Right-click in the tree', 'Show this branch (for an object not in the model), rename, isolate'],
    ['Shift+drag', 'Box selection (left to right: inside; right to left: touching)'],
    ['Shift + arrow button', 'Moves and sizes ×10, rotations 90°'],
    ['Hold an arrow button', 'Repeat (one undo step)'],
  ] },
];
