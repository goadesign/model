import {resetInheritedTextStyles} from "./constants";

type TextAttributes = Record<string, string>;

interface TextSize {
	width: number;
	height: number;
}

/** WrappedText contains the exact lines and widest rendered line. */
export interface WrappedText {
	lines: string[];
	maxW: number;
}

const measuredText = new Map<string, TextSize>();
let measurementSVG: SVGSVGElement | undefined;

/** loadDiagramFonts completes local font loading before text is wrapped or measured. */
export async function loadDiagramFonts(): Promise<void> {
	await Promise.all([400, 600, 700].map(weight => document.fonts.load(`${weight} 22px Inter`)));
	await document.fonts.ready;
}

/**
 * measureSVGText returns the browser's rendered text size. Results are cached
 * because node and edge layout often measures the same words many times.
 */
export function measureSVGText(text: string, attrs: TextAttributes): TextSize {
	const key = measurementKey(text, attrs);
	const cached = measuredText.get(key);
	if (cached) {
		return cached;
	}

	const node = document.createElementNS("http://www.w3.org/2000/svg", "text");
	node.setAttribute("x", "0");
	node.setAttribute("y", "0");
	for (const [name, value] of Object.entries(attrs)) {
		node.setAttribute(name, value);
	}
	node.textContent = text;

	const svg = getMeasurementSVG();
	svg.appendChild(node);
	const bounds = node.getBBox();
	node.remove();
	const size = {width: bounds.width, height: bounds.height};
	measuredText.set(key, size);
	return size;
}

/**
 * svgTextWrap splits text into lines that fit the given width. It uses the
 * same browser text sizes that SVG drawing uses.
 */
export function svgTextWrap(
	text: string,
	width: number,
	attrs: TextAttributes,
): WrappedText {
	const lines = text.trim().split("\n").flatMap(paragraph => {
		const paragraphLines: string[] = [];
		let currentLine: string[] = [];
		for (const word of paragraph.trim().split(/\s+/)) {
			if (measureSVGText(word, attrs).width > width) {
				if (currentLine.length > 0) {
					paragraphLines.push(currentLine.join(" "));
					currentLine = [];
				}
				const parts = breakLongWord(word, width, attrs);
				for (const part of parts.slice(0, -1)) {
					paragraphLines.push(part);
				}
				currentLine = parts.slice(-1);
				continue;
			}

			const nextLine = [...currentLine, word];
			const size = measureSVGText(nextLine.join(" "), attrs);
			if (size.width > width && currentLine.length > 0) {
				paragraphLines.push(currentLine.join(" "));
				currentLine = [word];
			} else {
				currentLine = nextLine;
			}
		}
		if (currentLine.length > 0) {
			paragraphLines.push(currentLine.join(" "));
		}
		return paragraphLines;
	});
	const maxW = lines.reduce((widest, line) => Math.max(widest, measureSVGText(line, attrs).width), 0);
	return {lines, maxW};
}

/**
 * getMeasurementSVG creates the single hidden SVG used for text measurement.
 * It has no size and stays fixed at the window's top-left corner, so it never
 * gives the page that hosts a diagram room to scroll. Positioned anywhere in
 * the page's flow, its default 300x150 box would sit below the page's content
 * and let the whole document scroll.
 */
function getMeasurementSVG(): SVGSVGElement {
	if (measurementSVG?.isConnected) {
		return measurementSVG;
	}
	measurementSVG = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	measurementSVG.setAttribute("aria-hidden", "true");
	measurementSVG.setAttribute("width", "0");
	measurementSVG.setAttribute("height", "0");
	measurementSVG.style.position = "fixed";
	measurementSVG.style.inset = "0 auto auto 0";
	measurementSVG.style.visibility = "hidden";
	measurementSVG.style.pointerEvents = "none";
	resetInheritedTextStyles(measurementSVG);
	document.body.appendChild(measurementSVG);
	return measurementSVG;
}

/** measurementKey gives equal text and font settings the same cache entry. */
function measurementKey(text: string, attrs: TextAttributes): string {
	const attributes = Object.entries(attrs).sort(([first], [second]) =>
		first.localeCompare(second),
	);
	return JSON.stringify([text, attributes]);
}

/** breakLongWord prefers a hyphen or underscore to a break inside a name. */
function breakLongWord(
	word: string,
	maxWidth: number,
	attrs: TextAttributes,
): string[] {
	const parts: string[] = [];
	let currentPart = "";
	// Keep separators with the segment before them. A leading run, such as
	// the underscore in a private name, stays with the first segment.
	const segments = word.match(/[_-]*[^_-]+[_-]*|[_-]+/gu) ?? [];
	for (const segment of segments) {
		const joined = currentPart + segment;
		if (measureSVGText(joined, attrs).width <= maxWidth) {
			currentPart = joined;
			continue;
		}
		if (currentPart && !/^[_-]+$/u.test(currentPart)) {
			parts.push(currentPart);
			currentPart = "";
		}
		if (!currentPart && measureSVGText(segment, attrs).width <= maxWidth) {
			currentPart = segment;
			continue;
		}

		// Split a segment that is too wide or whose leading separators
		// would otherwise sit on a line by themselves.
		for (const character of segment) {
			const nextPart = currentPart + character;
			if (currentPart && measureSVGText(nextPart, attrs).width > maxWidth) {
				parts.push(currentPart);
				currentPart = character;
			} else {
				currentPart = nextPart;
			}
		}
	}
	if (currentPart.length > 0) {
		parts.push(currentPart);
	}
	return parts;
}


