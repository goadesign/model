// This file declares everything a page needs to show a diagram of a model
// with the ModelViewer component. It names elements and relationships by
// their key, or by their ID when they have no key, and uses only the
// vocabulary of the model: nothing here knows what the page does with it.

/** BadgeTone is the visual weight of a badge. */
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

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

/** DrawnItem names one item the viewer rendered and the overlays it applied to it. */
export interface DrawnItem {
	/** key is the item's key or ID, or the key of a repeated relationship's particular use. */
	readonly key: string;
	/** kind describes how the item appears in this drawing. */
	readonly kind: "node" | "boundary" | "relationship" | "note";
	/** tags holds the comma-separated model style tags, or an empty string when the item has none. */
	readonly tags: string;
	/** proposed tells whether the viewer drew this item from the proposed overlay. */
	readonly proposed: boolean;
	/** diffMark is the difference mark applied to this item, if given. */
	readonly diffMark?: DiffMark;
	/** highlighted tells whether the viewer emphasized this item from highlightedKeys. */
	readonly highlighted: boolean;
}

/** DrawnView describes one current drawing after the viewer has applied its overlays. */
export interface DrawnView {
	/** viewKey identifies the model view being drawn. */
	readonly viewKey: string;
	/** presentation is how the viewer drew the view. */
	readonly presentation: "spatial" | "name-only" | "sequence";
	/**
	 * visitItems calls visit once per drawn item. Call it synchronously during
	 * onDrawnView. It throws after that callback returns. The items themselves
	 * are values the page can keep.
	 */
	visitItems(visit: (item: DrawnItem) => void): void;
}

/** ProposedElement is an element that is not in the model, drawn as a proposal. */
export interface ProposedElement {
	/** key names the proposed element in the other props, like the key of a real element. */
	key: string;
	/** name is the title drawn in the box. */
	name: string;
	/** kind is drawn under the name and selects the matching style tag, for example "Container". */
	kind?: string;
	/**
	 * tags apply additional element styles in order after the kind. When no
	 * kind is supplied, the last tag is drawn under the name.
	 */
	tags?: readonly string[];
	/** technology is drawn after the kind, for example "Go". */
	technology?: string;
	/** description is drawn under the kind. */
	description?: string;
	/**
	 * parentKey is the key or ID of the element the proposed element belongs
	 * to. When the view draws that element as a boundary the proposed
	 * element belongs inside. Automatic layout and resetLayout draw it there.
	 * In a container view, a software system drawn as a box becomes the
	 * boundary around the first container proposed in it, in the same place.
	 *
	 * Known limitation: over a layout that was saved, or that the user changed
	 * before this proposal was given, it is placed past the other elements
	 * instead, usually outside its boundary, with its shape clear of the
	 * outlines of other boundaries when it is placed. resetLayout draws it
	 * inside again.
	 */
	parentKey?: string;
}

