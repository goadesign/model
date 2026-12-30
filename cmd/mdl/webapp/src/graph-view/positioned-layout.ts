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
): BBox {
	if (anchor.orientation === "vertical") {
		const x = side === 1 ? anchor.x + edgeLabelGap : anchor.x - width - edgeLabelGap;
		return {x, y: anchor.y - height / 2, width, height};
	}
	const y = side === 1 ? anchor.y - height - edgeLabelGap : anchor.y + edgeLabelGap;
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
	const canPlace = (box: BBox) => obstacles.every(other => !boxesOverlap(box, other))
		&& [...labels.values()].every(other => !boxesOverlap(box, other))
		&& !routeIntersectsRect(sections, box);
	for (const [edge, points] of routes) {
		if (!edge.label.trim()) continue;
		const checked = edge.layoutSections && edge.layoutLabelBounds;
		const preferred = checked ?? labelBox(edge, points);
		if (checked || edge.vertices?.some(vertex => vertex.label)) {
			labels.set(edge, preferred);
		} else {
			unplaced.set(edge, preferred);
		}
	}
	for (const [edge, preferred] of unplaced) {
		if (edge.style.position === undefined) continue;
		const opposite = labelBox(edge, routes.get(edge)!, -1);
		labels.set(edge, !canPlace(preferred) && canPlace(opposite) ? opposite : preferred);
		unplaced.delete(edge);
	}
	for (const [edge, preferred] of unplaced) {
		if (!canPlace(preferred)) continue;
		labels.set(edge, preferred);
		unplaced.delete(edge);
	}
	for (const [edge, preferred] of unplaced) {
		const alternatives = nearbyLabelBoxes(edge, routes.get(edge)!);
		// If there is no clear place, keep the visible label so the export
		// validator can report the conflict in the arrangement.
		labels.set(edge, alternatives.find(canPlace) ?? preferred);
	}
	return labels;
}

/** nearbyLabelBoxes tries the opposite side first, then points along the route by distance. */
function nearbyLabelBoxes(edge: Edge, points: Point[]): BBox[] {
	const preferred = calculateLabelPlacement(points, (edge.style.position || 50) / 100, edge.from);
	const size = edgeLabelSize(edge);
	const anchors = points.slice(1).flatMap((point, index) => {
		const segment = [points[index], point];
		return [0.25, 0.5, 0.75].map(position => calculateLabelPlacement(segment, position, edge.from));
	});
	const distance = (point: Point) => Math.hypot(point.x - preferred.x, point.y - preferred.y);
	anchors.sort((first, second) => distance(first) - distance(second));
	return [atAnchor(preferred, size, -1), ...anchors.flatMap(anchor => [
		atAnchor(anchor, size, 1),
		atAnchor(anchor, size, -1),
	])];
}
