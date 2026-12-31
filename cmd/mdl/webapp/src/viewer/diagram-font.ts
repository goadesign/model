// This file holds the Inter font a page can turn on for all its diagrams. The
// viewer carries no font data: model-viewer-font.js, a separate file, has it.

import {setDiagramFontFamily} from "../graph-view/constants";
import {embedExportFont} from "../graph-view/defs";

/** BundledFont holds what model-viewer-font.js carries. Each weight is a WOFF2 file as a data URL. */
export interface BundledFont {
	regular: string;
	semibold: string;
	bold: string;
	/** license is the text that must accompany the font. */
	license: string;
}

/**
 * family is a name of the viewer's own, because a font called Inter would also
 * change the page's own text wherever its styles ask for Inter.
 */
const family = "Model Inter";

let loading: Promise<void> | undefined;
let drawingStarted = false;

/**
 * registerBundledFont makes every diagram of the page measure, draw and export
 * its text with the font. Only model-viewer-font.js calls it. It accepts font
 * data and no styles, so it cannot put other CSS or markup into a diagram. It
 * throws when a diagram has started drawing or the font is already enabled, so
 * that all diagrams of a page use the same font.
 */
export function registerBundledFont({regular, semibold, bold, license}: BundledFont): void {
	if (loading) {
		throw new Error("The diagram font is already enabled.");
	}
	if (drawingStarted) {
		throw new Error("Enable the diagram font before the page shows its first diagram.");
	}
	const faces: Array<[weight: number, url: string]> = [[400, regular], [600, semibold], [700, bold]];
	if (!faces.every(([, url]) => /^data:font\/woff2;base64,[A-Za-z0-9+/]+=*$/.test(url))) {
		throw new Error("The diagram font must be WOFF2 data.");
	}
	setDiagramFontFamily(family);
	embedExportFont(() => faces.map(([weight, url]) =>
		`@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};src:url("${url}") format("woff2");}`,
	).join("\n"), license);
	loading = loadFaces(faces);
	// Each diagram reports a failure when it waits for the font.
	loading.catch(() => {});
}

/**
 * diagramFontLoading marks that a diagram starts drawing. It returns the load
 * the diagram must wait for before it measures text, or undefined when the page
 * did not enable the font.
 */
export function diagramFontLoading(): Promise<void> | undefined {
	drawingStarted = true;
	return loading;
}

/**
 * loadFaces adds the font to the page from its bytes. Loading the data URLs
 * themselves would need the page's security policy to allow font sources.
 */
async function loadFaces(faces: ReadonlyArray<[weight: number, url: string]>): Promise<void> {
	try {
		const loaded = await Promise.all(faces.map(([weight, url]) => {
			const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), character => character.charCodeAt(0));
			return new FontFace(family, bytes, {weight: String(weight), style: "normal"}).load();
		}));
		for (const face of loaded) {
			document.fonts.add(face);
		}
	} catch {
		throw new Error("The diagram font could not be loaded.");
	}
}
