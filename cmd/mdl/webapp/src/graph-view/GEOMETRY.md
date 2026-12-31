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

## Relationships that end on a boundary

A view that shows the containers of a software system draws the system as a
boundary around them. A relationship with the system itself then ends on the
outline of that boundary, not on a member: "Support Engineer checks the status of
Product" stops at the edge of Product. The same holds for any element drawn as a
boundary.

In a saved or edited layout such a relationship takes the shortest way to the
outline. A relationship with a node points at the center of the node instead.
Boundaries change size when a member moves, so every relationship that ends on
one is drawn again after each move. Automatic layout keeps the arrowheads on one
side of an outline apart.

## Automatic and manual layout

`automatic-layout.ts` owns automatic positions. It passes measured sizes and
declared ownership to ELK and copies ELK's result without repairs. When at least
two sibling nodes have no incoming or outgoing relationships in the view, ELK
packs them into a compact rectangle and places it toward the end of the
connected flow. Model reads the individual positions, keeping each node in
its declared boundary. Only authored groups appear in the drawing. When packing
is possible, Model compares the packed and unpacked placements using a 16:9
widescreen frame. Only the proportions affect the comparison. This gives the
editor, embedded viewer, and SVG export a common target independent of the host
window. Model uses the packed placement only when it fits at a larger scale.

When the same two nodes have relationships in both directions across a group
boundary, Model uses their positions in the first layout to find which arrow
follows the layout direction. It orients the pair that way in a second ELK run,
then restores each arrow's authored direction by reading its route in reverse
where needed. Model uses the second layout when the total length of all
relationships decreases. ELK chooses all positions and label bounds in both
layouts.

`manual-layout.ts` checks a complete positioned layout against the measured
diagram. The graph derives outlines from their members and internal routes.
`positioned-layout.ts` places free labels beside their routes, clear of
nodes, boundary titles, routes and other labels. It tries a few usual places
first, and can move one free label aside if both then fit. If those are taken,
`free-space.ts` calculates the space beside each straight part of the route from
the positions of everything around it. The label takes the closest space where it
keeps its usual gap on both sides, or else a tighter one, where it stays nearer
its own line if there is room to spare. This step counts the drawn width of a
thick line and its arrowhead. Validation and the usual places use the middle of
a line. If the label fits nowhere, it stays in its usual place for validation to
report the conflict. Saved node centers, written bends,
and label anchors stay where the person put them.

An SVG export from a preview uses the same Model view without its proposed
items. It keeps checked automatic routes and labels when removing proposals
leaves the Model shapes intact. When a boundary turns back into a box, the
export derives geometry around the restored shape using the retained node
positions and bends. Reopening a saved arrangement derives the route ends and
free labels again, so their appearance can differ from the original SVG.

## What validation checks

Validation rejects:

- missing, old, or duplicate element IDs;
- invalid numbers or changed measured sizes;
- node, boundary, title, label, and route collisions;
- false boundary ownership or partial boundary overlap;
- incomplete routes or endpoints that miss the border of their node or
  boundary;
- routes through unrelated nodes or boundaries; and
- any geometry outside the view.

All problems from one pass are reported together. Validation leaves the
drawing and its saved positions available for correction.

## Headless SVG generation

`mdl svg` loads `headless.html`, not the React editor. The page renders one
requested view and posts a typed result containing its view ID and model
digest. Go accepts only the matching result and replaces the SVG atomically.
One browser process and one tab are reused across all requested views.
