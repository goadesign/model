// This file draws what a page lays over a diagram: badges, difference marks,
// emphasis, selection and the look of proposals. Each function redraws its
// overlay from scratch on a drawn graph, so calling it again with other data
// replaces what it drew before.
//
// Nodes and relationships are styled by different functions because the
// editor draws a relationship again, as a new element, each time one of its
// nodes moves: styleRelationshipsAndNotes runs again then, and leaves nodes
// alone. It styles the outlines too, which are drawn again in the same way.
//
// Badges and difference marks are drawn in a layer of their own, above the
// nodes, and never inside a node: the size of a node is measured from what
// its group contains, and that size decides where relationships attach and
// how the diagram is laid out.

import {resetInheritedTextStyles} from "../graph-view/constants";
import {create} from "../graph-view/svg-create";
import {GraphData, Group, Node} from "../graph-view/graph";
import {markedOutline, markedStrokeAttribute, markedStrokeSource} from "../graph-view/viewport-presentation";
import {Badge, DiffMark} from "./types";

/** diffLabels spells out each difference so that color is never the only cue. */
const diffLabels: Record<DiffMark, string> = {
	added: "+ Added",
	changed: "~ Changed",
	removed: "− Removed",
};

/** diffClasses lists the class a node or relationship gets for each difference. */
const diffClasses = Object.keys(diffLabels).map(mark => `mdl-diff-${mark}`);

/** RelationshipStyles is what a page lays over the relationships of a diagram, by graph ID. */
export interface RelationshipStyles {
	/** proposed lists the relationships that are proposals rather than part of the model. */
	proposed: ReadonlySet<string>;
	/** marks holds the difference of each marked relationship. */
	marks: ReadonlyMap<string, DiffMark>;
	/** highlighted lists the relationships to emphasize. */
	highlighted: ReadonlySet<string>;
	/** selected names the selected edges, including all uses of a selected model relationship. */
	selected?: ReadonlySet<string>;
}

const layerClass = "mdl-overlays";
const pillHeight = 26;
const pillInset = 8;

/** elementsOf returns the nodes and the outlines of the drawing, which a page may both name. */
function elementsOf(graph: GraphData): (Node | Group)[] {
	return [...graph.nodes(), ...graph.groupsMap.values()].filter(element => element.ref);
}

