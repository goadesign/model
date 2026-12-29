// A saved spatial view keeps its positions and routes in the editor and SVG.
import {
	type Edge, edgeLabelGap, edgeLabelSize, encloses, type GraphData, type Group, groupContents, groupOutline, isGroup,
	type LayoutDirection, type Node,
} from "./graph";
import {type BBox} from "./constants";
import {boxesOverlap, centerBox, nearestBorderPoint, uncenterBox} from "./intersect";
import {drawnBox} from "./shapes";
import {
	Box, loadSavedLayout, parallelBends, placeNewNodes, Position, SavedLayout, UnplacedNode,
} from "../viewer/identity";

/** nodeGap separates new nodes from the saved arrangement. */
const nodeGap = 80;

/** edgeGap separates relationships that would be drawn over each other. */
const edgeGap = 90;

/** ProposedLayout places proposed nodes and relationships, by graph ID, next to a saved layout. */
export interface ProposedLayout {
	/**
	 * nodes gives each node its position, the boundary it is drawn inside and
	 * the parts it may cover. It is placed as a new node if it would cover another.
	 */
	nodes: Map<string, Position & {boundary?: Group; covers: ReadonlySet<string>}>;
	/** routes gives layout entries for each relationship, used while both its ends keep their position. */
	routes: Map<string, SavedLayout>;
}

/**
 * DrawnPart is what the viewer places as one: a node, or a boundary that
 * replaces a box together with the elements proposed in it.
 */
interface DrawnPart {
	id: string;
	members: Node[];
	/** area is the box around all it draws, from its top left corner. */
	area: BBox;
}

/** drawnParts returns the parts of the graph where they are now. */
export function drawnParts(graph: GraphData): DrawnPart[] {
	const replaced = [...graph.groupsMap.values()].filter(group => group.box);
	return [
		...graph.nodes().filter(node => !replaced.some(group => group.nodes.includes(node)))
			.map(node => ({id: node.id, members: [node], area: drawnBox(node, node)})),
		...replaced.map(group => ({id: group.id, members: nodesOf(group), area: groupOutline(group)})),
	];
}

/**
 * applySavedLayout imports saved positions and bends. It places new nodes
 * around the saved ones, and returns the relationships it routed automatically.
 * boundaries names the boundary a proposed node belongs to: a new one is never
 * drawn on the outline of another boundary. A boundary that replaces a box
 * takes its place, or goes past the others when it would cover one there. An
 * undefined result leaves placement to the caller's automatic layout, and
 * proposed unused.
 */
