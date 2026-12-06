// This file is the component other pages embed to show one view of a model.
// It draws the view with the same code as the mdl editor, lets the user pan,
// zoom, select and move nodes, and reports selection, layout changes and
// menu choices to the page. It never navigates and handles the keyboard only
// while the keyboard is on it: the page around it keeps working as before.
// It loads no font or script; the only thing it loads from outside the page
// is the icons of element styles, which the icons prop turns off.

import React, {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import graphStyles from "../graph-view/graph.css?inline";
import {buildGraph, buildGraphView, getZoom, GraphData, limitViewerZoom, setZoomCentered} from "../graph-view/graph";
import {
	markedOutline, markedStrokeAttribute, markedStrokeSource, watchViewportPresentation,
} from "../graph-view/viewport-presentation";
import {sequenceStepID} from "../graph-view/sequence";
import {elementStyle, parseView} from "../parseModel";
import {
	Box,
	Identities,
	isPosition,
	loadSavedLayout,
	ownBends,
	parallelBends,
	placeNewNodes,
	Position,
	SavedLayout,
	tokenLayout,
	tokenOf,
	UnplacedNode,
} from "./identity";
import {
	applyBadges,
	applyDiffMarks,
	applyHighlights,
	applySelection,
	markProposed,
	RelationshipStyles,
	styleRelationshipsAndNotes,
	positionOverlays,
	removeOverlayLayer,
} from "./overlays";
import {MenuAction, ModelViewerHandle, ModelViewerProps, ViewerTarget} from "./types";

/** Model is the parsed JSON model a view is drawn from. */
type Model = Parameters<typeof parseView>[0];
type Presentation = Parameters<typeof parseView>[3];
/** SelectionTarget adds sequence notes to the model targets that can be selected. */
type SelectionTarget = ViewerTarget | {kind: "note"; key: string};

/** nodeGap separates nodes placed without a saved position from the others. */
const nodeGap = 80;

/** edgeGap separates relationships drawn between the same two nodes. */
const edgeGap = 90;

/** zoomStep is the factor one press of + or - zooms by. */
const zoomStep = 1.2;

/**
 * READABLE_ZOOM is the smallest zoom the viewer shows a view at by itself.
 * Element titles (22 units) then draw at about 13 pixels and relationship
 * labels (18 units) at about 11 pixels: small, but readable without
 * zooming. A view too large to show whole at this zoom is shown from its
 * top or left edge; the user pans, zooms out or asks for the whole diagram
 * to see the rest.
 */
const READABLE_ZOOM = 0.6;

/** proposedPrefix starts the ID of every proposed node and edge added to a graph. */
const proposedPrefix = "proposed:";

const styleElementID = "mdl-viewer-styles";

/**
 * color holds the colors of the viewer's marks and controls. Each reads the
 * custom property a page may set on the viewer or on an element around it,
 * and falls back to the viewer's own color when the page sets none. The
 * viewer never sets these properties: a value it set on its root element
 * would hide the one the page sets around it.
 */
const color = {
	accent: "var(--mdl-accent, #2563eb)",
	success: "var(--mdl-success, #15803d)",
	warning: "var(--mdl-warning, #b45309)",
	neutral: "var(--mdl-neutral, #475569)",
	danger: "var(--mdl-danger, #b91c1c)",
	selection: "var(--mdl-selection, #7e22ce)",
	surface: "var(--mdl-surface, #ffffff)",
	text: "var(--mdl-text, #0f172a)",
};

/**
 * viewerStyles holds the rules of the viewer. They all sit under the viewer's
 * root element so that they never style the page around it. Colors come from
 * color. Selection comes last so that it shows on marked and emphasized
 * elements too.
 */
const viewerStyles = `
.mdl-viewer {
	position: relative;
	/* The menu and the zoom buttons stack within the viewer, under what the
	   page draws over it. */
	isolation: isolate;
	width: 100%;
	height: 100%;
	overflow: hidden;

	${graphStyles}

	&:focus-visible { outline: 2px solid ${color.accent}; outline-offset: -2px; }
	& > svg { position: absolute; inset: 0; user-select: none; }

	.mdl-overlays { cursor: default; }
	.mdl-badge rect, .mdl-diff-mark rect { stroke: ${color.surface}; stroke-width: 2; }
	/* A page that darkens the surface lightens the tones: the text of a pill
	   takes the surface color to stay in contrast with them. */
	.mdl-badge text, .mdl-diff-mark text { fill: ${color.surface}; pointer-events: none; }
	.mdl-tone-neutral rect { fill: ${color.neutral}; }
	.mdl-tone-accent rect { fill: ${color.accent}; }
	.mdl-tone-success rect { fill: ${color.success}; }
	.mdl-tone-warning rect { fill: ${color.warning}; }
	.mdl-tone-danger rect { fill: ${color.danger}; }
	.mdl-diff-mark-added rect { fill: ${color.success}; }
	.mdl-diff-mark-changed rect { fill: ${color.warning}; }
	.mdl-diff-mark-removed rect { fill: ${color.danger}; }

	.node.mdl-diff-added .nodeBorder { stroke: ${color.success}; stroke-width: 4; }
	.node.mdl-diff-changed .nodeBorder { stroke: ${color.warning}; stroke-width: 4; stroke-dasharray: 12 4; }
	.node.mdl-diff-removed .nodeBorder { stroke: ${color.danger}; stroke-width: 4; stroke-dasharray: 3 5; }
	.node.mdl-diff-removed { opacity: 0.6; }
	.edge.mdl-diff-added path.edge { stroke: ${color.success}; stroke-width: 4; }
	.edge.mdl-diff-changed path.edge { stroke: ${color.warning}; stroke-width: 4; stroke-dasharray: 12 4; }
	.edge.mdl-diff-removed path.edge { stroke: ${color.danger}; stroke-width: 3; stroke-dasharray: 3 5; }

	.node.mdl-highlighted .nodeBorder { stroke: ${color.accent}; stroke-width: 6; }
	.edge.mdl-highlighted path.edge { stroke: ${color.accent}; stroke-width: 5; }

	.node.mdl-proposed { opacity: 0.6; }
	.node.mdl-proposed .nodeBorder { stroke-dasharray: 10 6; }
	.edge.mdl-proposed { opacity: 0.6; }
	.edge.mdl-proposed path.edge { stroke-dasharray: 10 6; }

	.node.selected .nodeBorder { stroke: ${color.selection}; stroke-width: 5; }
	.edge.selected path, .edge.selected rect { stroke: ${color.selection}; }
	.edge.mdl-selected path.edge { stroke: ${color.selection}; stroke-width: 5; }

	.sequence-note.mdl-diff-added .sequence-note-border { stroke: ${color.success}; stroke-width: 4; }
	.sequence-note.mdl-diff-changed .sequence-note-border {
		stroke: ${color.warning}; stroke-width: 4; stroke-dasharray: 12 4;
	}
	.sequence-note.mdl-diff-removed .sequence-note-border {
		stroke: ${color.danger}; stroke-width: 3; stroke-dasharray: 3 5;
	}
	.sequence-note.mdl-highlighted .sequence-note-border { stroke: ${color.accent}; stroke-width: 5; }
	.sequence-note.mdl-selected .sequence-note-border { stroke: ${color.selection}; stroke-width: 5; }

	/* The host opts in to this paint. The original strokes above still size
	   arrowheads and handle pointer input. */
	svg[${markedStrokeAttribute}] {
		.${markedStrokeSource} { stroke-opacity: 0; }
		.${markedOutline} {
			fill: none;
			pointer-events: none;
			--mdl-outline-floor: var(--mdl-stroke-floor);
			stroke-width: max(var(--mdl-outline-width), var(--mdl-outline-floor));
		}
		.mdl-diff-added .${markedOutline} {
			stroke: ${color.success};
			--mdl-outline-width: 4px;
		}
		.mdl-diff-changed .${markedOutline} {
			stroke: ${color.warning};
			--mdl-outline-width: 4px;
			stroke-dasharray: max(12px, calc(var(--mdl-outline-floor) * 3))
				max(4px, calc(var(--mdl-outline-floor) * 1.5));
		}
		.mdl-diff-removed .${markedOutline} {
			stroke: ${color.danger};
			--mdl-outline-width: 4px;
			stroke-dasharray: max(3px, var(--mdl-outline-floor))
				max(5px, calc(var(--mdl-outline-floor) * 3));
		}
		:where(.edge, .sequence-note).mdl-diff-removed .${markedOutline} { --mdl-outline-width: 3px; }
		.mdl-highlighted .${markedOutline} {
			stroke: ${color.accent};
			--mdl-outline-width: 6px;
			--mdl-outline-floor: calc(var(--mdl-stroke-floor) * 5 / 6);
		}
		:where(.edge, .sequence-note).mdl-highlighted .${markedOutline} { --mdl-outline-width: 5px; }
		.mdl-proposed .${markedOutline} {
			stroke-dasharray: max(10px, calc(var(--mdl-outline-floor) * 3))
				max(6px, calc(var(--mdl-outline-floor) * 1.5));
		}
		.node.selected .${markedOutline}, :is(.edge, .sequence-note).mdl-selected .${markedOutline} {
			stroke: ${color.selection};
			--mdl-outline-width: 5px;
			--mdl-outline-floor: calc(var(--mdl-stroke-floor) * 5 / 3);
			stroke-dasharray: none;
		}
	}

	.mdl-dim-unhighlighted :is(g.node, g.edge, g.sequence-note):not(.mdl-highlighted, .selected, .mdl-selected, :hover) {
		opacity: 0.35;
	}

	.mdl-error { margin: 0; padding: 16px; color: ${color.danger}; font: 14px/1.4 system-ui, sans-serif; }

	.mdl-menu {
		position: absolute;
		z-index: 1;
		margin: 0;
		padding: 4px;
		min-width: 180px;
		list-style: none;
		background: ${color.surface};
		color: ${color.text};
		border: 1px solid color-mix(in srgb, ${color.text} 16%, transparent);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
		font: 14px/1.4 system-ui, sans-serif;
	}
	.mdl-menu button {
		display: block;
		width: 100%;
		padding: 6px 10px;
		border: 0;
		border-radius: 4px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.mdl-menu button:hover:not(:disabled), .mdl-menu button:focus-visible {
		background: color-mix(in srgb, ${color.accent} 12%, transparent);
	}
	.mdl-menu button:focus-visible { outline: 2px solid ${color.accent}; outline-offset: -2px; }
	.mdl-menu button:disabled { opacity: 0.5; cursor: default; }

	.mdl-zoom {
		position: absolute;
		right: 12px;
		bottom: 12px;
		z-index: 1;
		display: flex;
		flex-direction: column;
		background: ${color.surface};
		border: 1px solid color-mix(in srgb, ${color.text} 16%, transparent);
		border-radius: 8px;
		box-shadow: 0 2px 8px rgba(15, 23, 42, 0.16);
		overflow: hidden;
	}
	.mdl-zoom button {
		position: relative;
		width: 32px;
		height: 32px;
		margin: 0;
		padding: 0;
		border: 0;
		background: none;
		color: ${color.text};
		cursor: pointer;
	}
	.mdl-zoom button + button { border-top: 1px solid color-mix(in srgb, ${color.text} 16%, transparent); }
	.mdl-zoom button:hover { background: color-mix(in srgb, ${color.accent} 12%, transparent); }
	.mdl-zoom button:focus-visible { outline: 2px solid ${color.accent}; outline-offset: -2px; }
	/* The icons are drawn with borders in the text color, so that they
	   follow the page's colors and forced colors without loading anything. */
	.mdl-zoom button::before, .mdl-zoom button::after {
		content: "";
		position: absolute;
		inset: 0;
		margin: auto;
		box-sizing: border-box;
	}
	.mdl-zoom-in::before, .mdl-zoom-out::before { width: 12px; height: 2px; border-top: 2px solid; }
	.mdl-zoom-in::after { width: 2px; height: 12px; border-left: 2px solid; }
	/* Four corners: a square without the middle of its sides. */
	.mdl-zoom-whole::before {
		width: 14px;
		height: 14px;
		border: 2px solid;
		clip-path: path(evenodd, "M0 0H14V14H0Z M5 0H9V14H5Z M0 5H14V9H0Z");
	}
}
`;

/** Drawing is one view drawn in the page, with the names of its nodes and edges. */
interface Drawing {
	/** viewKey is the key of the view that is drawn. */
	viewKey: string;
	graph: GraphData;
	/** identities names the nodes and edges of the model; proposals are not in it. */
	identities: Identities;
	/** ids gives the graph ID of a node or edge from its key (or ID). */
	ids: Map<string, string>;
	/** relationshipUses gives all edges of a repeated relationship by its model key or ID. */
	relationshipUses: Map<string, string[]>;
	/** tokens gives the key (or ID) of a node or edge from its graph ID. */
	tokens: Map<string, string>;
	/** proposedIDs lists the graph IDs of the proposed nodes and edges. */
	proposedIDs: Set<string>;
	/**
	 * bent lists the graph IDs of the relationships the viewer gave a bend
	 * point so that they do not hide a relationship between the same two
	 * nodes. Such a bend follows the nodes and is not saved, until the user
	 * moves it.
	 */
	bent: Set<string>;
	/** saved is the last layout reported to the page, as JSON. */
	saved: string;
	/**
	 * fitted is how the drawing was last fitted to the viewer and the zoom
	 * and position that gave it. While it still has them the user has not
	 * zoomed or moved it, and it is fitted the same way again when the
	 * viewer changes size.
	 */
	fitted?: {fit: Fit; transform: string | undefined};
	/** stopViewportPresentation removes optional screen-sized paint from the drawing. */
	stopViewportPresentation?: () => void;
}

/**
 * Fit is a way of fitting a drawing to the viewer. "readable", the way the
 * viewer fits a view by itself, shows the whole drawing unless that takes a
 * zoom below READABLE_ZOOM; "whole", the way the user and the page ask for,
 * shows the whole drawing however small.
 */
type Fit = "readable" | "whole";

/** ShownView is how the viewer showed a view when it removed its drawing. */
interface ShownView {
	/** placement lists the nodes of the view with their positions, as placement returns it. */
	placement: string;
	/** transform is the zoom and position of the drawing. */
	transform: string;
	/** fitted is how the drawing was last fitted, as Drawing.fitted says. */
	fitted?: Drawing["fitted"];
}

/**
 * LayoutSource is the layout the next drawing of a view starts from: what the
 * page gave, then what the user changed since.
 */
interface LayoutSource {
	viewKey: string;
	presentation: Presentation;
	/** incoming is the layout the page last gave for the view. */
	incoming: SavedLayout | undefined;
	/** layout is the layout to draw from. */
	layout: SavedLayout | undefined;
	/** revision changes each time the view must be drawn again from layout. */
	revision: number;
}

/** OpenMenu is the menu shown for a target, at a position inside the viewer. */
interface OpenMenu {
	x: number;
	y: number;
	actions: MenuAction[];
}

/**
 * ModelViewer shows one view of a model. See ModelViewerProps for its inputs
 * and events and ModelViewerHandle for what its ref offers.
 */
export const ModelViewer = forwardRef<ModelViewerHandle, ModelViewerProps>(function ModelViewer(props, ref) {
	const {
		modelJson, layoutJson, viewKey, badges, diffMarks, proposed, highlightedKeys,
		dimUnhighlighted, selectedKey, minimumTextSize, minimumMarkedStrokeWidth, nameOnly, presentation,
	} = props;
	const mode = presentation === "sequence" ? "sequence" : nameOnly ? "name-only" : undefined;
	const icons = props.icons !== false;
	const host = useRef<HTMLDivElement>(null);
	const drawing = useRef<Drawing | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [menu, setMenu] = useState<OpenMenu | null>(null);
	// version counts drawings so that overlays are applied again to a new one.
	const [version, setVersion] = useState(0);
	// zoomable tells whether a drawing with something in it is shown: the
	// zoom controls are shown with it.
	const [zoomable, setZoomable] = useState(false);

	// The listeners below outlive renders; they read the latest props here.
	const latest = useRef(props);
	latest.current = props;

	// selection is the key (or ID) of what is selected, whoever selected it.
	const selection = useRef<string | null>(selectedKey ?? null);
	// shown remembers, by view key, how this viewer showed the view when it
	// last removed its drawing.
	const shown = useRef(new Map<string, ShownView>());

	const {layouts, error: invalidLayout} = useMemo(
		() => parseLayouts(mode === "sequence" ? undefined : layoutJson), [layoutJson, mode],
	);
	const incoming = layouts[viewKey];
	const layoutError = invalidLayout ?? (mode === "name-only" && incoming !== undefined
		? `Name-only view "${viewKey}" uses automatic layout. Remove its saved layout or show the detailed view.`
		: undefined);

	// A page usually stores the layout it receives and hands it back in
	// layoutJson. Drawing again what is already on screen would restart the
	// user's work for nothing, so a layout from the page only causes a new
	// drawing when it differs from what is drawn, be it by one route. A
	// layout taken away does: the view is then laid out again.
	const source = useRef<LayoutSource>({viewKey, presentation: mode, incoming, layout: incoming, revision: 0});
	if (source.current.viewKey !== viewKey || source.current.presentation !== mode) {
		source.current = {viewKey, presentation: mode, incoming, layout: incoming, revision: source.current.revision + 1};
	} else if (source.current.incoming !== incoming) {
		source.current.incoming = incoming;
		// The layout from the page is the one the next drawing uses: it may
		// place nodes the drawing does not have yet.
		source.current.layout = incoming;
		const current = drawing.current;
		if (!(current && current.viewKey === viewKey && drawnAs(incoming, current))) {
			source.current.revision += 1;
		}
	}
	const revision = source.current.revision;
	// Proposals given as a new object with the same content are the same.
	const proposedKey = useMemo(
		() => JSON.stringify(mode === "sequence" ? null : proposed ?? null), [proposed, mode],
	);

	/** restyle lays the page's styling over the relationships of the drawing again. */
	const restyle = useCallback(() => {
		const current = drawing.current;
		if (current) {
			styleRelationshipsAndNotes(current.graph, relationshipStyles(current, latest.current, selection.current));
		}
	}, []);

	/** reportLayout tells the page the layout of the view when it has changed. */
	const reportLayout = useCallback(() => {
		const current = drawing.current;
		if (!current || current.graph.sequence) {
			return;
		}
		rebend(current);
		// Moving a node or laying the view out draws its relationships
		// again, without what the page laid over them.
		restyle();
		if (current.graph.nameOnly || source.current.presentation !== undefined) {
			return;
		}
		const layout = savedLayout(current);
		const serialized = JSON.stringify(layout);
		if (serialized === current.saved) {
			return;
		}
		current.saved = serialized;
		if (source.current.viewKey === current.viewKey) {
			source.current.layout = layout;
		}
		latest.current.onSaveLayout?.(current.viewKey, layout);
	}, [restyle]);

	/** select makes key the selection and tells the page. */
	const select = useCallback((key: string | null) => {
		selection.current = key;
		const current = drawing.current;
		// A page that passes selectedKey draws the selection by passing it back.
		if (current && latest.current.selectedKey === undefined) {
			applySelection(current.graph, key === null ? undefined : current.ids.get(key));
			restyle();
		}
		latest.current.onSelect?.(key);
	}, [restyle]);

	/** openMenu shows the menu of the given target at a point inside the viewer. */
	const openMenu = useCallback((target: ViewerTarget, x: number, y: number): boolean => {
		const actions = latest.current.contextActions?.(target) ?? [];
		if (actions.length === 0) {
			setMenu(null);
			return false;
		}
		setMenu({x, y, actions});
		return true;
	}, []);

	// Draw the view whenever the model, the view, the layout to draw from or
	// the proposals change.
	useEffect(() => {
		const container = host.current;
		if (!container) {
			return;
		}
		injectStyles();
		if (layoutError) {
			container.querySelector("svg")?.remove();
			setError(layoutError);
			setZoomable(false);
			return;
		}
		let cancelled = false;
		let dispose = () => {};
		const presentationKey = JSON.stringify([viewKey, mode]);
		void draw(
			container, modelJson, viewKey, source.current.layout, JSON.parse(proposedKey) ?? undefined, icons, mode,
		).then(
			result => {
				if (cancelled) {
					result.dispose();
					return;
				}
				const graph = result.drawing.graph;
				// Drawing the same nodes at the same places again keeps the
				// zoom and position the user gave the view, or fits it again
				// the way it was fitted when the user had not changed them.
				// A view drawn for the first time, or that gained, lost or
				// moved nodes, is shown whole when it is readable whole, and
				// from its start otherwise.
				const before = shown.current.get(presentationKey);
				if (before?.placement !== placement(graph)) {
					fit(result.drawing, graph.sequence ? "whole" : "readable");
				} else if (before.fitted?.transform === before.transform) {
					fit(result.drawing, before.fitted.fit);
				} else {
					graph.svg.querySelector("g.zoom")?.setAttribute("transform", before.transform);
					graph.resize();
				}
				setViewportPresentation(
					result.drawing, latest.current.minimumTextSize, latest.current.minimumMarkedStrokeWidth,
				);
				drawing.current = result.drawing;
				dispose = () => {
					const transform = transformOf(graph);
					if (transform) {
						shown.current.set(presentationKey, {placement: placement(graph), transform, fitted: result.drawing.fitted});
					}
					result.drawing.stopViewportPresentation?.();
					result.dispose();
				};
				setError(null);
				setZoomable(graph.nodes().length > 0);
				setVersion(count => count + 1);
			},
			(failure: unknown) => {
				if (!cancelled) {
					drawing.current = null;
					container.querySelector("svg")?.remove();
					setError(failure instanceof Error ? failure.message : String(failure));
					setZoomable(false);
				}
			},
		);
		return () => {
			cancelled = true;
			drawing.current = null;
			setMenu(null);
			dispose();
		};
	}, [modelJson, viewKey, revision, proposedKey, layoutError, icons, mode]);

	useEffect(() => {
		if (drawing.current) {
			setViewportPresentation(drawing.current, minimumTextSize, minimumMarkedStrokeWidth);
		}
	}, [minimumTextSize, minimumMarkedStrokeWidth]);

	// Overlays are redrawn on the current drawing when it or their data change.
	useEffect(() => {
		const current = drawing.current;
		if (!current) {
			return;
		}
		markProposed(current.graph, current.proposedIDs);
		applyBadges(current.graph, byID(current, badges));
		applyDiffMarks(current.graph, byID(current, diffMarks));
		applyHighlights(current.graph, new Set(
			[...(highlightedKeys ?? [])].flatMap(key => matchingIDs(current, key)),
		), dimUnhighlighted);
		if (selectedKey !== undefined) {
			// The page may name the selection by ID; the viewer speaks of
			// it by key when it has one.
			selection.current = selectedKey === null
				? null
				: current.tokens.get(current.ids.get(selectedKey) ?? "") ?? selectedKey;
		}
		applySelection(current.graph, selection.current === null ? undefined : current.ids.get(selection.current));
		restyle();
	}, [version, badges, diffMarks, highlightedKeys, dimUnhighlighted, selectedKey,
		minimumTextSize, minimumMarkedStrokeWidth, restyle]);

	// The drawing follows the size of the viewer.
	useEffect(() => {
		const container = host.current;
		if (!container || typeof ResizeObserver === "undefined") {
			return;
		}
		let size = {width: container.clientWidth, height: container.clientHeight};
		const observer = new ResizeObserver(() => {
			const current = drawing.current;
			const next = {width: container.clientWidth, height: container.clientHeight};
			if (current && next.width > 0 && next.height > 0) {
				// A drawing made while the viewer had no size could not be
				// fitted, and one the user has not zoomed or moved since it
				// was fitted should fill the new size: fit it the way it
				// was. Otherwise keep the user's zoom and position.
				if (size.width === 0 || size.height === 0 || transformOf(current.graph) === current.fitted?.transform) {
					fit(current, current.fitted?.fit ?? "readable");
				} else {
					current.graph.resize();
				}
			}
			size = next;
		});
		observer.observe(container);
		return () => observer.disconnect();
	}, []);

	// Selection, the menu, the keyboard and layout changes are read from
	// events on the viewer itself, never from the page around it.
	useEffect(() => {
		const container = host.current;
		if (!container) {
			return;
		}
		// A press that moved is a drag or a pan, not a selection. It is
		// held until the pointer is released, wherever that happens.
		let pressed: {x: number; y: number} | undefined;
		let held = false;
		const onPointerDown = (event: PointerEvent) => {
			pressed = {x: event.clientX, y: event.clientY};
			held = true;
			// The editor keeps the browser from moving the keyboard to what
			// is pressed; the viewer takes it so that its keys work.
			if (event.target instanceof Element && event.target.closest("svg")) {
				container.focus({preventScroll: true});
			}
		};
		const onClick = (event: MouseEvent) => {
			// The menu and the zoom controls act on their own clicks.
			if (event.target instanceof Element && event.target.closest(".mdl-menu, .mdl-zoom")) {
				return;
			}
			setMenu(null);
			if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 4) {
				return;
			}
			const target = targetOf(drawing.current, event.target);
			select(target ? target.key : null);
		};
		const onContextMenu = (event: MouseEvent) => {
			const target = targetOf(drawing.current, event.target);
			if (!target || target.kind === "note") {
				setMenu(null);
				return;
			}
			const bounds = container.getBoundingClientRect();
			if (openMenu(target, event.clientX - bounds.left, event.clientY - bounds.top)) {
				event.preventDefault();
				select(target.key);
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			const current = drawing.current;
			const from = event.target instanceof Element ? event.target : null;
			if (!current || from?.closest("input, textarea, select, [contenteditable], .mdl-menu")) {
				return;
			}
			if (event.ctrlKey || event.metaKey || event.altKey) {
				return;
			}
			// A zoom control with the keyboard on it is pressed with Enter
			// or Space; the other keys keep working there.
			if (from?.closest(".mdl-zoom") && (event.key === "Enter" || event.key === " ")) {
				return;
			}
			switch (event.key) {
				case "ArrowRight":
				case "ArrowDown":
				case "ArrowLeft":
				case "ArrowUp": {
					const {graph} = current;
					const steps = graph.sequence?.map(sequenceStepID) ?? graph.edges.map(edge => edge.id);
					const order = [...graph.nodes().map(node => node.id), ...steps].map(id => current.tokens.get(id));
					if (order.length === 0) {
						return;
					}
					const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
					const index = selection.current === null ? -1 : order.indexOf(selection.current);
					const next = index < 0 ? (step > 0 ? 0 : order.length - 1) : (index + step + order.length) % order.length;
					select(order[next]);
					break;
				}
				case "Enter":
				case "ContextMenu":
				case "F10": {
					if (event.key === "F10" && !event.shiftKey) {
						return;
					}
					const key = selection.current;
					const id = key === null ? undefined : current.ids.get(key);
					const node = id === undefined ? undefined : current.graph.nodesMap.get(id);
					const element = node?.ref ?? current.graph.edges.find(edge => edge.id === id)?.ref;
					if (!element) {
						return;
					}
					const bounds = container.getBoundingClientRect();
					const box = element.getBoundingClientRect();
					const opened = openMenu(
						{kind: node ? "element" : "relationship", key},
						box.left + box.width / 2 - bounds.left,
						box.top + box.height / 2 - bounds.top,
					);
					if (!opened) {
						return;
					}
					break;
				}
				case "Escape":
					if (selection.current === null) {
						return;
					}
					select(null);
					break;
				case "+":
				case "=":
					zoomBy(current, zoomStep);
					break;
				case "-":
					zoomBy(current, 1 / zoomStep);
					break;
				case "0":
					fit(current, "whole");
					break;
				default:
					return;
			}
			// Only a key the viewer acted on is kept from the page.
			event.preventDefault();
		};
		// Badges and marks follow their node while it moves, and the
		// relationships of a moving node, which the editor draws again at
		// each step, keep what the page laid over them.
		let frame = 0;
		const follow = () => {
			if (!held) {
				return;
			}
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				if (drawing.current) {
					positionOverlays(drawing.current.graph);
					restyle();
				}
			});
		};
		// A move ends with the pointer released. The editor finishes the
		// move while handling the same event, so the positions are read
		// once it is done.
		let pending = 0;
		const moved = () => {
			if (!held) {
				return;
			}
			follow();
			held = false;
			clearTimeout(pending);
			pending = window.setTimeout(reportLayout, 0);
		};
		// Scrolling zooms the drawing under an open menu.
		const closeMenu = () => setMenu(null);
		container.addEventListener("pointerdown", onPointerDown);
		container.addEventListener("click", onClick);
		container.addEventListener("contextmenu", onContextMenu);
		container.addEventListener("keydown", onKeyDown);
		container.addEventListener("wheel", closeMenu, {passive: true});
		// The editor follows a drag over the whole document, so a node can
		// be dropped outside the viewer: the move and the release of a press
		// that started on the viewer are heard wherever they happen.
		window.addEventListener("pointermove", follow, true);
		window.addEventListener("pointerup", moved, true);
		window.addEventListener("pointercancel", moved, true);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(pending);
			container.removeEventListener("pointerdown", onPointerDown);
			container.removeEventListener("click", onClick);
			container.removeEventListener("contextmenu", onContextMenu);
			container.removeEventListener("keydown", onKeyDown);
			container.removeEventListener("wheel", closeMenu);
			window.removeEventListener("pointermove", follow, true);
			window.removeEventListener("pointerup", moved, true);
			window.removeEventListener("pointercancel", moved, true);
		};
	}, [openMenu, reportLayout, restyle, select]);

	useImperativeHandle(ref, () => ({
		exportSVG() {
			const current = drawing.current;
			if (!current) {
				throw new Error("the viewer has no diagram to export");
			}
			let svg: string;
			if (current.proposedIDs.size > 0) {
				// The copy is drawn as the model is on screen, with the
				// bends the viewer added.
				const drawn = tokenLayout(modelLayout(current), current.identities);
				svg = exportDiagram(
					latest.current.modelJson, current.viewKey, drawn, latest.current.icons !== false, current.graph.nameOnly,
				);
			} else {
				// The drawing shows the model alone: export it as it is,
				// without what the page laid over it. The overlays are
				// drawn again right after.
				applyBadges(current.graph, new Map());
				applyDiffMarks(current.graph, new Map());
				applyHighlights(current.graph, new Set());
				applySelection(current.graph, undefined);
				styleRelationshipsAndNotes(current.graph, {proposed: new Set(), marks: new Map(), highlighted: new Set()});
				removeOverlayLayer(current.graph);
				try {
					svg = current.graph.exportSVG();
				} finally {
					setVersion(count => count + 1);
				}
			}
			return svg;
		},
		async resetLayout() {
			const current = drawing.current;
			if (!current) {
				return;
			}
			if (current.graph.sequence) {
				fit(current, "whole");
				return;
			}
			await current.graph.autoLayout();
			// The view may have been drawn again while the layout ran.
			if (drawing.current !== current) {
				return;
			}
			// The automatic layout routed every relationship: none follows
			// a bend of the viewer any more.
			current.bent.clear();
			// Every node moved: the view is shown as when first drawn.
			fit(current, "readable");
			positionOverlays(current.graph);
			reportLayout();
		},
		fit() {
			if (drawing.current) {
				fit(drawing.current, "whole");
			}
		},
	}), [reportLayout]);

	return (
		<div className="mdl-viewer" ref={host} tabIndex={0} role="group" aria-label={`Diagram ${viewKey}`}>
			{error && <p className="mdl-error" role="alert">{error}</p>}
			{zoomable && (
				<ZoomControls
					onZoom={factor => {
						if (drawing.current) {
							zoomBy(drawing.current, factor);
						}
					}}
					onShowWhole={() => {
						if (drawing.current) {
							fit(drawing.current, "whole");
						}
					}}
				/>
			)}
			{menu && (
				<Menu
					menu={menu}
					host={host.current}
					onClose={restoreFocus => {
						setMenu(null);
						if (restoreFocus) {
							host.current?.focus({preventScroll: true});
						}
					}}
				/>
			)}
		</div>
	);
});

