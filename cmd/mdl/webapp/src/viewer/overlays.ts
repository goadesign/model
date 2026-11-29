// This file draws what a page lays over a diagram: badges, difference marks,
// emphasis and selection. Each function redraws its overlay from scratch on
// a drawn graph, so calling it again with other data replaces what it drew
// before.
//
// Badges and difference marks are drawn in a layer of their own, above the
// nodes, and never inside a node: the size of a node is measured from what
// its group contains, and that size decides where relationships attach and
// how the diagram is laid out.

import {create} from "../graph-view/svg-create";
import {GraphData} from "../graph-view/graph";
import {Badge, DiffMark} from "./types";

/** diffLabels spells out each difference so that color is never the only cue. */
const diffLabels: Record<DiffMark, string> = {
	added: "+ Added",
	changed: "~ Changed",
	removed: "− Removed",
};

const layerClass = "mdl-overlays";
const pillHeight = 26;
const pillInset = 8;

/** applyBadges draws the badge of each node at its top right corner. */
export function applyBadges(graph: GraphData, badges: Map<string, Badge>): void {
	const layer = overlayLayer(graph);
	removeAll(layer, "g.mdl-badge");
	for (const node of graph.nodes()) {
		const badge = badges.get(node.id);
		if (!badge) {
			continue;
		}
		const pill = drawPill(badge.label, node.id, "right", "mdl-badge", `mdl-tone-${badge.tone}`);
		if (badge.detail) {
			const title = create.element("title");
			title.textContent = badge.detail;
			pill.append(title);
		}
		layer.append(pill);
	}
	positionOverlays(graph);
}

/**
 * applyDiffMarks labels each marked node at its top left corner and tags
 * marked nodes and edges with a class per difference.
 */
export function applyDiffMarks(graph: GraphData, marks: Map<string, DiffMark>): void {
	const layer = overlayLayer(graph);
	removeAll(layer, "g.mdl-diff-mark");
	const classes = Object.keys(diffLabels).map(mark => `mdl-diff-${mark}`);
	for (const node of graph.nodes()) {
		node.ref.classList.remove(...classes);
		const mark = marks.get(node.id);
		if (!mark) {
			continue;
		}
		node.ref.classList.add(`mdl-diff-${mark}`);
		layer.append(drawPill(diffLabels[mark], node.id, "left", "mdl-diff-mark", `mdl-diff-mark-${mark}`));
	}
	for (const edge of graph.edges) {
		edge.ref.classList.remove(...classes);
		removeAll(edge.ref, "title.mdl-diff-title");
		const mark = marks.get(edge.id);
		if (!mark) {
			continue;
		}
		edge.ref.classList.add(`mdl-diff-${mark}`);
		// A title takes no room, so it does not change the size of the edge.
		const title = create.element("title", {}, "mdl-diff-title");
		title.textContent = diffLabels[mark];
		edge.ref.append(title);
	}
	positionOverlays(graph);
}

/**
 * positionOverlays moves every badge and difference mark to the corner of
 * its node. Callers run it again whenever nodes may have moved.
 */
export function positionOverlays(graph: GraphData): void {
	const layer = graph.svg.querySelector<SVGGElement>(`g.${layerClass}`);
	if (!layer) {
		return;
	}
	for (const pill of layer.querySelectorAll<SVGGElement>("g[data-node]")) {
		const node = graph.nodesMap.get(pill.dataset.node);
		if (!node) {
			pill.remove();
			continue;
		}
		const half = node.width / 2 - Number(pill.dataset.width) / 2 - pillInset;
		const x = node.x + (pill.dataset.side === "right" ? half : -half);
		pill.setAttribute("transform", `translate(${x}, ${node.y - node.height / 2})`);
	}
}

/**
 * removeOverlayLayer removes the layer of badges and marks from the drawing.
 * The functions that draw them create it again when needed.
 */
export function removeOverlayLayer(graph: GraphData): void {
	graph.svg.querySelector(`g.${layerClass}`)?.remove();
}

/** applyHighlights emphasizes the given nodes and edges and no others. */
export function applyHighlights(graph: GraphData, ids: ReadonlySet<string>): void {
	for (const node of graph.nodes()) {
		node.ref.classList.toggle("mdl-highlighted", ids.has(node.id));
	}
	for (const edge of graph.edges) {
		edge.ref.classList.toggle("mdl-highlighted", ids.has(edge.id));
	}
}

/** applySelection shows the node or edge with the given ID as the only selection. */
export function applySelection(graph: GraphData, id: string | undefined): void {
	for (const node of graph.nodes()) {
		if (Boolean(node.selected) !== (node.id === id)) {
			graph.setNodeSelected(node, node.id === id);
		}
	}
	for (const edge of graph.edges) {
		edge.ref.classList.toggle("mdl-selected", edge.id === id);
	}
}

/** markProposed tags the nodes and edges that are proposals rather than part of the model. */
export function markProposed(graph: GraphData, ids: ReadonlySet<string>): void {
	for (const node of graph.nodes()) {
		node.ref.classList.toggle("mdl-proposed", ids.has(node.id));
	}
	for (const edge of graph.edges) {
		edge.ref.classList.toggle("mdl-proposed", ids.has(edge.id));
	}
}

/** overlayLayer returns the layer drawn above the nodes, creating it once per drawing. */
function overlayLayer(graph: GraphData): SVGGElement {
	const zoom = graph.svg.querySelector("g.zoom");
	let layer = zoom.querySelector<SVGGElement>(`:scope > g.${layerClass}`);
	if (!layer) {
		layer = create.element("g", {}, layerClass) as SVGGElement;
		zoom.append(layer);
	}
	return layer;
}

/**
 * drawPill builds a rounded label sized to its text, with the given classes.
 * It records the node and the corner it belongs to; positionOverlays places it.
 */
function drawPill(label: string, nodeID: string, side: "left" | "right", ...classes: string[]): SVGGElement {
	const group = create.element("g") as SVGGElement;
	group.classList.add(...classes);
	const text = create.element("text", {
		"font-size": "14",
		"font-weight": "600",
		"dominant-baseline": "central",
		"text-anchor": "middle",
	}) as SVGTextElement;
	text.textContent = label;
	// The text must be in the document to be measured with the font it is
	// drawn with.
	const probe = create.element("svg", {width: "0", height: "0"}) as SVGSVGElement;
	probe.append(text);
	document.body.append(probe);
	const width = Math.ceil(text.getBBox().width) + 20;
	probe.remove();

	const background = create.element("rect", {
		x: String(-width / 2),
		y: String(-pillHeight / 2),
		width: String(width),
		height: String(pillHeight),
		rx: String(pillHeight / 2),
	});
	group.append(background, text);
	group.dataset.node = nodeID;
	group.dataset.side = side;
	group.dataset.width = String(width);
	return group;
}

/** removeAll removes the descendants of root that match the selector. */
function removeAll(root: Element, selector: string): void {
	root.querySelectorAll(selector).forEach(element => element.remove());
}
