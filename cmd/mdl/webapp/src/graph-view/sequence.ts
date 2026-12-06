import type {Edge, Node} from "./graph";
import {SVG_STYLES} from "./constants";
import {arrowMarkerID} from "./defs";
import {create} from "./svg-create";
import {svgTextWrap} from "./svg-text";

/** SequenceStep is either one message or work done by one participant. */
export type SequenceStep = SequenceLink | SequenceNote;

/** SequenceLink draws one numbered use of a model relationship. */
interface SequenceLink {
	kind: "link";
	edge: Edge;
	order: string;
	label: string;
	asynchronous: boolean;
	response: boolean;
}

/** SequenceNote draws local work on its participant's lifeline. */
interface SequenceNote {
	kind: "note";
	id: string;
	node: Node;
	order: string;
	text: string;
	ref?: SVGGElement;
}

/** StepBounds describes a row's extent and space before the next step. */
interface StepBounds {
	left: number;
	right: number;
	height: number;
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
		const concurrent = end - start > 1;
		const bandTop = top;
		if (concurrent) {
			top += bandCaptionHeight;
		}
		let left = Infinity;
		let right = -Infinity;
		for (const step of ordered.slice(start, end)) {
			const row = step.kind === "note"
				? drawNote(step, prefix, arrows, top)
				: drawArrow(step, prefix, arrows, top);
			left = Math.min(left, row.left);
			right = Math.max(right, row.right);
			top += row.height;
		}
		if (concurrent) {
			drawBand(order, bands, left, right, bandTop, top);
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

/** sequenceStepID names the selectable row drawn for this step. */
export function sequenceStepID(step: SequenceStep): string {
	return step.kind === "note" ? step.id : step.edge.id;
}

/** sequenceParticipants lists the participant or sender and receiver in their row order. */
export function sequenceParticipants(step: SequenceStep): Node[] {
	return step.kind === "note" ? [step.node] : endpoints(step);
}

/** drawArrow places a wrapped label above the row's actual sender and receiver. */
function drawArrow(step: SequenceLink, prefix: string, arrows: SVGGElement, top: number): StepBounds {
	const [sender, receiver] = endpoints(step);
	const from = sender.x;
	const to = receiver.x;
	const loop = sender === receiver;
	const end = loop ? from + columnGap - sidePadding : to;
	const span = Math.abs(end - from);
	const font = step.edge.style.fontSize ?? 18;
	const color = step.edge.style.color ?? "#64748b";
	const x = (from + end) / 2;
	const label = drawLabel(step.label, Math.min(labelWidth, span - sidePadding), font, color, x, top);
	const y = top + label.height + 6;
	const route = loop ? `M${from},${y} H${end} v12 H${from}` : `M${from},${y} H${to}`;
	const thickness = step.edge.style.thickness;
	const path = create.path(route, {
		fill: "none", stroke: color, "stroke-width": thickness,
		"marker-end": `url(#${arrowMarkerID(prefix, thickness)})`,
		...(step.asynchronous || step.response ? {"stroke-dasharray": "8"} : {}),
		...(step.response ? {opacity: 0.65} : {}),
	}, "edge");
	const group = create.element("g", {
		id: prefix + step.edge.id, "data-from": sender.id, "data-to": receiver.id,
	}, "edge") as SVGGElement;
	const title = create.element("title");
	title.textContent = step.label;
	group.append(label.text, path, title);
	step.edge.ref = group;
	arrows.append(group);
	return {
		left: Math.min(from, end), right: Math.max(from, end),
		height: label.height + 24 + (loop ? 12 : 0),
	};
}

/** drawNote centers a numbered note on the participant's lifeline. */
function drawNote(step: SequenceNote, prefix: string, rows: SVGGElement, top: number): StepBounds {
	const value = `${step.order} ${step.text}`;
	const x = step.node.x;
	const label = drawLabel(value, 184, 18, "var(--mdl-text, #334155)", x, top + 8);
	const width = label.width + 24;
	const left = x - width / 2;
	const height = label.height + 16;
	const rect = create.rect(width, height, left, top, 8, "sequence-note-border");
	rect.setAttribute("fill", "var(--mdl-surface, #ffffff)");
	rect.setAttribute("stroke", "var(--mdl-neutral, #8492a6)");
	rect.setAttribute("stroke-width", "1.5");

	const group = create.element("g", {
		id: prefix + step.id, role: "img", "aria-label": value,
	}, "sequence-note") as SVGGElement;
	const title = create.element("title");
	title.textContent = value;
	group.append(rect, label.text, title);
	step.ref = group;
	rows.append(group);
	return {left, right: left + width, height: height + 12};
}

/** drawLabel wraps an arrow or note label and returns its measured space. */
function drawLabel(value: string, width: number, font: number, color: string, x: number, top: number) {
	const text = create.element("text", {
		"text-anchor": "middle", "font-family": labelFont, "font-size": font, fill: color, "data-field": "label",
	});
	const {lines, maxW} = svgTextWrap(value, width, {
		"font-family": labelFont, "font-size": String(font),
	});
	const lineHeight = font + 4;
	for (const [index, line] of lines.entries()) {
		const span = create.element("tspan", {x, y: top + font + index * lineHeight});
		span.textContent = line;
		text.append(span);
	}
	return {text, width: maxW, height: lines.length * lineHeight};
}

/** drawBand identifies the rows whose authored order says they happen together. */
function drawBand(order: string, bands: SVGGElement, left: number, right: number, top: number, bottom: number): void {
	const x = left - 14;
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

/** endpoints uses the opposite direction only for an explicit response. */
function endpoints({edge, response}: SequenceLink): [Node, Node] {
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
