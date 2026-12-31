// @vitest-environment jsdom

import {describe, expect, it, vi} from "vitest";

import {routeIntersectsRect} from "./geometry";
import {GraphData, type Edge} from "./graph";
import {boxesOverlap, uncenterBox} from "./intersect";
import {labelBox, placePositionedLabels} from "./positioned-layout";
import type {BBox, Point} from "./constants";

const textWidths = new Map([
	["Consults Orders", 130], ["Consults Billing", 123],
	["Lists orders", 110.328125], ["Files notes", 101.453125],
	["Posts status", 115.984375], ["Lists bills", 86.828125],
	["Charges the card", 138.0139],
]);

vi.mock("./svg-text", () => ({
	svgTextWrap: (text: string) => {
		const lines = text.split("\n");
		return {lines, maxW: textWidths.get(lines[0]) ?? lines[0].length * 8};
	},
}));

it("keeps labels for different targets clear after one box moves", () => {
	// A browser measurement after moving Orders left in a two-target layout.
	// Billing keeps the bends the automatic layout placed on its route.
	const graph = new GraphData("services", "Services");
	graph.addNode("api", "API", "", "", {});
	graph.addNode("orders", "Orders", "", "", {});
	graph.addNode("billing", "Billing", "", "", {});
	const orders = graph.addEdge("orders", "api", "orders", "Consults Orders\n[HTTP]", undefined, {});
	const billing = graph.addEdge("billing", "api", "billing", "Consults Billing\n[HTTP]",
		[{x: 294, y: 381}, {x: 560, y: 381}], {});
	graph.importLayout({api: {x: 247, y: 130}, orders: {x: 175, y: 525}, billing: {x: 560, y: 521}});

	const routes = new Map([
		[orders, [{x: 230.6, y: 220}, {x: 191.4, y: 435}]],
		[billing, [{x: 263.9, y: 220}, {x: 294, y: 381}, {x: 560, y: 381}, {x: 560, y: 431}]],
	]);
	const boxes = graph.nodes().map(uncenterBox);
	const labels = placePositionedLabels(routes, boxes);
	expect(labels.size).toBe(2);
	expect(boxesOverlap(labels.get(orders)!, labels.get(billing)!)).toBe(false);
	expectLabelsClear(labels, boxes, routes);
});

it.each([
	{direction: "shallow left", dx: -395, dy: 248.7, text: "Charges the card"},
	{direction: "shallow right", dx: 395, dy: 248.7, text: "Charges the card"},
	{direction: "steep left", dx: -320, dy: 500, text: "Charges the card\nWaits for bank\nRecords payment\n[HTTP]"},
	{direction: "steep right", dx: 320, dy: 500, text: "Charges the card\nWaits for bank\nRecords payment\n[HTTP]"},
])("clears the label of a $direction diagonal without rerouting it", ({dx, dy, text}) => {
	const graph = new GraphData("containers", "Shop");
	graph.addNode("orders", "Order Desk", "", "", {});
	graph.addNode("payments", "Payments", "", "", {});
	const charge = graph.addEdge("charge", "orders", "payments", text, undefined, {});
	// This start and the first table entry reproduce the route after the captured drag.
	const start = {x: 835, y: 363.15};
	const end = {x: start.x + dx, y: start.y + dy};
	const route = [start, end];
	const routes = new Map([[charge, route]]);
	expect(routeIntersectsRect([route], labelBox(charge, route))).toBe(true);

	const labels = placePositionedLabels(routes, []);
	expect(labels.size).toBe(1);
	expectLabelsClear(labels, [], routes);
	expect(route).toEqual([{x: 835, y: 363.15}, {x: 835 + dx, y: 363.15 + dy}]);
});

