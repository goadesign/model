import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {parseView} from "../parseModel";

// Parser tests use fixed text sizes; browser tests verify the rendered geometry.
vi.mock("../graph-view/svg-text", () => ({
	measureSVGText: (text: string) => ({width: text.length * 8, height: 16}),
	svgTextWrap: (text: string) => ({lines: [text], maxW: text.length * 8}),
}));

beforeEach(() => {
	// Each parsed GraphData creates its own svg element; parsing never draws into it.
	vi.stubGlobal("document", {createElementNS: () => ({})});
	vi.useFakeTimers();
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("saved positions of renamed and keyed elements", () => {
	it("finds positions saved under a key, the current ID or an earlier ID", () => {
		const model = shopModel();
		const graph = parseView(model, {containers: {
			gateway: {x: 10, y: 20},   // saved under the key
			or1: {x: 30, y: 40},       // saved under the ID the element had before it was renamed
			db: {x: 50, y: 60},        // saved under the current ID
			"e-place": [{x: 70, y: 80}],
			"e-q1": [{x: 90, y: 100}], // saved before the relationship had a key
		}}, "containers");
		expect(graph.nodesMap.get("gw2")).toMatchObject({x: 10, y: 20});
		expect(graph.nodesMap.get("or2")).toMatchObject({x: 30, y: 40});
		expect(graph.nodesMap.get("db")).toMatchObject({x: 50, y: 60});
		const vertices = (id: string) => graph.edges.find(edge => edge.id === id).vertices.map(({x, y}) => ({x, y}));
		expect(vertices("r2")).toEqual([{x: 70, y: 80}]);
		expect(vertices("q2")).toEqual([{x: 90, y: 100}]);
	});

	it("saves positions under keys so a later rename keeps them", () => {
		const model = shopModel();
		const graph = parseView(model, {containers: {
			gw2: {x: 10, y: 20}, or2: {x: 30, y: 40}, db: {x: 50, y: 60},
		}}, "containers");
		expect(graph.identities).toEqual({
			nodes: [
				{id: "gw2", key: "gateway", legacyIds: ["gw1"]},
				{id: "or2", key: undefined, legacyIds: ["or1"]},
				{id: "db", key: undefined, legacyIds: undefined},
			],
			edges: [
				{id: "r2", key: "place", legacyIds: undefined},
				{id: "q2", key: "query", legacyIds: ["q1"]},
			],
		});
	});

	it("keeps two relationships with the same label apart", () => {
		const graph = parseView(shopModel(), {}, "containers");
		expect(graph.edges.map(edge => [edge.id, edge.from.id, edge.to.id, edge.label])).toEqual([
			["r2", "gw2", "or2", "Calls"],
			["q2", "gw2", "or2", "Calls"],
		]);
	});

	it("still reports a saved layout that names an element the view does not have", () => {
		expect(() => parseView(shopModel(), {containers: {
			gateway: {x: 10, y: 20}, or2: {x: 30, y: 40}, db: {x: 50, y: 60}, removed: {x: 0, y: 0},
		}}, "containers")).toThrow("layout contains unknown element removed");
		// A position is a node entry even when its name looks like the
		// entry of a relationship.
		expect(() => parseView(shopModel(), {containers: {
			gateway: {x: 10, y: 20}, or2: {x: 30, y: 40}, db: {x: 50, y: 60}, "e-commerce": {x: 0, y: 0},
		}}, "containers")).toThrow("layout contains unknown element e-commerce");
	});
});

describe("container instances", () => {
	it("are identified on their own, not by the key of their container", () => {
		const model = shopModel();
		const graph = parseView(model, {}, "live");
		expect(graph.identities.nodes).toEqual([
			{id: "i1", key: undefined, legacyIds: ["i0"]},
			{id: "i2", key: undefined, legacyIds: undefined},
		]);
	});
});

describe("repeated uses of a dynamic relationship", () => {
	it("restores each use's own bends and keeps equal-order uses distinct", () => {
		const model = repeatedView();
		const layout = {
			gateway: {x: 0, y: 0}, or2: {x: 400, y: 0}, db: {x: 0, y: 400},
			"e-step:place:1:1": [{x: 200, y: -90}],
			"e-step:r2:3:1": [{x: 200, y: 90}],
			"e-step:place:3:2": [{x: 200, y: 140}],
		};
		const graph = parseView(model, {repeated: layout}, "repeated");
		expect(graph.edges.map(edge => [edge.id, edge.label, edge.vertices?.[0]?.y])).toEqual([
			["step:r2:1:1", "1. Starts work", -90],
			["step:r2:3:1", "3. Tries again", 90],
			["step:r2:3:2", "3. Reminds the worker", 140],
			["q2", "Calls", undefined],
		]);
		expect(graph.identities.edges.map(edge => edge.key)).toEqual([
			"step:place:1:1", "step:place:3:1", "step:place:3:2", "query",
		]);
	});

	it("reports an obsolete or ambiguous bend through the editor's existing layout error", () => {
		for (const edge of ["e-step:place:7:1", "e-place"]) {
			expect(() => parseView(repeatedView(), {repeated: {
				gateway: {x: 0, y: 0}, or2: {x: 400, y: 0}, db: {x: 0, y: 400},
				[edge]: [{x: 200, y: 90}],
			}}, "repeated")).toThrow(`invalid edge layout entry ${edge}`);
		}
	});
});

function repeatedView(): Parameters<typeof parseView>[0] {
	const model = shopModel();
	const view = model.views.containerViews[0];
	const [place, query] = view.relationships;
	model.views.dynamicViews.push({
		...view, key: "repeated", relationships: [
			{...place, order: "1", description: "Starts work"},
			{...place, order: "3", description: "Tries again"},
			{...place, order: "3", description: "Reminds the worker"},
			query,
		],
	});
	return model;
}

// shopModel has a keyed gateway, an orders container that was renamed, a
// database, two relationships with the same label told apart by their keys,
// and a deployment with two instances of the keyed gateway.
function shopModel(): Parameters<typeof parseView>[0] {
	const instance = (id: string, legacyIds?: string[]) => ({id, containerId: "gw2", legacyIds, tags: "Container Instance"});
	return {
		name: "Shop", description: "", version: "1",
		model: {
			enterprise: {name: "Example"}, people: [],
			deploymentNodes: [{
				id: "cloud", name: "Cloud", tags: "Deployment Node", environment: "Live",
				containerInstances: [instance("i1", ["i0"]), instance("i2")],
			} as never],
			softwareSystems: [{
				id: "shop", name: "Shop", tags: "Software System", containers: [
					{id: "gw2", key: "gateway", legacyIds: ["gw1"], name: "Edge", tags: "Container", relationships: [
						relation("r2", "place"), relation("q2", "query", ["q1"]),
					]},
					{id: "or2", legacyIds: ["or1"], name: "Order Service", tags: "Container"},
					{id: "db", name: "Database", tags: "Container"},
				],
			}],
		},
		views: {
			systemLandscapeViews: [], componentViews: [], dynamicViews: [],
			styles: {elements: [], relationships: []},
			containerViews: [{
				key: "containers", title: "Containers", description: "", softwareSystemId: "shop",
				elements: ["gw2", "or2", "db"].map(id => ({id})),
				relationships: ["r2", "q2"].map(id => ({id, vertices: undefined as {x: number; y: number}[], routing: ""})),
			}],
			deploymentViews: [{
				key: "live", title: "Live", description: "",
				elements: ["cloud", "i1", "i2"].map(id => ({id})),
				relationships: [],
			}],
		},
	};
}

function relation(id: string, key: string, legacyIds?: string[]) {
	return {
		id, key, legacyIds, sourceId: "gw2", destinationId: "or2", description: "Calls",
		tags: "Relationship", technology: "", interactionStyle: "Synchronous",
	};
}
