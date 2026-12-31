// Constants and default configurations for the graph view

export interface Point {
	x: number;
	y: number;
}

export interface BBox extends Point {
	width: number;
	height: number;
}

export interface NodeStyle {
	// Width of element, in pixels.
	width?: number
	// Height of element, in pixels.
	height?: number
	// CSS background color of the element.
	background?: string
	// CSS stroke color of the element.
	stroke?: string
	// CSS text color of the element.
	color?: string
	// Standard font size used to render text, in pixels.
	fontSize?: number
	// Shape used to render element.
	shape?: string
	// URL of PNG/JPG/GIF file or Base64 data URI representation.
	icon?: string
	// Type of border used to render element.
	border?: string
	// Opacity used to render element; 0-100.
	opacity?: number
	// Whether element metadata should be shown.
	metadata?: boolean
	// Whether element description should be shown.
	description?: boolean
}

export interface EdgeStyle {
	// Thickness of line, in pixels.
	thickness?: number
	// CSS color of the relationship line and its label.
	color?: string
	// Standard font size used to render relationship annotation, in pixels.
	fontSize?: number
	// Width of relationship annotation, in pixels.
	width?: number
	// Whether line is dashed.
	dashed?: boolean
	// Position of label along edge (0-100).
	position?: number
	// Opacity used to render relationship; 0-100.
	opacity?: number
	// Arrow style for the edge.
	arrowStyle?: 'normal' | 'large' | 'small' | 'none'
}

// Default styles
export const DEFAULT_EDGE_STYLE: EdgeStyle = {
	thickness: 2,
	// A relationship without an authored color follows the page's neutral tone.
	color: 'var(--mdl-neutral, #64748b)',
	opacity: 1,
	fontSize: 18,
	width: 200,
	dashed: true,
};

export const DEFAULT_NODE_STYLE: NodeStyle = {
	width: 280,
	height: 180,
	background: '#ffffff',
	color: '#334155',
	opacity: 1,
	stroke: '#8492a6',
	fontSize: 22,
	shape: 'Box',
	metadata: true,
	description: true,
};

// systemFonts draw the characters the diagram font lacks.
const systemFonts = '-apple-system, BlinkMacSystemFont, sans-serif';
let diagramFontFamily = `Inter, ${systemFonts}`;

/**
 * inheritedTextStyles are the text styles an SVG takes from the page around it
 * that change the width or position of its text, each with the value a page
 * starts with.
 */
const inheritedTextStyles = {
	"font-style": "normal",
	"font-variant": "normal",
	"font-weight": "normal",
	"font-kerning": "auto",
	"font-feature-settings": "normal",
	"font-size-adjust": "none",
	"letter-spacing": "normal",
	"word-spacing": "normal",
	"text-transform": "none",
	"text-anchor": "start",
	"dominant-baseline": "auto",
};
let keepsPageTextStyles = true;

/**
 * setDiagramFontFamily changes the font of all diagram text drawn afterwards,
 * which then also ignores the page's inherited text styles. Inter is left out of
 * the fallbacks, so that an installed copy of it does not draw the missing
 * characters on some computers only.
 */
export function setDiagramFontFamily(family: string): void {
	diagramFontFamily = `${family}, ${systemFonts}`;
	keepsPageTextStyles = false;
}

/**
 * resetInheritedTextStyles keeps the page's text styles from changing the width
 * or position of the text in svg, once setDiagramFontFamily has set the font.
 * Every SVG that measures or draws diagram text needs it: text measured with one
 * letter spacing and drawn with another does not fit its place. Text that sets
 * its own style keeps it. An exported file keeps the reset, so it also draws the
 * same when a page includes it. Without that font it does nothing.
 */
export function resetInheritedTextStyles(svg: SVGSVGElement): void {
	if (keepsPageTextStyles) {
		return;
	}
	for (const [name, value] of Object.entries(inheritedTextStyles)) {
		svg.style.setProperty(name, value);
	}
}

// SVG styles. The font is read each time text is measured or drawn.
export const SVG_STYLES = {
	nodeBorder: {
		'stroke-width': 1.5,
	},
	nodeText: {
		get 'font-family'() { return diagramFontFamily },
		stroke: "none"
	},
	edgeText: {
		get 'font-family'() { return diagramFontFamily },
		stroke: "none"
	},
	edgeRect: {
		fill: "none",
		stroke: "none",
	},
	groupRect: {
		fill: "none",
		stroke: "#8492a6",
		'stroke-width': 1.5,
		"stroke-dasharray": "6 4",
	},
	groupText: {
		fill: "#475569",
		"font-size": 20,
		"font-weight": "600",
		get 'font-family'() { return diagramFontFamily },
		cursor: "default"
	}
};

// Configuration constants
export const SVG_PADDING = 20;
export const DEFAULT_GRID_SIZE = 25;
export const EDGE_SPREAD_DISTANCE = 70;
export const EDGE_SPREAD_DISTANCE_X = 200;

// Set presentation attributes so an author's later attributes override defaults.
export const applyStyle = (el: SVGElement, style: { [key: string]: string | number }) => {
	Object.entries(style).forEach(([key, value]) => {
		el.setAttribute(key, String(value));
	});
};

// Utility function to calculate distance between two points
export const calculateDistance = (p1: Point, p2: Point): number => {
	return Math.sqrt((p2.x - p1.x) * (p2.x - p1.x) + (p2.y - p1.y) * (p2.y - p1.y));
};
