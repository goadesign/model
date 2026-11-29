// This file is the component other pages embed to show one view of a model.
// It draws the view with the same code as the mdl editor, lets the user pan,
// zoom, select and move nodes, and reports selection, layout changes and
// menu choices to the page. It loads no font, image or script: text is drawn
// and measured with the fonts of the page.

import React, {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";

import graphStyles from "../graph-view/graph.css?inline";
import {buildGraph, buildGraphView, GraphData, restoreViewState, saveViewState} from "../graph-view/graph";
import {parseView} from "../parseModel";
import {
	Box,
	Identities,
	loadSavedLayout,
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
	markGhosts,
	positionOverlays,
	removeOverlayLayer,
} from "./overlays";
import {MenuAction, ModelViewerHandle, ModelViewerProps, ViewerTarget} from "./types";

/** nodeGap separates nodes placed without a saved position from the others. */
const nodeGap = 80;

/** edgeGap separates relationships drawn between the same two nodes. */
const edgeGap = 90;

/** ghostPrefix starts the ID of every proposed node and edge added to a graph. */
const ghostPrefix = "ghost:";

const styleElementID = "mdl-viewer-styles";

/**
 * viewerStyles holds the rules of the viewer. They all sit under the viewer's
 * root element so that they never style the page around it. Colors come from
 * custom properties a page may set on that element or above it.
 */
const viewerStyles = `
.mdl-viewer {
	--mdl-accent: #2563eb;
	--mdl-success: #15803d;
	--mdl-warning: #b45309;
	--mdl-neutral: #475569;
	--mdl-danger: #b91c1c;
	--mdl-surface: #ffffff;
	--mdl-text: #0f172a;
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden;

	${graphStyles}

	& > svg { position: absolute; inset: 0; user-select: none; }
	& > svg:focus-visible { outline: 2px solid var(--mdl-accent); outline-offset: -2px; }

	.mdl-badge rect, .mdl-diff-mark rect { stroke: var(--mdl-surface); stroke-width: 2; }
	.mdl-badge text, .mdl-diff-mark text { fill: #ffffff; }
	.mdl-tone-neutral rect { fill: var(--mdl-neutral); }
	.mdl-tone-accent rect { fill: var(--mdl-accent); }
	.mdl-tone-success rect { fill: var(--mdl-success); }
	.mdl-tone-warning rect { fill: var(--mdl-warning); }
	.mdl-diff-mark-added rect { fill: var(--mdl-success); }
	.mdl-diff-mark-changed rect { fill: var(--mdl-warning); }
	.mdl-diff-mark-removed rect { fill: var(--mdl-danger); }

	.node.mdl-diff-added .nodeBorder { stroke: var(--mdl-success); stroke-width: 4; }
	.node.mdl-diff-changed .nodeBorder { stroke: var(--mdl-warning); stroke-width: 4; stroke-dasharray: 12 4; }
	.node.mdl-diff-removed .nodeBorder { stroke: var(--mdl-danger); stroke-width: 4; stroke-dasharray: 3 5; }
	.node.mdl-diff-removed { opacity: 0.6; }
	.edge.mdl-diff-added path.edge { stroke: var(--mdl-success); stroke-width: 4; }
	.edge.mdl-diff-changed path.edge { stroke: var(--mdl-warning); stroke-width: 4; stroke-dasharray: 12 4; }
	.edge.mdl-diff-removed path.edge { stroke: var(--mdl-danger); stroke-width: 3; stroke-dasharray: 3 5; }

	.node.mdl-highlighted .nodeBorder { stroke: var(--mdl-accent); stroke-width: 6; }
	.edge.mdl-highlighted path.edge { stroke: var(--mdl-accent); stroke-width: 5; }
	.edge.mdl-selected path.edge { stroke: #29c229; stroke-width: 4; }

	.node.mdl-ghost { opacity: 0.6; }
	.node.mdl-ghost .nodeBorder { stroke-dasharray: 10 6; }
	.edge.mdl-ghost { opacity: 0.6; }
	.edge.mdl-ghost path.edge { stroke-dasharray: 10 6; }

	.mdl-error { margin: 0; padding: 16px; color: var(--mdl-danger); font: 14px/1.4 system-ui, sans-serif; }

	.mdl-menu {
		position: absolute;
		z-index: 1;
		margin: 0;
		padding: 4px;
		min-width: 180px;
		list-style: none;
		background: var(--mdl-surface);
		color: var(--mdl-text);
		border: 1px solid rgba(15, 23, 42, 0.16);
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
		background: rgba(37, 99, 235, 0.12);
		outline: none;
	}
	.mdl-menu button:disabled { opacity: 0.5; cursor: default; }
}
`;

/** drawnNodes remembers, by view key, the nodes of the view when it was last drawn. */
const drawnNodes = new Map<string, string>();

/** Drawing is one view drawn in the page, with the names of its nodes and edges. */
interface Drawing {
	graph: GraphData;
	/** identities names the nodes and edges of the model; proposals are not in it. */
	identities: Identities;
	/** ids gives the graph ID of a node or edge from its key (or ID). */
	ids: Map<string, string>;
	/** tokens gives the key (or ID) of a node or edge from its graph ID. */
	tokens: Map<string, string>;
	/** ghosts lists the graph IDs of the proposed nodes and edges. */
	ghosts: Set<string>;
	/** saved is the last node positions reported to the page, as JSON. */
	saved: string;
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
	const {modelJson, layoutJson, viewKey, badges, diffMarks, ghostOverlay, highlightedKeys, selectedKey} = props;
	const host = useRef<HTMLDivElement>(null);
	const drawing = useRef<Drawing | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [menu, setMenu] = useState<OpenMenu | null>(null);
	// version counts drawings so that overlays are applied again to a new one.
	const [version, setVersion] = useState(0);

	// The listeners below outlive renders; they read the latest props here.
	const latest = useRef(props);
	latest.current = props;

	// layouts holds the layout of each view by view key: what the page gave,
	// then what the user changed since.
	const layouts = useMemo(() => parseLayouts(layoutJson), [layoutJson]);

	// A page usually stores the positions it receives and hands them back in
	// layoutJson. Drawing again for positions that are already on screen
	// would discard the user's zoom, so the saved layout only counts as new
	// when it differs from what is drawn. The same goes for proposals given
	// as a new object with the same content.
	const drawnLayout = useRef<SavedLayout | undefined>(undefined);
	if (!drawing.current || !samePositions(layouts[viewKey], nodePositions(drawing.current))) {
		drawnLayout.current = layouts[viewKey];
	}
	const layout = drawnLayout.current;
	const ghostKey = useMemo(() => JSON.stringify(ghostOverlay ?? null), [ghostOverlay]);

	/** reportLayout tells the page the node positions when they have changed. */
	const reportLayout = useCallback(() => {
		const current = drawing.current;
		if (!current) {
			return;
		}
		const positions = nodePositions(current);
		const serialized = JSON.stringify(positions);
		if (serialized === current.saved) {
			return;
		}
		current.saved = serialized;
		layouts[latest.current.viewKey] = savedLayout(current);
		latest.current.onSaveLayout?.(latest.current.viewKey, positions);
	}, [layouts]);

	// Draw the view whenever the model, the view, the saved layout or the
	// proposals change.
	useEffect(() => {
		const container = host.current;
		if (!container) {
			return;
		}
		injectStyles();
		let cancelled = false;
		let cleanup = () => {};
		void draw(container, modelJson, viewKey, layout, JSON.parse(ghostKey) ?? undefined).then(
			result => {
				if (cancelled) {
					result.dispose();
					return;
				}
				drawing.current = result.drawing;
				cleanup = result.dispose;
				setError(null);
				setVersion(count => count + 1);
			},
			(failure: unknown) => {
				if (!cancelled) {
					drawing.current = null;
					container.replaceChildren();
					setError(failure instanceof Error ? failure.message : String(failure));
				}
			},
		);
		return () => {
			cancelled = true;
			drawing.current = null;
			setMenu(null);
			cleanup();
		};
	}, [modelJson, viewKey, layout, ghostKey]);

	// Overlays are redrawn on the current drawing when it or their data change.
	useEffect(() => {
		const current = drawing.current;
		if (!current) {
			return;
		}
		applyBadges(current.graph, byID(current, badges));
		applyDiffMarks(current.graph, byID(current, diffMarks));
		applyHighlights(current.graph, new Set(
			[...(highlightedKeys ?? [])].map(key => current.ids.get(key)).filter(Boolean),
		));
		applySelection(current.graph, selectedKey ? current.ids.get(selectedKey) : undefined);
	}, [version, badges, diffMarks, highlightedKeys, selectedKey]);

	// Selection, the menu and layout changes are read from events on the viewer.
	useEffect(() => {
		const container = host.current;
		if (!container) {
			return;
		}
		// A press that moved is a drag or a pan, not a selection.
		let pressed: {x: number; y: number} | undefined;
		const onPointerDown = (event: PointerEvent) => {
			pressed = {x: event.clientX, y: event.clientY};
		};
		const onClick = (event: MouseEvent) => {
			setMenu(null);
			if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 4) {
				return;
			}
			const target = targetOf(drawing.current, event.target);
			latest.current.onSelect?.(target ? target.key : null);
		};
		const onContextMenu = (event: MouseEvent) => {
			const target = targetOf(drawing.current, event.target);
			const actions = target ? latest.current.contextActions?.(target) ?? [] : [];
			if (actions.length === 0) {
				setMenu(null);
				return;
			}
			event.preventDefault();
			latest.current.onSelect?.(target.key);
			const bounds = container.getBoundingClientRect();
			setMenu({x: event.clientX - bounds.left, y: event.clientY - bounds.top, actions});
		};
		const onKeyDown = (event: KeyboardEvent) => {
			// The keyboard opens the menu of the selected element.
			if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) {
				return;
			}
			const current = drawing.current;
			const key = latest.current.selectedKey;
			const id = current && key ? current.ids.get(key) : undefined;
			if (!current || !key || !id) {
				return;
			}
			const node = current.graph.nodesMap.get(id);
			const element = node?.ref ?? current.graph.edges.find(edge => edge.id === id)?.ref;
			const actions = latest.current.contextActions?.({kind: node ? "element" : "relationship", key}) ?? [];
			if (!element || actions.length === 0) {
				return;
			}
			event.preventDefault();
			const bounds = container.getBoundingClientRect();
			const box = element.getBoundingClientRect();
			setMenu({x: box.left + box.width / 2 - bounds.left, y: box.top + box.height / 2 - bounds.top, actions});
		};
		// Badges and marks follow their node while it moves.
		let frame = 0;
		const follow = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				if (drawing.current) {
					positionOverlays(drawing.current.graph);
				}
			});
		};
		// A move ends with the pointer released or a key released. The editor
		// finishes the move while handling the same event, so the positions
		// are read once it is done.
		let pending = 0;
		const moved = () => {
			follow();
			clearTimeout(pending);
			pending = window.setTimeout(reportLayout, 0);
		};
		container.addEventListener("pointerdown", onPointerDown);
		container.addEventListener("click", onClick);
		container.addEventListener("contextmenu", onContextMenu);
		container.addEventListener("keydown", onKeyDown);
		container.addEventListener("pointermove", follow);
		container.addEventListener("pointerup", moved);
		container.addEventListener("keyup", moved);
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(pending);
			container.removeEventListener("pointerdown", onPointerDown);
			container.removeEventListener("click", onClick);
			container.removeEventListener("contextmenu", onContextMenu);
			container.removeEventListener("keydown", onKeyDown);
			container.removeEventListener("pointermove", follow);
			container.removeEventListener("pointerup", moved);
			container.removeEventListener("keyup", moved);
		};
	}, [reportLayout]);

	useImperativeHandle(ref, () => ({
		exportSVG() {
			const current = drawing.current;
			if (!current) {
				throw new Error("the viewer has no diagram to export");
			}
			let svg: string;
			if (current.ghosts.size > 0) {
				svg = exportDiagram(latest.current.modelJson, latest.current.viewKey, savedLayout(current));
			} else {
				// The drawing shows the model alone: export it as it is,
				// without what the page laid over it. The overlays are
				// drawn again right after.
				applyBadges(current.graph, new Map());
				applyDiffMarks(current.graph, new Map());
				applyHighlights(current.graph, new Set());
				applySelection(current.graph, undefined);
				removeOverlayLayer(current.graph);
				try {
					svg = current.graph.exportSVG();
				} finally {
					setVersion(count => count + 1);
				}
			}
			latest.current.onExportSVG?.(svg);
			return svg;
		},
		async resetLayout() {
			const current = drawing.current;
			if (!current) {
				return;
			}
			await current.graph.autoLayout({direction: current.graph.layoutDirection ?? "DOWN"});
			positionOverlays(current.graph);
			reportLayout();
		},
		fit() {
			drawing.current?.graph.fitToView();
		},
	}), [reportLayout]);

	return (
		<div className="mdl-viewer" ref={host} tabIndex={0} role="group" aria-label={`Diagram ${viewKey}`}>
			{error && <p className="mdl-error" role="alert">{error}</p>}
			{menu && <Menu menu={menu} onClose={() => setMenu(null)} />}
		</div>
	);
});

