// This file declares everything a page needs to show a diagram of a model
// with the ModelViewer component. It names elements and relationships by
// their key, or by their ID when they have no key, and uses only the
// vocabulary of the model: nothing here knows what the page does with it.

/** BadgeTone is the visual weight of a badge. */
export type BadgeTone = "neutral" | "accent" | "success" | "warning";

/** Badge is a short label drawn on an element. */
export interface Badge {
	/** label is the text shown on the element. */
	label: string;
	/** tone chooses the color of the badge; the label carries the meaning. */
	tone: BadgeTone;
	/** detail is shown when the pointer rests on the badge. */
	detail?: string;
}

/** DiffMark says how an element or relationship differs from an earlier model. */
export type DiffMark = "added" | "changed" | "removed";

/** ModelGhostElement is an element that is not in the model, drawn as a proposal. */
export interface ModelGhostElement {
	/** key names the ghost in the other props, like the key of a real element. */
	key: string;
	/** name is the title drawn in the box. */
	name: string;
	/** kind is drawn under the name, for example "Container". */
	kind?: string;
	/** technology is drawn after the kind, for example "Go". */
	technology?: string;
	/** description is drawn under the kind. */
	description?: string;
	/**
	 * parentKey is the key or ID of the element the ghost belongs to. When
	 * the view draws that element as a boundary the ghost is drawn inside.
	 */
	parentKey?: string;
}

/** ModelGhostRelationship is a relationship that is not in the model, drawn as a proposal. */
export interface ModelGhostRelationship {
	/** key names the ghost in the other props, like the key of a real relationship. */
	key: string;
	/** sourceKey is the key or ID of the element, real or ghost, the relationship starts from. */
	sourceKey: string;
	/** destinationKey is the key or ID of the element, real or ghost, it points to. */
	destinationKey: string;
	/** description is the label drawn on the relationship. */
	description?: string;
	/** technology is drawn under the description, for example "gRPC". */
	technology?: string;
}

/** ViewerTarget names the element or relationship an interaction is about. */
export interface ViewerTarget {
	kind: "element" | "relationship";
	/** key is the key of the target, or its ID when it has no key. */
	key: string;
}

/** MenuAction is one entry of the menu opened on an element or relationship. */
export interface MenuAction {
	/** label is the text of the entry. */
	label: string;
	/** onSelect runs when the user chooses the entry. */
	onSelect: () => void;
	/** disabled shows the entry without letting the user choose it. */
	disabled?: boolean;
}

/**
 * ModelViewerProps are the inputs and events of the ModelViewer component.
 *
 * The viewer draws neither the icons of element styles nor the links of
 * elements: it loads nothing from outside the page and never navigates.
 *
 * With the keyboard on the viewer, the arrow keys move the selection from
 * one element or relationship to the next, Enter, the Menu key or Shift+F10
 * open the menu of the selection, Escape clears it, and +, - and 0 zoom in,
 * zoom out and show the whole diagram.
 */
export interface ModelViewerProps {
	/** modelJson is the JSON model produced by the mdl tool or by RunDSL. */
	modelJson: string;
	/**
	 * layoutJson is a JSON object holding, by view key, the saved position of
	 * each node by its key (or ID). Nodes without a saved position are placed
	 * outside the saved ones, which never move; with no saved position at all
	 * the whole view is laid out automatically.
	 */
	layoutJson?: string;
	/** viewKey is the key of the view to show. */
	viewKey: string;
	/** badges holds the badge of each element, by key (or ID). */
	badges?: Record<string, Badge>;
	/** diffMarks marks elements and relationships as added, changed or removed, by key (or ID). */
	diffMarks?: Record<string, DiffMark>;
	/** ghostOverlay lists proposed elements and relationships to draw with the model. */
	ghostOverlay?: {elements: ModelGhostElement[]; relationships: ModelGhostRelationship[]};
	/** highlightedKeys lists the elements and relationships to emphasize, by key (or ID). */
	highlightedKeys?: ReadonlySet<string>;
	/** selectedKey is the selected element or relationship, by key (or ID). */
	selectedKey?: string | null;
	/** contextActions returns the menu entries for a target; no entries means no menu. */
	contextActions?: (target: ViewerTarget) => MenuAction[];
	/** onSelect receives the key (or ID) of what the user selected, null when nothing is. */
	onSelect?: (key: string | null) => void;
	/**
	 * onSaveLayout receives the position of every node of the view, by key
	 * (or ID), each time the user moves nodes or resets the layout.
	 */
	onSaveLayout?: (viewKey: string, positions: Record<string, {x: number; y: number}>) => void;
	/** onExportSVG receives the SVG text each time exportSVG is called on the viewer. */
	onExportSVG?: (svg: string) => void;
}

/** ModelViewerHandle lets a page act on a mounted viewer through its ref. */
export interface ModelViewerHandle {
	/** exportSVG returns the diagram as a standalone SVG document. */
	exportSVG(): string;
	/** resetLayout discards the saved positions of the view and lays it out automatically. */
	resetLayout(): Promise<void>;
	/** fit zooms and pans so that the whole diagram is visible. */
	fit(): void;
}

import type {ForwardRefExoticComponent, RefAttributes} from "react";

/**
 * ModelViewer shows one view of a model. See ModelViewerProps for its inputs
 * and events and ModelViewerHandle for what its ref offers.
 */
export declare const ModelViewer: ForwardRefExoticComponent<ModelViewerProps & RefAttributes<ModelViewerHandle>>;