export function applySavedLayout(
	graph: GraphData,
	saved: SavedLayout | undefined,
	direction: LayoutDirection = graph.layoutOptions.direction ?? "DOWN",
	proposed?: ProposedLayout,
	boundaries?: ReadonlyMap<Node, Group>,
): Set<string> | undefined {
	if (graph.sequence || saved === undefined) {
		return undefined;
	}
	const loaded = loadSavedLayout(saved, graph.identities);
	const placedIDs = new Set(graph.identities.nodes.map(node => node.id).filter(id => !loaded.missing.includes(id)));
	if (placedIDs.size === 0) {
		return undefined;
	}

	const layout: SavedLayout = {...loaded.layout};
	const replaced = [...graph.groupsMap.values()].filter(group => group.box);
	const drawn = ({id, x, y}: Box) => graph.nodesMap.has(id)
		? drawnBox(graph.nodesMap.get(id), {x, y}) : groupOutline(graph.groupsMap.get(id));
	const placed: Box[] = [...placedIDs].filter(id => graph.nodesMap.has(id)).map(id => {
		const node = graph.nodesMap.get(id);
		const position = loaded.layout[id] as Position;
		return {id, x: position.x, y: position.y, width: node.width, height: node.height};
	});
	for (const [id, {x, y, boundary, covers}] of proposed?.nodes ?? []) {
		if (boundary?.box) {
			continue;
		}
		const node = graph.nodesMap.get(id);
		const box: Box = {id, x, y, width: node.width, height: node.height};
		if (placed.some(other => !covers.has(other.id) && boxesOverlap(drawn(other), drawn(box)))) {
			continue;
		}
		layout[id] = {x, y};
		placed.push(box);
		placedIDs.add(id);
		if (boundary && !boundary.nodes.includes(node)) {
			boundary.nodes.push(node);
		}
	}
	// kept lists the boundaries drawn where they were before, over what they covered there.
	const kept = new Set<Group>();
	for (const boundary of replaced) {
		const before = boundary.nodes.map(({id}) => proposed?.nodes.get(id));
		if (before.every(place => place?.boundary === boundary)) {
			boundary.nodes.forEach((node, index) => Object.assign(node, {x: before[index].x, y: before[index].y}));
			const area = groupOutline(boundary);
			if (!placed.some(other => !before[0].covers.has(other.id) && boxesOverlap(drawn(other), area))) {
				kept.add(boundary);
				boundary.nodes.forEach(({id}) => placedIDs.add(id));
			}
		}
		if (!kept.has(boundary)) {
			stack(boundary, loaded.layout[boundary.id] as Position ?? {x: 0, y: 0});
		}
		if (kept.has(boundary) || placedIDs.has(boundary.id)) {
			placed.push({id: boundary.id, ...centerBox(groupOutline(boundary))});
		}
	}
	for (const edge of graph.edges) {
		if ([edge.from, edge.to].flatMap(nodesOf).every(node => placedIDs.has(node.id))) {
			Object.assign(layout, proposed?.routes.get(edge.id));
		}
	}
	const partID = (end: Node | Group) => replaced.find(group => encloses(group, end))?.id ?? end.id;
	const neighborsOf = (id: string) => graph.edges.flatMap(({from, to}) =>
		partID(from) === id ? nodesOf(to).map(partID) : partID(to) === id ? nodesOf(from).map(partID) : []);
	const placedParts = new Set(placed.map(({id}) => id));
	const unplaced: UnplacedNode[] = [
		...graph.nodes().filter(node => !replaced.some(group => group.nodes.includes(node))),
		...replaced.map(group => ({id: group.id, ...centerBox(groupOutline(group))})),
	].filter(({id}) => !placedParts.has(id)).map(({id, width, height}) => ({id, width, height, neighbors: neighborsOf(id)}));
	const added = placeNewNodes(placed, unplaced, direction, nodeGap);
	for (const node of graph.nodes()) {
		const {x, y} = layout[node.id] as Position ?? added.get(node.id) ?? node;
		Object.assign(node, {x, y});
	}
	for (const part of drawnParts(graph)) {
		if (!graph.nodesMap.has(part.id) && added.has(part.id)) {
			moveTo(part, added.get(part.id));
		}
	}

	// A new proposed node on the outline of a boundary it does not belong to
	// goes past every outline instead. So does a boundary that replaces a box:
	// it needs more room than the box, and must not seem to hold its neighbors.
	const outlines = [...graph.groupsMap.values()].filter(group => group.nodes.length > 0)
		.map(group => ({group, box: {id: group.id, ...centerBox(groupOutline(group))}}));
	const modelIDs = new Set(graph.identities.nodes.map(node => node.id));
	const parts = drawnParts(graph);
	const misplaced = new Map<string, DrawnPart>();
	for (const part of parts) {
		const boundary = graph.nodesMap.has(part.id) ? undefined : graph.groupsMap.get(part.id);
		if (boundary ? kept.has(boundary) : modelIDs.has(part.id) || placedParts.has(part.id)) {
			continue;
		}
		const owner = boundary ?? boundaries?.get(part.members[0]);
		const onOutline = outlines.some(({group, box}) =>
			!encloses(group, owner) && !misplaced.has(group.id) && boxesOverlap(uncenterBox(box), part.area));
		const onPart = boundary && parts.some(other =>
			other !== part && !misplaced.has(other.id) && boxesOverlap(other.area, part.area));
		if (onOutline || onPart) {
			misplaced.set(part.id, part);
		}
	}
	// The place of a box stays free: the boundary goes level with it.
	const others = [
		...outlines.map(({box}) => box),
		...parts.filter(({id}) => !misplaced.has(id) || !graph.nodesMap.has(id)).map(({id, area}) => ({id, ...centerBox(area)})),
	];
	const past = placeNewNodes(others, [...misplaced.values()].map(({id, area: {width, height}}) => ({
		id, width, height, neighbors: [id, ...neighborsOf(id)],
	})), direction, nodeGap);
	misplaced.forEach(part => moveTo(part, past.get(part.id)));
	for (const {id, x, y} of graph.nodes()) {
		layout[id] = {x, y};
	}
	const bent = new Set<string>();
	const routed = new Set(graph.edges.filter(edge => edge.vertices?.length > 0).map(edge => edge.id));
	for (const [id, bend] of bendsApart(graph)) {
		// A route the view gives a relationship holds until the user saves another.
		if (!routed.has(id) && !("e-" + id in layout) && !("e-" + id + "-deleted" in layout)) {
			layout["e-" + id] = [{...bend, auto: true}];
			bent.add(id);
		}
	}
	graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0]);
	return bent;
}

