import type {Edge, Node} from "./graph";
import {SVG_STYLES} from "./constants";
import {create} from "./svg-create";
import {svgTextWrap} from "./svg-text";

/** SequenceStep describes one numbered occurrence of a model relationship. */
export interface SequenceStep {
	edge: Edge;
	order: string;
	label: string;
	asynchronous: boolean;
	response: boolean;
}

const columnGap = 208;
const labelWidth = 216;
const sidePadding = 24;
const bandCaptionHeight = 28;
const labelFont = String(SVG_STYLES.nodeText["font-family"]);

/** orderedSequence reads each order once and keeps tied uses in input order. */
export function orderedSequence(steps: readonly SequenceStep[]): SequenceStep[] {
	return steps.map(step => ({step, order: numericOrder(step.order)}))
		.sort(compareSteps).map(({step}) => step);
}

/** drawSequence draws the numbered occurrences of one dynamic view. */
export function drawSequence(
	ordered: readonly SequenceStep[], participants: readonly Node[], prefix: string,
	headers: SVGGElement, arrows: SVGGElement, bands: SVGGElement,
	drawHeader: (node: Node) => SVGGElement,
): void {
	let right = 0;
	for (const [index, node] of participants.entries()) {
		const before = participants[index - 1];
		node.x = before ? right + Math.max(columnGap, (before.width + node.width) / 2 + sidePadding) : node.width / 2;
		node.y = node.height / 2;
		right = node.x;
	}

	let top = Math.max(...participants.map(node => node.height)) + 20;
	let start = 0;
	while (start < ordered.length) {
		const order = ordered[start].order;
		let end = start + 1;
		while (end < ordered.length && ordered[end].order === order) {
			end++;
		}
		const group = ordered.slice(start, end);
		const bandTop = top;
		if (group.length > 1) {
			top += bandCaptionHeight;
		}
		for (const step of group) {
			top += drawArrow(step, prefix, arrows, top);
		}
		if (group.length > 1) {
			drawBand(group, order, bands, bandTop, top);
			top += 10;
		}
		start = end;
	}
	// Lifelines sit behind the bands, arrows, and labels.
	const lifelines = create.element("g", {"aria-hidden": "true", "pointer-events": "none"});
	for (const node of participants) {
		lifelines.append(create.element("line", {
			x1: node.x, x2: node.x, y1: node.height, y2: top,
			stroke: "var(--mdl-neutral, #64748b)", "stroke-width": 1, opacity: 0.5,
			"vector-effect": "non-scaling-stroke",
		}, "sequence-lifeline"));
		headers.append(drawHeader(node));
	}
	bands.prepend(lifelines);
}

/** drawArrow places a wrapped label above the row's actual sender and receiver. */
function drawArrow(step: SequenceStep, prefix: string, arrows: SVGGElement, top: number): number {
	const [sender, receiver] = sequenceEndpoints(step);
	const from = sender.x;
	const to = receiver.x;
	const loop = sender === receiver;
	const end = loop ? from + columnGap - sidePadding : to;
	const span = Math.abs(end - from);
	const font = step.edge.style.fontSize ?? 18;
	const color = step.edge.style.color ?? "#64748b";
	const lineHeight = font + 4;
	const x = (from + end) / 2;
	const text = create.element("text", {
		"text-anchor": "middle", "font-family": labelFont, "font-size": font, fill: color, "data-field": "label",
	});
	const lines = svgTextWrap(step.label, Math.min(labelWidth, span - sidePadding), {
		"font-family": labelFont, "font-size": String(font),
	}).lines;
	for (const [index, line] of lines.entries()) {
		const span = create.element("tspan", {x, y: top + font + index * lineHeight});
		span.textContent = line;
		text.append(span);
	}
	const y = top + lines.length * lineHeight + 6;
	const route = loop ? `M${from},${y} H${end} v12 H${from}` : `M${from},${y} H${to}`;
	const path = create.path(route, {
		fill: "none", stroke: color, "stroke-width": step.edge.style.thickness ?? 2,
		"marker-end": `url(#${prefix}arrow)`,
		...(step.asynchronous || step.response ? {"stroke-dasharray": "8"} : {}),
		...(step.response ? {opacity: 0.65} : {}),
	}, "edge");
	const group = create.element("g", {
		id: prefix + step.edge.id, "data-from": sender.id, "data-to": receiver.id,
	}, "edge") as SVGGElement;
	const title = create.element("title");
	title.textContent = step.label;
	group.append(text, path, title);
	step.edge.ref = group;
	arrows.append(group);
	return lines.length * lineHeight + 24 + (loop ? 12 : 0);
}

/** drawBand identifies the rows whose authored order says they happen together. */
function drawBand(steps: SequenceStep[], order: string, bands: SVGGElement, top: number, bottom: number): void {
	const positions = steps.flatMap(step => sequenceEndpoints(step).map(node => node.x));
	const x = Math.min(...positions) - 14;
	const right = Math.max(...positions, ...steps.filter(step => step.edge.from === step.edge.to)
		.map(step => step.edge.from.x + columnGap - sidePadding));
	const band = create.element("g", {}, "group");
	band.classList.add("sequence-band");
	const caption = create.element("text", {
		x: x + 12, y: top + 20, "font-family": labelFont, "font-size": 16,
		fill: "var(--mdl-neutral, #475569)",
	});
	caption.textContent = `${order} · At the same time`;
	const border = create.rect(Math.max(190, right - x + 14), bottom - top, x, top, 8);
	border.setAttribute("fill", "var(--mdl-surface, #f8fafc)");
	border.setAttribute("fill-opacity", "0.45");
	border.setAttribute("stroke", "var(--mdl-neutral, #94a3b8)");
	border.setAttribute("stroke-opacity", "0.5");
	border.setAttribute("stroke-width", "1");
	band.append(border, caption);
	bands.append(band);
}

/** sequenceEndpoints uses the opposite direction only for an explicit response. */
export function sequenceEndpoints({edge, response}: SequenceStep): [Node, Node] {
	return response ? [edge.to, edge.from] : [edge.from, edge.to];
}

/** numericOrder parses dotted decimal steps without treating them as fractions. */
function numericOrder(value: string): bigint[] | undefined {
	return /^\d+(\.\d+)*$/.test(value) ? value.split(".").map(BigInt) : undefined;
}

/** compareSteps orders dotted numbers by component, then uses the exact label. */
function compareSteps(
	left: {step: SequenceStep; order?: bigint[]}, right: {step: SequenceStep; order?: bigint[]},
): number {
	const a = left.order, b = right.order;
	if (a && b) {
		for (let i = 0; i < Math.min(a.length, b.length); i++) {
			if (a[i] !== b[i]) {
				return a[i] < b[i] ? -1 : 1;
			}
		}
		if (a.length !== b.length) {
			return a.length - b.length;
		}
	} else if (a || b) {
		return a ? -1 : 1;
	}
	const label = left.step.order, other = right.step.order;
	return label < other ? -1 : label > other ? 1 : 0;
}
