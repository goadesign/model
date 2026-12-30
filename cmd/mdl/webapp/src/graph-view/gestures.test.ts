// @vitest-environment jsdom
//
// These tests check what a press, a drag and a click do on the drawing of the
// editor: only a click selects, follows a link or adds a bend, a drag moves,
// pans or selects under a box, and a press that is taken back leaves nothing
// behind. The simulated page computes no geometry and does not navigate, so a
// click that opens a link is one the editor did not cancel.

import {afterEach, beforeEach, describe, expect, it, Mock, vi} from "vitest";

import {addCursorInteraction, buildGraph, GraphData, groupOutline, Node} from "./graph";
import {centerBox} from "./intersect";

vi.mock("./svg-text", () => ({
	measureSVGText: (text: string) => ({width: text.length * 8, height: 16}),
	svgTextWrap: (text: string) => ({lines: [text], maxW: text.length * 8}),
}));

let graph: GraphData;
let selected: Mock<(node: Node) => void>;
let arranged: Mock<(settled: boolean) => void>;

beforeEach(() => {
	vi.useFakeTimers();
	// The simulated page computes no geometry: every box is 100 by 20.
	(SVGElement.prototype as unknown as {getBBox: () => DOMRect}).getBBox =
		() => ({x: 0, y: 0, width: 100, height: 20}) as DOMRect;
	graph = new GraphData("landscape", "Landscape");
	graph.addNode("shop", "Shop", "", "", {}, {href: "?id=Containers", exportHref: "Containers.svg"});
	graph.addNode("bank", "Bank", "", "", {});
	graph.addNode("mail", "Mail", "", "", {});
	graph.addNode("guest", "Guest", "", "", {});
	graph.addGroup("office", "Office", ["bank"], {});
	graph.addEdge("pays", "bank", "mail", "Pays", [{x: 500, y: 300}], {});
	graph.addEdge("visits", "guest", "office", "Visits", undefined, {});
	graph.init({shop: {x: 0, y: 0}, bank: {x: 500, y: 0}, mail: {x: 500, y: 600}, guest: {x: 1500, y: 0}} as never);
	selected = vi.fn();
	arranged = vi.fn();
	graph.arrangeListener = arranged;
	buildGraph(graph, selected, "pan");
	vi.advanceTimersByTime(300);
	graph.setSaved();
});

afterEach(() => {
	(graph.svg as unknown as {__cursorInteractionCleanup: () => void}).__cursorInteractionCleanup();
	graph.svg.remove();
	vi.useRealTimers();
});

const node = (id: string) => graph.nodesMap.get(id).ref as Element;
const link = () => graph.svg.querySelector("a.nodeLink");
const line = () => graph.svg.querySelector("g.edge path");
const bend = () => graph.svg.querySelector(".v-dot");
const at = (id: string) => ({x: graph.nodesMap.get(id).x, y: graph.nodesMap.get(id).y});
const transform = () => graph.svg.querySelector("g.zoom").getAttribute("transform");

/** selection returns the IDs of the selected nodes and bends. */
function selection(): string[] {
	return [...graph.nodes(), ...graph.edgeVertices.values()].filter(item => item.selected).map(item => item.id).sort();
}

/** pointer dispatches an event of the mouse, whose pointer is always 1, unless init says otherwise. */
function pointer(target: EventTarget, type: string, x: number, init: PointerEventInit = {}): void {
	target.dispatchEvent(new PointerEvent(type, {
		bubbles: true, cancelable: true, clientX: x, clientY: 10, pointerId: 1, pointerType: "mouse", isPrimary: true, ...init,
	}));
}

/** click dispatches the click alone and returns whether its default is left to the browser. */
function click(target: Element, init: PointerEventInit = {}): boolean {
	return target.dispatchEvent(new PointerEvent("click", {bubbles: true, cancelable: true, detail: 1, pointerId: 1, ...init}));
}

/** press presses target, releases it where it was pressed and clicks it, as a browser does. */
function press(target: Element, init: PointerEventInit = {}): boolean {
	pointer(target, "pointerdown", 10, init);
	pointer(document, "pointerup", 10, init);
	return click(target, init);
}

/** drag presses target and moves it by 100, without releasing it. */
function drag(target: Element, init: PointerEventInit = {}): void {
	pointer(target, "pointerdown", 10, init);
	pointer(document, "pointermove", 60, init);
	pointer(document, "pointermove", 110, init);
}

/** drop drags target by 100 and releases it. */
function drop(target: Element, init: PointerEventInit = {}): void {
	drag(target, init);
	pointer(document, "pointerup", 110, init);
}

