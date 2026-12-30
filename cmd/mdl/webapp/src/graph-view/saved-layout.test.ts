import {beforeEach, describe, expect, it, vi} from "vitest";

import {GraphData, groupOutline} from "./graph";
import {applySavedLayout, bendsApart} from "./saved-layout";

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
		{when: "the layout is left of and above the origin", api: {x: -5000, y: -5000}, orders: {x: -5000, y: -4600}, at: -4340},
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

describe("a boundary around what is proposed in a box", () => {
	const far = {x: 0, y: 1000};
	it.each([
		{when: "an element is right below its outline", bank: {x: 900, y: 436}, at: [[900, 200]]},
		{when: "an element below reaches its outline", bank: {x: 900, y: 434}, at: [[900, 719]]},
		{when: "an element beside it reaches its outline", bank: {x: 1200, y: 200}, at: [[900, 540]]},
		{when: "an element beside it is clear of its name", bank: {x: 1226, y: 200}, name: "Warehouse and distribution of the region", at: [[900, 200]]},
		{when: "an element beside it reaches its name", bank: {x: 1224, y: 200}, name: "Warehouse and distribution of the region", at: [[900, 540]]},
		{when: "an element is right above the outline of a circle", bank: {x: 900, y: -56}, shapes: ["Circle"], at: [[900, 200]]},
		{when: "an element above reaches the outline of a circle", bank: {x: 900, y: -54}, shapes: ["Circle"], at: [[900, 640]]},
		{when: "another outline reaches it", bank: far, vault: {x: 900, y: 450}, at: [[900, 1285]]},
		{when: "the boundary around another box reaches it", bank: far, vault: {x: 900, y: 450}, replaced: true, at: [[900, 1285]]},
		{when: "it holds two elements", bank: far, shapes: ["RoundedBox", "RoundedBox"], at: [[900, 70], [900, 330]]},
		{when: "it holds a circle above another element", bank: far, shapes: ["Circle", "RoundedBox"], at: [[900, 70], [900, 380]]},
		{when: "it holds two elements and an element reaches it", bank: {x: 900, y: 500}, shapes: ["RoundedBox", "RoundedBox"], at: [[900, 785], [900, 1045]]},
		{when: "it is left of and above the origin", bank: {x: -400, y: -400}, warehouse: {x: -900, y: -900}, at: [[-900, -900]]},
		{when: "the box has no place yet", bank: far, warehouse: undefined, at: [[25, 1285]]},
	])("goes where the box was, or whole past the others, when $when", (
		{bank, vault, replaced = false, name = "Warehouse", shapes = ["RoundedBox"], at, ...given},
	) => {
		const warehouse = "warehouse" in given ? given.warehouse : {x: 900, y: 200};
		const graph = new GraphData("view");
		const saved = {api: {x: 0, y: -300}, bank, ...vault && {vault}, ...warehouse && {warehouse}};
		const model = ["api", "bank", ...vault ? ["vault"] : [], "warehouse"];
		model.forEach(id => graph.addNode(id, id === "warehouse" ? name : id, "", "", {}));
		if (vault && !replaced) {
			graph.addGroup("treasury", "Treasury", ["vault"], {});
		}
		graph.identities = {nodes: model.map(id => ({id})), edges: []};
		const boundary = graph.drawAsBoundary(graph.nodesMap.get("warehouse"), "warehouse");
		const proposed = shapes.map((shape, index) => {
			graph.addNode(`part${index}`, "Part", "", "", {shape});
			return graph.nodesMap.get(`part${index}`);
		});
		boundary.nodes.push(...proposed);
		if (replaced) {
			graph.addNode("safe", "Safe", "", "", {});
			graph.drawAsBoundary(graph.nodesMap.get("vault"), "vault").nodes.push(graph.nodesMap.get("safe"));
		}
		applySavedLayout(graph, saved, "DOWN", undefined, new Map(proposed.map(node => [node, boundary])));
		expect(proposed.map(({x, y}) => [x, y])).toEqual(at);
		expect(graph.nodesMap.get("safe") ?? {}).toMatchObject(replaced ? vault : {});
		// Everything saved keeps its place, the box that is not drawn included.
		expect(graph.exportLayout()).toMatchObject(saved);
		expect("warehouse" in graph.exportLayout()).toBe(warehouse !== undefined);
	});
});