/** ProposedRelationship is a relationship that is not in the model, drawn as a proposal. */
export interface ProposedRelationship {
	/** key names the proposed relationship in the other props, like the key of a real relationship. */
	key: string;
	/** sourceKey is the key or ID of the element, real or proposed, the relationship starts from. */
	sourceKey: string;
	/** destinationKey is the key or ID of the element, real or proposed, it points to. */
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

/**
 * ViewLayout is the saved layout of one view: the position {x, y} of each
 * node under its key (or ID), and the route of each relationship that has
 * one, shaped by the user or computed when the layout was reset, under "e-"
 * followed by its key (or ID). The bend points the viewer adds by itself to
 * keep apart relationships between the same two nodes are not in it. The
 * mdl editor saves the same object in the SVG files it writes. A page
 * stores what onSaveLayout hands it and gives it back in layoutJson without
 * looking inside.
 */
export type ViewLayout = Record<string, unknown>;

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
 * A click on an element selects it: the viewer never follows the link of
 * an element. The only thing it loads from outside the page is the icons
 * of element styles, which the icons prop turns off.
 *
 * The viewer shows a view whole when it first draws it, when the view
 * gains, loses or moves nodes and when its layout is reset, unless that
 * takes a zoom below 60%, where element titles and relationship labels are
 * too small to read. Such a view is shown at 60%, centered on an axis where
 * it fits and from its top or left edge on an axis where it does not, and
 * the user pans or zooms to see the rest. While the user has not zoomed or
 * moved it, a view is fitted again the same way when the viewer changes
 * size.
 *
 * Three buttons at the bottom right of the viewer zoom in, zoom out and
 * show the whole diagram however small; they are shown when the view has
 * something to draw and are not part of the diagram. With the keyboard on
 * the viewer or on one of its buttons, the arrow keys move the selection
 * from one element or relationship to the next, Enter, the Menu key or
 * Shift+F10 open the menu of the selection (Enter presses a button that has
 * the keyboard), Escape clears it, and +, - and 0 zoom in, zoom out and
 * show the whole diagram like the buttons.
 */
export interface ModelViewerProps {
	/** modelJson is the JSON model produced by the mdl tool or by RunDSL. */
	modelJson: string;
	/**
	 * layoutJson is a JSON object holding the ViewLayout of each view by view
	 * key. Nodes without a saved position are placed outside the saved ones,
	 * which never move; with no saved position at all the whole view is laid
	 * out automatically.
	 */
	layoutJson?: string;
	/** viewKey is the key of the view to show. */
	viewKey: string;
	/**
	 * icons tells whether to draw the icons of element styles, which are
	 * images loaded from the URLs the design gives. They are drawn unless
	 * icons is false; a page that must not load images from other sites
	 * sets it to false.
	 */
	icons?: boolean;
	/**
	 * minimumTextSize hides labels and text-only badges smaller than this many
	 * CSS pixels on screen. Zooming restores them. The diagram keeps the same
	 * positions, and exported SVG includes its labels at every zoom.
	 */
	minimumTextSize?: number;
	/**
	 * minimumMarkedStrokeWidth sets the minimum stroke in CSS pixels for
	 * added, changed and removed elements, relationships and sequence notes. Highlighted
	 * outlines have five-sixths of that floor, and the selected outline
	 * has five-thirds of the floor: solid, except that a selected proposal
	 * stays dashed. This only affects live paint.
	 */
	minimumMarkedStrokeWidth?: number;
	/**
	 * nameOnly fits each node to its title and draws relationships without
	 * labels. This view always starts with automatic layout. A saved layout
	 * for this view is an error, and local arrangement changes stay in the
	 * current drawing. Exported SVG shows the name-only view.
	 */
	nameOnly?: boolean;
	/**
	 * presentation draws the ordered steps of a dynamic view as a sequence.
	 * Participant headers are compact regardless of nameOnly. The sequence
	 * uses the authored order and has no saved layout.
	 */
	presentation?: "sequence";
	/** badges holds the badge of each element, by key (or ID). */
	badges?: Record<string, Badge>;
	/** diffMarks marks elements, relationships and sequence notes by key (or ID). */
	diffMarks?: Record<string, DiffMark>;
	/**
	 * proposed lists elements and relationships that are not in the model,
	 * to draw with it as proposals. They are not part of the saved layout
	 * or of the exported SVG.
	 */
	proposed?: {elements: ProposedElement[]; relationships: ProposedRelationship[]};
	/** highlightedKeys lists elements, relationships and sequence notes to emphasize by key (or ID). */
	highlightedKeys?: ReadonlySet<string>;
	/**
	 * dimUnhighlighted draws the surrounding diagram at reduced opacity when
	 * highlightedKeys contains an item in the view. Selection and pointer
	 * hover bring items back into focus.
	 */
	dimUnhighlighted?: boolean;
	/**
	 * selectedKey selects an element, relationship or sequence note by key
	 * (or ID). A repeated relationship's model key selects all its uses,
	 * and a use's key selects that step alone.
	 */
	selectedKey?: string | null;
	/** contextActions returns the menu entries for a target; no entries means no menu. */
	contextActions?: (target: ViewerTarget) => MenuAction[];
	/**
	 * onSelect receives the key (or ID) of the selected element, relationship
	 * use or note, or null when nothing is selected.
	 */
	onSelect?: (key: string | null) => void;
	/**
	 * onDrawnView receives the current view after the viewer draws and applies
	 * its overlays, and null when the viewer removes a drawing. A pending or
	 * failed replacement does not report any items. Pan, zoom and saving the
	 * current positions leave the reported items as they are.
	 */
	onDrawnView?: (view: DrawnView | null) => void;
	/**
	 * onSaveLayout receives the layout of the view each time the user moves
	 * nodes, shapes a relationship or resets the layout. It is the value
	 * layoutJson holds for that view: store it as given. While it is given,
	 * one finger on the diagram moves nodes and pans it. Without it, and for a
	 * sequence or a view of names only, whose layout is never saved, one
	 * finger scrolls the page. A tap selects either way.
	 */
	onSaveLayout?: (viewKey: string, layout: ViewLayout) => void;
}

/** ModelViewerHandle lets a page act on a mounted viewer through its ref. */
export interface ModelViewerHandle {
	/** exportSVG returns the diagram as a standalone SVG document. */
	exportSVG(): string;
	/** resetLayout discards the saved positions of the view and lays it out automatically. */
	resetLayout(): Promise<void>;
	/**
	 * fit zooms and pans so that the whole diagram is visible, however small
	 * that makes it, like the 0 key and the button that shows the whole
	 * diagram.
	 */
	fit(): void;
}

import type {ForwardRefExoticComponent, RefAttributes} from "react";

/**
 * ModelViewer shows one view of a model. See ModelViewerProps for its inputs
 * and events and ModelViewerHandle for what its ref offers.
 */
export declare const ModelViewer: ForwardRefExoticComponent<ModelViewerProps & RefAttributes<ModelViewerHandle>>;
