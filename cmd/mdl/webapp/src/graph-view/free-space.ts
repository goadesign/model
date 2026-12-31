// This file works out where a box fits between the things already drawn. It
// calculates the free space from their positions, so it finds every gap the box
// fits in without trying positions one by one.
import type {BBox, Point} from "./constants";

/** Range is a stretch of distances along a direction. */
export interface Range {
	start: number;
	end: number;
}

/**
 * Obstacle is something drawn that a box must stay clear of.
 * Axes are the directions across its sides: a box is clear of it when the two
 * lie apart along at least one of them. Reach is how far it extends around its
 * points in every direction.
 */
export interface Obstacle {
	points: Point[];
	axes: Point[];
	reach: number;
}

/** rounding is how far two shapes may meet and still only touch, after calculating their positions. */
const rounding = 1e-6;

/** sides are the directions across the sides of a box. */
const sides: Point[] = [{x: 1, y: 0}, {x: 0, y: 1}];

/** boxObstacle keeps other boxes off a box. */
export function boxObstacle({x, y, width, height}: BBox): Obstacle {
	return {points: [{x, y}, {x: x + width, y: y + height}], axes: sides, reach: 0};
}

/**
 * shapeObstacle keeps boxes some distance off a line, given by its two ends, or a
 * shape without hollows, given by its corners in order. A line can have no length.
 */
export function shapeObstacle(points: Point[], reach = 0): Obstacle {
	const across = points.map((point, index) => {
		const next = points[(index + 1) % points.length];
		return {x: point.y - next.y, y: next.x - point.x};
	}).filter(({x, y}) => x !== 0 || y !== 0);
	return {points, axes: [...sides, ...across], reach};
}

/**
 * freeRanges moves a box up to length in a direction, given as a vector of
 * length one, and returns the distances at which it is clear of every obstacle.
 * As in the check before an export, touching an obstacle is clear of it.
 */
export function freeRanges(
	box: BBox,
	direction: Point,
	length: number,
	obstacles: readonly Obstacle[],
): Range[] {
	const blocked = obstacles
		.map(obstacle => blockedRange(box, direction, obstacle))
		.filter(({start, end}) => start < end && start < length && end > 0)
		.sort((first, second) => first.start - second.start);
	const free: Range[] = [];
	let start = 0;
	for (const range of blocked) {
		if (range.start > start) free.push({start, end: range.start});
		start = Math.max(start, range.end);
	}
	if (start < length) free.push({start, end: length});
	return free;
}

/**
 * blockedRange returns the distances at which a moving box meets an obstacle.
 * They overlap while they overlap along every axis, which is always one
 * unbroken range. It is empty, ending before it starts, when they never meet.
 */
function blockedRange(box: BBox, direction: Point, {points, axes, reach}: Obstacle): Range {
	const center = {x: box.x + box.width / 2, y: box.y + box.height / 2};
	const blocked = {start: -Infinity, end: Infinity};
	for (const axis of axes) {
		const apart = (Math.abs(axis.x) * box.width + Math.abs(axis.y) * box.height) / 2
			+ reach * Math.hypot(axis.x, axis.y) - rounding;
		const ends = points.map(point => along(point, axis) - along(center, axis));
		const near = Math.min(...ends) - apart;
		const far = Math.max(...ends) + apart;
		const speed = along(direction, axis);
		if (speed === 0) {
			if (near >= 0 || far <= 0) return {start: 0, end: 0};
			continue;
		}
		blocked.start = Math.max(blocked.start, Math.min(near / speed, far / speed));
		blocked.end = Math.min(blocked.end, Math.max(near / speed, far / speed));
	}
	return blocked;
}

/** along measures how far a point lies in the direction of an axis. */
function along(point: Point, axis: Point): number {
	return point.x * axis.x + point.y * axis.y;
}
