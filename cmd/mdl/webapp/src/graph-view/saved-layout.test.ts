import {beforeEach, describe, expect, it, vi} from "vitest";

import {GraphData} from "./graph";
import {uncenterBox} from "./intersect";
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
	// bottom is the lower edge of what the proposed node is placed below.
	it.each([
		{when: "a shape is drawn past its box", api: {x: 0, y: 0}, orders: {x: 0, y: 400}, shape: "Hexagon", bottom: 576.24},
		{when: "boundaries are nested", api: {x: 0, y: 0}, orders: {x: 0, y: 400}, outer: true, bottom: 600},
		{when: "the layout is left of and above the origin", api: {x: -5000, y: -5000}, orders: {x: -5000, y: -4600}, bottom: 55},
		{when: "a new node of the model stretches a boundary", api: {x: 0, y: 0}, orders: {x: 800, y: 0}, added: true, bottom: 405},
		{when: "only its own boundaries reach it, and stays", api: {x: 0, y: 0}, orders: {x: 800, y: 0}, added: true, outer: true, owned: true, bottom: 90},
	])("goes past every outline but its own when $when", ({api, orders, shape = "RoundedBox", outer, added, owned, bottom}) => {
		const graph = new GraphData("view");
		const model = ["api", "orders", ...added ? ["new"] : []];
		for (const id of [...model, "proposed"]) {
			graph.addNode(id, id, "", "", id === "orders" ? {shape} : {});
		}
		graph.addGroup("shop", "Shop", model.slice(1), {});
		if (outer) {
			graph.addGroup("region", "Region", ["shop"], {});
		}
		graph.identities = {nodes: model.map(id => ({id})), edges: []};
		const boundaries = new Map(owned ? [[graph.nodesMap.get("proposed"), graph.groupsMap.get("shop")]] : []);
		applySavedLayout(graph, {api, orders}, undefined, undefined, boundaries);
		expect(graph.nodesMap.get("api")).toMatchObject(api);
		expect(graph.nodesMap.get("orders")).toMatchObject(orders);
		// The proposed node is as far below that edge as from another node.
		expect(uncenterBox(graph.nodesMap.get("proposed")).y).toBeCloseTo(bottom + 80);
	});
});
