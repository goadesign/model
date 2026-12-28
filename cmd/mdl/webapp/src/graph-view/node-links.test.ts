// @vitest-environment jsdom
//
// These tests check which clicks on a linked node of the editor are left to
// the browser, which follows the link: the simulated page does not navigate,
// so a click that opens the link is one the editor did not cancel.

import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {buildGraph, GraphData} from "./graph";

vi.mock("./svg-text", () => ({
	measureSVGText: (text: string) => ({width: text.length * 8, height: 16}),
	svgTextWrap: (text: string) => ({lines: [text], maxW: text.length * 8}),
}));

let graph: GraphData;
let link: Element;

beforeEach(() => {
	// The simulated page computes no geometry: every box is 100 by 20.
	(SVGElement.prototype as unknown as {getBBox: () => DOMRect}).getBBox =
		() => ({x: 0, y: 0, width: 100, height: 20}) as DOMRect;
	graph = new GraphData("landscape", "Landscape");
	graph.addNode("shop", "Shop", "", "", {}, {href: "?id=Containers", exportHref: "Containers.svg"});
	buildGraph(graph, () => {}, "pan");
	link = graph.svg.querySelector("a.nodeLink");
});

afterEach(() => {
	(graph.svg as unknown as {__cursorInteractionCleanup: () => void}).__cursorInteractionCleanup();
	graph.svg.remove();
});

/** pointer dispatches an event of the one finger on the page. */
function pointer(target: EventTarget, type: string, x: number, init: PointerEventInit = {}): void {
	target.dispatchEvent(new PointerEvent(type, {
		bubbles: true, cancelable: true, clientX: x, clientY: 10, pointerId: 1, pointerType: "touch", isPrimary: true, ...init,
	}));
}

/** opens clicks the link and returns whether the click is left to the browser. */
function opens(init: MouseEventInit = {}): boolean {
	return link.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, detail: 1, ...init}));
}

/** drag presses the node, moves it and releases it. */
function drag(): void {
	pointer(link, "pointerdown", 10);
	pointer(document, "pointermove", 60);
	pointer(document, "pointerup", 60);
}

describe("a click on a linked node", () => {
	it("opens the link after a press that did not move, and when no press was reported", () => {
		expect(opens()).toBe(true);
		pointer(link, "pointerdown", 10);
		pointer(document, "pointerup", 10);
		expect(opens()).toBe(true);
	});

	it("does not open the link at the end of a drag, and does after the next press", () => {
		drag();
		expect(opens()).toBe(false);
		pointer(link, "pointerdown", 10);
		pointer(document, "pointerup", 10);
		expect(opens()).toBe(true);
	});

	it("does not open the link after a press that a second finger cancelled", () => {
		pointer(link, "pointerdown", 10);
		pointer(document, "pointerdown", 200, {pointerId: 2, isPrimary: false});
		pointer(document, "pointerup", 10);
		expect(opens()).toBe(false);
	});

	it("does not open the link with the modifiers the editor uses", () => {
		expect(opens({shiftKey: true})).toBe(false);
		expect(opens({altKey: true})).toBe(false);
	});

	it("opens the link from the keyboard, even after a drag", () => {
		drag();
		expect(opens({detail: 0})).toBe(true);
	});
});
