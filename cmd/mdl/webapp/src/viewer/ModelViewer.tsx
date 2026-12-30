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
import {
	buildGraph, buildGraphView, getZoom, GraphData, Group, isGroup, limitViewerZoom, Node as GraphNode, setZoomCentered,
} from "../graph-view/graph";
import {
	markedOutline, markedStrokeAttribute, markedStrokeSource, watchViewportPresentation,
} from "../graph-view/viewport-presentation";
import {sequenceStepID} from "../graph-view/sequence";
import {boxesOverlap} from "../graph-view/intersect";
import {applySavedLayout, bendsApart, drawnParts, ProposedLayout} from "../graph-view/saved-layout";
import {elementStyle, parseView, relationshipStyle} from "../parseModel";
import {
	Identities,
	isPosition,
	layoutForView,
	loadSavedLayout,
	ownBends,
	Position,
	SavedLayout,
	tokenLayout,
	tokenOf,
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
import {DrawnItem, MenuAction, ModelViewerHandle, ModelViewerProps, ViewerTarget} from "./types";

/** Model is the parsed JSON model a view is drawn from. */
type Model = Parameters<typeof parseView>[0];
type Presentation = Parameters<typeof parseView>[3];
/** SelectionTarget adds sequence notes to the model targets that can be selected. */
type SelectionTarget = ViewerTarget | {kind: "note"; key: string};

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
	/* While the page saves the layout, one finger on the drawing moves and
	   pans it, and two fingers still zoom the page. Otherwise the browser
	   scrolls the page with touches. */
	&.mdl-arranging > svg { touch-action: pinch-zoom; }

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

	.group.mdl-diff-added > rect,
	.node.mdl-diff-added .nodeBorder { stroke: ${color.success}; stroke-width: 4; }
	.group.mdl-diff-changed > rect,
	.node.mdl-diff-changed .nodeBorder { stroke: ${color.warning}; stroke-width: 4; stroke-dasharray: 12 4; }
	.group.mdl-diff-removed > rect,
	.node.mdl-diff-removed .nodeBorder { stroke: ${color.danger}; stroke-width: 4; stroke-dasharray: 3 5; }
	.edge.mdl-diff-added path.edge { stroke: ${color.success}; stroke-width: 4; }
	.edge.mdl-diff-changed path.edge { stroke: ${color.warning}; stroke-width: 4; stroke-dasharray: 12 4; }
	.edge.mdl-diff-removed path.edge { stroke: ${color.danger}; stroke-width: 3; stroke-dasharray: 3 5; }

	.group.mdl-highlighted > rect,
	.node.mdl-highlighted .nodeBorder { stroke: ${color.accent}; stroke-width: 6; }
	.edge.mdl-highlighted path.edge { stroke: ${color.accent}; stroke-width: 5; }

	.node.mdl-proposed .nodeBorder { stroke-dasharray: 10 6; }
	.edge.mdl-proposed path.edge { stroke-dasharray: 10 6; }

	.group.mdl-selected > rect,
	.node.selected .nodeBorder { stroke: ${color.selection}; stroke-width: 5; }
	.edge.selected path, .edge.selected > rect { stroke: ${color.selection}; }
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
		.node.selected .${markedOutline}, :is(.edge, .sequence-note, .group).mdl-selected .${markedOutline} {
			stroke: ${color.selection};
			--mdl-outline-width: 5px;
			--mdl-outline-floor: calc(var(--mdl-stroke-floor) * 5 / 3);
		}
		/* Selection is drawn solid, except on a proposal: its dashes are
		   what tell it from the model's own items. */
		:is(.node.selected, :is(.edge, .sequence-note).mdl-selected):not(.mdl-proposed) .${markedOutline} {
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
	/** identities names the nodes and edges of the model. Proposals are not in it. */
	identities: Identities;
	/** ids gives the graph ID of a node or edge from its key (or ID). */
	ids: Map<string, string>;
	/** relationshipUses gives all edges of a repeated relationship by its model key or ID. */
	relationshipUses: Map<string, string[]>;
	/** tokens gives the key (or ID) of a node or edge from its graph ID. */
	tokens: Map<string, string>;
	/** proposal is the content of the proposals, as proposalText returns it. */
	proposal: string;
	/** proposedIDs lists the graph IDs of the proposed nodes and edges. */
	proposedIDs: Set<string>;
	/** reportedItems is the immutable list last given to the page for this drawing. */
	reportedItems?: readonly DrawnItem[];
	/** boundaries holds the boundary each proposed node belongs to, for those whose parent is drawn as one. */
	boundaries: ReadonlyMap<GraphNode, Group>;
	/**
	 * bent lists the graph IDs of the relationships the viewer gave a bend
	 * point so that they do not hide a relationship between the same two
	 * nodes. Such a bend follows the nodes and is not saved, until the user
	 * moves it.
	 */
	bent: Set<string>;
	/** saved is the last layout reported to the page, as JSON. */
	saved: string;
	/** arrangement is the last layout drawn, proposals included, as JSON. It leaves out a drag under way. */
	arrangement: string;
	/** proposals is where arrangement has the proposals, if the drawing has any and a layout to save. */
	proposals?: DrawnProposals;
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
 * DrawnProposals is where a drawing shows its proposals. Everything is named
 * by the key (or ID) the page knows it by: another drawing may number it
 * differently.
 */
interface DrawnProposals {
	/** proposal is their content, as proposalText returns it. */
	proposal: string;
	/** nodes gives each element its position, the boundary it is inside and what the part it is drawn with covers. */
	nodes: Map<string, Position & {inside?: string; covers: string[]}>;
	/** routes gives each relationship the nodes it connects, as endName returns them, and its layout entries by suffix. */
	routes: Map<string, {ends: string[]; entries: Array<[suffix: string, value: unknown]>}>;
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
	/** proposals is the part of the drawn layout the page never gets. It goes with layout. */
	proposals?: DrawnProposals;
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
		dimUnhighlighted, selectedKey, minimumTextSize, minimumMarkedStrokeWidth,
	} = props;
	const mode = presentationOf(props);
	const icons = props.icons !== false;
	const reportsItems = props.onDrawnItems !== undefined;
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
	const incoming = layoutForView(layouts, viewKey);
	const layoutError = invalidLayout ?? (mode === "name-only" && incoming !== undefined
		? `Name-only view "${viewKey}" uses automatic layout. Remove its saved layout or show the detailed view.`
		: undefined);

	// A page usually stores the layout it receives and hands it back in
	// layoutJson. Drawing again what is already on screen would restart the
	// user's work for nothing, so a layout from the page only causes a new
	// drawing when it differs from what is drawn, be it by one route. A
	// layout taken away does: the view is then laid out again. The layout the
	// page gave before, given again because another view changed, says nothing
	// new: the page may not have stored yet what the user moved since.
	const source = useRef<LayoutSource>({viewKey, presentation: mode, incoming, layout: incoming, revision: 0});
	if (source.current.viewKey !== viewKey || source.current.presentation !== mode) {
		source.current = {viewKey, presentation: mode, incoming, layout: incoming, revision: source.current.revision + 1};
	} else if (source.current.incoming !== incoming) {
		const given = source.current.incoming;
		source.current.incoming = incoming;
		if (canonical(incoming) !== canonical(given)) {
			// The layout from the page is the one the next drawing uses: it
			// may place nodes the drawing does not have yet.
			source.current.layout = incoming;
			const current = drawing.current;
			if (current && current.viewKey === viewKey && drawnAs(incoming, current)) {
				source.current.proposals = current.proposals;
			} else {
				source.current.proposals = undefined;
				source.current.revision += 1;
			}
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
		// The next drawing starts from what is on screen, proposals included.
		// The page only gets the part of it that belongs to the model.
		const arrangement = JSON.stringify(current.graph.exportLayout());
		if (arrangement !== current.arrangement) {
			current.arrangement = arrangement;
			current.proposals = drawnProposals(current);
			if (source.current.viewKey === current.viewKey) {
				source.current.layout = layout;
				source.current.proposals = current.proposals;
			}
		}
		if (serialized === current.saved) {
			return;
		}
		current.saved = serialized;
		latest.current.onSaveLayout?.(current.viewKey, layout);
	}, [restyle]);

	/**
	 * arranged follows the user moving nodes and bends in the drawing: badges
	 * and marks stay on their node, and the relationships of a moving node,
	 * which the editor draws again at each step, keep what the page laid over
	 * them. The page gets the layout once the drawing settled.
	 */
	const followFrame = useRef(0);
	const arranged = useCallback((settled: boolean) => {
		cancelAnimationFrame(followFrame.current);
		const follow = () => {
			if (drawing.current) {
				positionOverlays(drawing.current.graph);
				restyle();
			}
		};
		if (!settled) {
			followFrame.current = requestAnimationFrame(follow);
			return;
		}
		follow();
		reportLayout();
	}, [reportLayout, restyle]);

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
			setError(layoutError);
			setZoomable(false);
			return;
		}
		const controller = new AbortController();
		let dispose = () => {};
		const presentationKey = JSON.stringify([viewKey, mode]);
		void draw(
			container, modelJson, viewKey, source.current.layout, source.current.proposals,
			JSON.parse(proposedKey) ?? undefined, icons, mode,
			() => arranges(latest.current), arranged, controller.signal,
		).then(
			result => {
				if (controller.signal.aborted) {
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
					// A drag in progress is taken back first: the view is
					// remembered as it is without it.
					result.drawing.stopViewportPresentation?.();
					result.dispose();
					const transform = transformOf(graph);
					if (transform) {
						shown.current.set(presentationKey, {placement: placement(graph), transform, fitted: result.drawing.fitted});
					}
				};
				setError(null);
				setZoomable(graph.nodes().length > 0);
				setVersion(count => count + 1);
			},
			(failure: unknown) => {
				if (!controller.signal.aborted) {
					drawing.current = null;
					setError(failure instanceof Error ? failure.message : String(failure));
					setZoomable(false);
				}
			},
		);
		return () => {
			controller.abort();
			const hadReport = drawing.current?.reportedItems !== undefined;
			drawing.current = null;
			setMenu(null);
			dispose();
			if (hadReport) {
				latest.current.onDrawnItems?.(null);
			}
		};
	}, [modelJson, viewKey, revision, proposedKey, layoutError, icons, mode, arranged]);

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
		if (selectedKey !== undefined) {
			// The page may name the selection by ID; the viewer speaks of
			// it by key when it has one.
			selection.current = selectedKey === null
				? null
				: current.tokens.get(current.ids.get(selectedKey) ?? "") ?? selectedKey;
		}
		const styles = relationshipStyles(current, latest.current, selection.current);
		markProposed(current.graph, styles.proposed);
		applyBadges(current.graph, byID(current, badges));
		applyDiffMarks(current.graph, styles.marks);
		applyHighlights(current.graph, styles.highlighted, dimUnhighlighted);
		applySelection(current.graph, selection.current === null ? undefined : current.ids.get(selection.current));
		styleRelationshipsAndNotes(current.graph, styles);
		const report = latest.current.onDrawnItems;
		if (report) {
			const items = drawnItems(current, styles);
			if (!sameDrawnItems(current.reportedItems, items)) {
				items.forEach(item => Object.freeze(item));
				current.reportedItems = Object.freeze(items);
				report(current.reportedItems);
			}
		} else {
			current.reportedItems = undefined;
		}
	}, [version, badges, diffMarks, highlightedKeys, dimUnhighlighted, selectedKey, reportsItems,
		minimumTextSize, minimumMarkedStrokeWidth]);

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

	// Selection, the menu and the keyboard are read from events on the viewer
	// itself, never from the page around it.
	useEffect(() => {
		const container = host.current;
		if (!container) {
			return;
		}
		const onPointerDown = (event: PointerEvent) => {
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
			// The editor prevents the default of a click that ends a drag, a
			// pan or a cancelled press: it selects nothing.
			if (event.defaultPrevented) {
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
					const order = [...graph.nodes().map(node => node.id), ...graph.groupsMap.keys(), ...steps]
						.map(id => current.tokens.get(id)).filter(key => key !== undefined);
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
					const node = id === undefined ? undefined : current.graph.end(id);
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
		// Scrolling zooms the drawing under an open menu.
		const closeMenu = () => setMenu(null);
		container.addEventListener("pointerdown", onPointerDown);
		container.addEventListener("click", onClick);
		container.addEventListener("contextmenu", onContextMenu);
		container.addEventListener("keydown", onKeyDown);
		container.addEventListener("wheel", closeMenu, {passive: true});
		return () => {
			container.removeEventListener("pointerdown", onPointerDown);
			container.removeEventListener("click", onClick);
			container.removeEventListener("contextmenu", onContextMenu);
			container.removeEventListener("keydown", onKeyDown);
			container.removeEventListener("wheel", closeMenu);
		};
	}, [openMenu, select]);

	useImperativeHandle(ref, () => ({
		exportSVG() {
			const current = drawing.current;
			if (!current) {
				throw new Error("the viewer has no diagram to export");
			}
			let svg: string;
			if (current.proposedIDs.size > 0) {
				// The copy is arranged as the model is on screen. The viewer
				// adds its bends again: they made room for the proposals.
				const drawn = savedLayout(current);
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
			await layOut(current.graph, current.boundaries);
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
		<div
			className={arranges(props) ? "mdl-viewer mdl-arranging" : "mdl-viewer"}
			ref={host}
			tabIndex={0}
			role="group"
			aria-label={`Diagram ${viewKey}`}
		>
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
 * automatically. touchDrags tells, at each press of a finger, whether it
 * drags on the drawing, and arranged is told what the user moves there, as
 * the drawing's arrangeListener is. Cancellation removes this draw's
 * provisional SVG and its listeners while layout is pending. The caller owns
 * disposal after success.
 */
async function draw(
	container: HTMLElement,
	modelJson: string,
	viewKey: string,
	saved: SavedLayout | undefined,
	drawn: DrawnProposals | undefined,
	proposal: ModelViewerProps["proposed"],
	icons: boolean,
	presentation: Presentation,
	touchDrags: () => boolean,
	arranged: (settled: boolean) => void,
	signal: AbortSignal,
): Promise<{drawing: Drawing; dispose: () => void}> {
	if (presentation !== undefined) {
		await document.fonts.ready;
	}
	signal.throwIfAborted();
	const model = readModel(modelJson, icons);
	const graph = parseView(model, {}, viewKey, presentation);
	if (!graph) {
		throw new Error(`The model has no view with key "${viewKey}".`);
	}
	// The page receives every layout change as it happens, so nothing is
	// ever left unsaved in the drawing; it handles the keyboard on the
	// viewer itself; a click selects, it never follows a link; and a touch
	// drags on the drawing only while the page saves the layout.
	graph.confirmLeave = false;
	graph.pageShortcuts = false;
	graph.touchDrags = touchDrags;
	graph.arrangeListener = arranged;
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
	const {proposedIDs, boundaries} = addProposed(graph, model, proposal, ids, tokens);
	const text = proposalText(proposal);
	const restored = applySavedLayout(
		graph, saved, undefined, drawn?.proposal === text ? proposedLayout(drawn, {graph, ids, tokens, proposedIDs, boundaries}) : undefined,
		boundaries,
	);
	const bent = restored ?? new Set<string>();

	const view = buildGraph(graph, () => {}, "pan", (current, direction) =>
		limitViewerZoom(graph, current * zoomStep ** -direction, current),
	);
	const dispose = () => {
		(view.svg as unknown as {__cursorInteractionCleanup?: () => void}).__cursorInteractionCleanup?.();
		view.svg.remove();
	};
	signal.addEventListener("abort", dispose, {once: true});
	try {
		container.prepend(view.svg);
		markProposed(graph, proposedIDs);
		if (!graph.sequence && restored === undefined && graph.nodes().length > 0) {
			await layOut(graph, boundaries);
			signal.throwIfAborted();
		}

		const drawing: Drawing = {
			viewKey, graph, identities, ids, relationshipUses, tokens, proposal: text, proposedIDs, boundaries, bent,
			saved: "", arrangement: JSON.stringify(graph.exportLayout()),
		};
		if (!graph.nameOnly) {
			drawing.saved = JSON.stringify(savedLayout(drawing));
			drawing.proposals = drawnProposals(drawing);
		}
		return {drawing, dispose};
	} catch (failure) {
		if (!signal.aborted) {
			dispose();
		}
		throw failure;
	} finally {
		signal.removeEventListener("abort", dispose);
	}
}

/**
 * layOut positions every node automatically, with each proposed node inside
 * the boundary it belongs to. Nodes restored from a saved layout keep the
 * outlines they were saved with, so proposals first join a boundary only here.
 * When the layout fails the drawing stays as it was, without them.
 */
async function layOut(graph: GraphData, boundaries: ReadonlyMap<GraphNode, Group>): Promise<void> {
	const joining = [...boundaries].filter(([node, boundary]) => !boundary.nodes.includes(node));
	for (const [node, boundary] of joining) {
		boundary.nodes.push(node);
	}
	try {
		await graph.autoLayout();
	} catch (failure) {
		for (const [node, boundary] of joining) {
			boundary.nodes = boundary.nodes.filter(member => member !== node);
		}
		throw failure;
	}
}

/** proposalText returns the content of a proposal, the same whatever the order of its items and fields. */
function proposalText(proposal: ModelViewerProps["proposed"]): string {
	const byKey = (items: Array<{key: string}>) => Object.fromEntries(items.map(item => [item.key, item]));
	return canonical({elements: byKey(proposal?.elements ?? []), relationships: byKey(proposal?.relationships ?? [])});
}

/** boundaryName returns the key of a boundary, or its ID when it has none. */
function boundaryName(boundary: Group): string {
	return boundary.key || boundary.id;
}

/**
 * endName names an end of a proposed relationship. A proposed element, one of
 * the model and a boundary never have the same name.
 */
function endName(end: GraphNode | Group, {tokens, proposedIDs}: Pick<Drawing, "tokens" | "proposedIDs">): string {
	if (isGroup(end)) {
		return "boundary " + boundaryName(end);
	}
	return (proposedIDs.has(end.id) ? "proposed " : "drawn ") + tokens.get(end.id);
}

/**
 * drawnProposals returns where the drawing shows its proposals, if it has any,
 * without the bends the viewer computes itself.
 */
function drawnProposals(drawing: Drawing): DrawnProposals | undefined {
	const {graph, tokens, proposal, proposedIDs, boundaries, bent} = drawing;
	if (proposedIDs.size === 0) {
		return undefined;
	}
	const layout = graph.exportLayout() as SavedLayout;
	const own = new Set(ownBends(layout, bent));
	const nodes: DrawnProposals["nodes"] = new Map();
	const parts = drawnParts(graph);
	for (const part of parts) {
		for (const node of part.members.filter(member => proposedIDs.has(member.id))) {
			const boundary = boundaries.get(node);
			nodes.set(tokens.get(node.id), {
				x: node.x, y: node.y,
				inside: boundary?.nodes.includes(node) ? boundaryName(boundary) : undefined,
				covers: parts.filter(other => other !== part && boxesOverlap(other.area, part.area))
					.map(other => tokens.get(other.id)),
			});
		}
	}
	const routes: DrawnProposals["routes"] = new Map();
	for (const edge of graph.edges.filter(candidate => proposedIDs.has(candidate.id) && !own.has(candidate.id))) {
		routes.set(tokens.get(edge.id), {
			ends: [endName(edge.from, drawing), endName(edge.to, drawing)],
			entries: ["", "-deleted"].filter(suffix => "e-" + edge.id + suffix in layout)
				.map(suffix => [suffix, layout["e-" + edge.id + suffix]]),
		});
	}
	return {proposal, nodes, routes};
}

/**
 * proposedLayout returns what of the drawn proposals still holds in a new
 * graph with the same proposal. What is now in the model is no longer
 * proposed. An element drawn inside a boundary needs to belong to it still,
 * and a relationship needs to connect the same two nodes.
 */
function proposedLayout(
	drawn: DrawnProposals,
	next: Pick<Drawing, "graph" | "ids" | "tokens" | "proposedIDs" | "boundaries">,
): ProposedLayout {
	const {graph, ids, tokens, proposedIDs, boundaries} = next;
	const nodes: ProposedLayout["nodes"] = new Map();
	for (const [key, {x, y, inside, covers}] of drawn.nodes) {
		const id = ids.get(key);
		const boundary = boundaries.get(graph.nodesMap.get(id));
		if (proposedIDs.has(id) && (inside === undefined || boundary && boundaryName(boundary) === inside)) {
			nodes.set(id, {
				x, y, boundary: inside === undefined ? undefined : boundary, covers: new Set(covers.map(token => ids.get(token))),
			});
		}
	}
	const routes: ProposedLayout["routes"] = new Map();
	for (const edge of graph.edges.filter(candidate => proposedIDs.has(candidate.id))) {
		const route = drawn.routes.get(tokens.get(edge.id));
		if (route?.ends[0] === endName(edge.from, next) && route.ends[1] === endName(edge.to, next)) {
			routes.set(edge.id, Object.fromEntries(route.entries.map(([suffix, value]) => ["e-" + edge.id + suffix, value])));
		}
	}
	return {nodes, routes};
}

/** presentationOf returns how the page asks to show the view. */
function presentationOf({presentation, nameOnly}: ModelViewerProps): Presentation {
	return presentation === "sequence" ? "sequence" : nameOnly ? "name-only" : undefined;
}

/**
 * arranges tells whether the user arranges the view with one finger, which
 * otherwise scrolls the page: the page saves the layout, and the view has one
 * to save, which a sequence and a view of names only do not.
 */
function arranges(props: ModelViewerProps): boolean {
	return props.onSaveLayout !== undefined && presentationOf(props) === undefined;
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
	const graph = parseView(readModel(modelJson, icons), {}, viewKey, nameOnly ? "name-only" : undefined);
	applySavedLayout(graph, layout);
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
 * addProposed adds the proposed elements and relationships to the graph. It
 * returns their graph IDs, and the boundary of each proposed element whose
 * parent is drawn as one. A proposed relationship whose source or destination
 * is unknown is left out.
 *
 * A container view draws a software system as a box until it shows one of its
 * containers. The containers proposed in such a system are drawn inside a
 * boundary that replaces the box.
 */
function addProposed(
	graph: GraphData,
	model: Model,
	overlay: ModelViewerProps["proposed"],
	ids: Map<string, string>,
	tokens: Map<string, string>,
): {proposedIDs: Set<string>; boundaries: Map<GraphNode, Group>} {
	const added = new Set<string>();
	const boundaries = new Map<GraphNode, Group>();
	const systems = model.views.containerViews?.some(view => view.key === graph.id) ? model.model.softwareSystems ?? [] : [];
	// A key wins over an ID, as it does for the nodes and relationships in ids.
	const boundaryNamed = (name: string | undefined) => !name ? undefined :
		[...graph.groupsMap.values()].find(group => group.key === name) ??
			graph.groupsMap.get(ids.get(name) ?? name);
	const endNamed = (name: string) => graph.nodesMap.get(ids.get(name)) ?? boundaryNamed(name);
	// Proposals get IDs no node or edge of the model has.
	const taken = [...graph.nodesMap.keys(), ...graph.edges.map(edge => edge.id)];
	let prefix = proposedPrefix;
	while (taken.some(id => id.startsWith(prefix))) {
		prefix += "_";
	}
	for (const element of overlay?.elements ?? []) {
		if (ids.has(element.key) || boundaryNamed(element.key)) {
			continue; // already in the model
		}
		const id = prefix + element.key;
		const roleTags = element.tags ?? [];
		const kind = element.kind ?? roleTags[roleTags.length - 1];
		const subtitle = [kind, element.technology].filter(Boolean).join(": ");
		const tags = ["Element", ...(element.kind ? [element.kind] : []), ...roleTags];
		const style = elementStyle(model, tags);
		graph.addNode(id, element.name, subtitle, element.description ?? "", style, undefined, tags.join(","));
		let boundary = boundaryNamed(element.parentKey);
		const box = graph.nodesMap.get(ids.get(element.parentKey));
		if (!boundary && box && systems.some(system => system.id === box.id)) {
			boundary = graph.drawAsBoundary(box, tokens.get(box.id));
		}
		if (boundary) {
			const node = graph.nodesMap.get(id);
			boundaries.set(node, boundary);
			if (boundary.box) {
				boundary.nodes.push(node);
			}
		}
		ids.set(element.key, id);
		tokens.set(id, element.key);
		added.add(id);
	}
	for (const relationship of overlay?.relationships ?? []) {
		const source = endNamed(relationship.sourceKey);
		const destination = endNamed(relationship.destinationKey);
		if (ids.has(relationship.key) || !source || !destination) {
			continue;
		}
		const id = prefix + relationship.key;
		const description = relationship.description ?? "";
		const label = relationship.technology ? `${description}\n[${relationship.technology}]` : description;
		graph.addEdge(id, source.id, destination.id, label, undefined, relationshipStyle(model, ["Relationship"]), "Relationship");
		ids.set(relationship.key, id);
		tokens.set(id, relationship.key);
		added.add(id);
	}
	return {proposedIDs: added, boundaries};
}

/** placement lists the nodes of the graph with their positions, as text to compare. */
function placement(graph: GraphData): string {
	return graph.nodes().map(node => `${node.id} ${node.x} ${node.y}`).join("\n");
}

/**
 * drawnAs reports whether the saved layout says what the drawing shows: the
 * same place for every node of the model and the same route for every
 * relationship. Entries for nodes the drawing does not have do not count, and
 * neither does a drag under way: the page may hand back the move before it, and
 * drawing again would take the drag from the user. A drawing without nodes, or
 * no saved layout, is never the same: there is nothing to compare.
 */
function drawnAs(saved: SavedLayout | undefined, drawing: Drawing): boolean {
	if (!saved || drawing.identities.nodes.length === 0) {
		return false;
	}
	const layout = (value: SavedLayout) => canonical(loadSavedLayout(value, drawing.identities).layout);
	return drawing.saved !== "" && layout(saved) === layout(JSON.parse(drawing.saved));
}

/**
 * canonical returns the JSON text of value with the names of each object in
 * order, so that two values holding the same data give the same text. No
 * value gives no text.
 */
function canonical(value: unknown): string | undefined {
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

/** drawnItems reads the rendered graph and the same resolved overlays that painted it. */
function drawnItems(drawing: Drawing, styles: RelationshipStyles): DrawnItem[] {
	const {graph, tokens} = drawing;
	const items: DrawnItem[] = [];
	const add = (kind: DrawnItem["kind"], id: string, tags = "", key = tokens.get(id) ?? id) => items.push({
		kind, key, tags,
		proposed: styles.proposed.has(id),
		diffMark: styles.marks.get(id),
		highlighted: styles.highlighted.has(id),
	});
	for (const node of graph.nodesMap.values()) {
		add("node", node.id, node.tags);
	}
	for (const group of graph.groupsMap.values()) {
		if (group.ref) {
			add("boundary", group.id, group.tags, boundaryName(group));
		}
	}
	for (const edge of graph.edges) {
		add("relationship", edge.id, edge.tags);
	}
	for (const step of graph.sequence ?? []) {
		if (step.kind === "note") {
			add("note", step.id);
		}
	}
	return items;
}

/** sameDrawnItems compares what the page sees so equivalent overlay props do not send another report. */
function sameDrawnItems(previous: readonly DrawnItem[] | undefined, items: readonly DrawnItem[]): boolean {
	return previous?.length === items.length && items.every((item, index) => {
		const before = previous[index];
		return item.key === before.key && item.kind === before.kind && item.tags === before.tags &&
			item.proposed === before.proposed && item.diffMark === before.diffMark && item.highlighted === before.highlighted;
	});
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
	const layout = drawing.graph.exportLayout() as SavedLayout;
	for (const id of drawing.proposedIDs) {
		delete layout[id];
		delete layout["e-" + id];
		delete layout["e-" + id + "-deleted"];
	}
	for (const id of ownBends(layout, drawing.bent)) {
		delete layout["e-" + id];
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
	const bends = bendsApart(graph);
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
 * A badge or mark stands for the element it is drawn on. The outline of a
 * system that was a box until an element was proposed in it still stands for
 * the system; the other outlines stand for nothing.
 */
function targetOf(drawing: Drawing | null, target: EventTarget | null): SelectionTarget | undefined {
	if (!drawing || !(target instanceof Element)) {
		return undefined;
	}
	const pill = target.closest<SVGGElement>("g[data-node]");
	const group = pill ? null : target.closest("g.node, g.group, g.edge, g.sequence-note");
	const id = pill ? pill.dataset.node : group?.id.slice(drawing.graph.idPrefix.length);
	const key = id === undefined ? undefined : drawing.tokens.get(id);
	if (key === undefined) {
		return undefined;
	}
	if (pill || group.matches(".node, .group")) {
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