/**
 * Menu lists the actions of a target inside the viewer. It stays within the
 * viewer, takes the keyboard when it opens and gives it back to the viewer
 * when an entry is chosen or Escape is pressed, and closes without taking it
 * back when the user presses anywhere else.
 */
function Menu({menu, host, onClose}: {
	menu: OpenMenu;
	host: HTMLElement | null;
	onClose: (restoreFocus: boolean) => void;
}) {
	const list = useRef<HTMLUListElement>(null);
	const [position, setPosition] = useState({left: menu.x, top: menu.y});
	// The listener below outlives renders; it reads the latest onClose here.
	const close = useRef(onClose);
	close.current = onClose;

	// Keep the whole menu inside the viewer, then give it the keyboard.
	useLayoutEffect(() => {
		const element = list.current;
		if (!element || !host) {
			return;
		}
		setPosition({
			left: Math.max(0, Math.min(menu.x, host.clientWidth - element.offsetWidth)),
			top: Math.max(0, Math.min(menu.y, host.clientHeight - element.offsetHeight)),
		});
		element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
	}, [menu, host]);

	// A press outside the menu closes it.
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (!(event.target instanceof Node) || !list.current?.contains(event.target)) {
				close.current(false);
			}
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		return () => document.removeEventListener("pointerdown", onPointerDown, true);
	}, []);

	const onKeyDown = (event: React.KeyboardEvent) => {
		const entries = [...(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
		const index = entries.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === "Escape") {
			onClose(true);
		} else if (event.key === "ArrowDown") {
			entries[(index + 1) % entries.length]?.focus();
		} else if (event.key === "ArrowUp") {
			entries[(index - 1 + entries.length) % entries.length]?.focus();
		} else {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	};

	return (
		<ul
			className="mdl-menu"
			role="menu"
			ref={list}
			style={position}
			onKeyDown={onKeyDown}
			onContextMenu={event => event.preventDefault()}
		>
			{menu.actions.map((action, index) => (
				<li role="none" key={index}>
					<button
						type="button"
						role="menuitem"
						disabled={action.disabled}
						onClick={() => {
							onClose(true);
							action.onSelect();
						}}
					>
						{action.label}
					</button>
				</li>
			))}
		</ul>
	);
}

/**
 * ZoomControls are the buttons at the bottom right of the viewer that zoom
 * in, zoom out and show the whole diagram, as +, - and 0 do. They are part of
 * the viewer, not of the diagram: the exported SVG and the layout do not
 * have them. The keyboard reaches them with Tab; the viewer's keys keep
 * working while it is on them.
 */
function ZoomControls({onZoom, onShowWhole}: {
	onZoom: (factor: number) => void;
	onShowWhole: () => void;
}) {
	return (
		<div className="mdl-zoom" role="group" aria-label="Zoom">
			<button
				type="button"
				className="mdl-zoom-in"
				aria-label="Zoom in"
				title="Zoom in"
				onClick={() => onZoom(zoomStep)}
			/>
			<button
				type="button"
				className="mdl-zoom-out"
				aria-label="Zoom out"
				title="Zoom out"
				onClick={() => onZoom(1 / zoomStep)}
			/>
			<button
				type="button"
				className="mdl-zoom-whole"
				aria-label="Show the whole diagram"
				title="Show the whole diagram"
				onClick={onShowWhole}
			/>
		</div>
	);
}

/**
 * draw parses the model, adds the proposals, positions every node and draws
 * the view into container. Nodes with a saved position get it; the others go
 * outside them; with no saved position the whole view is laid out
 * automatically. The caller then fits or restores the zoom. The returned
 * dispose removes the drawing and its listeners.
 */
async function draw(
	container: HTMLElement,
	modelJson: string,
	viewKey: string,
	saved: SavedLayout | undefined,
	proposal: ModelViewerProps["proposed"],
	icons: boolean,
	presentation: Presentation,
): Promise<{drawing: Drawing; dispose: () => void}> {
	if (presentation !== undefined) {
		await document.fonts.ready;
	}
	const model = readModel(modelJson, icons);
	const graph = parseView(model, {}, viewKey, presentation);
	if (!graph) {
		throw new Error(`The model has no view with key "${viewKey}".`);
	}
	// The page receives every layout change as it happens, so nothing is
	// ever left unsaved in the drawing; it handles the keyboard on the
	// viewer itself; and a click selects, it never follows a link.
	graph.confirmLeave = false;
	graph.pageShortcuts = false;
	for (const node of graph.nodes()) {
		node.link = undefined;
	}
	const identities = graph.identities;
	const ids = new Map<string, string>();
	const tokens = new Map<string, string>();
	const relationshipUses = new Map<string, string[]>();
	for (const identity of [...identities.nodes, ...identities.edges]) {
		ids.set(tokenOf(identity), identity.id);
		// An element is also found by its ID when it has a key.
		if (!ids.has(identity.id)) {
			ids.set(identity.id, identity.id);
		}
		tokens.set(identity.id, tokenOf(identity));
	}
	for (const edge of identities.edges) {
		if (!edge.relationship) {
			continue;
		}
		for (const key of new Set([edge.relationship.id, tokenOf(edge.relationship)])) {
			const uses = relationshipUses.get(key) ?? [];
			uses.push(edge.id);
			relationshipUses.set(key, uses);
		}
	}
	for (const step of graph.sequence ?? []) {
		if (step.kind !== "note") {
			continue;
		}
		if (ids.has(step.id) || relationshipUses.has(step.id)) {
			throw new Error(`Sequence note "${step.id}" has the same key as a displayed model item.`);
		}
		ids.set(step.id, step.id);
		tokens.set(step.id, step.id);
	}
	const proposedIDs = addProposed(graph, model, proposal, ids, tokens);
	const bent = new Set<string>();

	const loaded = loadSavedLayout(saved, identities);
	const placedIDs = identities.nodes.map(node => node.id).filter(id => !loaded.missing.includes(id));
	if (placedIDs.length > 0) {
		const layout: SavedLayout = {...loaded.layout};
		const placed: Box[] = placedIDs.map(id => {
			const node = graph.nodesMap.get(id);
			const position = loaded.layout[id] as Position;
			return {id, x: position.x, y: position.y, width: node.width, height: node.height};
		});
		const unplaced: UnplacedNode[] = graph.nodes()
			.filter(node => !placedIDs.includes(node.id))
			.map(node => ({
				id: node.id,
				width: node.width,
				height: node.height,
				neighbors: graph.edges
					.filter(edge => edge.from.id === node.id || edge.to.id === node.id)
					.map(edge => edge.from.id === node.id ? edge.to.id : edge.from.id),
			}));
		const direction = graph.layoutOptions.direction ?? "DOWN";
		for (const [id, position] of placeNewNodes(placed, unplaced, direction, nodeGap)) {
			layout[id] = position;
		}
		// Relationships between the same two nodes would be drawn on top of
		// each other: bend apart those the user gave no route, and whose
		// bend point the user did not remove.
		const centers = new Map(graph.nodes().map(node => [node.id, layout[node.id] as Position]));
		for (const [id, bend] of bendsApart(graph, centers)) {
			if (!("e-" + id in layout) && !("e-" + id + "-deleted" in layout)) {
				layout["e-" + id] = [{...bend, auto: true}];
				bent.add(id);
			}
		}
		graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0]);
	}

	const view = buildGraph(graph, () => {}, "pan", (current, direction) =>
		limitViewerZoom(graph, current * zoomStep ** -direction, current),
	);
	container.querySelector("svg")?.remove();
	container.prepend(view.svg);
	markProposed(graph, proposedIDs);
	if (!graph.sequence && placedIDs.length === 0 && graph.nodes().length > 0) {
		await graph.autoLayout();
	}

	const drawing: Drawing = {viewKey, graph, identities, ids, relationshipUses, tokens, proposedIDs, bent, saved: ""};
	if (!graph.nameOnly) {
		drawing.saved = JSON.stringify(savedLayout(drawing));
	}
	return {
		drawing,
		dispose() {
			(view.svg as unknown as {__cursorInteractionCleanup?: () => void}).__cursorInteractionCleanup?.();
			view.svg.remove();
		},
	};
}