describe("when none of the usual places is clear", () => {
	// Orders calls Payments, and the label of that call usually sits 12 beside the
	// middle of its line. Walls are the lines of other calls, and the first can be thick.
	// Boxes are other elements.
	const label = "Charges the saved card now";
	const straight = [{x: 0, y: 0}, {x: 0, y: 400}];
	const sloped = [{x: 0, y: 0}, {x: 40, y: 400}];
	const wall = (x: number, slope = 0) => [{x, y: -50}, {x: x + slope, y: 450}];
	const place = (route: Point[], walls: Point[][], boxes: BBox[] = [], thickness = {call: 2, other: 2}) => {
		const graph = new GraphData("payments", "Payments");
		graph.addNode("orders", "Orders", "", "", {});
		graph.addNode("payments", "Payments", "", "", {});
		const charge = graph.addEdge("charge", "orders", "payments", label + "\n[HTTP]", undefined, {thickness: thickness.call});
		const routes = new Map([[charge, route]]);
		walls.forEach((points, index) => {
			routes.set(graph.addEdge(`other-${index}`, "orders", "payments", "", undefined, {thickness: index === 0 ? thickness.other : 2}), points);
		});
		const labels = placePositionedLabels(routes, boxes);
		return {box: labels.get(charge)!, usual: labelBox(charge, route), clear: () => expectLabelsClear(labels, boxes, routes)};
	};
	const {width, height} = place(straight, []).box;

	it.each([
		{room: "narrow room on the usual side", route: straight, walls: [wall(width + 9), wall(-100)], left: 4.5},
		{room: "narrow room on the other side", route: straight, walls: [wall(100), wall(-width - 10)], left: -width - 5},
		{room: "the least room", route: straight, walls: [wall(width + 8), wall(-100)], left: 4},
		// The line is at 20 beside the label, and the other call runs 14 past the label's width from it.
		{room: "narrow room beside a sloping line", route: sloped, walls: [wall(width + 9, 50), wall(-100)], left: 27},
	])("centers a label in $room", ({route, walls, left}) => {
		const {box, clear} = place(route, walls);
		clear();
		expect(box.x).toBeCloseTo(left);
		expect(box.y).toBeCloseTo(200 - height / 2);
	});

	// Elements leave two spaces beside the line, 0 to 105 and 215 to 298 down it.
	// The label fits in both, but in neither at a quarter, half or three quarters of the way.
	const elements = [[105, 110], [298, 200]].map(([y, height]) => ({x: 5, y, width: 300, height}));
	it.each([
		{space: "the closer space", walls: [], boxes: elements, left: 12, top: 215 + 12},
		{
			space: "a space with the usual gap before a closer, tighter one",
			walls: [],
			boxes: [...elements, {x: width + 9, y: 215, width: 50, height: 83}],
			left: 12,
			top: 105 - 12 - height,
		},
		{
			space: "a space without the line of a call between touching elements",
			walls: [[{x: 100, y: 250}, {x: 100, y: 250}]],
			boxes: elements,
			left: 12,
			top: 105 - 12 - height,
		},
		{space: "a place nearer its own line than the other call's", walls: [wall(width + 20)], boxes: elements, left: 6, top: 215 + 12},
	])("takes $space", ({walls, boxes, left, top}) => {
		const {box, clear} = place(straight, [...walls, wall(-100)], boxes);
		clear();
		expect(box.x).toBeCloseTo(left);
		expect(box.y).toBeCloseTo(top);
	});

	// The other call moves away on its way down, 60 over 500. The room is wide enough
	// for the label only from 267 down, or from 283 when that call is drawn 6 thick.
	it.each([
		{line: "an ordinary", thickness: 2, top: 278.7},
		{line: "a thick", thickness: 6, top: 295.5},
	])("moves along the line to where another call drawn with $line line leaves enough room", ({thickness, top}) => {
		const {box, clear} = place(straight, [wall(width - 30, 60), wall(-100)], [], {call: 2, other: thickness});
		clear();
		expect(box.y).toBeCloseTo(top, 1);
	});

	// The other call leaves 10 more than the label needs down to 230, then 40 more.
	// A third call crosses at 320, below that wider part. A line drawn 10 thick
	// reaches 4 farther to each side than an ordinary one.
	it.each([
		{lines: "ordinary lines", thickness: {call: 2, other: 2}, left: 12, top: 230 + 12},
		{lines: "its own thick line", thickness: {call: 10, other: 2}, left: 16, top: 230 + 12},
		{lines: "another call's thick line", thickness: {call: 2, other: 10}, left: 12, top: 234 + 12},
	])("takes the usual gap from $lines farther along a space that starts out tight", ({thickness, left, top}) => {
		const bent = [{x: width + 10, y: -50}, {x: width + 10, y: 230}, {x: width + 40, y: 230}, {x: width + 40, y: 450}];
		const {box, clear} = place(straight, [bent, wall(-100), [{x: 20, y: 320}, {x: width + 200, y: 320}]], [], thickness);
		clear();
		expect(box.x).toBeCloseTo(left);
		expect(box.y).toBeCloseTo(top);
	});

	it.each([
		{line: "an ordinary line takes the closer space", call: 2, left: 12, top: 290 + 12},
		// The arrowhead of a line drawn 10 thick covers its last 80, as far as 40 to each side.
		{line: "a thick line stays off its arrowhead", call: 10, left: 16, top: 90 - 12 - height},
	])("the label of $line", ({call, left, top}) => {
		const element = {x: 5, y: 90, width: 300, height: 200};
		const {box, clear} = place(straight, [wall(-100)], [element], {call, other: 2});
		clear();
		expect(box.x).toBeCloseTo(left);
		expect(box.y).toBeCloseTo(top);
	});

	// The other call is 42 thick, so its arrowhead is 336 long and wide, and a tenth of it
	// is drawn past the end of the line. Pointing down to 400, it starts at 97.6 and leaves
	// less than the usual gap in the lower space. Pointing right, it covers that space only.
	const x = width + 119;
	it.each([
		{end: "at one point", other: [{x, y: -50}, {x, y: 400}], bottom: 97.6},
		{end: "with a bend at the same point", other: [{x, y: -50}, {x, y: 400}, {x, y: 400}], bottom: 97.6},
		{end: "with a bend a rounding error away", other: [{x, y: -50}, {x: x + 1e-9, y: 400}, {x, y: 400}], bottom: 97.6},
		{end: "where it starts", other: [{x: 290, y: 280}, {x: 290, y: 280}], bottom: 105},
	])("keeps a label off the drawn arrowhead of another call that ends $end", ({other, bottom}) => {
		const {box, clear} = place(straight, [other, wall(-100)], elements, {call: 2, other: 42});
		clear();
		expect(box.x).toBeCloseTo(12);
		expect(box.y).toBeCloseTo(bottom - 12 - height);
	});

	it.each([
		{room: "too little room", other: width + 7, call: 2},
		{room: "room that its own thick line covers", other: width + 9, call: 42},
	])("keeps the usual place with $room, so an export reports it", ({other, call}) => {
		const {box, usual} = place(straight, [wall(other), wall(-100)], [], {call, other: 2});
		expect(box).toEqual(usual);
		expect(routeIntersectsRect([wall(other)], box)).toBe(true);
	});
});