/** Menu lists the actions of a target and closes once one is chosen or dismissed. */
function Menu({menu, onClose}: {menu: OpenMenu; onClose: () => void}) {
	const list = useRef<HTMLUListElement>(null);

	// Opening the menu moves the keyboard to its first entry.
	useEffect(() => {
		list.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
	}, [menu]);

	const onKeyDown = (event: React.KeyboardEvent) => {
		const entries = [...(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
		const index = entries.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === "Escape") {
			onClose();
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
			style={{left: menu.x, top: menu.y}}
			onKeyDown={onKeyDown}
			onClick={event => event.stopPropagation()}
			onContextMenu={event => event.preventDefault()}
		>
			{menu.actions.map((action, index) => (
				<li role="none" key={index}>
					<button
						type="button"
						role="menuitem"
						disabled={action.disabled}
						onClick={() => {
							onClose();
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
 * draw parses the model, adds the proposals, positions every node and draws
 * the view into container. Nodes with a saved position get it; the others go
 * outside them; with no saved position the whole view is laid out
 * automatically. The returned dispose removes the drawing and its listeners.
 */
async function draw(
	container: HTMLElement,
	modelJson: string,
	viewKey: string,
	saved: SavedLayout | undefined,
	ghostOverlay: ModelViewerProps["ghostOverlay"],
): Promise<{drawing: Drawing; dispose: () => void}> {
	let model: Parameters<typeof parseView>[0];
	try {
		model = JSON.parse(modelJson);
	} catch (failure) {
		throw new Error(`The model is not valid JSON: ${failure instanceof Error ? failure.message : failure}`);
	}
	const graph = parseView(model, {}, viewKey);
	if (!graph) {
		throw new Error(`The model has no view with key "${viewKey}".`);
	}
	// The page receives every layout change as it happens, so nothing is
	// ever left unsaved in the drawing.
	graph.confirmLeave = false;
	const identities = graph.identities;
	const ids = new Map<string, string>();
	const tokens = new Map<string, string>();
	for (const identity of [...identities.nodes, ...identities.edges]) {
		ids.set(tokenOf(identity), identity.id);
		// An element is also found by its ID when it has a key.
		if (!ids.has(identity.id)) {
			ids.set(identity.id, identity.id);
		}
		tokens.set(identity.id, tokenOf(identity));
	}
	const ghosts = addGhosts(graph, ghostOverlay, ids, tokens);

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
		const direction = graph.layoutDirection ?? "DOWN";
		for (const [id, position] of placeNewNodes(placed, unplaced, direction, nodeGap)) {
			layout[id] = position;
		}
		// The page saves node positions only. Relationships between the same
		// two nodes that have no saved bend point would be drawn on top of
		// each other: bend them apart.
		const centers = new Map(graph.nodes().map(node => [node.id, layout[node.id] as Position]));
		const links = graph.edges
			.filter(edge => !("e-" + edge.id in layout))
			.map(edge => ({id: edge.id, from: edge.from.id, to: edge.to.id}));
		for (const [id, bend] of parallelBends(links, centers, edgeGap)) {
			layout["e-" + id] = [{...bend, auto: true}];
		}
		graph.importLayout(layout as Parameters<GraphData["importLayout"]>[0]);
	}

	const view = buildGraph(graph, () => {}, "pan");
	container.replaceChildren(view.svg);
	markGhosts(graph, ghosts);
	if (placedIDs.length === 0 && graph.nodes().length > 0) {
		await graph.autoLayout({direction: graph.layoutDirection ?? "DOWN"});
	}
	// Drawing the same nodes again keeps the user's zoom; a view that gained
	// or lost nodes is shown whole so that the new ones are visible.
	const nodes = graph.nodes().map(node => node.id).join("\n");
	if (drawnNodes.get(viewKey) !== nodes || !restoreViewState(graph)) {
		graph.fitToView();
	}
	drawnNodes.set(viewKey, nodes);

	const drawing: Drawing = {graph, identities, ids, tokens, ghosts, saved: ""};
	drawing.saved = JSON.stringify(nodePositions(drawing));

	return {
		drawing,
		dispose() {
			saveViewState(graph);
			(view.svg as unknown as {__cursorInteractionCleanup?: () => void}).__cursorInteractionCleanup?.();
			view.svg.remove();
		},
	};
}

/**
 * exportDiagram returns the view as a standalone SVG document, laid out as
 * given. It draws the model alone, out of sight, for a drawing that also
 * shows proposals: they belong to the page, not to the diagram. Like every
 * export it fails when the layout breaks the rules a saved diagram must
 * follow, for example a relationship crossing a label.
 */
function exportDiagram(modelJson: string, viewKey: string, layout: SavedLayout): string {
	const graph = parseView(JSON.parse(modelJson), {[viewKey]: layout}, viewKey);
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
 * addGhosts adds the proposed elements and relationships to the graph and
 * returns their graph IDs. A proposed relationship whose source or
 * destination is unknown is left out.
 */
function addGhosts(
	graph: GraphData,
	overlay: ModelViewerProps["ghostOverlay"],
	ids: Map<string, string>,
	tokens: Map<string, string>,
): Set<string> {
	const ghosts = new Set<string>();
	for (const element of overlay?.elements ?? []) {
		if (ids.has(element.key)) {
			continue; // already in the model
		}
		const id = ghostPrefix + element.key;
		graph.addNode(id, element.name, element.kind ?? "", element.description ?? "", {});
		ids.set(element.key, id);
		tokens.set(id, element.key);
		ghosts.add(id);
	}
	for (const relationship of overlay?.relationships ?? []) {
		const source = ids.get(relationship.sourceKey);
		const destination = ids.get(relationship.destinationKey);
		if (ids.has(relationship.key) || !graph.nodesMap.has(source) || !graph.nodesMap.has(destination)) {
			continue;
		}
		const id = ghostPrefix + relationship.key;
		graph.addEdge(id, source, destination, relationship.description ?? "", undefined, {});
		ids.set(relationship.key, id);
		tokens.set(id, relationship.key);
		ghosts.add(id);
	}
	return ghosts;
}

/** nodePositions returns the position of every node of the model, by key (or ID). */
function nodePositions(drawing: Drawing): Record<string, Position> {
	const positions: Record<string, Position> = {};
	for (const node of drawing.graph.nodes()) {
		if (!drawing.ghosts.has(node.id)) {
			positions[drawing.tokens.get(node.id)] = {x: node.x, y: node.y};
		}
	}
	return positions;
}

/** samePositions reports whether the saved layout places every node where it is drawn. */
function samePositions(saved: SavedLayout | undefined, drawn: Record<string, Position>): boolean {
	if (!saved) {
		return false;
	}
	return Object.entries(drawn).every(([key, position]) => {
		const entry = saved[key] as Position | undefined;
		return entry !== undefined && entry.x === position.x && entry.y === position.y;
	});
}

/** savedLayout returns the layout of the drawing as it is stored, without the proposals. */
function savedLayout(drawing: Drawing): SavedLayout {
	const layout = drawing.graph.exportLayout() as SavedLayout;
	for (const name of Object.keys(layout)) {
		if (name.startsWith(ghostPrefix) || name.startsWith("e-" + ghostPrefix)) {
			delete layout[name];
		}
	}
	return tokenLayout(layout, drawing.identities);
}

/** targetOf returns the element or relationship drawn at the given event target, if any. */
function targetOf(drawing: Drawing | null, target: EventTarget | null): ViewerTarget | undefined {
	if (!drawing || !(target instanceof Element)) {
		return undefined;
	}
	const group = target.closest("g.node, g.edge");
	const id = group?.id.slice(drawing.graph.idPrefix.length);
	const key = id === undefined ? undefined : drawing.tokens.get(id);
	if (key === undefined) {
		return undefined;
	}
	return {kind: group.classList.contains("node") ? "element" : "relationship", key};
}

/** byID returns the given values by graph ID from values by key (or ID), dropping unknown names. */
function byID<T>(drawing: Drawing, values: Record<string, T> | undefined): Map<string, T> {
	const result = new Map<string, T>();
	for (const [key, value] of Object.entries(values ?? {})) {
		const id = drawing.ids.get(key);
		if (id !== undefined) {
			result.set(id, value);
		}
	}
	return result;
}

/** parseLayouts reads the saved layouts of all views; no text means none is saved. */
function parseLayouts(layoutJson: string | undefined): Record<string, SavedLayout> {
	if (!layoutJson) {
		return {};
	}
	const layouts = JSON.parse(layoutJson);
	if (typeof layouts !== "object" || layouts === null || Array.isArray(layouts)) {
		throw new Error("layoutJson must hold an object of layouts by view key");
	}
	return layouts;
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
