import type {Edge, Node} from "./graph";
import {SVG_STYLES} from "./constants";
import {arrowMarkerID} from "./defs";
import {create} from "./svg-create";
import {measureSVGText, svgTextWrap} from "./svg-text";

/** SequenceStep is either one message or work done by one participant. */
export type SequenceStep = SequenceLink | SequenceNote;

/** SequenceLink draws one numbered use of a model relationship. */
interface SequenceLink {
	kind: "link";
	edge: Edge;
	order: string;
	text: string;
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

/** StepBounds describes a row's extent, visual bottom, and space before the next step. */
interface StepBounds {
	left: number;
	right: number;
	bottom: number;
	height: number;
}

/** BadgeSize records the measured dimensions of one circular or pill step badge. */
interface BadgeSize {
	width: number;
	height: number;
	fontSize: number;
}

const columnGap = 208;
const labelWidth = 216;
const sidePadding = 24;
const bandCaptionHeight = 28;
const badgeGap = 8;
const notePaddingX = 14;
const notePaddingY = 10;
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

	const headerBottom = participants.length > 0 ? Math.max(...participants.map(node => node.height)) : 0;
	let top = headerBottom + 20;
	let lifelineBottom = headerBottom;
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
		let bandBottom = bandTop;
		for (const step of ordered.slice(start, end)) {
			const row = step.kind === "note"
				? drawNote(step, prefix, arrows, top)
				: drawArrow(step, prefix, arrows, top);
			left = Math.min(left, row.left);
			right = Math.max(right, row.right);
			bandBottom = Math.max(bandBottom, row.bottom);
			lifelineBottom = Math.max(lifelineBottom, row.bottom);
			top += row.height;
		}
		if (concurrent) {
			const frameBottom = bandBottom + 8;
			drawBand(order, bands, left, right, bandTop, frameBottom);
			lifelineBottom = Math.max(lifelineBottom, frameBottom);
			top = Math.max(top, frameBottom + 10);
		}
		start = end;
	}
	// Lifelines sit behind the bands, arrows, and labels, ending cleanly at the
	// last drawn step without an orphaned bottom stub.
	const lifelines = create.element("g", {"aria-hidden": "true", "pointer-events": "none"});
	for (const node of participants) {
		lifelines.append(create.element("line", {
			x1: node.x, x2: node.x, y1: node.height, y2: lifelineBottom,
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

/** drawArrow places a circular/pill step badge and wrapped label above the row's sender and receiver. */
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
	const order = (step.order ?? "").trim();
	const text = (step.text ?? "").trim();
	const accessible = [order, text].filter(Boolean).join(" ");
	const badgeSize = order ? measureOrderBadge(order, font) : undefined;
	const maxHeaderWidth = Math.max(72, Math.min(labelWidth, span - sidePadding));

	let badge: SVGGElement | undefined;
	let label: {text: SVGElement; width: number; height: number} | undefined;
	let headerHeight = 0;
	let contentLeft = Math.min(from, end);
	let contentRight = Math.max(from, end);

	if (text && badgeSize) {
		const wrapWidth = Math.max(60, maxHeaderWidth - badgeSize.width - badgeGap);
		const measured = wrapLabelLines(text, wrapWidth, font);
		const totalWidth = badgeSize.width + badgeGap + measured.width;
		const leftEdge = x - totalWidth / 2;
		badge = drawOrderBadge(order, badgeSize, step.response, leftEdge, top);
		label = renderLabelLines(measured.lines, measured.width, font, color, leftEdge + badgeSize.width + badgeGap, top, "start");
		headerHeight = Math.max(badgeSize.height, label.height);
		contentLeft = Math.min(contentLeft, leftEdge);
		contentRight = Math.max(contentRight, leftEdge + totalWidth);
	} else if (text) {
		const measured = wrapLabelLines(text, maxHeaderWidth, font);
		label = renderLabelLines(measured.lines, measured.width, font, color, x, top, "middle");
		headerHeight = label.height;
		contentLeft = Math.min(contentLeft, x - label.width / 2);
		contentRight = Math.max(contentRight, x + label.width / 2);
	} else if (badgeSize) {
		const leftEdge = x - badgeSize.width / 2;
		badge = drawOrderBadge(order, badgeSize, step.response, leftEdge, top);
		headerHeight = badgeSize.height;
		contentLeft = Math.min(contentLeft, leftEdge);
		contentRight = Math.max(contentRight, leftEdge + badgeSize.width);
	}

	const y = top + headerHeight + 8;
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
	title.textContent = accessible;
	if (badge) {
		group.append(badge);
	}
	if (label) {
		group.append(label.text);
	}
	group.append(path, title);
	step.edge.ref = group;
	arrows.append(group);
	return {
		left: contentLeft,
		right: contentRight,
		bottom: y + (loop ? 16 : 4),
		height: headerHeight + 26 + (loop ? 12 : 0),
	};
}

/** drawNote centers a rounded step card with a circular/pill order badge on the participant's lifeline. */
function drawNote(step: SequenceNote, prefix: string, rows: SVGGElement, top: number): StepBounds {
	const order = (step.order ?? "").trim();
	const text = (step.text ?? "").trim();
	const accessible = [order, text].filter(Boolean).join(" ");
	const font = 18;
	const x = step.node.x;
	const badgeSize = order ? measureOrderBadge(order, font) : undefined;
	const measured = text ? wrapLabelLines(text, 184, font) : undefined;
	const contentWidth = (badgeSize ? badgeSize.width : 0) +
		(badgeSize && measured ? badgeGap : 0) +
		(measured ? measured.width : 0);
	const contentHeight = Math.max(badgeSize ? badgeSize.height : 0, measured ? measured.height : 0);
	const width = contentWidth + notePaddingX * 2;
	const left = x - width / 2;
	const height = contentHeight + notePaddingY * 2;
	const rect = create.rect(width, height, left, top, 10, "sequence-note-border");
	rect.setAttribute("fill", "var(--mdl-surface, #ffffff)");
	rect.setAttribute("stroke", "var(--mdl-neutral, #8492a6)");
	rect.setAttribute("stroke-width", "1.5");

	const group = create.element("g", {
		id: prefix + step.id, role: "img", "aria-label": accessible,
	}, "sequence-note") as SVGGElement;
	const title = create.element("title");
	title.textContent = accessible;
	group.append(rect);
	if (badgeSize) {
		group.append(drawOrderBadge(order, badgeSize, false, left + notePaddingX, top + notePaddingY));
	}
	if (measured) {
		const textX = badgeSize ? left + notePaddingX + badgeSize.width + badgeGap : x;
		const anchor = badgeSize ? "start" : "middle";
		const label = renderLabelLines(
			measured.lines, measured.width, font, "var(--mdl-text, #334155)", textX, top + notePaddingY, anchor,
		);
		group.append(label.text);
	}
	group.append(title);
	step.ref = group;
	rows.append(group);
	return {left, right: left + width, bottom: top + height, height: height + 12};
}

/** measureOrderBadge sizes a circular (1-2 chars) or pill (dotted/multi-digit) step badge. */
function measureOrderBadge(order: string, font: number): BadgeSize {
	const height = Math.max(20, font + 4);
	const fontSize = Math.max(12, Math.round(font * 0.72));
	const measured = measureSVGText(order, {
		"font-family": labelFont, "font-size": String(fontSize), "font-weight": "600",
	});
	const width = Math.max(height, Math.ceil(measured.width) + 12);
	return {width, height, fontSize};
}

/** drawOrderBadge renders a circular or pill step badge using the viewer's semantic accent and surface tokens. */
function drawOrderBadge(order: string, size: BadgeSize, response: boolean, x: number, y: number): SVGGElement {
	const group = create.element("g", {}, "sequence-step-badge") as SVGGElement;
	const radius = size.height / 2;
	const pill = create.rect(size.width, size.height, x, y, radius);
	pill.setAttribute("fill", response ? "var(--mdl-neutral, #64748b)" : "var(--mdl-accent, #2563eb)");
	const label = create.element("text", {
		x: x + size.width / 2,
		y: y + size.height / 2,
		"text-anchor": "middle",
		"dominant-baseline": "central",
		"font-family": labelFont,
		"font-size": size.fontSize,
		"font-weight": "600",
		fill: "var(--mdl-surface, #ffffff)",
		"data-field": "order",
	});
	label.textContent = order;
	group.append(pill, label);
	return group;
}

/** wrapLabelLines splits label text into lines and computes its total height. */
function wrapLabelLines(value: string, width: number, font: number) {
	const {lines, maxW} = svgTextWrap(value, width, {
		"font-family": labelFont, "font-size": String(font),
	});
	const lineHeight = font + 4;
	return {lines, width: maxW, height: lines.length * lineHeight};
}

/** renderLabelLines builds the SVG text element for wrapped sequence step lines. */
function renderLabelLines(
	lines: readonly string[], width: number, font: number, color: string,
	x: number, top: number, anchor: "start" | "middle",
) {
	const text = create.element("text", {
		"text-anchor": anchor, "font-family": labelFont, "font-size": font, fill: color, "data-field": "label",
	});
	const lineHeight = font + 4;
	for (const [index, line] of lines.entries()) {
		const span = create.element("tspan", {x, y: top + font + index * lineHeight});
		span.textContent = line;
		text.append(span);
	}
	return {text, width, height: lines.length * lineHeight};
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