/** applyBadges draws the badge of each node at its top right corner. */
export function applyBadges(graph: GraphData, badges: Map<string, Badge>): void {
	const layer = overlayLayer(graph);
	removeAll(layer, "g.mdl-badge");
	for (const node of elementsOf(graph)) {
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
 * applyDiffMarks labels each marked node at its top left corner and tags it
 * with a class per difference.
 */
export function applyDiffMarks(graph: GraphData, marks: ReadonlyMap<string, DiffMark>): void {
	const layer = overlayLayer(graph);
	removeAll(layer, "g.mdl-diff-mark");
	for (const node of elementsOf(graph)) {
		node.ref.classList.remove(...diffClasses);
		const mark = marks.get(node.id);
		if (!mark) {
			continue;
		}
		node.ref.classList.add(`mdl-diff-${mark}`);
		layer.append(drawPill(diffLabels[mark], node.id, "left", "mdl-diff-mark", `mdl-diff-mark-${mark}`));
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
		const node = graph.end(pill.dataset.node);
		if (!node) {
			pill.remove();
			continue;
		}
		const half = node.width / 2 - Number(pill.dataset.width) / 2 - pillInset;
		const x = node.x + (pill.dataset.side === "right" ? half : -half);
		pill.setAttribute("transform", `translate(${x}, ${node.y - node.height / 2})`);
	}
}

/** clearViewerOverlays removes the page's marks from an export copy. */
export function clearViewerOverlays(copy: SVGSVGElement): void {
	copy.classList.remove("mdl-dim-unhighlighted");
	removeAll(copy, `g.${layerClass}, title.mdl-diff-title`);
	for (const item of copy.querySelectorAll(".node, .group, .edge, .sequence-note")) {
		item.classList.remove("selected", "mdl-selected", "mdl-highlighted", ...diffClasses);
	}
}

/** applyHighlights emphasizes the given nodes and draws the rest dimmed when requested. */
export function applyHighlights(graph: GraphData, ids: ReadonlySet<string>, dimUnhighlighted = false): void {
	graph.svg.classList.toggle("mdl-dim-unhighlighted", dimUnhighlighted && ids.size > 0);
	for (const node of graph.nodes()) {
		node.ref.classList.toggle("mdl-highlighted", ids.has(node.id));
	}
}

/**
 * applySelection makes the page's element the only selected one, and shows its
 * relationships. A bend selected by an earlier click is released, so that it
 * does not move with that element. It refreshes the paint of marked node
 * borders.
 */
export function applySelection(graph: GraphData, id: string | undefined): void {
	for (const element of elementsOf(graph)) {
		if (Boolean(element.selected) !== (element.id === id)) {
			graph.setNodeSelected(element, element.id === id);
		}
	}
	for (const bend of graph.edgeVertices.values()) {
		if (bend.selected) {
			graph.setBendSelected(bend, false);
		}
	}
	const paintMarkedStrokes = graph.svg.hasAttribute(markedStrokeAttribute);
	for (const node of graph.nodes()) {
		if (paintMarkedStrokes) {
			const marked = Boolean(node.selected) || node.ref.classList.contains("mdl-highlighted") ||
				diffClasses.some(mark => node.ref.classList.contains(mark));
			paintMarkedOutline(node.ref.querySelector(".nodeBorder"), marked);
		}
	}
}

/** markProposed tags the nodes that are proposals rather than part of the model. */
export function markProposed(graph: GraphData, ids: ReadonlySet<string>): void {
	for (const node of graph.nodes()) {
		node.ref.classList.toggle("mdl-proposed", ids.has(node.id));
	}
}

/**
 * styleRelationshipsAndNotes draws differences, emphasis and selection for
 * relationship lines, sequence notes and outlines. Lines and outlines are
 * restyled after they are redrawn when a node moves or layout changes.
 */
export function styleRelationshipsAndNotes(graph: GraphData, styles: RelationshipStyles): void {
	const paintMarkedStrokes = graph.svg.hasAttribute(markedStrokeAttribute);
	const style = (ref: SVGGElement, id: string, border: string) => {
		const classes = ref.classList;
		const highlighted = styles.highlighted.has(id);
		const selected = styles.selected?.has(id) ?? false;
		classes.toggle("mdl-proposed", styles.proposed.has(id));
		classes.toggle("mdl-highlighted", highlighted);
		classes.toggle("mdl-selected", selected);
		const mark = styles.marks.get(id);
		classes.remove(...diffClasses);
		removeAll(ref, "title.mdl-diff-title");
		if (mark) {
			classes.add(`mdl-diff-${mark}`);
			const title = create.element("title", {}, "mdl-diff-title");
			title.textContent = diffLabels[mark];
			ref.append(title);
		}
		if (paintMarkedStrokes) {
			paintMarkedOutline(ref.querySelector(border), Boolean(mark) || highlighted || selected);
		}
	};
	for (const edge of graph.edges) {
		style(edge.ref, edge.id, "path.edge");
	}
	for (const group of graph.groupsMap.values()) {
		if (group.ref) {
			style(group.ref, group.id, "rect");
		}
	}
	for (const step of graph.sequence ?? []) {
		if (step.kind === "note") {
			style(step.ref, step.id, "rect.sequence-note-border");
		}
	}
}

/**
 * paintMarkedOutline adds the visible stroke to the shape whose original
 * stroke still handles pointer hits and carries any arrowhead. The visible
 * outline shares the shape's geometry and never handles input.
 */
function paintMarkedOutline(source: SVGElement, marked: boolean): void {
	const previous = source.nextElementSibling;
	const painted = previous?.classList.contains(markedOutline) ? previous : null;
	source.classList.toggle(markedStrokeSource, marked);
	if (!marked) {
		painted?.remove();
		return;
	}
	if (painted) {
		return;
	}
	const outline = source.cloneNode(false) as SVGElement;
	outline.setAttribute("class", markedOutline);
	outline.setAttribute("aria-hidden", "true");
	outline.removeAttribute("id");
	outline.removeAttribute("marker-end");
	source.after(outline);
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
	resetInheritedTextStyles(probe);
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