/** secondFinger presses the page with a finger that is not the first one down. */
function secondFinger(pointerId = 2): void {
	pointer(document, "pointerdown", 200, {pointerId, pointerType: "touch", isPrimary: false});
}

describe("a click", () => {
	it("selects a node once, whether or not a press came first, and a press alone selects nothing", () => {
		click(node("bank"));
		expect(selection()).toEqual(["bank"]);
		pointer(node("mail"), "pointerdown", 10);
		pointer(document, "pointerup", 10);
		expect(selection()).toEqual(["bank"]);
		selected.mockClear();
		click(node("mail"));
		expect(selection()).toEqual(["mail"]);
		expect(selected).toHaveBeenCalledTimes(1);
	});

	it("keeps a selection of several when it is on one of them, and otherwise replaces it", () => {
		graph.setNodeSelected(graph.nodesMap.get("bank"), true);
		graph.setNodeSelected(graph.nodesMap.get("mail"), true);
		press(node("mail"));
		expect(selection()).toEqual(["bank", "mail"]);
		press(node("shop"));
		expect(selection()).toEqual(["shop"]);
	});

	it("selects a bend, and clears the selection on a relationship or on empty space", () => {
		press(bend());
		expect(selection()).toEqual(["v-pays-0"]);
		press(line());
		expect(selection()).toEqual([]);
		press(node("bank"));
		press(graph.svg);
		expect(selection()).toEqual([]);
	});

	it("with Alt adds one selected bend to a relationship, and none at the end of a drag", () => {
		// Panned by 100, the drawing shows the middle of the relationship here.
		const alt = {altKey: true, clientX: 600, clientY: 150};
		drop(graph.svg, {altKey: true});
		click(graph.svg, alt);
		expect(graph.edgeVertices.size).toBe(1);
		expect(arranged).not.toHaveBeenCalled();
		press(node("bank"));
		pointer(line(), "pointerdown", 600, alt);
		pointer(document, "pointerup", 600, alt);
		click(line(), alt);
		expect(graph.edgeVertices.size).toBe(2);
		expect(selection()).toEqual([[...graph.edgeVertices.keys()].find(id => id !== "v-pays-0")]);
		expect(arranged.mock.calls).toEqual([[true]]);
	});

	it("with Alt adds the first bend of a straight relationship", () => {
		click(graph.svg, {altKey: true, clientX: 1000, clientY: 20});
		expect(selection()).toEqual([...graph.edgeVertices.keys()].filter(id => id !== "v-pays-0"));
		expect(graph.exportLayout()["e-visits"]).toEqual([{x: 1000, y: expect.any(Number)}]);
		expect(arranged.mock.calls).toEqual([[true]]);
	});

	it("opens the link of a node, from the mouse, a finger or the keyboard", () => {
		expect(click(link())).toBe(true);
		expect(press(link())).toBe(true);
		expect(press(link(), {pointerId: 7, pointerType: "touch"})).toBe(true);
		expect(click(link(), {detail: 0, pointerId: -1})).toBe(true);
		expect(click(link(), {detail: 0, pointerId: -1, shiftKey: true})).toBe(true);
		expect(press(link(), {metaKey: true})).toBe(true);
		expect(press(link(), {ctrlKey: true})).toBe(true);
	});

	it("selects a linked node with Shift or Alt without opening its link", () => {
		expect(press(link(), {shiftKey: true})).toBe(false);
		expect(selection()).toEqual(["shop"]);
		expect(press(link(), {altKey: true})).toBe(false);
	});
});

