import {addExportFont, arrowMarkerID, defs} from "./defs";
import {create, setPosition, wrapText} from "./svg-create";
import {drawnBox, shapeLabelOffsetY, shapes} from "./shapes";
import {
	boxesOverlap,
	cabDistance,
	centerBox,
	insideBox,
	intersectPolylineBox,
	nearestBorderPoint,
	project,
	scaleBox,
	Segment,
	uncenterBox
} from "./intersect";
import {autoLayout, LayoutOptions, validateCurrentLayout} from "./layout";
import {clearViewportPresentation} from "./viewport-presentation";
import {drawSequence, SequenceStep} from "./sequence";
import {measureSVGText} from "./svg-text";
import {Undo} from "./undo";
import {
	ADD_LABEL_VERTEX,
	ADD_VERTEX,
	DEL_VERTEX,
	DESELECT,
	findShortcut,
	REDO,
	SELECT_ALL,
	UNDO,
	ZOOM_100,
	ZOOM_FIT,
	ZOOM_IN,
	ZOOM_OUT
} from "../shortcuts";
import {
	Point,
	BBox,
	NodeStyle,
	EdgeStyle,
	DEFAULT_EDGE_STYLE,
	DEFAULT_NODE_STYLE,
	SVG_STYLES,
	SVG_PADDING,
	DEFAULT_GRID_SIZE,
	applyStyle,
	resetInheritedTextStyles
} from "./constants";
import {
	calculateEdgeVertices,
	createEdgePath,
} from "./edge-utils";
import {
	buildNodeContent,
	layoutNodeContent,
	NodeContentLayout
} from "./node-content";
import {ValidatedLayout} from "./geometry";
import {Identities, isPosition, tokenLayout} from "../viewer/identity";
import {labelBox, placePositionedLabels} from "./positioned-layout";
import {bendsApart} from "./saved-layout";


// Point and BBox interfaces are now imported from constants

export interface Group extends BBox {
	id: string;
	/** key is the stable identifier the design gives the element drawn as this boundary, if any. */
	key?: string;
	/** tags are the model style tags of the element whose boundary this is. */
	tags?: string;
	name: string;
	nodes: (Node | Group)[];
	selected?: boolean;
	ref?: SVGGElement;
	/** intersect returns where a line from p meets the outline as it is drawn. */
	intersect: (p: Point) => Point;
	style: NodeStyle;
	layoutBounds?: BBox;
	layoutTitleBounds?: BBox;
	/**
	 * box is set while the boundary replaces a node of the model, which it does
	 * around elements proposed inside that node. It holds the position the
	 * layout has for the node, if any, to draw it there again without them.
	 */
	box?: {x?: number; y?: number};
}

export interface NodeLink {
	href: string;
	exportHref: string;
}

export type LayoutDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export interface Node extends BBox {
	id: string;
	/** tags are the model style tags of the element. */
	tags?: string;
	title: string;
	sub: string;
	description: string;

	ref?: SVGGElement;
	selected?: boolean;

	intersect: (p: Point) => Point

	style: NodeStyle
	link?: NodeLink
	contentLayout: NodeContentLayout
}

// NodeStyle interface is now imported from constants

// EdgeStyle interface is now imported from constants

// Default styles are now imported from constants
const defaultEdgeStyle = DEFAULT_EDGE_STYLE;
const defaultNodeStyle = DEFAULT_NODE_STYLE;
const minimumManualZoom = 0.1;
const maximumManualZoom = 5;
/** edgeLabelGap separates the label of an edge from its line. */
export const edgeLabelGap = 12;
/** groupPadding separates the outline of a boundary from its members. */
const groupPadding = 25;
/**
 * containedShapes lists the shapes the outline of a model's boundary makes room
 * for past the width and height of their node. Other shapes, such as a circle,
 * can be drawn over the outline: making room for them would stretch it over its
 * neighbors in diagrams that are already arranged. A boundary that replaces a
 * box is not in those diagrams, and makes room for every shape.
 */
const containedShapes = new Set(["hexagon", "robot"]);

// Edge and EdgeVertex interfaces are now defined in edge-utils.ts
// Using local interfaces for compatibility with existing code
export interface Edge {
	id: string;
	/** tags are the model style tags of the relationship. */
	tags?: string;
	label: string;
	/** from and to are the elements it connects: each is drawn as a node, or as a boundary around its members. */
	from: Node | Group;
	to: Node | Group;
	/** vertices are its bends and label anchor in drawing order; a straight relationship has none. */
	vertices: EdgeVertex[];
	ref?: SVGGElement;
	style: EdgeStyle;
	initVertex: (p: Point) => EdgeVertex;
	userDeletedVertices?: boolean; // Track if user explicitly deleted vertices
	labelVertex?: EdgeVertex; // ELK-calculated label position (separate from routing vertices)
	labelBounds?: BBox;
	layoutSections?: Point[][];
	layoutLabelBounds?: BBox;
}

interface EdgeVertex extends Point {
	id: string
	selected?: boolean
	edge: Edge
	ref?: SVGElement
	label?: boolean
	auto?: boolean
}

interface SavedEdgePoint extends Point {
	label?: boolean;
	auto?: boolean;
}

interface Layout {
	[k: string]: Point | SavedEdgePoint[] | boolean
}

/** graphCount numbers the graphs created in this page; each GraphData uses it once for its idPrefix. */
let graphCount = 0

export class GraphData {
	id: string;
	name: string;
	nodesMap: Map<string, Node>;
	edges: Edge[];
	edgeVertices: Map<string, EdgeVertex>
	groupsMap: Map<string, Group>;
	metadata: any;
	/** nameOnly lays out the view around titles and draws unlabeled relationship paths. */
	readonly nameOnly: boolean;
	/** sequence holds the ordered occurrences whose layout is fixed by their order. */
	sequence?: SequenceStep[];
	/** layoutOptions holds the view's settings for automatic arrangements. */
	layoutOptions: Omit<LayoutOptions, "compactLayout"> = {};
	validatedLayout?: ValidatedLayout;
	/**
	 * identities lists, for each node and edge, its ID, its key and the IDs it
	 * used to have. The graph is built and drawn with IDs; saved layouts name
	 * a node or edge by its key when it has one, so that renaming it keeps
	 * its position.
	 */
	identities: Identities = {nodes: [], edges: []};
	/**
	 * heldRoutes holds the layout entries of the relationships that are in
	 * identities but not in edges, because the drawing already shows the calls
	 * they summarize. Saving returns them as they came, for when one is drawn
	 * again. An automatic layout discards them with every other route.
	 */
	private heldRoutes: Layout = {};
	/** temporaryBends identifies the single bends that follow their endpoints until edited. */
	private temporaryBends = new Set<string>();
	/**
	 * confirmLeave makes the editor ask for confirmation before the page is
	 * left with changes that were not saved. A page that saves each change
	 * as it happens turns it off.
	 */
	confirmLeave = true;
	/**
	 * pageShortcuts makes the editor handle its keyboard shortcuts wherever
	 * the keyboard is in the page, which suits a page that only shows the
	 * editor. A page that shows a diagram among other content turns it off
	 * and handles the keys it wants on the diagram itself.
	 */
	pageShortcuts = true;
	/**
	 * selectOnDrag lets the editor select a node or bend when a drag starts
	 * outside its selection. The viewer can move that target while keeping
	 * the selection it shows to its embedding page.
	 */
	selectOnDrag = true;
	/**
	 * touchDrags tells, when a finger presses the drawing, whether it drags
	 * there as the mouse and a pen do: it moves nodes and bends, pans, or draws
	 * the selection box. A page that turns it off leaves fingers to the
	 * browser, which scrolls and zooms the page with them. A tap selects
	 * either way, through its click. The page sets the CSS touch-action of the
	 * drawing to match: pinch-zoom while touches drag, so that one finger
	 * stays with the drawing and two fingers still zoom the page.
	 */
	touchDrags: () => boolean = () => true;
	/**
	 * arrangeListener is told how the user arranges the drawing: each time a
	 * drag moved nodes or bends, and once more, with settled true, when that
	 * drag was released or taken back, or when a click added a bend. The page
	 * around the drawing sets it to follow the moves and to save the layout.
	 */
	arrangeListener: (settled: boolean) => void = () => {};
	/**
	 * spentPointers holds the pointers of the last press that was dragged or
	 * cancelled, two at most: its own, and the one whose press cancelled it.
	 * The click one of them still causes activates nothing. A pointer leaves
	 * the list with that click or when it presses again. The list stays with
	 * the drawing when its handlers are attached again.
	 */
	spentPointers: number[] = [];
	/**
	 * svg is the element this graph draws into. Each graph has its own element,
	 * so several graphs on one page never change each other's drawing, zoom, or
	 * export. It carries no document-wide id; exportSVG adds id "graph" to the copy.
	 */
	readonly svg: SVGSVGElement;
	/**
	 * idPrefix starts every id this graph writes into its live svg, for example
	 * "g2-arrow" or "g2-" plus a model element id, so two graphs in one page never
	 * share an id. exportSVG removes it, so saved files keep the plain ids.
	 */
	readonly idPrefix: string;
	/** selectListener receives the selected node in the editor; buildGraph sets it. */
	selectListener: (n: Node) => void;
	private _undo: Undo<Layout>;
	private _gridVisible: boolean = false;
	private _snapToGrid: boolean = true;
	private _gridSize: number = 25;
	private _skipAutoFit: boolean = false;

	constructor(id?: string, name?: string, nameOnly = false) {
		this.id = id;
		this.name = name;
		this.nameOnly = nameOnly;
		if (nameOnly) {
			this.layoutOptions = {nodeSpacing: 24, layerSpacing: 24, edgeSpacing: 12};
		}

		this.edges = [];
		this.edgeVertices = new Map;
		this.nodesMap = new Map;
		this.groupsMap = new Map;
		this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		resetInheritedTextStyles(this.svg);
		this.idPrefix = `g${++graphCount}-`;

		this._undo = new Undo<Layout>(
			this.id,
			() => this.exportLayout(true),
			(lo) => this.importLayout(lo, true)
		)
	}

	// after the graph model is build using addNode, addEdge etc, initialize
	init(layout?: Layout) {
		layout && this.importLayout(layout)
		this._undo = new Undo<Layout>(
			this.id,
			() => this.exportLayout(true),
			(lo) => this.importLayout(lo, true)
		)
		if (this._undo.length()) {
			this.importLayout(this._undo.currentState())
		}
		
		// Save initial state so first action is undoable
		this._undo.beforeChange()
		this._undo.change()
	}

	addNode(id: string, label: string, sub: string, description: string, style: NodeStyle, link?: NodeLink, tags?: string) {
		if (this.nodesMap.has(id)) throw Error('duplicate node: ' + id)
		const nodeStyle = {...defaultNodeStyle, ...style};
		const shape = (nodeStyle.shape || 'Box').toLowerCase();
		const minimumWidth = 280;
		const minimumHeight = shape === 'person' ? 240 : 180;
		const wrapWidth = this.nameOnly ? minimumWidth : Math.max(minimumWidth, nodeStyle.width || 0);
		const fontSize = nodeStyle.fontSize || 22;
		const contentLayout = this.nameOnly
			? layoutNodeContent(label, "", "", wrapWidth, fontSize, {...nodeStyle, icon: undefined})
			: layoutNodeContent(label, sub, description, wrapWidth, fontSize, nodeStyle);
		const width = this.nameOnly ? contentLayout.minimumWidth : wrapWidth;
		let height = this.nameOnly
			? contentLayout.minimumHeight
			: Math.max(minimumHeight, nodeStyle.height || 0, contentLayout.minimumHeight);

		// Some shapes shift labels down to reserve visual space for an icon,
		// header, or curved edge. Grow until the shifted content also fits.
		for (let i = 0; i < 20; i++) {
			const requiredHeight = contentLayout.minimumHeight +
				Math.abs(shapeLabelOffsetY(shape, width, height));
			if (requiredHeight <= height + 0.1) {
				break;
			}
			height = requiredHeight;
		}

		const n: Node = {
			id, title: label, sub, description, style: nodeStyle, tags,
			x: 0, y: 0, width, height, intersect: null, link, contentLayout
		}
		this.nodesMap.set(n.id, n)
	}

