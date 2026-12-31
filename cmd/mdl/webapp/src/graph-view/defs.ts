import {DEFAULT_EDGE_STYLE} from "./constants";

/**
 * EmbeddedFont is a font every graph carries in its own SVG, so that a saved
 * file is drawn with the font its text was measured with.
 */
interface EmbeddedFont {
	/** faces is the CSS that declares the font faces, with the font data inline. */
	faces: string;
	/** license is the copyright and license text that must accompany the font. */
	license: string;
}

let embeddedFont: EmbeddedFont | undefined;
let exportFont: {faces: () => string; license: string} | undefined;

/**
 * embedDiagramFont makes every graph built afterwards carry the given font
 * faces and their license. Pages that save standalone SVG files call it once
 * at startup. Without it graphs carry no font and their text is drawn, and
 * measured, with the fonts of the page that shows them.
 */
export function embedDiagramFont(faces: string, license: string): void {
	embeddedFont = {faces, license};
}

/**
 * embedExportFont makes exported files carry the given font faces and their
 * license, while the graphs shown in the page do not repeat them. The faces
 * are written only when a file is exported.
 */
export function embedExportFont(faces: () => string, license: string): void {
	exportFont = {faces, license};
}

/** addExportFont adds the font set by embedExportFont, if any, to an exported copy. */
export function addExportFont(copy: SVGSVGElement): void {
	if (exportFont) {
		const font = {faces: exportFont.faces(), license: exportFont.license};
		copy.querySelector("defs").insertAdjacentHTML("afterbegin", fontDefs(font, ""));
	}
}

/** fontDefs returns the definitions that make an SVG carry a font and its license. */
function fontDefs({faces, license}: EmbeddedFont, prefix: string): string {
	return `
	<style>${faces}</style>
	<metadata id="${prefix}inter-font-license">${license.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</metadata>`;
}

/** arrowMarkerID identifies the marker shared by edges of one authored width. */
export function arrowMarkerID(prefix: string, thickness: number): string {
	return thickness === DEFAULT_EDGE_STYLE.thickness ? `${prefix}arrow` : `${prefix}arrow-${thickness}`;
}

/**
 * defs returns one graph's shared SVG definitions. Every id starts with prefix,
 * the graph's idPrefix, so definitions of graphs on the same page stay distinct.
 */
export function defs(prefix: string, edgeThicknesses: readonly number[]): string {
	const markers = Array.from(new Set(edgeThicknesses), thickness => arrowMarker(prefix, thickness));
	return `
<defs>${embeddedFont ? fontDefs(embeddedFont, prefix) : ""}${markers.join("")}
	<g id="${prefix}icon-circle" transform="translate(0,-12)" class="icon">
		<circle cx="7" cy="7" r="7"/>
	</g>
	<g id="${prefix}icon-cube" transform="translate(0, -14)" class="icon">
		<path d="M 5 0 h 10 v 10 l -5 5 h -10 v -10 l 5 -5 M 0 5 h 10 v 10 M 15 0 l -5 5"/>
	</g>
</defs>`;
}

/** arrowPast is the part of an arrowhead that is drawn past the end of its line. */
const arrowPast = 0.1;

/**
 * arrowHead measures the triangle at the end of a line. It is as wide as it is
 * long, and past is how much of its length lies beyond the end of the line.
 */
export function arrowHead(thickness: number): {size: number; past: number} {
	// Match the original eight stroke-width units when the edge is unmarked.
	const size = 8 * thickness;
	return {size, past: arrowPast * size};
}

/** arrowMarker fixes the head at its authored size when live marks thicken the line. */
function arrowMarker(prefix: string, thickness: number): string {
	const {size} = arrowHead(thickness);
	return `
	<marker id="${arrowMarkerID(prefix, thickness)}" viewBox="0 0 10 10" refX="${10 * (1 - arrowPast)}" refY="5"
		markerWidth="${size}" markerHeight="${size}" orient="auto" markerUnits="userSpaceOnUse">
		<path fill="context-stroke" stroke="none" d="M0,0 L10,5 L0,10 Z" class="arrowHead"/>
	</marker>`;
}
