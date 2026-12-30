# Handover addendum — 2026-12-30, after v005.0

Goes with [HANDOVER.md](HANDOVER.md). It explains the two ideas listed there as *offered,
not decided*, and tells where the example STL files are.

**Status: neither idea is decided.** This is an explanation, not a request: don't write code
for them until I ask, then opinion and plan first, as usual.

## Example files

`STL_Rebuild_examples_for_Claude/` has the three real parts used to develop and test STL
rebuild (binary STL, as they came from their programs). They are for development only; the
program does not use them. Don't change them.

| File | Part | Size (mm) | Triangles | Good for |
|---|---|---|---|---|
| `Bracket.stl` | Loop Mixer bracket | 31.0 × 29.0 × 18.0 | 1,778 | An outline of arcs (R16, R13, R10, R1.5); a screw hole Ø 8 → cone → Ø 4, the cone broken into about 40 strips; no symmetry; *Cut it…* for the excess |
| `Panel.stl` | Adax panel | 249.9 × 48.9 × 2.0 | 67,532 | An oversampled file (the template is lightened), traced outlines, speed |
| `Riser.stl` | Speaker riser | 12.9 × 208.5 × 9.0 | 558 | Symmetry, hexagonal holes, equal outlines turned or upside down, Make parametric |

To try one without the desktop program (see [tools/README.md](../tools/README.md)):

```
CHROME=/path/to/chrome python3 tools/browser/desktop.py STL_Rebuild_examples_for_Claude/Bracket.stl
```

## a) Make parametric: moving the pieces of a "foot" together

A "foot" is any feature made of several pieces: a block, a rounded end, a screw hole with its
countersink.

- a.1) **Today** each piece is related on its own, so each can get its own distance from the
  edge (names and numbers invented for the example):

  ```scad
  block_from_end = 12;
  round_from_end = 6;
  hole_from_end  = 8;
  ```

  Moving the foot by 5 mm means changing all three; if one is forgotten, the hole is no
  longer centred in its foot.
- a.2) **The idea**: select those pieces in the panel and name them as one thing, `foot`:

  ```scad
  foot_from_end = 12;   // moves the whole foot
  ```

  The other pieces are placed relative to the foot, so one number moves everything. When the
  foot is mirrored or repeated, the whole foot goes in the loop.
- a.3) The user chooses the pieces: the program cannot know which belong together.
- a.4) Where: `web/js/core/relate.js` (`relate`), `web/js/ui/relate.js` (the panel),
  IMPLEMENTATION.md §36. As now, the shape must not change (`apart`).

## b) STL rebuild: simple shapes instead of odd outlines

- b.1) **Today** a flat face with *Outline* gives its exact contour as one profile. For a
  rectangle with a tab on one side and a notch on the other that is a list of 12 or more
  points: the right shape, but making the tab wider means finding and editing the right ones.
- b.2) **The idea**: notice that the contour is simple shapes put together, and offer that
  beside *Outline*: a cube for the body, a cube added for the tab, a cube cut for the notch.
  Each has its own size and place, which Make parametric can then name.
- b.3) It does not suit every part: the bracket's hook, made of arcs, is better as an outline.
- b.4) Where: `web/js/core/outline.js` (`outlineFrom`), `web/js/core/rebuild.js` (`kindsOf`),
  `web/js/ui/rebuild.js` (the card), IMPLEMENTATION.md §35.

## The previous session's opinion

- c.1) a) is the more useful one if rebuilt parts are often modified, and fairly contained.
- c.2) b) is harder to do well: a contour can be split in several ways, and a bad split is
  worse than a clean outline. Choosing *Cube* and adding or cutting the rest by hand already
  gives the same result.
- c.3) Suggested: leave both until a real part makes them missed.
