// Positioned views keep their node centers and authored route points. This
// module lays out the unanchored labels alongside those routes.
import {DEFAULT_EDGE_STYLE, type BBox, type Point} from "./constants";
import {arrowHead} from "./defs";
import {calculateLabelPlacement, drawnPoints, type EdgeLabelPlacement} from "./edge-utils";
import {boxObstacle, freeRanges, shapeObstacle, type Obstacle, type Range} from "./free-space";
import {routeIntersectsRect} from "./geometry";
import {edgeLabelGap, edgeLabelSize, type Edge} from "./graph";
import {boxesOverlap} from "./intersect";

/**
 * tightLabelGap is the least space left around a label that fits only between
 * its neighbors. The box of a label already leaves half a character beside its
 * text, so the text stays clear of the lines on both sides.
 */
const tightLabelGap = 4;

/**
 * ownLineGap is the space between such a label and its own line when there is
 * more than enough. The rest goes to the other side, so that the label is
 * closest to the line it belongs to.
 */
const ownLineGap = 6;

/** labelBox places a label on either side of the segment that owns it. */
export function labelBox(edge: Edge, points: Point[], side = 1): BBox {
	const anchor = calculateLabelPlacement(points, (edge.style.position || 50) / 100, edge.from);
	return atAnchor(anchor, edgeLabelSize(edge), side);
}

/** atAnchor places a box beside a point along the route. */
function atAnchor(
	anchor: Pick<EdgeLabelPlacement, "x" | "y" | "orientation">,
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
 * routes and other labels. They try the usual places first, then measure the
 * space between their neighbors.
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
			?? makeRoomForLabel(options.filter(clearGeometry), labels, fixed, routes, canPlace)
			?? closestFreeBox(edge, routes.get(edge)!, [
				...[...obstacles, ...labels.values()].map(boxObstacle),
				...[...routes].flatMap(([other, points]) => drawnLine(other, points)),
			]);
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
		// Across half the label, a sloping line can move past the ordinary gap.
		// Leave the gap beyond that drift so the whole label clears its route.
		const drift = lineDrift(anchor.segment.p, anchor.segment.q, size);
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

/** lineDrift returns how far a line moves toward a label beside it, across half the label. */
function lineDrift(start: Point, end: Point, {width, height}: Pick<BBox, "width" | "height">): number {
	const dx = Math.abs(end.x - start.x);
	const dy = Math.abs(end.y - start.y);
	return dy > dx ? height / 2 * (dx / dy) : width / 2 * (dy / dx);
}

/**
 * closestFreeBox returns the free box for a label closest to its usual place. It
 * looks for one with the usual gap on both sides before a tighter one.
 */
function closestFreeBox(edge: Edge, points: Point[], obstacles: readonly Obstacle[]): BBox | undefined {
	return closestBoxWithGap(edge, points, obstacles, edgeLabelGap)
		?? closestBoxWithGap(edge, points, obstacles, tightLabelGap);
}

/**
 * closestBoxWithGap measures the space on both sides of every straight part of a
 * route, and returns the closest box for the label that leaves the gap between the
 * route and whatever is across from it. Along the route it leaves at least the
 * tight gap.
 */
function closestBoxWithGap(
	edge: Edge,
	points: Point[],
	obstacles: readonly Obstacle[],
	gap: number,
): BBox | undefined {
	const size = edgeLabelSize(edge);
	const usual = calculateLabelPlacement(points, (edge.style.position || 50) / 100, edge.from);
	const places: {box: BBox; distance: number}[] = [];
	for (const [index, end] of points.slice(1).entries()) {
		const start = points[index];
		const [dx, dy] = [end.x - start.x, end.y - start.y];
		const length = Math.hypot(dx, dy);
		if (length === 0) continue;
		const direction = {x: dx / length, y: dy / length};
		const {orientation} = calculateLabelPlacement([start, end], 0, start);
		const [gapX, gapY] = orientation === "vertical" ? [gap, tightLabelGap] : [tightLabelGap, gap];
		// A larger box reserves the gaps around the label.
		const reserved = {width: size.width + 2 * gapX, height: size.height + 2 * gapY};
		const stroke = extraWidth(edge) / 2 * length / Math.max(Math.abs(dx), Math.abs(dy));
		const wanted = (usual.x - start.x) * direction.x + (usual.y - start.y) * direction.y;
		for (const side of [1, -1]) {
			const away = orientation === "vertical" ? {x: side, y: 0} : {x: 0, y: -side};
			const beside = atAnchor({...start, orientation}, reserved, side, lineDrift(start, end, reserved) + stroke);
			for (const range of freeRanges(beside, direction, length, obstacles)) {
				const distance = settle(range, wanted);
				const near = moved(beside, direction, distance);
				const [room] = freeRanges(near, away, Infinity, obstacles);
				const spare = Math.min(Math.max(ownLineGap - gap, 0), (room.end - room.start) / 2);
				const {x, y} = moved(near, away, room.start + spare);
				const anchor = moved(start, direction, distance);
				places.push({
					box: {x: x + gapX, y: y + gapY, ...size},
					distance: Math.hypot(anchor.x - usual.x, anchor.y - usual.y),
				});
			}
		}
	}
	places.sort((first, second) => first.distance - second.distance);
	return places[0]?.box;
}

/**
 * drawnLine returns the straight parts of a route as wide as they are drawn, and
 * the arrowhead of a thick line. An ordinary arrowhead is too small to reach the
 * text of a label.
 */
function drawnLine(edge: Edge, route: Point[]): Obstacle[] {
	const extra = extraWidth(edge);
	const points = drawnPoints(route);
	const parts = points.slice(1).map((point, index) => shapeObstacle([points[index], point], extra / 2));
	if (extra === 0) return parts;
	const [before, end] = points.slice(-2);
	const length = Math.hypot(end.x - before.x, end.y - before.y);
	// The arrowhead of a line without length points to the right.
	const back = length === 0 ? {x: -1, y: 0} : {x: (before.x - end.x) / length, y: (before.y - end.y) / length};
	const {size, past} = arrowHead(edge.style.thickness);
	const tip = moved(end, back, -past);
	const base = moved(tip, back, size);
	const corners = [1, -1].map(side => moved(base, {x: -back.y, y: back.x}, side * size / 2));
	return [...parts, shapeObstacle([tip, ...corners])];
}

/**
 * extraWidth returns how much wider a thick line is than an ordinary one. The
 * gaps around a label suit an ordinary line, measured from its middle. Adding the
 * extra width keeps the text of a label as far from a thick one.
 */
function extraWidth({style}: Edge): number {
	return Math.max(style.thickness - DEFAULT_EDGE_STYLE.thickness, 0);
}

/** moved returns a point or box after it moves some distance in a direction. */
function moved<T extends Point>(item: T, direction: Point, distance: number): T {
	return {...item, x: item.x + direction.x * distance, y: item.y + direction.y * distance};
}

/**
 * settle returns the distance in a free range closest to the wanted one. It
 * leaves the usual gap at both ends of the range, or takes the middle of a range
 * too short for that.
 */
function settle({start, end}: Range, wanted: number): number {
	const margin = Math.min(edgeLabelGap - tightLabelGap, (end - start) / 2);
	return Math.min(Math.max(wanted, start + margin), end - margin);
}