/** moveTo moves nodes together, until the center of the area they are in is at the given point. */
function moveTo({members, area}: Pick<DrawnPart, "members" | "area">, {x, y}: Position): void {
	const center = centerBox(area);
	for (const node of members) {
		Object.assign(node, {x: node.x + x - center.x, y: node.y + y - center.y});
	}
}

/**
 * stack puts the members of a boundary one above another, with their middle on
 * a point. The label of a relationship between two of them then has room beside
 * its line.
 */
function stack(boundary: Group, center: Position): void {
	const members = nodesOf(boundary);
	let top = 0;
	for (const node of members) {
		const shape = drawnBox(node, {x: 0, y: 0});
		Object.assign(node, {x: 0, y: top - shape.y});
		top += shape.height + nodeGap;
	}
	moveTo({members, area: groupContents(boundary)}, center);
}

/** nodesOf returns end itself, or every node inside it when it is a boundary. */
function nodesOf(end: Node | Group): Node[] {
	return isGroup(end) ? end.nodes.flatMap(nodesOf) : [end];
}

/**
 * bendsApart returns a bend for each relationship that could otherwise be
 * drawn over another one, from where the nodes are now. Relationships between
 * the same two nodes go side by side, and so do those with the same boundary.
 * One that stops at a boundary also goes beside those that continue to a
 * member of it.
 */
export function bendsApart(graph: GraphData): Map<string, Position> {
	const center = (end: Node | Group): Position => isGroup(end) ? centerBox(groupOutline(end)) : end;
	const withBoundary = graph.edges.filter(({from, to}) => isGroup(from) || isGroup(to));
	const bends = parallelBends(
		graph.edges.filter(edge => !withBoundary.includes(edge)).map(({id, from, to}) => ({id, from: from.id, to: to.id})),
		new Map(graph.nodes().map(node => [node.id, center(node)])),
		edgeGap,
	);
	const placed = new Set<Edge>();
	for (const {from, to} of withBoundary) {
		const alongside = graph.edges.filter(edge => continues({from, to}, edge) || continues({from: to, to: from}, edge));
		const sameEnds = alongside.filter(edge => (edge.from === from || edge.to === from) && (edge.from === to || edge.to === to));
		if (placed.has(sameEnds[0]) || from === to) {
			continue;
		}
		// A line meets an outline at a point that depends on where it comes from.
		const [a, b] = [[from, to], [to, from]].map(([end, other]) =>
			isGroup(end) ? nearestBorderPoint(centerBox(groupOutline(end)), center(other)) : center(end));
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		const across = {x: -(b.y - a.y) / length, y: (b.x - a.x) / length};
		const middle = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
		const gap = Math.max(edgeGap, ...alongside.map(edge => labelExtent(edge, across)));
		// Each one takes the free place closest to the straight line.
		const taken = alongside.filter(edge => !sameEnds.includes(edge)).map(edge => {
			const [start, end] = [center(edge.from), center(edge.to)];
			const {x, y} = bends.get(edge.id) ?? {x: (start.x + end.x) / 2, y: (start.y + end.y) / 2};
			return (x - middle.x) * across.x + (y - middle.y) * across.y;
		});
		for (const edge of sameEnds) {
			const offset = [0, ...taken.flatMap(at => [at + gap, at - gap])]
				.filter(place => taken.every(at => Math.abs(place - at) > gap - 1))
				.reduce((one, two) => Math.abs(two) < Math.abs(one) ? two : one);
			if (offset !== 0) {
				bends.set(edge.id, {x: middle.x + across.x * offset, y: middle.y + across.y * offset});
			}
			taken.push(offset);
			placed.add(edge);
		}
	}
	return bends;
}

/** continues tells whether edge connects the ends of outer, or members of them, in that direction. */
function continues(outer: Pick<Edge, "from" | "to">, edge: Edge): boolean {
	return encloses(outer.from, edge.from) && encloses(outer.to, edge.to);
}

/**
 * labelExtent returns how far apart two lines are drawn so that the label of
 * edge fits between them, across the given direction. A label is beside a line
 * that goes mostly down and above one that goes mostly sideways.
 */
function labelExtent(edge: Edge, across: Position): number {
	if (!edge.label.trim()) {
		return 0;
	}
	const {width, height} = edgeLabelSize(edge);
	const beside = Math.abs(across.x) > Math.abs(across.y);
	return ((beside ? width : height) + 2 * edgeLabelGap) * Math.abs(beside ? across.x : across.y);
}