	nodes() {
		return Array.from(this.nodesMap.values())
	}

	/** end returns the node or the boundary with the given ID, which an edge can connect. */
	end(id: string): Node | Group | undefined {
		return this.nodesMap.get(id) ?? this.groupsMap.get(id)
	}

	/** addEdge connects two nodes or boundaries, which must have been added before it. */
	addEdge(id: string, fromNode: string, toNode: string, label: string, vertices: Point[], style: EdgeStyle, tags?: string) {
		vertices && vertices.forEach((p, i) => {
			const v = p as EdgeVertex
			v.id = `v-${id}-${i}`
			this.edgeVertices.set(v.id, v)
		})
		// Deterministic vertex IDs.
		//
		// `mdl svg` renders diagrams headlessly and saves the resulting SVG. If we
		// generate random vertex IDs, the SVG changes on every run even when the
		// underlying model and layout are unchanged. Use a stable hash instead.
		const fnv1a36 = (input: string) => {
			let h = 0x811c9dc5
			for (let i = 0; i < input.length; i++) {
				h ^= input.charCodeAt(i)
				h = Math.imul(h, 0x01000193)
			}
			return (h >>> 0).toString(36)
		}
		const stableVertexID = (edgeID: string, p: Point) => {
			const x = (p as any).x
			const y = (p as any).y
			return `v-${edgeID}-a-${fnv1a36(`${edgeID}:${x}:${y}`)}`
		}
		const initVertex = (p: Point) => {
			const v = p as EdgeVertex
			if (!v.id) {
				v.id = stableVertexID(edge.id, p)
				this.edgeVertices.set(v.id, v)
			}
			v.edge = edge
			return p as EdgeVertex
		}
		const edge = {
			id,
			tags,
			from: this.end(fromNode),
			to: this.end(toNode),
			label: this.nameOnly ? "" : label,
			vertices: [] as EdgeVertex[],
			style: {...defaultEdgeStyle, ...style},
			initVertex,
			userDeletedVertices: false
		}
		this.edges.push(edge)
		if (vertices) {
			edge.vertices = vertices.map(p => edge.initVertex(p))
		}
		return edge
	}

	addGroup(id: string, name: string, nodesOrGroups: string[], style: NodeStyle, key?: string, tags?: string) {
		if (this.groupsMap.has(id)) {
			console.error(`Group exists: ${id} ${name}`)
			return
		}
		const group: Group = {
			id, key, name, tags, x: null, y: null, width: null, height: null,
			nodes: nodesOrGroups.map(k => {
				const n = this.end(k)
				if (!n) console.error(`Node or group ${k} not found for group ${id} "${name}"`)
				return n
			}).filter(Boolean),
			intersect: p => nearestBorderPoint(group, p),
			style
		}
		this.groupsMap.set(id, group)
	}

	/** drawAsBoundary replaces a node by a boundary, still without members. The edges of the node then end on the outline. */
	drawAsBoundary(node: Node, key: string): Group {
		this.nodesMap.delete(node.id)
		this.addGroup(node.id, node.title, [], {}, key, node.tags)
		const group = this.groupsMap.get(node.id)
		group.box = {}
		this.edges.forEach(edge => {
			if (edge.from === node) edge.from = group
			if (edge.to === node) edge.to = group
		})
		return group
	}

	// private rebuildNode(node: Node) {
	// 	const p = node.ref.parentElement;
	// 	p.removeChild(node.ref)
	// 	node.ref = buildNode(node, this)
	// 	p.appendChild(node.ref)
	// 	this.redrawEdges(node)
	// 	this.redrawGroups(node)
	// }

	setNodeSelected(node: Node | Group, selected: boolean) {
		node.selected = selected
		selected ?
			node.ref.classList.add('selected') :
			node.ref.classList.remove('selected')
		this.updateEdgesSel()
	}

	/** setBendSelected shows a bend as selected or not. A drag of one selected item moves every selected bend too. */
	setBendSelected(bend: EdgeVertex, selected: boolean) {
		bend.selected = selected
		bend.ref.classList.toggle('selected', selected)
	}

	/** updateEdgesSel shows the relationships of the selected elements as theirs. */
	private updateEdgesSel() {
		this.edges.forEach(e => e.ref.classList.toggle('selected', hasSelectedEnd(e)))
	}

	/** clearResolvedLayout returns drawing to manual mode after any user edit. */
	private clearResolvedLayout() {
		this.validatedLayout = undefined
		this.edges.forEach(edge => {
			edge.layoutSections = undefined
			edge.layoutLabelBounds = undefined
		})
		this.groupsMap.forEach(group => {
			group.layoutBounds = undefined
			group.layoutTitleBounds = undefined
		})
	}

	moveNode(n: Node, x: number, y: number, disableSnap: boolean = false, skipUndo: boolean = false) {
		if (!n) return
		
		// Apply snap-to-grid if enabled and not explicitly disabled
		if (this._snapToGrid && !disableSnap) {
			const snapped = this.snapToGrid(x, y);
			x = snapped.x;
			y = snapped.y;
		}
		
		if (n.x == x && n.y == y) return
		
		if (!skipUndo) {
			this._undo.beforeChange()
		}
		this.clearResolvedLayout()
		n.x = x;
		n.y = y;
		setPosition(n.ref, x, y)
		if (skipUndo) {
			this.redrawGroups()
			this.redrawEdges(n)
		} else {
			this.redrawPositioned()
			this._undo.change()
		}
	}

	/**
	 * moveEdgeVertex moves a bend for the user, by a drag, a key, an alignment
	 * or a distribution. The bend is then the user's, no longer an automatic
	 * one. A call that leaves the bend in its place changes nothing.
	 */
	moveEdgeVertex(v: EdgeVertex, x: number, y: number, disableSnap: boolean = false, skipUndo: boolean = false) {
		
		if (this._snapToGrid && !disableSnap) {
			const snapped = this.snapToGrid(x, y);
			x = snapped.x;
			y = snapped.y;
		}
		// Use exact coordinates (no rounding needed with modern grid system)
		
		if (v.x == x && v.y == y) return
		if (!skipUndo) {
			this._undo.beforeChange()
		}
		this.clearResolvedLayout()
		v.x = x;
		v.y = y;
		v.auto = false
		if (skipUndo) {
			this.redrawEdge(v.edge)
		} else {
			this.redrawPositioned()
			this._undo.change()
		}
	}

	/**
	 * holdArrangement begins a drag of nodes or bends, which is one change to
	 * undo however long it takes. It records how the drawing is arranged:
	 * where its nodes and bends are, which bends the automatic layout placed,
	 * and the routes, labels and group boxes that layout resolved, which
	 * moving a node clears. One of the two functions it returns ends the
	 * drag: keep leaves the drawing as it is by then, and putBack arranges and
	 * draws it as recorded, which leaves nothing to undo.
	 */
	holdArrangement(): {keep: () => void; putBack: () => void} {
		this._undo.begin()
		const validated = this.validatedLayout
		const nodes = this.nodes().map(node => ({node, x: node.x, y: node.y}))
		const vertices = [...this.edgeVertices.values()].map(vertex => ({vertex, x: vertex.x, y: vertex.y, auto: vertex.auto}))
		const edges = this.edges.map(edge => ({edge, sections: edge.layoutSections, labelBounds: edge.layoutLabelBounds}))
		const groups = [...this.groupsMap.values()].map(group => ({
			group,
			bounds: group.layoutBounds,
			titleBounds: group.layoutTitleBounds,
			box: {x: group.x, y: group.y, width: group.width, height: group.height},
		}))
		const putBack = () => {
			this.validatedLayout = validated
			for (const {node, x, y} of nodes) {
				node.x = x
				node.y = y
				setPosition(node.ref, x, y)
			}
			for (const {vertex, x, y, auto} of vertices) {
				vertex.x = x
				vertex.y = y
				vertex.auto = auto
			}
			for (const {group, bounds, titleBounds, box} of groups) {
				group.layoutBounds = bounds
				group.layoutTitleBounds = titleBounds
				Object.assign(group, box)
			}
			this.redrawGroups()
			for (const {edge, sections, labelBounds} of edges) {
				edge.layoutSections = sections
				edge.layoutLabelBounds = labelBounds
				this.redrawEdge(edge)
			}
			this._undo.drop()
		}
		return {keep: () => {
			this.redrawPositioned()
			this._undo.end()
		}, putBack}
	}

	moveSelected(dx: number, dy: number, disableSnap: boolean = false) {
		this.nodes().forEach(n => n.selected && this.moveNode(n, n.x + dx, n.y + dy, disableSnap, false))
		this.edgeVertices.forEach(v => v.selected && this.moveEdgeVertex(v, v.x + dx, v.y + dy, disableSnap, false))
	}

	insertEdgeVertex(edge: Edge, p: Point, pos: number, isLabel: boolean) {
		this._undo.beforeChange()
		this.clearResolvedLayout()
		const v = edge.initVertex(p)
		v.selected = true
		if (isLabel) { // when shift down, make it label position
			edge.vertices.forEach(v => v.label = false)
			v.label = true
		}
		edge.vertices.splice(pos - 1, 0, v)
		this.redrawPositioned()
		this._undo.change()
	}

	deleteEdgeVertex(v: EdgeVertex) {
		this._undo.beforeChange()
		this.clearResolvedLayout()
		
		const index = v.edge.vertices.indexOf(v)
		if (index >= 0) {
			v.edge.vertices.splice(index, 1)
			this.edgeVertices.delete(v.id)
			
			// Mark that user explicitly deleted vertices from this edge
			v.edge.userDeletedVertices = true
		}
		
		this.redrawPositioned()
		this._undo.change()
	}

	changed() {
		return this._undo.changed()
	}

	undo() {
		this._undo.undo()
	}

	redo() {
		this._undo.redo()
	}

	// moves the entire graph to be aligned top-left of the drawing area
	// used to bring back to visible the nodes that end up at negative coordinates
	alignTopLeft() {
		const contentBounds = this.calculateContentBounds()
		const padding = 100 // Reasonable padding for viewport
		
		const offsetX = -contentBounds.x + padding
		const offsetY = -contentBounds.y + padding
		
		// Set flag to prevent React useEffect from calling fitToView during this operation
		this._skipAutoFit = true
		
		this._undo.beforeChange()
		
		this.nodesMap.forEach(node => {
			this.moveNode(node, node.x + offsetX, node.y + offsetY, true, true) // Disable snap and undo during reset
		})
		
		// The bends go with the drawing: one the layout placed stays automatic.
		this.edgeVertices.forEach(vertex => {
			vertex.x += offsetX
			vertex.y += offsetY
			this.redrawEdge(vertex.edge)
		})
		this.redrawPositioned()
		
		this._undo.change()
		
		// DON'T clear view state here - let resetPanTransform handle it to avoid React useEffect recursion
	}
	
	// Reset pan transform to (0,0) while preserving zoom
	resetPanTransform() {
		const currentZoom = getZoom(this)
		const zoomGroup = this.svg.querySelector('g.zoom') as SVGGElement
		if (zoomGroup) {
			zoomGroup.setAttribute('transform', `scale(${currentZoom}) translate(0, 0)`)
			updatePanningOptimized(this)
		}
		
		// Clear view state so this reset is not overridden
		clearViewState(this)
		
		// Reset the skip auto fit flag after reset is complete
		this._skipAutoFit = false
	}
	
	// Check if auto-fit should be skipped (used by React useEffect)
	shouldSkipAutoFit(): boolean {
		return this._skipAutoFit
	}

