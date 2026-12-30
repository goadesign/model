// @vitest-environment jsdom

import {expect, it, vi} from "vitest";

import {routeIntersectsRect} from "./geometry";
import {GraphData} from "./graph";
import {boxesOverlap, uncenterBox} from "./intersect";
import {placePositionedLabels} from "./positioned-layout";

vi.mock("./svg-text", () => ({
	svgTextWrap: (text: string) => ({lines: text.split("\n"), maxW: text.startsWith("Consults Orders") ? 130 : 123}),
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
	for (const label of labels.values()) {
		expect(routeIntersectsRect([...routes.values()], label)).toBe(false);
		expect(boxes.some(box => boxesOverlap(box, label))).toBe(false);
	}
});
