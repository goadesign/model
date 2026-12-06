import type {GraphData} from "./graph";

const scopeAttribute = "data-mdl-text-scope";
const sizeAttribute = "data-mdl-text-size";
const nameAttribute = "data-mdl-text-name";
const diagramText = [
	"g.nodes > g.node text",
	"g.edges > g.edge > text",
	"g.groups > g.group > text",
	"g.mdl-overlays text",
].join(", ");

/**
 * watchTextVisibility hides labels smaller than minimum pixels in the live
 * viewer. Labels keep their measured space. A zoom compares one value per
 * font size and changes a stylesheet only when a size crosses the threshold.
 */
export function watchTextVisibility(graph: GraphData, minimum: number): () => void {
	const {svg, idPrefix} = graph;
	const style = document.createElement("style");
	const scope = `svg[${scopeAttribute}="${idPrefix}"]`;
	svg.setAttribute(scopeAttribute, idPrefix);
	svg.after(style);

	const sizes = new Set<number>();
	const registerLabels = () => {
		sizes.clear();
		for (const text of svg.querySelectorAll<SVGTextElement>(diagramText)) {
			const fontSize = Number.parseFloat(getComputedStyle(text.firstElementChild ?? text).fontSize);
			sizes.add(fontSize);
			const box = text.closest("g.mdl-overlays > g") ?? text;
			box.setAttribute(sizeAttribute, String(fontSize));
			if (text.matches("g.edges > g.edge > text")) {
				text.previousElementSibling?.setAttribute(sizeAttribute, String(fontSize));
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
		const hidden = [...sizes].filter(size => size * scale < minimum);
		const rules = hidden.map(size => `${scope} [${sizeAttribute}="${size}"]`).join(", ");
		const css = rules.length > 0 ? `${rules} { visibility: hidden; }` : "";
		if (style.textContent !== css) {
			style.textContent = css;
		}
	};
	registerLabels();
	paint();

	const observer = new MutationObserver(changes => {
		const labelsChanged = changes.some(change => change.type === "childList" &&
			[...change.addedNodes, ...change.removedNodes].some(node =>
				node instanceof SVGElement && node.localName !== "title",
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
		childList: true,
		attributes: true,
		attributeFilter: ["transform", "width", "height"],
	});
	return () => {
		observer.disconnect();
		style.remove();
		clearTextVisibility(svg);
	};
}

/** clearTextVisibility removes the live viewer's paint and accessible-name additions. */
export function clearTextVisibility(svg: SVGSVGElement): void {
	if (!svg.hasAttribute(scopeAttribute)) {
		return;
	}
	svg.removeAttribute(scopeAttribute);
	svg.querySelectorAll(`[${sizeAttribute}]`).forEach(node => node.removeAttribute(sizeAttribute));
	for (const node of svg.querySelectorAll(`[${nameAttribute}]`)) {
		node.removeAttribute(nameAttribute);
		node.removeAttribute("role");
		node.removeAttribute("aria-label");
		node.querySelector(":scope > title.mdl-accessible-title")?.remove();
	}
}
