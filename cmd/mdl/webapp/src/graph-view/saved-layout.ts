// A saved spatial view keeps its positions and routes in the editor and SVG.
import {
	type Edge, edgeLabelGap, edgeLabelSize, type GraphData, type Group, groupOutline, isGroup, type LayoutDirection, type Node,
} from "./graph";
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
	 * the nodes it may cover. It is placed as a new node if it would cover another.
	 */
	nodes: Map<string, Position & {boundary?: Group; covers: ReadonlySet<string>}>;
	/** routes gives layout entries for each relationship, used while both its ends keep their position. */
	routes: Map<string, SavedLayout>;
}

/**
 * applySavedLayout imports saved positions and bends. It places new nodes
 * around the saved ones, and returns the relationships it routed automatically.
 * boundaries names the boundary a proposed node belongs to: a new one is never
 * drawn on the outline of another boundary. An undefined result leaves
 * placement to the caller's automatic layout, and proposed unused.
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
	const drawn = ({id, x, y}: Box) => drawnBox(graph.nodesMap.get(id), {x, y});
	const placed: Box[] = Array.from(placedIDs, id => {
		const node = graph.nodesMap.get(id);
		const position = loaded.layout[id] as Position;
		return {id, x: position.x, y: position.y, width: node.width, height: node.height};
	});
	for (const [id, {x, y, boundary, covers}] of proposed?.nodes ?? []) {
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
	for (const edge of graph.edges) {
		if ([edge.from, edge.to].flatMap(nodesOf).every(node => placedIDs.has(node.id))) {
			Object.assign(layout, proposed?.routes.get(edge.id));
		}
	}
	const unplaced: UnplacedNode[] = graph.nodes()
		.filter(node => !placedIDs.has(node.id))
		.map(node => ({
			id: node.id,
			width: node.width,
			height: node.height,
			neighbors: graph.edges
				.filter(edge => edge.from === node || edge.to === node)
				.flatMap(edge => nodesOf(edge.from === node ? edge.to : edge.from))
				.map(({id}) => id),
		}));
	for (const [id, position] of placeNewNodes(placed, unplaced, direction, nodeGap)) {
		layout[id] = position;
	}
	// A new proposed node that is on the outline of a boundary it does not
	// belong to goes past every outline instead.
	for (const node of graph.nodes()) {
		const {x, y} = layout[node.id] as Position;
		Object.assign(node, {x, y});
	}
	const outlines = [...graph.groupsMap.values()].filter(group => group.nodes.length > 0)
		.map(group => ({group, box: {id: group.id, ...centerBox(groupOutline(group))}}));
	const modelIDs = new Set(graph.identities.nodes.map(node => node.id));
	const misplaced = unplaced.filter(({id}) => {
		const node = graph.nodesMap.get(id);
		return !modelIDs.has(id) && outlines.some(({group, box}) =>
			!encloses(group, boundaries?.get(node)) && boxesOverlap(uncenterBox(box), drawnBox(node, node)));
	});
	const others = graph.nodes().filter(node => !misplaced.some(({id}) => id === node.id))
		.map(node => ({id: node.id, ...centerBox(drawnBox(node, node))}));
	// Each one is placed by the box it is drawn in, whose center can differ from its own.
	const boxes = new Map(misplaced.map(({id}) => [id, centerBox(drawnBox(graph.nodesMap.get(id), {x: 0, y: 0}))]));
	const moved = misplaced.map(node => ({...node, width: boxes.get(node.id).width, height: boxes.get(node.id).height}));
	for (const [id, {x, y}] of placeNewNodes([...others, ...outlines.map(({box}) => box)], moved, direction, nodeGap)) {
		const position = {x: x - boxes.get(id).x, y: y - boxes.get(id).y};
		layout[id] = position;
		Object.assign(graph.nodesMap.get(id), position);
	}
	const bent = new Set<string>();
	for (const [id, bend] of bendsApart(graph)) {
		if (!("e-" + id in layout) && !("e-" + id + "-deleted" in layout)) {
			layout["e-" + id] = [{...bend, auto: true}];
			bent.add(id);
		}
	}
	graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0]);
	return bent;
}

/** encloses tells whether end is inner or has it inside. */
function encloses(end: Node | Group, inner: Node | Group | undefined): boolean {
	return end === inner || isGroup(end) && end.nodes.some(member => encloses(member, inner));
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