	// Reset view to default state: 100% zoom, centered at origin
	resetView() {
		const zoomGroup = this.svg.querySelector('g.zoom') as SVGGElement
		if (zoomGroup) {
			// Reset to 100% zoom, centered at origin
			zoomGroup.setAttribute('transform', 'scale(1) translate(0, 0)')
			updatePanning(this)
		}
		
		// Clear any saved view state so this reset position is not overridden
		clearViewState(this)
	}

	/**
	 * redrawEdges draws the edges of a moved node again, and every edge that
	 * ends on a boundary: the outlines were drawn again before it.
	 */
	private redrawEdges(n: Node) {
		this.edges.forEach(e => [e.from, e.to].some(end => end === n || isGroup(end)) && this.redrawEdge(e))
	}

	redrawEdge(e: Edge, label?: BBox) {
		const p = e.ref.parentElement;
		p.removeChild(e.ref)
		e.ref = buildEdge(e, this, label)
		p.append(e.ref)
	}

	/** redrawGroups draws every outline again. It runs before the edges that end on one are drawn. */
	private redrawGroups() {
		this.groupsMap.forEach(group => {
			const p = group.ref.parentElement
			p.removeChild(group.ref)
			buildGroup(group, this, this.edges)
			p.append(group.ref)
		})
	}

	/** redrawPositioned derives the outlines, routes and labels once for a settled arrangement. */
	private redrawPositioned() {
		if (this.validatedLayout || this.sequence) return
		this.spaceParallelEdges()
		this.redrawGroups()
		const labels = positionedLabels(this)
		this.edges.forEach(edge => this.redrawEdge(edge, labels.get(edge)))
	}

	/** isTemporaryBend reports whether a bend was generated and has never been edited. */
	private isTemporaryBend(edge: Edge): boolean {
		return this.temporaryBends.has(edge.id) && edge.vertices.length === 1 && edge.vertices[0].auto === true
	}

	/** spaceParallelEdges separates parallel routes without a retained layout or an authored bend. */
	spaceParallelEdges(): Set<string> {
		const added = new Set<string>()
		const bends = bendsApart(this)
		for (const edge of this.edges) {
			const point = bends.get(edge.id)
			if (!point || edge.userDeletedVertices || edge.layoutSections) continue
			if (this.isTemporaryBend(edge)) {
				Object.assign(edge.vertices[0], point)
			} else if (edge.vertices.length === 0 && (
				isGroup(edge.from) || isGroup(edge.to) || edge.from.x !== edge.to.x || edge.from.y !== edge.to.y
			)) {
				const vertex = edge.initVertex(point)
				vertex.auto = true
				edge.vertices = [vertex]
				this.temporaryBends.add(edge.id)
				added.add(edge.id)
			}
		}
		return added
	}

	/** exportSVG validates the arrangement and serializes a copy of the drawing. */
	exportSVG(clearOverlays?: (copy: SVGSVGElement) => void) {
		if (!this.sequence && !this.validatedLayout) {
			this.validatedLayout = validateCurrentLayout(this)
		}
		// Get the original SVG
		const originalSvg = this.svg
		const elastic = originalSvg.querySelector('rect.elastic')
		
		// Clone the SVG for export (completely separate from the live one)
		const exportSvg = originalSvg.cloneNode(true) as SVGSVGElement
		clearViewportPresentation(exportSvg)
		clearOverlays?.(exportSvg)
		// Standalone files keep the ids saved files have always used: the root id
		// "graph", written before the other root attributes as in earlier files,
		// and this graph's own ids without the live idPrefix.
		const rootAttributes = Array.from(exportSvg.attributes)
		rootAttributes.forEach(attr => exportSvg.removeAttributeNode(attr))
		exportSvg.setAttribute('id', 'graph')
		rootAttributes.forEach(attr => exportSvg.setAttributeNode(attr))
		this.removeIdPrefix(exportSvg)
		addExportFont(exportSvg)

		// Standalone SVGs navigate to sibling view files instead of editor routes.
		exportSvg.querySelectorAll('a.nodeLink[data-export-href]').forEach(link => {
			link.setAttribute('href', link.getAttribute('data-export-href') || '')
			link.removeAttribute('data-export-href')
		})
		
		// Remove elastic element from export
		const exportElastic = exportSvg.querySelector('rect.elastic')
		if (exportElastic) {
			exportElastic.remove()
		}
		
		// Use the drawn bounds for a sequence. Spatial exports use the
		// validated bounds, which include the routed relationship labels.
		const contentBounds = this.sequence ? this.calculateContentBounds() : this.validatedLayout.bounds
		
		// Add padding around content
		const padding = 50
		
		// Calculate final export dimensions (always positive)
		const exportWidth = contentBounds.width + (padding * 2)
		const exportHeight = contentBounds.height + (padding * 2)
		
		// Calculate offset to move content to start at (padding, padding) within the export area
		const offsetX = -contentBounds.x + padding
		const offsetY = -contentBounds.y + padding
		
		// Apply export positioning to the cloned SVG elements
		const exportZoomGroup = exportSvg.querySelector('g.zoom') as SVGGElement
		if (exportZoomGroup) {
			// Reset zoom to 1 and apply offset transform to position content properly
			exportZoomGroup.setAttribute('transform', `scale(1) translate(${offsetX}, ${offsetY})`)
		}
		
		// Set proper viewBox and dimensions for export - viewBox always starts at (0,0)
		exportSvg.setAttribute('viewBox', `0 0 ${exportWidth} ${exportHeight}`)
		exportSvg.setAttribute('width', String(exportWidth))
		exportSvg.setAttribute('height', String(exportHeight))
		
		// Add required SVG namespace for browser compatibility
		exportSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
		
		// Inject metadata with current layout
		const script = document.createElement('script')
		script.setAttribute('type', 'application/json')
		const metadata = !this.nameOnly && !this.sequence
			? {...this.metadata, layout: tokenLayout(this.exportLayout(), this.identities)}
			: this.metadata
		script.append('<![CDATA[' + escapeCdata(JSON.stringify(metadata, null, 2)) + ']]>')
		exportSvg.insertBefore(script, exportSvg.firstChild)
		
		// Get the export SVG as string
		const src = exportSvg.outerHTML
		
		// No restoration needed since we never touched the original SVG!
		return src
	}

	/**
	 * removeIdPrefix rewrites the export copy's ids and url(#…) references that
	 * name this graph's own elements back to their saved names, for example
	 * "g2-arrow" to "arrow" and "url(#g2-arrow)" to "url(#arrow)". The renderer
	 * writes no #… links, so href values (image URLs) are never rewritten, and
	 * user-authored node links (a.nodeLink) are left exactly as written.
	 */
	private removeIdPrefix(svg: SVGSVGElement) {
		const prefix = this.idPrefix
		const reference = `url(#${prefix}`
		svg.querySelectorAll('*').forEach(el => {
			if (el.matches('a.nodeLink')) return
			for (const attr of Array.from(el.attributes)) {
				if (attr.name === 'id' && attr.value.startsWith(prefix)) {
					attr.value = attr.value.slice(prefix.length)
				} else if (attr.localName !== 'href' && attr.value.startsWith(reference)) {
					attr.value = 'url(#' + attr.value.slice(reference.length)
				}
			}
		})
	}

	// Calculate the actual bounds of all content including nodes, edges, and groups
	calculateContentBounds(): BBox {
		if (this.sequence) {
			return this.svg.querySelector<SVGGElement>("g.zoom").getBBox();
		}
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
		
		// Process nodes (including their actual dimensions)
		this.nodes().forEach(node => {
			const left = node.x - node.width / 2
			const right = node.x + node.width / 2
			const top = node.y - node.height / 2
			const bottom = node.y + node.height / 2
			
			minX = Math.min(minX, left)
			maxX = Math.max(maxX, right)
			minY = Math.min(minY, top)
			maxY = Math.max(maxY, bottom)
		})
		
		// Process edge vertices (much faster than complex label calculations)
		this.edgeVertices.forEach(vertex => {
			minX = Math.min(minX, vertex.x - 5)
			maxX = Math.max(maxX, vertex.x + 5)
			minY = Math.min(minY, vertex.y - 5)
			maxY = Math.max(maxY, vertex.y + 5)
		})
		
		// Process groups
		this.groupsMap.forEach(group => {
			const left = group.x - group.width / 2
			const right = group.x + group.width / 2
			const top = group.y - group.height / 2
			const bottom = group.y + group.height / 2
			
			minX = Math.min(minX, left)
			maxX = Math.max(maxX, right)
			minY = Math.min(minY, top)
			maxY = Math.max(maxY, bottom)
		})
		
		// Process edges (simplified - just endpoints and vertices, skip complex label calculations)
		this.edges.forEach(edge => {
			// Edge endpoints
			minX = Math.min(minX, edge.from.x - 10, edge.to.x - 10)
			maxX = Math.max(maxX, edge.from.x + 10, edge.to.x + 10)
			minY = Math.min(minY, edge.from.y - 10, edge.to.y - 10)
			maxY = Math.max(maxY, edge.from.y + 10, edge.to.y + 10)
			
			// Edge vertices (if any)
			edge.vertices.forEach(vertex => {
				minX = Math.min(minX, vertex.x - 10)
				maxX = Math.max(maxX, vertex.x + 10)
				minY = Math.min(minY, vertex.y - 10)
				maxY = Math.max(maxY, vertex.y + 10)
			})
			
			// Simplified label bounds (avoid expensive path calculations)
			if (edge.label && edge.label.trim()) {
				// Just use approximate center between from and to nodes
				const centerX = (edge.from.x + edge.to.x) / 2
				const centerY = (edge.from.y + edge.to.y) / 2
				const approxLabelSize = edge.label.length * 10 + 50 // Rough estimate
				
				minX = Math.min(minX, centerX - approxLabelSize)
				maxX = Math.max(maxX, centerX + approxLabelSize)
				minY = Math.min(minY, centerY - 25)
				maxY = Math.max(maxY, centerY + 25)
			}
		})
		
		// Handle empty graph
		if (minX === Infinity) {
			return { x: 0, y: 0, width: 100, height: 100 }
		}
		
		return {
			x: minX,
			y: minY,
			width: maxX - minX,
			height: maxY - minY
		}
	}



	/**
	 * exportLayout records node positions and persisted bends. Parallel lanes
	 * follow their endpoints until edited. Undo also records empty routes so
	 * restoring a snapshot clears bends added since that snapshot.
	 */
	exportLayout(full = false) {
		const ret: Layout = {}
		this.nodes().forEach(n => ret[n.id] = {x: n.x, y: n.y})
		this.groupsMap.forEach(({id, box}) => {
			if (box?.x !== undefined) ret[id] = {x: box.x, y: box.y}
		})
		this.edges.forEach(e => {
			if (e.userDeletedVertices) ret[`e-${e.id}-deleted`] = true
			const bends = this.isTemporaryBend(e) ? [] : e.vertices
			const lst = bends.map(v => ({
				x: v.x,
				y: v.y,
				label: v.label,
				auto: v.auto,
			}))
			if (lst.length || full) {
				ret[`e-${e.id}`] = lst
			}
		})
		return Object.assign(ret, this.heldRoutes)
	}

	setSaved() {
		this._undo.setSaved()
	}