/**
 * readModel parses the JSON model. Without icons it removes the icons of
 * the element styles: an icon is an image loaded from a URL, which a page
 * may not want or allow.
 */
function readModel(modelJson: string, icons: boolean): Model {
	let model: Model;
	try {
		model = JSON.parse(modelJson);
	} catch (failure) {
		throw new Error(`The model is not valid JSON: ${failure instanceof Error ? failure.message : failure}`);
	}
	if (!icons) {
		for (const style of model?.views?.styles?.elements ?? []) {
			delete style.icon;
		}
	}
	return model;
}

/**
 * exportDiagram returns the view as a standalone SVG document, laid out as
 * given. It draws the model alone, out of sight, for a drawing that also
 * shows proposals: they belong to the page, not to the diagram. Like every
 * export it fails when the layout breaks the rules a saved diagram must
 * follow, for example a relationship crossing a label.
 */
function exportDiagram(
	modelJson: string, viewKey: string, layout: SavedLayout, icons: boolean, nameOnly: boolean,
): string {
	const graph = parseView(readModel(modelJson, icons), {[viewKey]: layout}, viewKey, nameOnly ? "name-only" : undefined);
	// A diagram must be in the page for its text to be measured.
	const stage = document.createElement("div");
	stage.style.cssText = "position:absolute;left:-100000px;top:0;width:10px;height:10px;overflow:hidden;visibility:hidden";
	document.body.append(stage);
	try {
		stage.append(buildGraphView(graph));
		return graph.exportSVG();
	} finally {
		stage.remove();
	}
}

