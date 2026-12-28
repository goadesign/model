import {beforeEach, describe, expect, it, vi} from "vitest";

import {GraphData} from "./graph";
import {applySavedLayout} from "./saved-layout";

// Placement uses the fixed box sizes; browser tests verify measured text.
vi.mock("./svg-text", () => ({
	measureSVGText: (text: string) => ({width: text.length * 8, height: 16}),
	svgTextWrap: (text: string) => ({lines: [text], maxW: text.length * 8}),
}));

beforeEach(() => {
	// GraphData creates its own svg element, into which nothing is drawn here.
	vi.stubGlobal("document", {createElementNS: () => ({})});
	return () => vi.unstubAllGlobals();
});

describe("a proposed node over a saved layout", () => {
	// at is where the center of the proposed node goes along the direction of the view.
	it.each([
		{when: "a shape of the model is drawn past its box", orders: {x: 0, y: 400}, shape: "Hexagon", at: 746.24},
		{when: "boundaries are nested", orders: {x: 0, y: 400}, outer: true, at: 770},
		{when: "the layout is left of and above the origin", api: {x: -5000, y: -5000}, orders: {x: -5000, y: -4600}, at: 225},
		{when: "a new node of the model stretches a boundary", orders: {x: 800, y: 0}, added: true, at: 575},
		{when: "only its own boundaries reach it, and stays", orders: {x: 800, y: 0}, added: true, outer: true, owned: true, at: 260},
		{when: "it is drawn above and below its box", orders: {x: 0, y: 400}, style: {shape: "Hexagon"}, at: 746.24},
		{when: "it is drawn only above its box", orders: {x: 0, y: 400}, style: {shape: "Person", width: 400}, at: 777.93},
		{when: "it goes above the others", api: {x: 0, y: 400}, orders: {x: 0, y: 0}, style: {shape: "Hexagon", width: 400}, direction: "UP" as const, at: -368.2},
		{when: "it is drawn beside its box", orders: {x: 400, y: 0}, outer: true, style: {shape: "MobileDeviceLandscape"}, direction: "RIGHT" as const, at: 845},
	])("goes past every outline but its own when $when", (
		{api = {x: 0, y: 0}, orders, shape = "RoundedBox", outer, added, owned, style = {}, direction = "DOWN" as const, at},
	) => {
		const graph = new GraphData("view");
		const model = ["api", "orders", ...added ? ["new"] : []];
		for (const id of [...model, "proposed"]) {
			graph.addNode(id, id, "", "", id === "orders" ? {shape} : id === "proposed" ? style : {});
		}
		graph.addGroup("shop", "Shop", model.slice(1), {});
		if (outer) {
			graph.addGroup("region", "Region", ["shop"], {});
		}
		graph.identities = {nodes: model.map(id => ({id})), edges: []};
		const boundaries = new Map(owned ? [[graph.nodesMap.get("proposed"), graph.groupsMap.get("shop")]] : []);
		applySavedLayout(graph, {api, orders}, direction, undefined, boundaries);
		expect(graph.nodesMap.get("api")).toMatchObject(api);
		expect(graph.nodesMap.get("orders")).toMatchObject(orders);
		expect(graph.nodesMap.get("proposed")[direction === "RIGHT" ? "x" : "y"]).toBeCloseTo(at);
	});
});
