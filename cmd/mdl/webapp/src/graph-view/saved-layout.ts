// A saved spatial view keeps its positions and routes in the editor and SVG.
import {type GraphData, type Group, groupOutline, type LayoutDirection, type Node} from "./graph";
import {boxesOverlap, centerBox, uncenterBox} from "./intersect";
import {drawnBox} from "./shapes";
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
		layout[id] = {x: x - boxes.get(id).x, y: y - boxes.get(id).y};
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

/** encloses tells whether a boundary is inner or has it inside. */
function encloses(group: Group, inner: Group | undefined): boolean {
	return group === inner || group.nodes.some(member => "nodes" in member && encloses(member, inner));
}

/** bendsApart proposes distinct routes for relationships between the same nodes. */
export function bendsApart(graph: GraphData, centers: Map<string, Position>): Map<string, Position> {
	const links = graph.edges.map(edge => ({id: edge.id, from: edge.from.id, to: edge.to.id}));
	return parallelBends(links, centers, edgeGap);
}