/**
 * addProposed adds the proposed elements and relationships to the graph and
 * returns their graph IDs. A proposed element whose parent is drawn as a
 * boundary is drawn inside it. A proposed relationship whose source or
 * destination is unknown is left out.
 */
function addProposed(
	graph: GraphData,
	model: Model,
	overlay: ModelViewerProps["proposed"],
	ids: Map<string, string>,
	tokens: Map<string, string>,
): Set<string> {
	const added = new Set<string>();
	// Proposals get IDs no node or edge of the model has.
	const taken = [...graph.nodesMap.keys(), ...graph.edges.map(edge => edge.id)];
	let prefix = proposedPrefix;
	while (taken.some(id => id.startsWith(prefix))) {
		prefix += "_";
	}
	for (const element of overlay?.elements ?? []) {
		if (ids.has(element.key)) {
			continue; // already in the model
		}
		const id = prefix + element.key;
		const roleTags = element.tags ?? [];
		const kind = element.kind ?? roleTags[roleTags.length - 1];
		const subtitle = [kind, element.technology].filter(Boolean).join(": ");
		const tags = ["Element", ...(element.kind ? [element.kind] : []), ...roleTags];
		const style = elementStyle(model, tags);
		graph.addNode(id, element.name, subtitle, element.description ?? "", style);
		const boundary = element.parentKey === undefined ? undefined : graph.groupsMap.get(ids.get(element.parentKey));
		boundary?.nodes.push(graph.nodesMap.get(id));
		ids.set(element.key, id);
		tokens.set(id, element.key);
		added.add(id);
	}
	for (const relationship of overlay?.relationships ?? []) {
		const source = ids.get(relationship.sourceKey);
		const destination = ids.get(relationship.destinationKey);
		if (ids.has(relationship.key) || !graph.nodesMap.has(source) || !graph.nodesMap.has(destination)) {
			continue;
		}
		const id = prefix + relationship.key;
		const description = relationship.description ?? "";
		const label = relationship.technology ? `${description}\n[${relationship.technology}]` : description;
		graph.addEdge(id, source, destination, label, undefined, {});
		ids.set(relationship.key, id);
		tokens.set(id, relationship.key);
		added.add(id);
	}
	return added;
}

