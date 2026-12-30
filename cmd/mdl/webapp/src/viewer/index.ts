// This is the entry point of the embeddable model viewer: a React component
// that shows one view of a model inside another page, and the types of its
// inputs and events. The mdl tool writes it as one file with
// "mdl viewer-bundle"; the page provides React.

export {ModelViewer} from "./ModelViewer";
export type {
	Badge,
	BadgeTone,
	DiffMark,
	DrawnItem,
	DrawnView,
	MenuAction,
	ProposedElement,
	ProposedRelationship,
	ModelViewerHandle,
	ModelViewerProps,
	ViewerTarget,
	ViewLayout,
} from "./types";
