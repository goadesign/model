// @vitest-environment jsdom

import {expect, it, vi} from "vitest";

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