/** placement lists the nodes of the graph with their positions, as text to compare. */
function placement(graph: GraphData): string {
	return graph.nodes().map(node => `${node.id} ${node.x} ${node.y}`).join("\n");
}

/**
 * drawnAs reports whether the saved layout says what the drawing shows: the
 * same place for every node of the model and the same route for every
 * relationship. Entries for nodes the drawing does not have do not count. A
 * drawing without nodes, or no saved layout, is never the same: there is
 * nothing to compare.
 */
function drawnAs(saved: SavedLayout | undefined, drawing: Drawing): boolean {
	if (!saved || drawing.identities.nodes.length === 0) {
		return false;
	}
	return canonical(loadSavedLayout(saved, drawing.identities).layout) === canonical(storedLayout(drawing));
}

/**
 * canonical returns the JSON text of value with the names of each object in
 * order, so that two values holding the same data give the same text.
 */
function canonical(value: unknown): string {
	return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
		? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
		: item);
}

/**
 * relationshipStyles gathers, by graph ID, what the page lays over the
 * relationships of the drawing; selected is the key (or ID) of the
 * selection.
 */
function relationshipStyles(drawing: Drawing, props: ModelViewerProps, selected: string | null): RelationshipStyles {
	return {
		proposed: drawing.proposedIDs,
		marks: byID(drawing, props.diffMarks),
		highlighted: new Set([...(props.highlightedKeys ?? [])].flatMap(key => matchingIDs(drawing, key))),
		selected: selected === null ? undefined : new Set(matchingIDs(drawing, selected)),
	};
}