describe("a drag", () => {
	it("moves every selected node from one of them, and only the pressed one from outside the selection", () => {
		graph.setNodeSelected(graph.nodesMap.get("bank"), true);
		graph.setNodeSelected(graph.nodesMap.get("mail"), true);
		drop(node("bank"));
		expect([at("shop"), at("bank"), at("mail")]).toEqual([{x: 0, y: 0}, {x: 600, y: 0}, {x: 600, y: 600}]);
		drop(node("shop"));
		expect([at("shop"), at("bank"), at("mail")]).toEqual([{x: 100, y: 0}, {x: 600, y: 0}, {x: 600, y: 600}]);
		expect(selection()).toEqual(["shop"]);
	});

	it.each([
		{by: "a drag", move: () => drop(bend()), auto: false},
		{by: "the arrow keys", move: () => graph.moveSelected(25, 0), auto: false},
		{by: "aligning tops", beside: ["bank"], move: () => graph.alignSelectionV(), auto: false},
		{by: "aligning left edges", beside: ["shop"], move: () => graph.alignSelectionH(), auto: false},
		{by: "distributing across", beside: ["shop", "guest"], move: () => graph.distributeSelectionH(), auto: false},
		{by: "distributing down", beside: ["shop", "bank", "mail"], move: () => graph.distributeSelectionV(), auto: false},
		{by: "distributing down when it is in its place", beside: ["bank", "mail"], move: () => graph.distributeSelectionV(), stays: true, auto: true},
		{by: "moving the whole drawing", move: () => graph.alignTopLeft(), auto: true},
	])("leaves a bend the layout placed automatic or makes it the user's after $by", ({beside = [], move, stays = false, auto}) => {
		const vertex = graph.edgeVertices.get("v-pays-0");
		vertex.auto = true;
		graph.redrawEdge(vertex.edge);
		press(bend());
		beside.forEach(id => graph.setNodeSelected(graph.nodesMap.get(id), true));
		const {x, y} = vertex;
		move();
		expect(vertex.x === x && vertex.y === y).toBe(stays);
		expect(graph.exportLayout()["e-pays"]).toMatchObject([{x: vertex.x, y: vertex.y, auto}]);
		expect(bend().classList.contains("auto")).toBe(auto);
	});

	it("tells each move and then that the drawing settled, and nothing when it pans", () => {
		drop(node("bank"));
		expect(arranged.mock.calls).toEqual([[false], [false], [true]]);
		arranged.mockClear();
		drop(graph.svg);
		expect(arranged).not.toHaveBeenCalled();
	});

	it("pans and keeps the selection, and so does the click that ends it", () => {
		press(node("bank"));
		const before = transform();
		drop(graph.svg);
		expect(transform()).not.toBe(before);
		expect(click(graph.svg)).toBe(false);
		expect(selection()).toEqual(["bank"]);
	});

	it("keeps every relationship with a boundary on its outline, also when it is undone", () => {
		const office = graph.groupsMap.get("office");
		const route = () => graph.edges.find(edge => edge.id === "visits").ref.querySelector("path").getAttribute("d");
		/** gap returns how far the relationship ends from the right side of the outline, where it comes from. */
		const gap = () => {
			const {x, width} = centerBox(groupOutline(office));
			return Number(/([-\d.]+),[-\d.]+\s*$/.exec(route())[1]) - (x + width / 2);
		};
		const before = route();
		expect(gap()).toBeCloseTo(0);
		// Only a member of the boundary moves: neither end of the relationship is dragged.
		drop(node("bank"));
		expect(gap()).toBeCloseTo(0);
		expect(route()).not.toBe(before);
		graph.undo();
		expect(gap()).toBeCloseTo(0);
		expect(route()).toBe(before);
	});

	it("keeps an internal route inside the outline while dragging a member", () => {
		const office = graph.groupsMap.get("office");
		office.nodes.push(graph.nodesMap.get("mail"));
		const vertex = graph.edges.find(edge => edge.id === "pays").vertices[0];
		graph.moveEdgeVertex(vertex, 900, vertex.y);
		const right = () => office.x + office.width / 2;
		const before = right();
		expect(before).toBeGreaterThan(vertex.x);

		drag(node("bank"));
		expect(right()).toBe(before);
		pointer(document, "pointerup", 110);
		expect(right()).toBe(before);
	});

	it("ends with a click that activates nothing, and only that one", () => {
		drop(link());
		expect(click(link())).toBe(false);
		expect(click(link())).toBe(true);
		// Released outside the drawing, a drag causes no click there: the
		// next press of the same mouse is not mistaken for it.
		drop(node("bank"));
		expect(press(link())).toBe(true);
		expect(selection()).toEqual(["shop"]);
	});

	it("is one change to undo, however long it lasts and however soon after another", () => {
		drop(node("bank"));
		drag(node("mail"));
		vi.advanceTimersByTime(1000);
		pointer(document, "pointermove", 210);
		pointer(document, "pointerup", 210);
		expect(graph.changed()).toBe(true);
		expect([at("bank").x, at("mail").x]).toEqual([600, 700]);
		graph.undo();
		expect([at("bank").x, at("mail").x]).toEqual([600, 500]);
		graph.undo();
		expect([at("bank").x, at("mail").x]).toEqual([500, 500]);
		vi.advanceTimersByTime(1000);
		expect(graph.changed()).toBe(false);
	});

	it("leaves a move of the keyboard just before it as a step of its own, whether it is dropped or taken back", () => {
		press(node("bank"));
		graph.moveSelected(25, 0);
		drop(node("bank"));
		vi.advanceTimersByTime(1000);
		expect(at("bank").x).toBe(625);
		graph.undo();
		expect(at("bank").x).toBe(525);
		graph.undo();
		expect(at("bank").x).toBe(500);
		graph.moveSelected(25, 0);
		drag(node("bank"));
		secondFinger();
		vi.advanceTimersByTime(1000);
		expect(at("bank").x).toBe(525);
		graph.undo();
		expect(at("bank").x).toBe(500);
		expect(graph.changed()).toBe(false);
	});

	it("leaves the changes made after it to be saved as usual", () => {
		drop(node("bank"));
		graph.setSaved();
		graph.moveSelected(25, 0);
		expect(graph.changed()).toBe(false);
		vi.advanceTimersByTime(300);
		expect(graph.changed()).toBe(true);
	});

	it("that ends where it started is no change", () => {
		drag(node("bank"));
		pointer(document, "pointermove", 10);
		pointer(document, "pointerup", 10);
		vi.advanceTimersByTime(1000);
		expect(graph.changed()).toBe(false);
	});
});

