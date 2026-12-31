// This is the entry point of model-viewer-font.js, the optional file that
// carries the Inter font for the diagrams of a page. The build replaces the
// import of ./diagram-font with model-viewer.js, so both files share one viewer.

import license from "@fontsource/inter/LICENSE?raw";
import regular from "@fontsource/inter/files/inter-latin-400-normal.woff2";
import semibold from "@fontsource/inter/files/inter-latin-600-normal.woff2";
import bold from "@fontsource/inter/files/inter-latin-700-normal.woff2";

import {registerBundledFont} from "./diagram-font";

/**
 * enableBundledFont makes every diagram of the page use the Inter font that
 * "mdl" uses, and makes the SVG files they export carry it. Call it once,
 * before the page shows its first diagram.
 */
export function enableBundledFont(): void {
	registerBundledFont({regular, semibold, bold, license});
}