/**
 * bendsApart returns a bend point for each relationship of the graph that
 * runs between the same two nodes as another one, given where the nodes
 * are. Every such relationship has its place among its neighbors, whether
 * or not the user gave it a route of their own.
 */
function bendsApart(graph: GraphData, centers: Map<string, Position>): Map<string, Position> {
	const links = graph.edges.map(edge => ({id: edge.id, from: edge.from.id, to: edge.to.id}));
	return parallelBends(links, centers, edgeGap);
}

/** transformOf returns the zoom and position of the drawing of the graph. */
function transformOf(graph: GraphData): string | undefined {
	return graph.svg.querySelector("g.zoom")?.getAttribute("transform") ?? undefined;
}

/** fit fits the drawing to the viewer the given way and remembers it. */
function fit(drawing: Drawing, how: Fit): void {
	drawing.graph.fitToView(how === "readable" ? READABLE_ZOOM : 0);
	drawing.fitted = {fit: how, transform: transformOf(drawing.graph)};
}

/** setViewportPresentation applies the page's screen-size preferences in place. */
function setViewportPresentation(drawing: Drawing, minimumText: number | undefined, minimumStroke: number | undefined): void {
	drawing.stopViewportPresentation?.();
	const stroke = Number.isFinite(minimumStroke) && minimumStroke > 0 ? minimumStroke : undefined;
	drawing.stopViewportPresentation = minimumText === undefined && stroke === undefined
		? undefined
		: watchViewportPresentation(drawing.graph, minimumText, stroke);
}