	importLayout(layout: Layout, rerender = false) {
		this.clearResolvedLayout()
		this.heldRoutes = {}
		const drawn = new Set(this.edges.map(edge => edge.id))
		const held = new Set(this.identities.edges.filter(({id}) => !drawn.has(id))
			.flatMap(({id}) => [`e-${id}`, `e-${id}-deleted`]))
		for (const edge of this.edges) edge.userDeletedVertices = false
		for (const [k, v] of Object.entries(layout)) {
			const n = this.nodesMap.get(k) ?? this.groupsMap.get(k)?.box
			if (n) {
				const point = requiredSavedPoint(k, v)
				n.x = point.x
				n.y = point.y
				continue
			}
			if (held.has(k)) {
				this.heldRoutes[k] = v
				continue
			}
			// A position is the entry of a node, whatever its name looks
			// like: a node may be keyed "e-mail" or "cache-deleted".
			if (k.endsWith('-deleted') && !isPosition(v)) {
				const edgeId = k.slice(2, -8); // Remove 'e-' prefix and '-deleted' suffix
				const edge = this.edges.find(candidate => candidate.id === edgeId)
				if (!edge || v !== true) {
					throw new Error(`invalid deleted-edge layout entry ${k}`)
				}
				edge.userDeletedVertices = true
				continue
			}
			if (k.startsWith('e-') && !isPosition(v)) {
				const edge = this.edges.find(candidate => candidate.id === k.slice(2))
				if (!edge || !Array.isArray(v)) {
					throw new Error(`invalid edge layout entry ${k}`)
				}
				this.setBends(edge, v.map((saved, index) => requiredSavedPoint(`${k}[${index}]`, saved)))
				continue
			}
			throw new Error(`layout contains unknown element ${k}`)
		}
		for (const node of this.nodes()) {
			if (!(node.id in layout)) {
				throw new Error(`layout is missing node ${node.id}`)
			}
		}
		if (rerender) {
			this.nodes().forEach(n => setPosition(n.ref, n.x, n.y))
			this.redrawPositioned()
		}
	}

	/** setBends installs points on this drawing's edge without keeping the caller's objects. */
	private setBends(edge: Edge, points: readonly SavedEdgePoint[]) {
		this.temporaryBends.delete(edge.id)
		for (const vertex of edge.vertices) this.edgeVertices.delete(vertex.id)
		edge.vertices = points.map(({x, y, label, auto}) => {
			const vertex = edge.initVertex({x, y})
			vertex.label = label
			vertex.auto = auto
			return vertex
		})
	}

	/** placeModelFrom transfers the arrangement to the same view without its proposals. */
	placeModelFrom(drawn: GraphData) {
		// Adding proposals can turn a system box into a boundary. Removing that
		// boundary changes what routes must go around and where they can end.
		const keepGeometry = drawn.validatedLayout && this.nodes().every(node => drawn.nodesMap.has(node.id))
		for (const node of this.nodes()) {
			let placed: Partial<Point> | undefined = drawn.nodesMap.get(node.id)
			const boundary = drawn.groupsMap.get(node.id)
			if (boundary?.box) {
				// A newly placed boundary has no saved box position. The export
				// puts its system at the center of its drawn members.
				placed = boundary.box.x === undefined ? centerBox(groupContents(boundary)) : boundary.box
			}
			if (placed?.x === undefined || placed.y === undefined) {
				throw new Error(`the drawing has no position for model node ${node.id}`)
			}
			Object.assign(node, {x: placed.x, y: placed.y})
		}
		if (keepGeometry) {
			for (const group of this.groupsMap.values()) {
				const live = drawn.groupsMap.get(group.id)
				if (live?.layoutBounds) {
					const {x, y, width, height, layoutBounds, layoutTitleBounds} = live
					Object.assign(group, {x, y, width, height, layoutBounds, layoutTitleBounds})
				}
			}
		}
		const edges = new Map(drawn.edges.map(edge => [edge.id, edge]))
		for (const retained of this.edges) {
			const live = edges.get(retained.id)
			if (!live) throw new Error(`the drawing has no model edge ${retained.id}`)
			if (!drawn.isTemporaryBend(live)) this.setBends(retained, live.vertices)
			retained.userDeletedVertices = live.userDeletedVertices
			if (keepGeometry) {
				retained.layoutSections = live.layoutSections
				retained.layoutLabelBounds = live.layoutLabelBounds
			}
		}
		this.heldRoutes = {...drawn.heldRoutes}
	}

	async autoLayout(options?: LayoutOptions) {
		const auto = await autoLayout(this, options)
		this._undo.beforeChange()

		for (const placedNode of auto.nodes) {
			const node = this.nodesMap.get(placedNode.id)
			if (!node) {
				throw new Error(`layout contains unknown node ${placedNode.id}`)
			}
			node.x = placedNode.x
			node.y = placedNode.y
			setPosition(node.ref, node.x, node.y)
		}

		for (const placedGroup of auto.groups) {
			const group = this.groupsMap.get(placedGroup.id)
			if (!group) {
				throw new Error(`layout contains unknown group ${placedGroup.id}`)
			}
			group.layoutBounds = placedGroup.bounds
			group.layoutTitleBounds = placedGroup.titleBounds
			group.x = placedGroup.bounds.x + placedGroup.bounds.width / 2
			group.y = placedGroup.bounds.y + placedGroup.bounds.height / 2
			group.width = placedGroup.bounds.width
			group.height = placedGroup.bounds.height
			if (group.box) {
				// A saved layout puts the middle of the members here again. A long name
				// makes their outline wider on both sides: it stays in the room it has now.
				const {x, y} = centerBox(groupContents(group))
				const room = Math.max(0, group.width - groupOutline(group).width) / 2
				group.box = {x: Math.min(group.x + room, Math.max(group.x - room, x)), y}
			}
		}

		for (const placedEdge of auto.edges) {
			const edge = this.edges.find(candidate => candidate.id === placedEdge.id)
			if (!edge) {
				throw new Error(`layout contains unknown edge ${placedEdge.id}`)
			}
			for (const vertex of edge.vertices) {
				this.edgeVertices.delete(vertex.id)
			}
			edge.layoutSections = placedEdge.sections
			edge.layoutLabelBounds = placedEdge.labelBounds
			edge.vertices = interiorRoutePoints(placedEdge.sections).map(point => {
				const vertex = edge.initVertex(point)
				vertex.auto = true
				return vertex
			})
			edge.userDeletedVertices = false
		}

		this.heldRoutes = {}
		this.temporaryBends.clear()
		this.validatedLayout = auto.validated
		this.redrawGroups()
		this.edges.forEach(edge => this.redrawEdge(edge))
		this.fitToView()
		this._undo.change()
	}

	alignSelectionV() {
		const lst: Point[] = this.nodes().filter(n => n.selected)
		lst.push(...Array.from(this.edgeVertices.values()).filter(v => v.selected))
		let minY = Math.min(...lst.map(p => p.y))
		this.nodesMap.forEach(n => n.selected && this.moveNode(n, n.x, minY, false, false))
		this.edgeVertices.forEach(v => v.selected && this.moveEdgeVertex(v, v.x, minY, false, false))
	}

	alignSelectionH() {
		const lst: Point[] = this.nodes().filter(n => n.selected)
		lst.push(...Array.from(this.edgeVertices.values()).filter(v => v.selected))
		let minX = Math.min(...lst.map(p => p.x))
		this.nodesMap.forEach(n => n.selected && this.moveNode(n, minX, n.y, false, false))
		this.edgeVertices.forEach(v => v.selected && this.moveEdgeVertex(v, minX, v.y, false, false))
	}

	distributeSelectionH() {
		const selectedNodes = this.nodes().filter(n => n.selected)
		const selectedVertices = Array.from(this.edgeVertices.values()).filter(v => v.selected)
		
		if (selectedNodes.length + selectedVertices.length < 3) return // Need at least 3 elements to distribute
		
		this._undo.beforeChange()
		
		// Combine and sort by X coordinate
		const allElements = [...selectedNodes, ...selectedVertices]
		allElements.sort((a, b) => a.x - b.x)
		
		const minX = allElements[0].x
		const maxX = allElements[allElements.length - 1].x
		const spacing = (maxX - minX) / (allElements.length - 1)
		
		// Distribute elements evenly between leftmost and rightmost
		allElements.forEach((element, index) => {
			const newX = minX + (index * spacing)
			if ('title' in element) {
				// It's a Node
				this.moveNode(element as Node, newX, element.y, false, true)
			} else {
				// It's an EdgeVertex
				this.moveEdgeVertex(element as EdgeVertex, newX, element.y, false, true)
			}
		})
		this.redrawPositioned()
		this._undo.change()
	}

	distributeSelectionV() {
		const selectedNodes = this.nodes().filter(n => n.selected)
		const selectedVertices = Array.from(this.edgeVertices.values()).filter(v => v.selected)
		
		if (selectedNodes.length + selectedVertices.length < 3) return // Need at least 3 elements to distribute
		
		this._undo.beforeChange()
		
		// Combine and sort by Y coordinate
		const allElements = [...selectedNodes, ...selectedVertices]
		allElements.sort((a, b) => a.y - b.y)
		
		const minY = allElements[0].y
		const maxY = allElements[allElements.length - 1].y
		const spacing = (maxY - minY) / (allElements.length - 1)
		
		// Distribute elements evenly between topmost and bottommost
		allElements.forEach((element, index) => {
			const newY = minY + (index * spacing)
			if ('title' in element) {
				// It's a Node
				this.moveNode(element as Node, element.x, newY, false, true)
			} else {
				// It's an EdgeVertex
				this.moveEdgeVertex(element as EdgeVertex, element.x, newY, false, true)
			}
		})
		this.redrawPositioned()
		this._undo.change()
	}

	/**
	 * resize adapts the drawing to the current size of the element that
	 * contains it, keeping the zoom and position. Pages call it when that
	 * element changes size.
	 */
	resize() {
		updatePanning(this)
	}

	/**
	 * fitToView zooms and pans so that the whole drawing shows in the element
	 * that contains the svg, centered with up to 40 pixels of padding, at a zoom
	 * no larger than 2 and no smaller than minZoom. A drawing that does not
	 * fit at minZoom is shown at minZoom: centered on an axis where it fits,
	 * and with its top or left edge at the padding on an axis where it does
	 * not, so that it reads from its start. The editor keeps the default;
	 * the embeddable viewer sets a readable minimum for the initial view and
	 * drops that minimum when the user requests the whole diagram.
	 */
	fitToView(minZoom = minimumManualZoom) {
		const {bounds: contentBounds, width: viewportWidth, height: viewportHeight, padding, scale} = viewportFit(this)
		
		// Handle edge case where there's no content
		if (contentBounds.width === 0 || contentBounds.height === 0) {
			return
		}
		
		const finalZoom = Math.max(Math.min(scale, 2), minZoom)
		
		// Calculate content center in drawing coordinates
		const contentCenterX = contentBounds.x + contentBounds.width / 2
		const contentCenterY = contentBounds.y + contentBounds.height / 2
		
		// Calculate viewport center in screen coordinates
		const viewportCenterX = viewportWidth / 2
		const viewportCenterY = viewportHeight / 2
		
		// Calculate translation needed to center content in viewport
		// With translate(x,y) scale(zoom), translation is in screen coordinates.
		// Centering puts the left (top) edge of the content at the padding or
		// beyond when the content fits on that axis, and before it when it
		// does not: the larger of the two translations centers what fits and
		// aligns the rest to its left (top) edge.
		const translateX = Math.max(
			viewportCenterX - (contentCenterX * finalZoom),
			padding - contentBounds.x * finalZoom,
		)
		const translateY = Math.max(
			viewportCenterY - (contentCenterY * finalZoom),
			padding - contentBounds.y * finalZoom,
		)
		
		// Apply zoom and translation transform
		const zoomGroup = this.svg.querySelector('g.zoom') as SVGGElement
		if (zoomGroup) {
			zoomGroup.setAttribute('transform', `translate(${translateX}, ${translateY}) scale(${finalZoom})`)
		}
		
		// Update panning
		updatePanning(this)
		
		// Save view state so this fit position is preserved after reload
		saveViewState(this)
	}

	// Save current layout state for restoration
	private saveLayoutState(): Layout {
		return this.exportLayout(true) // Include all vertices for complete state
	}

	// Restore layout state
	private restoreLayoutState(state: Layout) {
		this.importLayout(state, true) // Rerender after restoring
	}

	// Grid functionality
	isGridVisible(): boolean {
		return this._gridVisible;
	}

	isSnapToGrid(): boolean {
		return this._snapToGrid;
	}

	getGridSize(): number {
		return this._gridSize;
	}

