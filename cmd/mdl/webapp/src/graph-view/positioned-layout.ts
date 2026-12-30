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
	const {width, height} = edgeLabelSize(edge);
	if (anchor.orientation === "vertical") {
		const x = side === 1 ? anchor.x + edgeLabelGap : anchor.x - width - edgeLabelGap;
		return {x, y: anchor.y - height / 2, width, height};
	}
	const y = side === 1 ? anchor.y - height - edgeLabelGap : anchor.y + edgeLabelGap;
	return {x: anchor.x - width / 2, y, width, height};
}

/**
 * placePositionedLabels places the labels of each set of parallel edges
 * together. An authored label anchor keeps its position. Free labels use the
 * usual side of their route when it leaves space for the other routes and
 * labels. A collision on both sides stays visible to geometry validation.
 */
export function placePositionedLabels(routes: ReadonlyMap<Edge, Point[]>): Map<Edge, BBox> {
	const labels = new Map<Edge, BBox>();
	const parallels = new Map<string, Edge[]>();
	for (const [edge, points] of routes) {
		const ends = JSON.stringify([edge.from.id, edge.to.id].sort());
		const group = parallels.get(ends);
		if (group) group.push(edge);
		else parallels.set(ends, [edge]);
		if (edge.label.trim()) labels.set(edge, labelBox(edge, points));
	}
	for (const group of parallels.values()) {
		if (group.length < 2) continue;
		const placed = group.filter(edge => edge.vertices?.some(vertex => vertex.label) && labels.has(edge))
			.map(edge => labels.get(edge)!);
		const canPlace = (box: BBox) => placed.every(other => !boxesOverlap(box, other))
			&& group.every(edge => !routeIntersectsRect([routes.get(edge)!], box));
		for (const edge of group) {
			const label = labels.get(edge);
			if (!label || edge.vertices?.some(vertex => vertex.label)) continue;
			const otherSide = labelBox(edge, routes.get(edge)!, -1);
			const bounds = !canPlace(label) && canPlace(otherSide) ? otherSide : label;
			labels.set(edge, bounds);
			placed.push(bounds);
		}
	}
	return labels;
}