/**
 * zoomBy zooms the drawing by factor around the center of the viewer.
 * A wide view can zoom out to its whole fit below ten percent.
 */
function zoomBy(drawing: Drawing, factor: number): void {
	const graph = drawing.graph;
	const current = getZoom(graph);
	setZoomCentered(graph, limitViewerZoom(graph, current * factor, current));
}

/**
 * savedLayout returns the layout of the drawing as the page stores it, each
 * entry under the key of its node or relationship when it has one.
 */
function savedLayout(drawing: Drawing): SavedLayout {
	return tokenLayout(storedLayout(drawing), drawing.identities);
}

/**
 * storedLayout returns, by graph ID, the part of the drawn layout that is
 * stored: the layout of the model without the bends the viewer itself put
 * between parallel relationships, which it computes again each time it
 * draws.
 */
function storedLayout(drawing: Drawing): SavedLayout {
	const layout = modelLayout(drawing);
	for (const id of ownBends(layout, drawing.bent)) {
		delete layout["e-" + id];
	}
	return layout;
}

/**
 * modelLayout returns the layout of the model as it is drawn, by graph ID:
 * every node and relationship of the drawing except the proposals.
 */
function modelLayout(drawing: Drawing): SavedLayout {
	const layout = drawing.graph.exportLayout() as SavedLayout;
	for (const id of drawing.proposedIDs) {
		delete layout[id];
		delete layout["e-" + id];
		delete layout["e-" + id + "-deleted"];
	}
	return layout;
}