	toggleGrid() {
		this._gridVisible = !this._gridVisible;
		this.updateGridDisplay();
		// Force toolbar update by dispatching a custom event
		window.dispatchEvent(new CustomEvent('gridStateChanged'));
	}

	toggleSnapToGrid() {
		this._snapToGrid = !this._snapToGrid;
		// Force toolbar update by dispatching a custom event
		window.dispatchEvent(new CustomEvent('gridStateChanged'));
	}

	snapAllToGrid() {
		if (!this._snapToGrid) return;
		
		this._undo.beforeChange();
		this.nodes().forEach(node => {
			const snappedX = Math.round(node.x / this._gridSize) * this._gridSize;
			const snappedY = Math.round(node.y / this._gridSize) * this._gridSize;
			this.moveNode(node, snappedX, snappedY, false, true);
		});
		this.redrawPositioned();
		this._undo.change();
	}

	// Helper method to snap a point to grid
	private snapToGrid(x: number, y: number): { x: number, y: number } {
		return {
			x: Math.round(x / this._gridSize) * this._gridSize,
			y: Math.round(y / this._gridSize) * this._gridSize
		};
	}

	updateGridDisplay() {
		const svg = this.svg;

		// Remove existing grid pattern and background
		const existingGrid = svg.querySelector(`#${this.idPrefix}grid-pattern`);
		if (existingGrid) {
			existingGrid.remove();
		}

		const existingGridRect = svg.querySelector(`#${this.idPrefix}grid-background`);
		if (existingGridRect) {
			existingGridRect.remove();
		}

		if (!this._gridVisible) return;

		// Create grid pattern in defs
		let defs = svg.querySelector('defs');
		if (!defs) {
			defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
			svg.insertBefore(defs, svg.firstChild);
		}

		const pattern = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
		pattern.id = `${this.idPrefix}grid-pattern`;
		pattern.setAttribute('width', this._gridSize.toString());
		pattern.setAttribute('height', this._gridSize.toString());
		pattern.setAttribute('patternUnits', 'userSpaceOnUse');

		const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
		path.setAttribute('d', `M ${this._gridSize} 0 L 0 0 0 ${this._gridSize}`);
		path.setAttribute('fill', 'none');
		path.setAttribute('stroke', '#d0d0d0');
		path.setAttribute('stroke-width', '1');
		path.setAttribute('opacity', '0.8');

		pattern.appendChild(path);
		defs.appendChild(pattern);

		// Create grid background rectangle
		const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
		rect.id = `${this.idPrefix}grid-background`;
		rect.setAttribute('x', '-10000');
		rect.setAttribute('y', '-10000');
		rect.setAttribute('width', '20000');
		rect.setAttribute('height', '20000');
		rect.setAttribute('fill', `url(#${this.idPrefix}grid-pattern)`);
		rect.setAttribute('pointer-events', 'none');

		// Insert grid as first child of zoom group so it transforms with content
		const zoomGroup = svg.querySelector('g.zoom');
		if (zoomGroup) {
			zoomGroup.insertBefore(rect, zoomGroup.firstChild);
		}
	}
}

/** interiorRoutePoints returns only the editable points between edge endpoints. */
function interiorRoutePoints(sections: Point[][]): Point[] {
	const route: Point[] = []
	for (const section of sections) {
		for (const point of section) {
			const previous = route[route.length - 1]
			if (!previous || previous.x !== point.x || previous.y !== point.y) {
				route.push(point)
			}
		}
	}
	return route.slice(1, -1)
}

/** requiredSavedPoint checks coordinates when reading saved editor layout data. */
function requiredSavedPoint(
	id: string,
	value: Point | SavedEdgePoint | SavedEdgePoint[] | boolean,
): SavedEdgePoint {
	if (
		typeof value !== 'object' ||
		Array.isArray(value) ||
		!Number.isFinite(value.x) ||
		!Number.isFinite(value.y)
	) {
		throw new Error(`layout entry ${id} must contain valid x and y coordinates`)
	}
	return value
}

function escapeCdata(code: string) {
	return code.replace(/]]>/g, ']]]>]><![CDATA[')
}



/**
 * buildGraph draws data into its own svg for the editor and attaches the
 * editor's mouse, wheel, and keyboard handling to that graph. Calling it again
 * for the same graph redraws the same svg and replaces the earlier handlers.
 * onNodeSelect receives the selected node; the caller places the returned svg.
 * A viewer can supply its own wheel zoom to match its zoom buttons.
 */
export const buildGraph = (
	data: GraphData,
	onNodeSelect: (n: Node) => void,
	dragMode: 'pan' | 'select',
	wheelZoom?: (current: number, direction: number) => number,
) => {
	const svg = data.svg
	svg.setAttribute('width', '100%')
	svg.setAttribute('height', '100%')
	document.body.append(svg) // make sure svg element is connected, we will measure texts sizes

	data.selectListener = onNodeSelect

	_buildGraph(data)
	const elasticEl = create.rect(300, 300, 50, 50, 0, 'elastic')
	svg.append(elasticEl)

	// Initialize grid display now that the zoom group exists
	data.updateGridDisplay()

	// Call addCursorInteraction with dragMode
	addCursorInteraction(data, dragMode, wheelZoom)

	return {
		svg,
		setZoom: (zoom: number) => setZoom(data, zoom),
	}
}

/** buildGraphView draws data into its own svg without editor handling and returns that svg. */
export const buildGraphView = (data: GraphData) => {
	const attached = data.svg.isConnected
	if (!attached) document.body.append(data.svg)
	try {
		_buildGraph(data)
	} finally {
		if (!attached) data.svg.remove()
	}
	return data.svg
}

const _buildGraph = (data: GraphData) => {
	// Every graph owns the reusable SVG definitions referenced by its drawn
	// elements, including relationship arrowheads, icons, and filters.
	data.svg.innerHTML = defs(data.idPrefix, data.edges.map(edge => edge.style.thickness))

	//toplevel groups
	const zoomG = create.element('g', {}, 'zoom') as SVGGElement
	const nodesG = create.element('g', {}, 'nodes') as SVGGElement
	const edgesG = create.element('g', {}, 'edges') as SVGGElement
	const groupsG = create.element('g', {}, 'groups') as SVGGElement
	zoomG.append(groupsG, edgesG, nodesG)

	if (data.sequence) {
		drawSequence(data.sequence, data.nodes(), data.idPrefix, nodesG, edgesG, groupsG, node => buildNode(node, data));
		data.svg.append(zoomG);
		return;
	}

	data.nodesMap.forEach((n) => {
		buildNode(n, data)
		nodesG.append(n.ref)
	})

	if (!data.validatedLayout) data.spaceParallelEdges()
	// An edge can end on an outline, which needs its position first.
	data.groupsMap.forEach((group) => {
		buildGroup(group, data, data.edges)
		groupsG.append(group.ref)
	})
	data.svg.append(zoomG)

	data.edges.forEach(edge => {
		edge.labelBounds = undefined
	})
	const labels = data.validatedLayout ? new Map<Edge, BBox>() : positionedLabels(data)
	data.edges.forEach(e => {
		buildEdge(e, data, labels.get(e))
		edgesG.append(e.ref)
	})
}

/** hasSelectedEnd reports whether a relationship belongs to a selected element, and so is highlighted with it. */
function hasSelectedEnd(edge: Edge): boolean {
	return Boolean(edge.from.selected || edge.to.selected)
}

/** buildEdge draws one relationship of data, using data's idPrefix for its ids and arrowhead. */
function buildEdge(edge: Edge, data: GraphData, positionedLabel?: BBox) {
	const g = create.element('g', {}, 'edge') as SVGGElement
	g.classList.toggle('selected', hasSelectedEnd(edge))
	g.setAttribute('id', data.idPrefix + edge.id)
	g.setAttribute('data-from', edge.from.id)
	g.setAttribute('data-to', edge.to.id)

	const vertices = edge.layoutSections
		? completeRoutePoints(edge.layoutSections)
		: calculateEdgeVertices(edge)
	if (!data.nameOnly) {
		if (positionedLabel) edge.layoutLabelBounds = positionedLabel
		const bounds = edge.layoutLabelBounds ?? labelBox(edge, vertices)
		const {bg, txt} = buildPlacedEdgeLabel(bounds, edge)
		edge.labelBounds = bounds
		g.append(bg, txt)
	}

	const path = createEdgePath(vertices)
	const marker = arrowMarkerID(data.idPrefix, edge.style.thickness)

	const p = create.path(path, {'marker-end': `url(#${marker})`}, 'edge')
	p.setAttribute('fill', 'none')
	p.setAttribute('stroke', edge.style.color)
	p.setAttribute('stroke-width', String(edge.style.thickness))
	p.setAttribute('stroke-linecap', 'round')
	edge.style.dashed && p.setAttribute('stroke-dasharray', '8')
	g.append(p)
	
	// Debug visualization removed - arrow issue fixed

	// drag handlers
	for (const p of edge.vertices) {
		const v = p as EdgeVertex
		v.ref = create.element('circle', {id: data.idPrefix + v.id, cx: p.x, cy: p.y, r: 7, fill: 'none'}, 'v-dot')
		v.selected && v.ref.classList.add('selected')
		v.auto && v.ref.classList.add('auto')
		g.append(v.ref)
	}

	edge.ref = g
	return g
}

/** positionedLabels resolves labels after the endpoint shapes and titles are drawn. */
function positionedLabels(data: GraphData): Map<Edge, BBox> {
	if (data.nameOnly) return new Map()
	const routes = new Map(data.edges.map(edge => [
		edge, edge.layoutSections ? completeRoutePoints(edge.layoutSections) : calculateEdgeVertices(edge),
	]))
	const obstacles = data.nodes().map(node => {
		const {x, y, width, height} = node.ref.getBBox()
		return {x: x + node.x, y: y + node.y, width, height}
	})
	for (const group of data.groupsMap.values()) {
		const title = group.ref?.querySelector("text")
		if (title) obstacles.push(title.getBBox())
	}
	return placePositionedLabels(routes, obstacles)
}

/** completeRoutePoints joins connected layout sections without duplicate points. */
function completeRoutePoints(sections: Point[][]): Point[] {
	const route: Point[] = []
	for (const section of sections) {
		for (const point of section) {
			const previous = route[route.length - 1]
			if (!previous || previous.x !== point.x || previous.y !== point.y) {
				route.push(point)
			}
		}
	}
	return route
}

/** buildPlacedEdgeLabel draws one label in the box chosen by layout. */
function buildPlacedEdgeLabel(bounds: BBox, edge: Edge) {
	const centerX = bounds.x + bounds.width / 2
	const centerY = bounds.y + bounds.height / 2
	const {txt} = create.textArea(
		edge.label,
		edge.style.width,
		edge.style.fontSize,
		false,
		centerX,
		bounds.y,
		'middle',
	)
	applyStyle(txt, SVG_STYLES.edgeText)
	txt.setAttribute('stroke', 'none')
	txt.setAttribute('font-size', String(edge.style.fontSize))
	txt.setAttribute('fill', edge.style.color)
	txt.setAttribute('data-field', 'label')
	const bg = create.rect(bounds.width, bounds.height, bounds.x, bounds.y)
	applyStyle(bg, SVG_STYLES.edgeRect)
	return {
		bg,
		txt,
	}
}

/** edgeLabelSize returns the size of the box that holds the label of an edge. */
export function edgeLabelSize({label, style}: Pick<Edge, "label" | "style">): {width: number; height: number} {
	const {dy, maxW} = wrapText(label, style.width, style.fontSize, false)
	return {width: maxW + style.fontSize, height: dy - style.fontSize / 2}
}

