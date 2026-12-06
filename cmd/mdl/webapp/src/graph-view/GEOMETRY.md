# Diagram geometry

MDL uses one path from model data to SVG:

1. Draw each node once so the browser can measure its real text and shape.
2. Build a measured diagram with exact node, boundary-title, and edge-label
   sizes.
3. Ask ELK to place the whole diagram, including nested boundaries and
   relationship labels. For reciprocal relationships across a boundary, also
   try placing both arrows through the same side of the boundary.
4. Check the complete result.
5. Draw the checked positions without moving them.

`geometry.ts` defines the data passed between these steps. Drawing code accepts
only `ValidatedLayout`, which can be created only by the geometry checks.

## Automatic and manual layout

`automatic-layout.ts` owns automatic positions. It passes measured sizes and
declared ownership to ELK and copies ELK's result without repairs. When at least
two sibling nodes have no incoming or outgoing relationships in the view, ELK
packs them into a compact rectangle and places it toward the end of the
connected flow. Model reads the individual positions, keeping each node in
its declared boundary. Only authored groups appear in the drawing. When packing
is possible, Model compares the packed and unpacked placements in a reference
frame of 1,040 by 540 pixels. After 40 pixels of padding on each side, each
placement fits into 960 by 460 pixels. Model uses the packed placement only
when it fits at a larger scale. The reference is the same for the editor,
embedded viewer, and SVG export.

When the same two nodes have relationships in both directions across a group
boundary, Model uses their positions in the first layout to find which arrow
follows the layout direction. It orients the pair that way in a second ELK run,
then restores each arrow's authored direction by reading its route in reverse
where needed. Model uses the second layout when the total length of all
relationships decreases. ELK chooses all positions and label bounds in both
layouts.

`manual-layout.ts` owns saved positions. It checks one complete saved layout
against the current measured diagram. It never fills missing manual values with
automatic ones.

The two paths meet only after validation.

## What validation checks

Validation rejects:

- missing, old, or duplicate element IDs;
- invalid numbers or changed measured sizes;
- node, boundary, title, label, and route collisions;
- false boundary ownership or partial boundary overlap;
- incomplete routes or endpoints that miss their nodes;
- routes through unrelated nodes or boundaries; and
- any geometry outside the view.

All problems from one pass are reported together. There is no retry, grid
fallback, label search, or post-layout movement.

## Headless SVG generation

`mdl svg` loads `headless.html`, not the React editor. The page renders one
requested view and posts a typed result containing its view ID and model
digest. Go accepts only the matching result and replaces the SVG atomically.
One browser process and one tab are reused across all requested views.