it("leaves the outline of a boundary of the model as it is in diagrams already arranged", () => {
	const graph = new GraphData("view");
	graph.addNode("db", "Db", "", "", {shape: "Circle"});
	graph.addGroup("shop", "A shop with a name longer than its outline is wide", ["db"], {});
	Object.assign(graph.nodesMap.get("db"), {x: 0, y: 0});
	expect(groupOutline(graph.groupsMap.get("shop"))).toEqual({x: -165, y: -115, width: 330, height: 260});
});

describe("a relationship with a boundary", () => {
	/** shop returns a caller above a boundary with two members, and the given relationships. */
	const shop = (...edges: Array<[id: string, from: string, to: string, label?: string]>) => {
		const graph = new GraphData("view");
		for (const [id, x, y] of [["caller", 0, 0], ["api", 0, 600], ["db", 500, 600]] as const) {
			graph.addNode(id, id, "", "", {});
			Object.assign(graph.nodesMap.get(id), {x, y});
		}
		graph.addGroup("shop", "Shop", ["api", "db"], {});
		for (const [id, from, to, label = ""] of edges) {
			graph.addEdge(id, from, to, label, undefined, {fontSize: 20});
		}
		return graph;
	};
	/** across returns where each relationship is bent, across the way down from the caller to the boundary. */
	const across = (graph: GraphData) => Object.fromEntries(
		[...bendsApart(graph)].map(([id, {x}]) => [id, Math.round(x)]));

	it("is straight when others are far enough from it", () => {
		expect(across(shop(["call", "caller", "shop"], ["read", "api", "db"], ["log", "caller", "db"]))).toEqual({});
	});

	it("is drawn beside others with the same boundary, and those that continue to a member", () => {
		expect(across(shop(["call", "caller", "shop"], ["reply", "shop", "caller"]))).toEqual({reply: -90});
		expect(across(shop(["call", "caller", "shop"], ["reply", "shop", "caller"], ["place", "caller", "api"])))
			.toEqual({call: -90, reply: 90});
	});

	it("leaves room for the labels between them", () => {
		// 25 characters of 8 each, in a box 20 wider and 12 away from each line.
		expect(across(shop(["call", "caller", "shop"], ["place", "caller", "api", "Places orders of the week"]))).toEqual({call: -244});
	});

	it.each([
		// The outline starts at 485, 25 above the box of api.
		{when: "the view gives it none", bent: ["reply"], route: [[-90, 243]]},
		{when: "the view gives it one", vertices: [{x: 300, y: 100}], bent: [], route: [[300, 100]]},
	])("has an automatic route beside another one when $when", ({vertices, bent, route}) => {
		const graph = shop(["call", "caller", "shop"]);
		const reply = graph.addEdge("reply", "shop", "caller", "", vertices, {fontSize: 20});
		graph.identities = {nodes: graph.nodes().map(({id}) => ({id})), edges: graph.edges.map(({id}) => ({id}))};
		expect([...applySavedLayout(graph, {caller: {x: 0, y: 0}, api: {x: 0, y: 600}, db: {x: 500, y: 600}})]).toEqual(bent);
		expect(reply.vertices.map(({x, y}) => [Math.round(x), Math.round(y)])).toEqual(route);
	});

	it("does not add a temporary bend to a retained straight route", () => {
		const graph = shop(["call", "caller", "shop"], ["reply", "shop", "caller"]);
		const reply = graph.edges[1];
		const sections = [[{x: -40, y: 485}, {x: -40, y: 90}]];
		reply.layoutSections = sections;

		expect([...bendsApart(graph).keys()]).toEqual(["reply"]);
		expect([...graph.spaceParallelEdges()]).toEqual([]);
		expect(reply.vertices).toEqual([]);
		expect(reply.layoutSections).toBe(sections);
	});

	it("puts a new element beside the members it is connected with", () => {
		const graph = shop();
		graph.addNode("new", "new", "", "", {});
		graph.addEdge("call", "new", "shop", "", undefined, {});
		graph.identities = {nodes: ["caller", "api", "db", "new"].map(id => ({id})), edges: []};
		applySavedLayout(graph, {caller: {x: 0, y: 0}, api: {x: 0, y: 600}, db: {x: 500, y: 600}}, "RIGHT", undefined);
		expect(graph.nodesMap.get("new").y).toBeCloseTo(600);
	});
});