/** buildNode draws one element of data, using data's idPrefix for its id. */
function buildNode(n: Node, data: GraphData) {
	const g = create.element('g', {}, 'node') as SVGGElement
	g.setAttribute('id', data.idPrefix + n.id)
	n.selected && g.classList.add('selected')
	setPosition(g, n.x, n.y)
	const link = n.link
		? create.element('a', {
			href: n.link.href,
			'data-export-href': n.link.exportHref,
			'aria-label': `Open ${n.title}`,
		}, 'nodeLink') as SVGAElement
		: null
	const content = link || g
	if (link) {
		g.classList.add('linked')
		g.append(link)
	}

	// Ensure we use the correct shape from style, defaulting to Box
	const shapeType = n.style.shape || 'Box';
	const shapeFn = shapes[shapeType.toLowerCase()] || shapes.box
	const shape: SVGElement = shapeFn(content, n);

	shape.classList.add('nodeBorder')

	// Apply generic styles first
	applyStyle(shape, SVG_STYLES.nodeBorder)
	// Then apply tag-specific styles to override generic ones
	shape.setAttribute('fill', n.style.background)
	shape.setAttribute('stroke', n.style.stroke)
	shape.setAttribute('opacity', String(n.style.opacity))
	setBorderStyle(shape, n.style.border)

	const tg = buildNodeContent(n.contentLayout, n.style.color)
	const labelOffsetY = Number(content.getAttribute('label-offset-y')) || 0
	setPosition(tg, 0, labelOffsetY / 2)
	content.append(tg)

	// @ts-ignore
	g.__data = n;
	n.ref = g;

	return g
}


/** buildGroup draws one boundary of data around its members. Edges name it by its id, as they name a node. */
function buildGroup(group: Group, data: GraphData, edges: readonly Edge[] = []) {
	if (group.nodes.length == 0) {
		return
	}
	const g = create.element('g', {id: data.idPrefix + group.id}, 'group') as SVGGElement
	if (group.layoutBounds && group.layoutTitleBounds) {
		const bounds = group.layoutBounds
		const title = group.layoutTitleBounds
		const rect = create.rect(bounds.width, bounds.height, bounds.x, bounds.y)
		applyStyle(rect, SVG_STYLES.groupRect)
		group.style.stroke && rect.setAttribute('stroke', group.style.stroke)
		group.style.background && rect.setAttribute('fill', group.style.background)
		const text = create.text(group.name, {
			x: title.x,
			y: title.y,
			'dominant-baseline': 'hanging',
		})
		applyStyle(text, SVG_STYLES.groupText)
		group.style.color && text.setAttribute('fill', group.style.color)
		g.append(rect, text)
		group.ref = g
		return
	}

	const bb = groupOutline(group, edges)
	const r = create.rect(bb.width, bb.height, bb.x, bb.y)
	Object.assign(group, centerBox(bb))
	applyStyle(r, SVG_STYLES.groupRect)
	group.style.stroke && r.setAttribute('stroke', group.style.stroke)
	group.style.background && r.setAttribute('fill', group.style.background)

	const txt = create.text(group.name, {x: bb.x + groupPadding, y: bb.y + bb.height - SVG_STYLES.groupText["font-size"]})
	applyStyle(txt, SVG_STYLES.groupText)
	group.style.color && txt.setAttribute('fill', group.style.color)

	g.append(r, txt)
	group.ref = g
}

/** isGroup tells a boundary from a node. */
export function isGroup(member: Node | Group): member is Group {
	return "nodes" in member
}

/** encloses tells whether end is inner or has it inside. */
export function encloses(end: Node | Group, inner: Node | Group | undefined): boolean {
	return end === inner || isGroup(end) && end.nodes.some(member => encloses(member, inner))
}

/**
 * groupContents returns the box around the members of a boundary where they are
 * now, from its top left corner. The boundary has members.
 */
export function groupContents(group: Group, edges: readonly Edge[] = []): BBox {
	const boxes = group.nodes.map(member => isGroup(member) ? {...member, ...centerBox(groupOutline(member, edges))} : member).map(member =>
		group.box || containedShapes.has(member.style?.shape?.toLowerCase()) ? drawnBox(member, member) : uncenterBox(member))
	for (const edge of edges) {
		if (edge.from === group || edge.to === group || !encloses(group, edge.from) || !encloses(group, edge.to)) continue
		for (const {x, y} of edge.vertices) boxes.push({x, y, width: 0, height: 0})
	}
	const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y))
	return {
		x, y,
		width: Math.max(...boxes.map(box => box.x + box.width)) - x,
		height: Math.max(...boxes.map(box => box.y + box.height)) - y,
	}
}

/**
 * groupOutline returns the outline drawn around the members of a boundary
 * where they are now, from its top left corner. The outline of a boundary that
 * replaces a box holds all the boundary draws, its name included, with the
 * members in the middle.
 */
export function groupOutline(group: Group, edges: readonly Edge[] = []): BBox {
	const contents = groupContents(group, edges)
	const labelHeight = 30  // Space for the group label at bottom
	const width = Math.max(contents.width, 200, group.box ? groupNameWidth(group) : 0)
	return {
		x: contents.x - groupPadding - (group.box ? (width - contents.width) / 2 : 0),
		y: contents.y - groupPadding,
		width: width + groupPadding * 2,
		height: contents.height + groupPadding * 2 + labelHeight,
	}
}

/** groupNameWidth returns the width of the name drawn on an outline. */
function groupNameWidth({name}: Group): number {
	const {"font-size": size, "font-weight": weight, "font-family": family} = SVG_STYLES.groupText
	return measureSVGText(name, {"font-size": String(size), "font-weight": weight, "font-family": family}).width
}

function findClosestSegment(graph: GraphData, p: Point) {
	// find the closest point on a segment
	let fnd = {dst: Number.POSITIVE_INFINITY, pos: -1, edge: null as Edge, prj: null as Point}
	graph.edges.forEach(edge => {
		const pts = calculateEdgeVertices(edge)
		for (let i = 1; i < pts.length; i++) {
			const prj = project(p, pts[i - 1], pts[i])
			const dst = cabDistance(p, prj)
			if (dst > 50) continue
			if (dst < fnd.dst) {
				fnd = {dst, pos: i, prj, edge}
			}
		}
	})
	return fnd.edge ? fnd : null
}

/** mouseToDrawing converts a mouse event over data's svg to drawing coordinates. */
function mouseToDrawing(data: GraphData, e: MouseEvent): Point {
	// transform event coords to drawing coords
	const b = data.svg.getBoundingClientRect()
	const z = getZoom(data)
	
	// Get current pan transform
	const currentTransform = getCurrentTransform(data)
	
	// Convert screen coordinates to drawing coordinates accounting for zoom and pan
	// The transform values are in screen coordinates, so we need to divide by zoom and subtract
	return {
		x: (e.clientX - b.x - currentTransform.x) / z,
		y: (e.clientY - b.y - currentTransform.y) / z
	}
}

interface Handle extends Point {
	id: string
	selected?: boolean
	ref?: SVGElement
}

