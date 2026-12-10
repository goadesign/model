import type {GraphData} from "./graph";

const scopeAttribute = "data-mdl-live-view";
const sizeAttribute = "data-mdl-text-size";
const nameAttribute = "data-mdl-text-name";
export const markedStrokeAttribute = "data-mdl-marked-strokes";
export const markedStrokeSource = "mdl-marked-source";
export const markedOutline = "mdl-marked-outline";
const diagramText = [
	"g.nodes > g.node text",
	"g.edges > g.edge > text",
	"g.edges > g.sequence-note > text",
	"g.edges g.sequence-step-badge > text",
	"g.groups > g.group > text",
	"g.mdl-overlays text",
].join(", ");

/**
 * watchViewportPresentation sets screen-pixel sizes for text and marked
 * outlines in the live viewer. Each zoom reads one scale for the drawing.
 * Labels keep their space, and the same stroke floor reaches every outline
 * through a property on the SVG root.
 */
export function watchViewportPresentation(
	graph: GraphData, minimumText: number | undefined, minimumStroke: number | undefined,
): () => void {
	const {svg, idPrefix} = graph;
	const style = document.createElement("style");
	const scope = `svg[${scopeAttribute}="${idPrefix}"]`;
	svg.setAttribute(scopeAttribute, idPrefix);
	if (minimumStroke !== undefined) {
		svg.setAttribute(markedStrokeAttribute, "");
	}
	svg.after(style);

	const sizes = new Set<number>();
	const registerLabels = () => {
		sizes.clear();
		for (const text of svg.querySelectorAll<SVGTextElement>(diagramText)) {
			const fontSize = Number.parseFloat(getComputedStyle(text.firstElementChild ?? text).fontSize);
			sizes.add(fontSize);
			const box = text.closest("g.mdl-overlays > g, g.sequence-step-badge") ?? text;
			box.setAttribute(sizeAttribute, String(fontSize));
			if (text.matches("g.edges > g.edge > text") && text.previousElementSibling?.localName === "rect") {
				text.previousElementSibling.setAttribute(sizeAttribute, String(fontSize));
			}
		}
		for (const node of graph.nodes()) {
			if (node.ref.hasAttribute(nameAttribute)) {
				continue;
			}
			const title = document.createElementNS(svg.namespaceURI, "title");
			title.textContent = node.title;
			title.classList.add("mdl-accessible-title");
			node.ref.prepend(title);
			node.ref.setAttribute("role", "img");
			node.ref.setAttribute("aria-label", node.title);
			node.ref.setAttribute(nameAttribute, "");
		}
	};
	const paint = () => {
		const transform = svg.querySelector<SVGGElement>("g.zoom")?.getScreenCTM();
		if (!transform) {
			return;
		}
		const scale = Math.hypot(transform.c, transform.d);
		const rules = [];
		if (minimumText !== undefined) {
			const hidden = [...sizes].filter(size => size * scale < minimumText);
			if (hidden.length > 0) {
				const selectors = hidden.map(size => `${scope} [${sizeAttribute}="${size}"]`).join(", ");
				rules.push(`${selectors} { visibility: hidden; }`);
			}
		}
		if (minimumStroke !== undefined && scale > 0) {
			rules.push(`${scope} { --mdl-stroke-floor: ${minimumStroke / scale}px; }`);
		}
		const css = rules.join("\n");
		if (style.textContent !== css) {
			style.textContent = css;
		}
	};
	if (minimumText !== undefined) {
		registerLabels();
	}
	paint();

	const observer = new MutationObserver(changes => {
		const labelsChanged = minimumText !== undefined && changes.some(change => change.type === "childList" &&
			[...change.addedNodes, ...change.removedNodes].some(node =>
				node instanceof SVGElement && node.localName !== "title" && !node.classList.contains(markedOutline),
			),
		);
		if (labelsChanged) {
			registerLabels();
		}
		const viewportChanged = changes.some(({target, type}) => type === "attributes" &&
			(target === svg || (target instanceof SVGElement && target.matches("g.zoom"))),
		);
		if (labelsChanged || viewportChanged) {
			paint();
		}
	});
	observer.observe(svg, {
		subtree: true,
		childList: minimumText !== undefined,
		attributes: true,
		attributeFilter: ["transform", "width", "height"],
	});
	return () => {
		observer.disconnect();
		style.remove();
		clearViewportPresentation(svg);
	};
}

/** clearViewportPresentation removes the live viewer's paint and accessible-name additions. */
export function clearViewportPresentation(svg: SVGSVGElement): void {
	if (!svg.hasAttribute(scopeAttribute)) {
		return;
	}
	svg.removeAttribute(scopeAttribute);
	svg.removeAttribute(markedStrokeAttribute);
	svg.querySelectorAll(`.${markedOutline}`).forEach(outline => outline.remove());
	svg.querySelectorAll(`.${markedStrokeSource}`).forEach(source => source.classList.remove(markedStrokeSource));
	svg.querySelectorAll(`[${sizeAttribute}]`).forEach(node => node.removeAttribute(sizeAttribute));
	for (const node of svg.querySelectorAll(`[${nameAttribute}]`)) {
		node.removeAttribute(nameAttribute);
		node.removeAttribute("role");
		node.removeAttribute("aria-label");
		node.querySelector(":scope > title.mdl-accessible-title")?.remove();
	}
}
