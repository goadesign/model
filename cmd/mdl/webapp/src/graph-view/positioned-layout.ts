// Positioned views keep their node centers and authored route points. This
// module lays out the unanchored labels alongside those routes.
import type {BBox, Point} from "./constants";
import {calculateLabelPlacement} from "./edge-utils";
import {routeIntersectsRect} from "./geometry";
import {edgeLabelGap, edgeLabelSize, type Edge} from "./graph";
import {boxesOverlap} from "./intersect";

/** labelBox places a label on either side of the segment that owns it. */
export function labelBox(edge: Edge, points: Point[], side = 1): BBox {
	const anchor = calculateLabelPlacement(points, (edge.style.position || 50) / 100, edge.from);
	return atAnchor(anchor, edgeLabelSize(edge), side);
}

/** atAnchor places a box beside a point along the route. */
function atAnchor(
	anchor: ReturnType<typeof calculateLabelPlacement>,
	{width, height}: Pick<BBox, "width" | "height">,
	side: number,
	gap = edgeLabelGap,
): BBox {
	if (anchor.orientation === "vertical") {
		const x = side === 1 ? anchor.x + gap : anchor.x - width - gap;
		return {x, y: anchor.y - height / 2, width, height};
	}
	const y = side === 1 ? anchor.y - height - gap : anchor.y + gap;
	return {x: anchor.x - width / 2, y, width, height};
}

/**
 * placePositionedLabels keeps checked and authored placements, then reserves
 * authored distances along the route and ordinary positions that still fit.
 * Free labels look beside their own route for a place clear of nodes, titles,
 * routes and other labels.
 */
export function placePositionedLabels(
	routes: ReadonlyMap<Edge, Point[]>,
	obstacles: readonly BBox[],
): Map<Edge, BBox> {
	const labels = new Map<Edge, BBox>();
	const sections = [...routes.values()];
	const unplaced = new Map<Edge, BBox>();
	const fixed = new Set<Edge>();
	const clearGeometry = (box: BBox) => obstacles.every(other => !boxesOverlap(box, other))
		&& !routeIntersectsRect(sections, box);
	const clearLabels = (box: BBox, moving?: Edge) => [...labels]
		.every(([edge, other]) => edge === moving || !boxesOverlap(box, other));
	const canPlace = (box: BBox, moving?: Edge) => clearGeometry(box) && clearLabels(box, moving);
	for (const [edge, points] of routes) {
		if (!edge.label.trim()) continue;
		const checked = edge.layoutSections && edge.layoutLabelBounds;
		const preferred = checked ?? labelBox(edge, points);
		if (checked || edge.vertices?.some(vertex => vertex.label)) {
			labels.set(edge, preferred);
			fixed.add(edge);
		} else {
			unplaced.set(edge, preferred);
		}
	}
	for (const [edge, preferred] of unplaced) {
		if (edge.style.position === undefined) continue;
		const opposite = labelBox(edge, routes.get(edge)!, -1);
		labels.set(edge, !canPlace(preferred) && canPlace(opposite) ? opposite : preferred);
		fixed.add(edge);
		unplaced.delete(edge);
	}
	for (const [edge, preferred] of unplaced) {
		if (!canPlace(preferred)) continue;
		labels.set(edge, preferred);
		unplaced.delete(edge);
	}
	for (const [edge, preferred] of unplaced) {
		const options = nearbyLabelBoxes(edge, routes.get(edge)!);
		const placed = options.find(box => canPlace(box))
			?? makeRoomForLabel(options.filter(clearGeometry), labels, fixed, routes, canPlace);
		// If there is no clear place, keep the visible label so the export
		// validator can report the conflict in the arrangement.
		labels.set(edge, placed ?? preferred);
	}
	return labels;
}

/** makeRoomForLabel moves one flexible label when that leaves room for both labels. */
function makeRoomForLabel(
	options: readonly BBox[],
	labels: Map<Edge, BBox>,
	fixed: ReadonlySet<Edge>,
	routes: ReadonlyMap<Edge, Point[]>,
	canPlace: (box: BBox, moving: Edge) => boolean,
): BBox | undefined {
	for (const option of options) {
		const blockers = [...labels].filter(([, box]) => boxesOverlap(option, box));
		if (blockers.length !== 1) continue;
		const [occupant] = blockers[0];
		if (fixed.has(occupant)) continue;
		const points = routes.get(occupant)!;
		const alternatives = [labelBox(occupant, points), ...nearbyLabelBoxes(occupant, points)];
		const alternate = alternatives.find(box => !boxesOverlap(option, box) && canPlace(box, occupant));
		if (alternate) {
			labels.set(occupant, alternate);
			return option;
		}
	}
	return undefined;
}

/** nearbyLabelBoxes tries ordinary placements before moving farther from a diagonal. */
function nearbyLabelBoxes(edge: Edge, points: Point[]): BBox[] {
	const preferred = calculateLabelPlacement(points, (edge.style.position || 50) / 100, edge.from);
	const size = edgeLabelSize(edge);
	const anchors = points.slice(1).flatMap((point, index) => {
		const segment = [points[index], point];
		return [0.25, 0.5, 0.75].map(position => calculateLabelPlacement(segment, position, edge.from));
	});
	const distance = (point: Point) => Math.hypot(point.x - preferred.x, point.y - preferred.y);
	anchors.sort((first, second) => distance(first) - distance(second));
	const diagonal = [preferred, ...anchors].flatMap(anchor => {
		if (!anchor.segment) return [];
		const {p, q} = anchor.segment;
		const dx = Math.abs(q.x - p.x);
		const dy = Math.abs(q.y - p.y);
		// Across half the label, a sloping line can move past the ordinary gap.
		// Leave the gap beyond that drift so the whole label clears its route.
		const drift = anchor.orientation === "vertical"
			? size.height / 2 * (dx / dy)
			: size.width / 2 * (dy / dx);
		if (drift < edgeLabelGap) return [];
		const gap = drift + edgeLabelGap;
		return [atAnchor(anchor, size, 1, gap), atAnchor(anchor, size, -1, gap)];
	});
	return [
		atAnchor(preferred, size, -1),
		...anchors.flatMap(anchor => [atAnchor(anchor, size, 1), atAnchor(anchor, size, -1)]),
		...diagonal,
	];
}