// Custom cursor interaction that prioritizes panning over selection, on data's svg
function addCustomCursorInteraction(data: GraphData, conn: {
	nodeFromEvent(e: MouseEvent): Handle | null;
	setSelection(handles: Handle[]): void;
	isSelected(handle: Handle): boolean;
	getSelection(): Handle[];
	getZoom(): number;
	moveNode(h: Handle, x: number, y: number): void;
	boxSelection(box: DOMRect, add: boolean): void;
	addBend(e: MouseEvent): boolean;
	updatePanning(): void;
}, dragMode: 'pan' | 'select') {
	const svg = data.svg
	// ini holds what the drag in progress moves, where it was before the drag.
	let ini: { x: number; y: number; n: Handle }[] = []
	let elastic: any = null
	let isPanning = false
	let initialTransform = { x: 0, y: 0 }
	let hasDragged = false
	// press is the press in progress, the only one: its pointer, where it
	// pressed, and the node or bend under it. keep and putBack end what its
	// drag has changed so far, for good or by taking it back; a press that
	// changed nothing has neither.
	let press: {
		pointerId: number
		x: number
		y: number
		node: Handle | null
		keep?: () => void
		putBack?: () => void
	} | null = null
	
	// Store event listeners for cleanup
	const eventListeners: Array<{ element: Element | Window, event: string, handler: EventListener }> = []

	// Simple elastic selection box implementation - use mouseToDrawing for proper coordinate conversion
	function createElastic() {
		let startDrawingX = 0, startDrawingY = 0, rect: SVGRectElement | null = null
		
		return {
			ini(e: MouseEvent) {
				// Use mouseToDrawing to get proper drawing coordinates (accounts for zoom and pan)
				const pt = mouseToDrawing(data, e)
				startDrawingX = pt.x
				startDrawingY = pt.y
				
				rect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
				rect.setAttribute('fill', 'rgba(0, 100, 255, 0.1)')
				rect.setAttribute('stroke', 'rgba(0, 100, 255, 0.5)')
				rect.setAttribute('stroke-width', '1')
				rect.setAttribute('stroke-dasharray', '3,3')
				rect.setAttribute('x', String(startDrawingX))
				rect.setAttribute('y', String(startDrawingY))
				rect.setAttribute('width', '0')
				rect.setAttribute('height', '0')
				
				// Add to the zoom group so it transforms with the content
				const zoomGroup = svg.querySelector('g.zoom')
				if (zoomGroup) {
					zoomGroup.appendChild(rect)
				} else {
					svg.appendChild(rect)
				}
			},
			update(e: MouseEvent) {
				if (!rect) return
				
				// Convert current mouse position to drawing coordinates (accounts for zoom and pan)
				const currentPt = mouseToDrawing(data, e)
				const currentDrawingX = currentPt.x
				const currentDrawingY = currentPt.y
				
				// Calculate rectangle bounds in drawing coordinates
				const x = Math.min(startDrawingX, currentDrawingX)
				const y = Math.min(startDrawingY, currentDrawingY)
				const width = Math.abs(currentDrawingX - startDrawingX)
				const height = Math.abs(currentDrawingY - startDrawingY)
				
				rect.setAttribute('x', String(x))
				rect.setAttribute('y', String(y))
				rect.setAttribute('width', String(width))
				rect.setAttribute('height', String(height))
			},
			end(): DOMRect | null {
				if (!rect) return null
				
				// Get final rectangle bounds in drawing coordinates
				const x = parseFloat(rect.getAttribute('x') || '0')
				const y = parseFloat(rect.getAttribute('y') || '0')
				const width = parseFloat(rect.getAttribute('width') || '0')
				const height = parseFloat(rect.getAttribute('height') || '0')
				
				rect.remove()
				rect = null
				
				// Return drawing coordinates directly for boxSelection since we're now working in the same coordinate system
				if (width > 5 && height > 5) {
					return {
						x: x, y: y, width: width, height: height,
						left: x, top: y, right: x + width, bottom: y + height
					} as DOMRect
				}
				return null
			}
		}
	}

	function getCurrentTransformLocal() {
		const zoomGroup = svg.querySelector('g.zoom') as SVGGElement
		if (!zoomGroup) return { x: 0, y: 0 }
		
		const transform = zoomGroup.getAttribute('transform') || ''
		const translateMatch = transform.match(/translate\(([^,]+),([^)]+)\)/)
		if (translateMatch) {
			return {
				x: parseFloat(translateMatch[1]) || 0,
				y: parseFloat(translateMatch[2]) || 0
			}
		}
		return { x: 0, y: 0 }
	}

	function setTransform(x: number, y: number) {
		const zoomGroup = svg.querySelector('g.zoom') as SVGGElement
		if (!zoomGroup) return
		
		const zoom = getZoom(data)
		zoomGroup.setAttribute('transform', `translate(${x}, ${y}) scale(${zoom})`)
	}

	/**
	 * onPress begins a press, which becomes a drag once it moves: of the
	 * selection from a node or a bend, and from empty space of the view or of
	 * the selection box. A press selects nothing: the click it causes does.
	 */
	function onPress(e: PointerEvent) {
		e.preventDefault();
		press = {pointerId: e.pointerId, x: e.clientX, y: e.clientY, node: conn.nodeFromEvent(e)}
		if (press.node) return

		// Shift inverts the drag mode.
		if ((dragMode === 'pan') !== e.shiftKey) {
			isPanning = true
			initialTransform = getCurrentTransformLocal()
			const zoomGroup = svg.querySelector('g.zoom')
			const transform = zoomGroup.getAttribute('transform')
			press.putBack = () => {
				if (transform === null) {
					zoomGroup.removeAttribute('transform')
				} else {
					zoomGroup.setAttribute('transform', transform)
				}
			}
		} else {
			elastic = createElastic()
			elastic.ini(e)
		}
	}

	function onMove(e: PointerEvent) {
		const dx = e.clientX - press.x
		const dy = e.clientY - press.y
		// Check if we've moved enough to consider this a drag
		const dragThreshold = 3 // pixels
		if (!hasDragged && (Math.abs(dx) > dragThreshold || Math.abs(dy) > dragThreshold)) {
			hasDragged = true

			// Drag the selected handles or just the handle pressed outside them.
			const {node} = press
			if (node) {
				const selection = conn.getSelection()
				const handles = conn.isSelected(node) ? selection : [node]
				const {keep, putBack} = data.holdArrangement()
				press.keep = keep
				press.putBack = putBack
				if (data.selectOnDrag) {
					// The editor adopts a new drag target as its selection.
					if (handles !== selection) conn.setSelection(handles)
					press.putBack = () => {
						putBack()
						conn.setSelection(selection)
					}
				}
				ini = handles.map(n => ({ x: n.x, y: n.y, n }))
			}
		}
		
		if (isPanning) {
			// Pan the view - apply mouse delta directly (no zoom division needed)
			// setTransform expects screen coordinates, dx/dy are already screen pixel deltas
			const newX = initialTransform.x + dx
			const newY = initialTransform.y + dy
			setTransform(newX, newY)
		} else if (ini.length > 0) {
			// Move selected nodes/vertices
			// dx, dy are screen pixel deltas, convert to drawing coordinate deltas
			const zoom = conn.getZoom()
			const drawingDx = dx / zoom
			const drawingDy = dy / zoom
			ini.forEach(item => {
				// item.x, item.y are initial drawing coordinates
				// Add the drawing coordinate delta to get new position
				conn.moveNode(item.n, item.x + drawingDx, item.y + drawingDy)
			})
			data.arrangeListener(false)
		} else if (elastic) {
			// Update selection box
			elastic.update(e)
		}
	}

	function onRelease(e: PointerEvent) {
		let dragged = hasDragged
		if (elastic) {
			const box = elastic.end()
			// A box too small to draw is a click on empty space.
			dragged = box !== null
			if (box) conn.boxSelection(box, e.shiftKey)
		}
		if (dragged) data.spentPointers = [e.pointerId]
		press.keep?.()

		// Save view state if user was panning (user-initiated view change)
		if (isPanning && hasDragged) {
			saveViewState(data)
		}
		resetPress()
	}

	/**
	 * cancel ends the press in progress without its effects, when the browser
	 * or the system takes the pointer over, when another pointer presses, or
	 * when the handlers are removed. What its drag had moved, selected or
	 * panned goes back to how it was, the selection box goes away, and the
	 * clicks its pointer and the other one may still cause activate nothing.
	 * Nothing is saved, shown as changed or offered to undo.
	 */
	function cancel(other?: PointerEvent) {
		press.putBack?.()
		elastic?.end()
		data.spentPointers = other ? [press.pointerId, other.pointerId] : [press.pointerId]
		resetPress()
	}

	// resetPress forgets the press that ended, and tells that what it moved,
	// if anything, now stays where it is.
	function resetPress() {
		const arranged = ini.length > 0
		press = null
		ini = []
		elastic = null
		hasDragged = false
		isPanning = false
		conn.updatePanning()
		if (arranged) data.arrangeListener(true)
	}

	// forgetSpent takes the pointer of e out of the spent ones.
	function forgetSpent(e: PointerEvent) {
		data.spentPointers = data.spentPointers.filter(id => id !== e.pointerId)
	}

	/**
	 * onClick activates what was clicked, whether the mouse, a finger, a pen,
	 * the keyboard or assistive technology clicked it, and whether or not a
	 * press came first. A node or a bend becomes the selection, unless it is
	 * part of it already; anything else clears the selection. A click with
	 * Alt then adds a bend, and the browser follows the link of a node. The
	 * click that ends a drag or a cancelled press does none of that: its
	 * default is prevented, which also tells the page around the drawing to
	 * ignore it. Shift and Alt are the editor's while pointing, so a click
	 * with them opens no link; the keyboard, whose clicks have a detail of 0,
	 * keeps what the browser does with them.
	 */
	function onClick(e: PointerEvent) {
		if (data.spentPointers.includes(e.pointerId)) {
			forgetSpent(e)
			e.preventDefault()
			return
		}
		const node = conn.nodeFromEvent(e)
		if (!node) {
			conn.setSelection([])
		} else if (!conn.isSelected(node)) {
			conn.setSelection([node])
		}
		// The bend it adds is selected: it comes after the selection above.
		if (conn.addBend(e)) data.arrangeListener(true)
		if (e.detail !== 0 && (e.shiftKey || e.altKey) && (e.target as Element).closest('a.nodeLink')) {
			e.preventDefault()
		}
	}

	/**
	 * addDnd makes a press on element drag: one of the mouse, of a pen, or of
	 * one finger while data.touchDrags() allows it. The press is followed
	 * over the whole document until it is released, so that a node can be
	 * dropped outside the drawing. The pointer taken over by the browser or
	 * the system, or a second pointer pressing anywhere, such as a second
	 * finger zooming the page, cancels the press; the other fingers are then
	 * ignored until they are all lifted. The returned function cancels a
	 * press in progress, for the cleanup of the interaction.
	 */
	function addDnd(element: SVGSVGElement) {
		function onPointerDown(e: PointerEvent) {
			// A pointer that is not primary presses while another finger is down.
			if (!e.isPrimary) return
			// The click of this press is its own, whatever its pointer did before.
			forgetSpent(e)
			if (e.pointerType === 'touch' && !data.touchDrags()) return
			onPress(e)
			document.addEventListener('pointerdown', onOtherPointerDown, true)
			document.addEventListener('pointermove', onPointerMove)
			document.addEventListener('pointerup', onPointerUp)
			document.addEventListener('pointercancel', onPointerCancel)
		}

		function onPointerMove(e: PointerEvent) {
			if (e.pointerId !== press.pointerId) return
			onMove(e)
		}

		function onPointerUp(e: PointerEvent) {
			if (e.pointerId !== press.pointerId) return
			stopFollowing()
			onRelease(e)
		}

		function onPointerCancel(e: PointerEvent) {
			if (e.pointerId !== press.pointerId) return
			stopFollowing()
			cancel()
		}

		// Any other pointer pressing during the press cancels it.
		function onOtherPointerDown(e: PointerEvent) {
			stopFollowing()
			cancel(e)
		}

		function stopFollowing() {
			document.removeEventListener('pointerdown', onOtherPointerDown, true)
			document.removeEventListener('pointermove', onPointerMove)
			document.removeEventListener('pointerup', onPointerUp)
			document.removeEventListener('pointercancel', onPointerCancel)
		}

		element.addEventListener('pointerdown', onPointerDown)
		eventListeners.push({element, event: 'pointerdown', handler: onPointerDown as EventListener})
		return () => {
			if (!press) return
			stopFollowing()
			cancel()
		}
	}

	const cancelPress = addDnd(svg)
	svg.addEventListener('click', onClick)
	eventListeners.push({ element: svg, event: 'click', handler: onClick as EventListener })
	
	// Return cleanup function
	return () => {
		cancelPress()
		eventListeners.forEach(({ element, event, handler }) => {
			element.removeEventListener(event, handler)
		})
	}
}

/**
 * addCursorInteraction attaches the editor's mouse, wheel, keyboard, and
 * unsaved-changes handling for data and its svg, replacing handlers attached by
 * an earlier call. The cleanup function is stored as the svg's
 * __cursorInteractionCleanup; the editor calls it when it removes the graph.
 */
