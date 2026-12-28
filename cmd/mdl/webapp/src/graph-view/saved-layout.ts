// A saved spatial view keeps its positions and routes in the editor and SVG.
import type {GraphData, Group, LayoutDirection} from "./graph";
import {boxesOverlap, uncenterBox} from "./intersect";
import {
	Box, loadSavedLayout, parallelBends, placeNewNodes, Position, SavedLayout, UnplacedNode,
} from "../viewer/identity";

/** nodeGap separates new nodes from the saved arrangement. */
const nodeGap = 80;

/** edgeGap separates relationships between the same pair of nodes. */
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
 * around the saved ones and returns the relationships it routed automatically.
 * An undefined result leaves placement to the caller's automatic layout, and
 * proposed unused.
 */
export function applySavedLayout(
	graph: GraphData,
	saved: SavedLayout | undefined,
	direction: LayoutDirection = graph.layoutOptions.direction ?? "DOWN",
	proposed?: ProposedLayout,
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
	const placed: Box[] = Array.from(placedIDs, id => {
		const node = graph.nodesMap.get(id);
		const position = loaded.layout[id] as Position;
		return {id, x: position.x, y: position.y, width: node.width, height: node.height};
	});
	for (const [id, {x, y, boundary, covers}] of proposed?.nodes ?? []) {
		const node = graph.nodesMap.get(id);
		const box: Box = {id, x, y, width: node.width, height: node.height};
		if (placed.some(other => !covers.has(other.id) && boxesOverlap(uncenterBox(other), uncenterBox(box)))) {
			continue;
		}
		layout[id] = {x, y};
		placed.push(box);
		placedIDs.add(id);
		boundary?.nodes.push(node);
	}
	for (const edge of graph.edges) {
		if (placedIDs.has(edge.from.id) && placedIDs.has(edge.to.id)) {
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
				.filter(edge => edge.from.id === node.id || edge.to.id === node.id)
				.map(edge => edge.from.id === node.id ? edge.to.id : edge.from.id),
		}));
	for (const [id, position] of placeNewNodes(placed, unplaced, direction, nodeGap)) {
		layout[id] = position;
	}
	const bent = new Set<string>();
	const centers = new Map(graph.nodes().map(node => [node.id, layout[node.id] as Position]));
	for (const [id, bend] of bendsApart(graph, centers)) {
		if (!("e-" + id in layout) && !("e-" + id + "-deleted" in layout)) {
			layout["e-" + id] = [{...bend, auto: true}];
			bent.add(id);
		}
	}
	graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0]);
	return bent;
}

/** bendsApart proposes distinct routes for relationships between the same nodes. */
export function bendsApart(graph: GraphData, centers: Map<string, Position>): Map<string, Position> {
	const links = graph.edges.map(edge => ({id: edge.id, from: edge.from.id, to: edge.to.id}));
	return parallelBends(links, centers, edgeGap);
}