it.each(["free", "checked", "authored"] as const)("reopens repeated calls with %s labels", mode => {
	// Chrome's saved automatic layout for two calls to Orders, a return
	// call, and a call to Billing. The first call can move left if the
	// second gives up its ordinary label position.
	const graph = new GraphData("repeated-calls", "Repeated calls");
	graph.addNode("api", "API", "", "", {});
	graph.addNode("orders", "Orders", "", "", {});
	graph.addNode("billing", "Billing", "", "", {});
	const calls = [
		{from: "api", to: "orders", label: "Lists orders",
			points: [[382, 220], [392, 270], [492, 270], [492, 411], [335, 411], [317.5, 441]]},
		{from: "api", to: "orders", label: "Files notes",
			points: [[354.345, 220], [336, 391], [265, 391], [265, 441]]},
		{from: "orders", to: "api", label: "Posts status",
			points: [[220, 441], [195, 391], [190, 391], [190, 250], [280, 250], [301, 220]]},
		{from: "api", to: "billing", label: "Lists bills",
			points: [[427, 220], [448, 250], [625, 250], [625, 441]]},
	];
	const routes = new Map<Edge, Point[]>(calls.map(({from, to, label, points}, index) => {
		const edge = graph.addEdge(String(index), from, to, label + "\n[HTTP]", undefined, {fontSize: 22});
		return [edge, points.map(([x, y]) => ({x, y}))];
	}));
	graph.importLayout({api: {x: 364, y: 130}, orders: {x: 265, y: 531}, billing: {x: 625, y: 531}});
	const occupant = graph.edges[1];
	const route = routes.get(occupant)!;
	if (mode === "checked") {
		occupant.layoutSections = [route];
		occupant.layoutLabelBounds = labelBox(occupant, route);
	}
	if (mode === "authored") {
		const bend = occupant.initVertex({x: 342.007, y: 335});
		const anchor = occupant.initVertex({x: 338.719, y: 365.655});
		anchor.label = true;
		occupant.vertices = [bend, anchor];
		route.splice(1, 0, bend, anchor);
	}

	const boxes = graph.nodes().map(uncenterBox);
	const labels = placePositionedLabels(routes, boxes);
	expect(labels.size).toBe(4);
	if (mode === "free") {
		expectLabelsClear(labels, boxes, routes);
	} else {
		expect(labels.get(occupant)).toEqual(labelBox(occupant, route));
		expect(routeIntersectsRect([...routes.values()], labels.get(graph.edges[0])!)).toBe(true);
	}
	for (const edge of graph.edges.slice(2)) {
		expect(labels.get(edge)).toEqual(labelBox(edge, routes.get(edge)!));
	}
});

/** expectLabelsClear checks boxes, routes and the other labels for a positioned drawing. */
function expectLabelsClear(labels: Map<Edge, BBox>, boxes: BBox[], routes: Map<Edge, Point[]>): void {
	for (const label of labels.values()) {
		expect(routeIntersectsRect([...routes.values()], label)).toBe(false);
		expect(boxes.some(box => boxesOverlap(box, label))).toBe(false);
		expect([...labels.values()].some(other => other !== label && boxesOverlap(label, other))).toBe(false);
	}
}