describe("a press that is taken back", () => {
	it("puts back what it moved and selected, and its clicks activate nothing", () => {
		press(node("bank"));
		drag(link(), {pointerId: 5, pointerType: "touch"});
		expect(selection()).toEqual(["shop"]);
		secondFinger(6);
		expect(at("shop")).toEqual({x: 0, y: 0});
		expect(arranged).toHaveBeenLastCalledWith(true);
		// Neither finger of the gesture selects or opens anything.
		expect(click(link(), {pointerId: 5})).toBe(false);
		expect(click(node("mail"), {pointerId: 6})).toBe(false);
		expect(selection()).toEqual(["bank"]);
		// The next tap does.
		expect(press(link(), {pointerId: 7, pointerType: "touch"})).toBe(true);
		expect(selection()).toEqual(["shop"]);
	});

	it("does not keep the pointers of earlier ones", () => {
		for (let id = 10; id < 30; id += 2) {
			drag(link(), {pointerId: id, pointerType: "touch"});
			secondFinger(id + 1);
		}
		expect(graph.spentPointers).toEqual([28, 29]);
		// A pen may use its pointer again: its next press is its own.
		drag(link(), {pointerId: 40, pointerType: "pen"});
		pointer(document, "pointercancel", 110, {pointerId: 40, pointerType: "pen"});
		expect(press(link(), {pointerId: 40, pointerType: "pen"})).toBe(true);
		// So may a finger, even once fingers are left to the page.
		drop(link(), {pointerId: 41, pointerType: "touch"});
		graph.touchDrags = () => false;
		expect(press(link(), {pointerId: 41, pointerType: "touch"})).toBe(true);
	});

	it("leaves nothing to undo even when it was held still, and keeps the change made before it", () => {
		drag(node("bank"));
		vi.advanceTimersByTime(1000);
		secondFinger();
		vi.advanceTimersByTime(1000);
		expect(graph.changed()).toBe(false);
		drop(node("bank"));
		drag(node("mail"));
		vi.advanceTimersByTime(1000);
		secondFinger();
		vi.advanceTimersByTime(1000);
		expect([at("bank").x, at("mail").x]).toEqual([600, 500]);
		graph.undo();
		expect([at("bank").x, at("mail").x]).toEqual([500, 500]);
		expect(graph.changed()).toBe(false);
	});

	it("redraws no relationship when it only panned or drew the selection box", () => {
		const drawn = line();
		const before = transform();
		drag(graph.svg);
		secondFinger();
		expect(transform()).toBe(before);
		drag(graph.svg, {shiftKey: true});
		secondFinger();
		expect(line()).toBe(drawn);
		expect(arranged).not.toHaveBeenCalled();
	});

	it("is what changing the drag mode does to the press in progress", () => {
		const children = graph.svg.querySelector("g.zoom").childElementCount;
		drag(link());
		addCursorInteraction(graph, "select");
		expect(at("shop")).toEqual({x: 0, y: 0});
		expect(click(link())).toBe(false);
		// Now a drag on empty space draws the selection box.
		drag(graph.svg);
		expect(graph.svg.querySelector("g.zoom").childElementCount).toBe(children + 1);
		addCursorInteraction(graph, "pan");
		expect(graph.svg.querySelector("g.zoom").childElementCount).toBe(children);
		vi.advanceTimersByTime(1000);
		expect(graph.changed()).toBe(false);
	});
});