export function addCursorInteraction(
	data: GraphData,
	dragMode: 'pan' | 'select',
	wheelZoom = (current: number, direction: number) =>
		Math.max(minimumManualZoom, Math.min(maximumManualZoom, current - direction * 0.1)),
) {
	const svg = data.svg
	// Clean up any existing event listeners to prevent conflicts
	const existingCleanup = (svg as any).__cursorInteractionCleanup
	if (existingCleanup) {
		existingCleanup()
	}

	function getData(el: SVGElement) {
		// @ts-ignore
		return el.__data
	}

	// Store event listeners for cleanup
	const eventListeners: Array<{ element: Element | Window, event: string, handler: EventListener }> = []

	const beforeUnloadHandler = (e: BeforeUnloadEvent) => {
		if (!data.confirmLeave || !data.changed()) return
		e.preventDefault()
		e.returnValue = ''
	}
	window.addEventListener("beforeunload", beforeUnloadHandler)
	eventListeners.push({ element: window, event: 'beforeunload', handler: beforeUnloadHandler })

	// show moving dot along edge when ALT is pressed
	const mouseMoveHandler = (e: MouseEvent) => {
		if (data.sequence || !e.altKey) return
		const fnd = findClosestSegment(data, mouseToDrawing(data, e))
		if (fnd) {
			const {prj} = fnd
			const parent = svg.querySelector('g.edges')
			let dot = parent.querySelector(`#${data.idPrefix}prj`)
			if (!dot) {
				dot = create.element('circle', {id: `${data.idPrefix}prj`, cx: prj.x, cy: prj.y, r: 7}, 'prj')
				parent.append(dot)
			}
			dot.setAttribute('cx', String(prj.x))
			dot.setAttribute('cy', String(prj.y))
		} else {
			removePrjDot()
		}
	}
	svg.addEventListener('mousemove', mouseMoveHandler)
	eventListeners.push({ element: svg, event: 'mousemove', handler: mouseMoveHandler })

	const keyUpHandler = (e: KeyboardEvent) => {
		const key = findShortcut(e, true)
		if (key == ADD_VERTEX || key == ADD_LABEL_VERTEX) return
		removePrjDot()
	}
	window.addEventListener('keyup', keyUpHandler)
	eventListeners.push({ element: window, event: 'keyup', handler: keyUpHandler })

	function removePrjDot() {
		const el = svg.querySelector(`g.edges #${data.idPrefix}prj`)
		el && el.parentElement.removeChild(el)
	}

	const wheelHandler = (e: WheelEvent) => {
		// Handle wheel zoom directly without relying on shortcuts
		// deltaY > 0 means scrolling down (zoom out), deltaY < 0 means scrolling up (zoom in)
		const currentZoom = getZoom(data)
		const newZoom = wheelZoom(currentZoom, Math.sign(e.deltaY))
		
		if (newZoom !== currentZoom) {
			// Convert absolute screen coordinates to SVG-relative coordinates
			const rect = svg.getBoundingClientRect()
			const svgX = e.clientX - rect.left
			const svgY = e.clientY - rect.top
			setZoomCentered(data, newZoom, svgX, svgY)
			e.preventDefault()
			
			// Save view state after user wheel zoom
			saveViewState(data)
		}
	}
	svg.addEventListener('wheel', wheelHandler)
	eventListeners.push({ element: svg, event: 'wheel', handler: wheelHandler })

	const keyDownHandler = (e: KeyboardEvent) => {
		const shortcut = findShortcut(e)
		
		
		if (shortcut) {
			e.preventDefault() // Prevent browser default for all recognized shortcuts
		}
		
		switch (shortcut) {
			case DEL_VERTEX:
				const selectedVertices = Array.from(data.edgeVertices.values()).filter(v => v.selected);
				selectedVertices.forEach(v => {
					data.deleteEdgeVertex(v)
				})
				break
			case UNDO:
				data.undo()
				break
			case REDO:
				data.redo()
				break
			case ZOOM_IN:
				const newZoomIn = Math.min(5, getZoom(data) * 1.2)
				// Center zoom on viewport center like mouse wheel
				setZoomCentered(data, newZoomIn)
				saveViewState(data) // Save after user keyboard zoom
				break
			case ZOOM_OUT:
				const newZoomOut = Math.max(0.1, getZoom(data) / 1.2)
				// Center zoom on viewport center like mouse wheel
				setZoomCentered(data, newZoomOut)
				saveViewState(data) // Save after user keyboard zoom
				break
			case ZOOM_100:
				// Center zoom on viewport center like mouse wheel
				setZoomCentered(data, 1)
				saveViewState(data) // Save after user keyboard zoom
				break
			case ZOOM_FIT:
				data.fitToView()
				// Don't save view state here - fitToView should not be persisted
				break
			case SELECT_ALL:
				data.nodes().forEach(n => data.setNodeSelected(n, true))
				data.edgeVertices.forEach(v => data.setBendSelected(v, true))
				break
			case DESELECT:
				data.nodes().forEach(n => data.setNodeSelected(n, false))
				data.edgeVertices.forEach(v => data.setBendSelected(v, false))
				break
		}
	}
	if (data.pageShortcuts) {
		window.addEventListener('keydown', keyDownHandler)
		eventListeners.push({ element: window, event: 'keydown', handler: keyDownHandler })
	}

	// Custom cursor interaction with pan-first behavior
	const customInteractionCleanup = addCustomCursorInteraction(data, {
		nodeFromEvent(e: MouseEvent): Handle {
			if (data.sequence) return null;
			// node clicked
			let el = (e.target as SVGElement).closest('g.nodes g.node') as SVGElement
			if (el) return getData(el)
			// vertex dot clicked; its id is the vertex id after this graph's idPrefix
			el = (e.target as SVGElement).closest('g.edges g.edge .v-dot') as SVGElement
			if (el) {
				return data.edgeVertices.get(el.id.slice(data.idPrefix.length))
			}
			return null
		},
		setSelection(handles: Handle[]) {
			// nodes
			data.nodes().forEach(n => data.setNodeSelected(n, handles.some(h => h.id == n.id)))
			// dots
			data.edgeVertices.forEach(d => data.setBendSelected(d, handles.some(h => h.id == d.id)))
			data.selectListener(data.nodes().find(n => n.selected))
		},
		isSelected(handle: Handle): boolean {
			return handle.selected
		},
		getSelection(): Handle[] {
			const ret: Handle[] = data.nodes().filter(n => n.selected)
			data.edgeVertices.forEach(d => d.selected && ret.push(d))
			return ret
		},
		getZoom: () => getZoom(data),
		moveNode(h: Handle, x: number, y: number) {
			if (data.nodesMap.has(h.id))
				data.moveNode(h as Node, x, y, false, true)
			else
				data.moveEdgeVertex(h as EdgeVertex, x, y, false, true)
		},
		boxSelection(box: DOMRect, add) {
			if (data.sequence) return;
			// Box is now already in drawing coordinates, no need to scale
			// nodes
			data.nodesMap.forEach(n => {
				const inBox = boxesOverlap(uncenterBox(n), box)
				if (inBox) {
					// Toggle selection for elements in the box
					data.setNodeSelected(n, !n.selected)
				} else if (!add) {
					// If not holding shift and element is outside box, deselect it
					data.setNodeSelected(n, false)
				}
			})
			// dots
			data.edgeVertices.forEach(d => {
				const inBox = insideBox(d, box, false)
				if (inBox) {
					// Toggle selection for elements in the box
					data.setBendSelected(d, !d.selected)
				} else if (!add) {
					// If not holding shift and element is outside box, deselect it
					data.setBendSelected(d, false)
				}
			})

			data.selectListener(data.nodes().find(n => n.selected))
		},
		// addBend adds a bend where a click with Alt meets a relationship, and
		// returns whether it did.
		addBend(e: MouseEvent) {
			if (data.sequence) return false;
			const key = findShortcut(e, true)
			if (key != ADD_LABEL_VERTEX && key != ADD_VERTEX) return false
			const fnd = findClosestSegment(data, mouseToDrawing(data, e))
			if (!fnd) return false
			const {edge, pos, prj} = fnd
			// depending on keyboard modifier, make it label position
			data.insertEdgeVertex(edge, prj, pos, key == ADD_LABEL_VERTEX)
			removePrjDot()
			return true
		},
		updatePanning: () => updatePanning(data),
	}, dragMode)
	
	// Store cleanup function on the SVG element for later use
	const cleanup = () => {
		eventListeners.forEach(({ element, event, handler }) => {
			element.removeEventListener(event, handler)
		})
		if (customInteractionCleanup) {
			customInteractionCleanup()
		}
	}
	
	// Store cleanup function on SVG element
	;(svg as any).__cursorInteractionCleanup = cleanup
}

/** getZoom returns data's current zoom, or 1 before data has been drawn. */
export function getZoom(data: GraphData) {
	const el = data.svg.querySelector('g.zoom') as SVGGElement
	if (!el) return 1
	
	// Parse zoom from transform attribute to match how we set it
	const transform = el.getAttribute('transform') || ''
	const scaleMatch = transform.match(/scale\(([^)]+)\)/)
	if (scaleMatch) {
		return parseFloat(scaleMatch[1]) || 1
	}
	return 1
}

// svgPadding is now imported as SVG_PADDING from constants.ts

/** setZoom sets data's zoom and keeps its current pan; it does nothing before data is drawn. */
export function setZoom(data: GraphData, zoom: number) {
	const el = data.svg.querySelector('g.zoom') as SVGGElement
	if (!el) return
	
	// Preserve existing translation when setting zoom
	const currentTransform = getCurrentTransform(data)
	el.setAttribute('transform', `translate(${currentTransform.x}, ${currentTransform.y}) scale(${zoom})`)
	
	// also set panning size
	updatePanning(data)
}

/**
 * setZoomCentered sets data's zoom while keeping the drawing point under
 * (centerX, centerY) in place, by default the center of the svg's container.
 */
export function setZoomCentered(data: GraphData, newZoom: number, centerX?: number, centerY?: number) {
	const svg = data.svg
	const el = svg.querySelector('g.zoom') as SVGGElement
	const oldZoom = getZoom(data)
	
	// If no center point provided, use viewport center
	if (centerX === undefined || centerY === undefined) {
		// Use the parent container's dimensions for the visible viewport
		// The SVG might be larger than the visible area due to overflow
		const container = svg.parentElement
		if (container) {
			centerX = container.clientWidth / 2
			centerY = container.clientHeight / 2
		} else {
			// Fallback to SVG dimensions if no parent
			centerX = svg.clientWidth / 2
			centerY = svg.clientHeight / 2
		}
	}
	
	// Get current transform
	const currentTransform = getCurrentTransform(data)
	
	// Convert screen coordinates to drawing coordinates
	// For transform order translate(tx, ty) scale(s):
	// screen_point = (drawing_point * scale) + translation
	// So: drawing_point = (screen_point - translation) / scale
	const drawingX = (centerX - currentTransform.x) / oldZoom
	const drawingY = (centerY - currentTransform.y) / oldZoom
	
	// Calculate new translation to keep the same drawing point at the same screen position
	// screen_point = (drawing_point * new_scale) + new_translation
	// So: new_translation = screen_point - (drawing_point * new_scale)
	const newTranslateX = centerX - (drawingX * newZoom)
	const newTranslateY = centerY - (drawingY * newZoom)
	
	// Apply the new transform
	el.setAttribute('transform', `translate(${newTranslateX}, ${newTranslateY}) scale(${newZoom})`)
	
	// Update panning
	updatePanning(data)
}

/** getCurrentTransform returns data's current pan, or (0, 0) before data is drawn. */
function getCurrentTransform(data: GraphData) {
	const el = data.svg.querySelector('g.zoom') as SVGGElement
	if (!el) return { x: 0, y: 0 }
	
	const transform = el.getAttribute('transform') || ''
	const translateMatch = transform.match(/translate\(([^,]+),([^)]+)\)/)
	if (translateMatch) {
		return {
			x: parseFloat(translateMatch[1]) || 0,
			y: parseFloat(translateMatch[2]) || 0
		}
	}
	return { x: 0, y: 0 }
}

/** updatePanning resizes data's svg to fit its zoomed drawing; it does nothing until the svg is placed. */
function updatePanning(data: GraphData) {
	const svg = data.svg
	const el = svg.querySelector('g.zoom') as SVGGElement
	if (!el) return
	const bb = el.getBBox()
	const zoom = getZoom(data)
	if (!svg.parentElement) return
	const w = Math.max(svg.parentElement.clientWidth / zoom, bb.x + bb.width + SVG_PADDING)
	const h = Math.max(svg.parentElement.clientHeight / zoom, bb.y + bb.height + SVG_PADDING)
	svg.setAttribute('width', String(w * zoom))
	svg.setAttribute('height', String(h * zoom))
	
	// Note: View state saving removed from here to prevent interference with reset/fit functions
	// View state is now only saved on user interactions and page unload
}

// Optimized version that uses pre-calculated content bounds instead of expensive getBBox()
function updatePanningOptimized(graphData: GraphData) {
	const svg = graphData.svg
	const bb = graphData.calculateContentBounds() // Use already calculated bounds
	const zoom = getZoom(graphData)
	const w = Math.max(svg.parentElement.clientWidth / zoom, bb.x + bb.width + SVG_PADDING)
	const h = Math.max(svg.parentElement.clientHeight / zoom, bb.y + bb.height + SVG_PADDING)
	svg.setAttribute('width', String(w * zoom))
	svg.setAttribute('height', String(h * zoom))
}

/** limitViewerZoom allows a smaller whole fit without zooming in after a resize. */
export function limitViewerZoom(graph: GraphData, target: number, current: number): number {
	const floor = target < minimumManualZoom
		? Math.min(minimumManualZoom, current, viewportFit(graph).scale)
		: minimumManualZoom
	return Math.min(maximumManualZoom, Math.max(floor, target))
}

/** viewportFit measures the diagram and the space it can occupy in the viewport. */
function viewportFit(graph: GraphData) {
	const bounds = graph.calculateContentBounds()
	const width = graph.svg.parentElement?.clientWidth || 800
	const height = graph.svg.parentElement?.clientHeight || 600
	const padding = Math.min(40, width / 4, height / 4)
	const scale = Math.min((width - 2 * padding) / bounds.width, (height - 2 * padding) / bounds.height)
	return {bounds, width, height, padding, scale}
}

const setBorderStyle = (el: SVGElement, style: string) => {
	if (style == 'Dashed') el.setAttribute('stroke-dasharray', '4')
	else if (style == 'Dotted') el.setAttribute('stroke-dasharray', '2')
}

// View state persistence - similar to undo cache but for zoom/pan
const viewStateCache = new Map<string, { zoom: number; transform: { x: number; y: number } }>();

// Save data's current view state (zoom and pan) under its view id
export function saveViewState(data: GraphData) {
	if (data.sequence) return;
	const zoom = getZoom(data);
	const transform = getCurrentTransform(data);
	
	const state = {
		zoom,
		transform: { x: transform.x, y: transform.y }
	};
	
	viewStateCache.set(data.id, state);
}

// Restore the view state saved for data's view id, if it exists
export function restoreViewState(data: GraphData): boolean {
	if (!viewStateCache.has(data.id)) {
		return false;
	}
	
	const state = viewStateCache.get(data.id);
	if (!state) {
		return false;
	}
	
	// Restore zoom and transform
	const zoomGroup = data.svg.querySelector('g.zoom') as SVGGElement;
	if (zoomGroup) {
		// The position is in page units: it comes before the zoom, as
		// fitToView and the pan and zoom handlers write it.
		zoomGroup.setAttribute('transform', `translate(${state.transform.x}, ${state.transform.y}) scale(${state.zoom})`);
		updatePanning(data);
	}
	
	return true;
}

// Clear the view state saved for data's view id
export function clearViewState(data: GraphData) {
	viewStateCache.delete(data.id);
}