/**
 * rebend moves the bends the viewer put between parallel relationships to
 * where their nodes now are. Without it a relationship would keep bending
 * around the place a node was dragged from.
 */
function rebend(drawing: Drawing): void {
	const graph = drawing.graph;
	const layout = graph.exportLayout() as SavedLayout;
	const own = ownBends(layout, drawing.bent);
	if (own.length === 0) {
		return;
	}
	const centers = new Map(graph.nodes().map(node => [node.id, {x: node.x, y: node.y}]));
	const bends = bendsApart(graph, centers);
	let moved = false;
	for (const id of own) {
		const bend = bends.get(id);
		const [current] = layout["e-" + id] as Position[];
		if (bend && (current.x !== bend.x || current.y !== bend.y)) {
			layout["e-" + id] = [{...bend, auto: true}];
			moved = true;
		}
	}
	if (moved) {
		graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0], true);
	}
}

/**
 * targetOf returns the element, relationship, or note under the event.
 * A badge or mark stands for the element it is drawn on.
 */
function targetOf(drawing: Drawing | null, target: EventTarget | null): SelectionTarget | undefined {
	if (!drawing || !(target instanceof Element)) {
		return undefined;
	}
	const pill = target.closest<SVGGElement>("g[data-node]");
	const group = pill ? null : target.closest("g.node, g.edge, g.sequence-note");
	const id = pill ? pill.dataset.node : group?.id.slice(drawing.graph.idPrefix.length);
	const key = id === undefined ? undefined : drawing.tokens.get(id);
	if (key === undefined) {
		return undefined;
	}
	if (pill || group.classList.contains("node")) {
		return {kind: "element", key};
	}
	return {kind: group.classList.contains("sequence-note") ? "note" : "relationship", key};
}

/** matchingIDs resolves a specific name, or all uses of a model relationship. */
function matchingIDs(drawing: Drawing, key: string): string[] {
	const id = drawing.ids.get(key);
	return id === undefined ? drawing.relationshipUses.get(key) ?? [] : [id];
}

/** byID applies relationship-wide values first so a step's own value wins. */
function byID<T>(drawing: Drawing, values: Record<string, T> | undefined): Map<string, T> {
	const result = new Map<string, T>();
	const entries = Object.entries(values ?? {});
	for (const [key, value] of entries) {
		for (const id of drawing.relationshipUses.get(key) ?? []) {
			result.set(id, value);
		}
	}
	for (const [key, value] of entries) {
		const id = drawing.ids.get(key);
		if (id !== undefined) {
			result.set(id, value);
		}
	}
	return result;
}

/**
 * parseLayouts reads the saved layouts of all views; no text means none is
 * saved. Text that does not hold an object of layouts is reported in error.
 */
function parseLayouts(layoutJson: string | undefined): {layouts: Record<string, SavedLayout>; error?: string} {
	if (!layoutJson) {
		return {layouts: {}};
	}
	let layouts: unknown;
	try {
		layouts = JSON.parse(layoutJson);
	} catch (failure) {
		return {layouts: {}, error: `The layout is not valid JSON: ${failure instanceof Error ? failure.message : failure}`};
	}
	const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);
	if (!isObject(layouts)) {
		return {layouts: {}, error: "The layout must be an object holding the layout of each view by view key."};
	}
	for (const [viewKey, layout] of Object.entries(layouts)) {
		if (!isObject(layout)) {
			return {layouts: {}, error: `The layout of view "${viewKey}" must be an object holding the position of each node.`};
		}
	}
	return {layouts: layouts as Record<string, SavedLayout>};
}

/** injectStyles adds the viewer's rules to the page once. */
function injectStyles(): void {
	if (document.getElementById(styleElementID)) {
		return;
	}
	const style = document.createElement("style");
	style.id = styleElementID;
	style.textContent = viewerStyles;
	document.head.append(style);
}
