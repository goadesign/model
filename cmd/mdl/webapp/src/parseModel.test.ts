import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {parseView} from "./parseModel";

// Parser tests use fixed text sizes; browser tests verify the rendered geometry.
vi.mock("./graph-view/svg-text", () => ({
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

describe("component view boundaries", () => {
	it.each([undefined, false, true])("keeps the owner boundary with external boundaries %s", external => {
		const model = componentModel();
		model.views.componentViews[0].externalContainersBoundariesVisible = external;
		const graph = parseView(model, {}, "components");
		expect([...graph.groupsMap.keys()]).toEqual(external ? ["owner", "neighbor"] : ["owner"]);
		expect(graph.groupsMap.get("owner").nodes.map(node => node.id)).toEqual(["handler", "store"]);
		expect(graph.groupsMap.get("neighbor")?.nodes.map(node => node.id)).toEqual(external ? ["worker"] : undefined);
		expect([...graph.nodesMap.keys()]).toEqual(["handler", "store", "worker", "database"]);
		expect(graph.edges.map(edge => [edge.id, edge.from.id, edge.to.id])).toEqual([
			["save", "handler", "store"],
			["submit", "handler", "worker"],
			["read", "worker", "database"],
		]);
	});

	it("keeps an explicitly selected container and its relationship as nodes", () => {
		const model = componentModel();
		const view = model.views.componentViews[0];
		view.externalContainersBoundariesVisible = true;
		view.elements.push({id: "neighbor"});
		view.relationships.push({id: "notify", vertices: [], routing: ""});
		const graph = parseView(model, {}, "components");
		expect([...graph.groupsMap.keys()]).toEqual(["owner"]);
		expect(graph.nodesMap.has("neighbor")).toBe(true);
		expect(graph.edges[graph.edges.length - 1]?.to.id).toBe("neighbor");
	});

	it("does not create an empty owner boundary when only external elements are selected", () => {
		const model = componentModel();
		model.views.componentViews[0].elements = [{id: "database"}];
		model.views.componentViews[0].relationships = [];
		const graph = parseView(model, {}, "components");
		expect(graph.groupsMap.size).toBe(0);
		expect([...graph.nodesMap.keys()]).toEqual(["database"]);
	});
});

describe("container view boundaries", () => {
	it("ends a relationship with a system on its outline when the view shows its containers", () => {
		const model = landscapeModel();
		const [technician] = model.model.people;
		const [dispatch, supplier] = model.model.softwareSystems;
		const [view] = model.views.containerViews;
		technician.relationships = [relation("asks", "technician", "dispatch")];
		dispatch.relationships = [relation("orders", "dispatch", "supplier")];
		supplier.relationships = [relation("delivers", "supplier", "api"), relation("bills", "supplier", "hidden")];
		view.relationships = [...technician.relationships, ...dispatch.relationships, ...supplier.relationships]
			.map(({id}) => ({id, vertices: [] as {x: number; y: number}[], routing: ""}));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const graph = parseView(model, {containers: {
			technician: {x: 0, y: 0}, api: {x: 0, y: 400}, supplier: {x: 500, y: 400}, "e-asks": [{x: 200, y: 200}],
		}} as never, "containers");
		const outline = graph.groupsMap.get("dispatch");
		expect([...graph.nodesMap.keys()]).toEqual(["technician", "api", "supplier"]);
		expect(graph.edges.map(edge => [edge.id, edge.from.id, edge.to.id]))
			.toEqual([["asks", "technician", "dispatch"], ["orders", "dispatch", "supplier"], ["delivers", "supplier", "api"]]);
		expect([graph.edges[0].to, graph.edges[1].from]).toEqual([outline, outline]);
		expect(graph.edges[0].vertices.some(({x, y}) => x === 200 && y === 200)).toBe(true);
		// An end that is nowhere in the view still leaves the relationship out.
		expect(warn.mock.calls).toEqual([["Element not found: ", "hidden"]]);
		warn.mockRestore();
	});

	// Model creates "asks" and "checks" for the system from the calls to its API.
	const calls = ["asks API", "checks API"];
	it.each([
		{when: "every call they come from is drawn", drawn: calls},
		{when: "one of the calls is not in the view", listed: ["asks API", "asks", "checks"], drawn: ["asks API", "checks"]},
		{when: "the design does not record their calls", older: true, drawn: [...calls, "asks", "checks"]},
		{when: "their system is a box beside its API", section: "componentViews" as const, drawn: [...calls, "asks", "checks"]},
		{when: "the view routes one", asks: {vertices: [{x: 200, y: 200}]}, drawn: [...calls, "asks"]},
		{when: "the view sets the routing of one", asks: {routing: "Direct"}, drawn: [...calls, "asks"]},
		{when: "the view puts the label of one at its start", asks: {position: 0}, drawn: [...calls, "asks"]},
		{when: "one is a step of the view", section: "dynamicViews" as const, asks: {order: "1"}, drawn: [...calls, "asks"]},
	])("draws the implied relationships of a system or leaves them out when $when", ({listed, older, section, asks, drawn}) => {
		const model = landscapeModel();
		const [technician] = model.model.people;
		const [view] = model.views.containerViews;
		technician.relationships = [
			relation("asks API", "technician", "api"), relation("checks API", "technician", "api"),
			{...relation("asks", "technician", "dispatch"), impliedBy: older ? undefined : ["asks API"]},
			{...relation("checks", "technician", "dispatch"), impliedBy: older ? undefined : calls},
		];
		view.relationships = (listed ?? [...calls, "asks", "checks"])
			.map(id => ({id, vertices: [] as {x: number; y: number}[], routing: "", ...(id === "asks" ? asks : {})}));
		if (section) {
			if (section === "componentViews") {
				view.elements.push({id: "dispatch"});
			}
			model.views[section] = model.views.containerViews.splice(0);
		}
		const edges = (saved?: object) => parseView(model, saved ? {containers: saved} as never : {}, "containers").edges;
		expect(edges().map(edge => edge.id)).toEqual(drawn);
		// A saved layout, and resetting it, change where a relationship runs, never whether it is drawn.
		const placed = {technician: {x: 0, y: 0}, api: {x: 0, y: 400}, supplier: {x: 500, y: 400}, dispatch: {x: 900, y: 0}};
		const {dispatch: _, ...members} = placed;
		const bent = edges({...(section === "componentViews" ? placed : members), "e-asks": [{x: 300, y: 200}]});
		expect(bent.map(edge => edge.id)).toEqual(drawn);
		if (asks?.vertices) {
			expect(edges().find(edge => edge.id === "asks").vertices.map(({x, y}) => [x, y])).toEqual([[200, 200]]);
		}
	});
});

describe("system landscape enterprise boundary", () => {
	it("draws no boundary when the design declares no enterprise", () => {
		const graph = parseView(landscapeModel(), {}, "landscape");
		expect(graph.groupsMap.size).toBe(0);
		expect([...graph.nodesMap.keys()]).toEqual(["technician", "dispatch", "supplier"]);
	});

	it("encloses the internal people and systems in the declared enterprise", () => {
		const graph = parseView(landscapeModel("Field Services"), {}, "landscape");
		expect([...graph.groupsMap.values()].map(group => [group.id, group.name, group.nodes.map(node => node.id)]))
			.toEqual([["__enterprise__", "Field Services", ["technician", "dispatch"]]]);
		expect([...graph.nodesMap.keys()]).toEqual(["technician", "dispatch", "supplier"]);
	});

	// The editor parses every view it opens from the same model object.
	it("leaves the model unchanged for the views parsed after it", () => {
		const model = landscapeModel("Field Services");
		parseView(model, {}, "landscape");
		const graph = parseView(model, {}, "containers");
		expect([...graph.groupsMap.keys()]).toEqual(["dispatch"]);
		expect(graph.groupsMap.get("dispatch").nodes.map(node => node.id)).toEqual(["api"]);
		expect([...graph.nodesMap.keys()]).toEqual(["technician", "api", "supplier"]);
	});
});

describe("authored visual styles", () => {
	it("keeps tag colors separate when the authored values are equal", () => {
		const model = componentModel();
		const [handler, store] = model.model.softwareSystems[0].containers[0].components;
		const [worker] = model.model.softwareSystems[0].containers[1].components;
		handler.tags += ",Gateway";
		store.tags += ",Ledger";
		handler.relationships[0].tags += ",Write";
		worker.relationships[0].tags += ",Read";
		model.views.styles.elements = [
			{tag: "Component", color: "#b6cbe0"},
			{tag: "Gateway", background: "#b6cbe0"},
			{tag: "Ledger", background: "#b6cbe0"},
		];
		model.views.styles.relationships = [
			{tag: "Write", color: "#b6cbe0"},
			{tag: "Read", color: "#b6cbe0"},
		];

		const graph = parseView(model, {}, "components");
		expect(graph.nodesMap.get("handler").style).toMatchObject({
			background: "var(--mdl-gateway-bg, #b6cbe0)", color: "var(--mdl-gateway-color, #b6cbe0)",
		});
		expect(graph.nodesMap.get("store").style.background).toBe("var(--mdl-ledger-bg, #b6cbe0)");
		expect(graph.edges.find(edge => edge.id === "save").style.color).toBe("var(--mdl-rel-write-color, #b6cbe0)");
		expect(graph.edges.find(edge => edge.id === "read").style.color).toBe("var(--mdl-rel-read-color, #b6cbe0)");
	});

	// A page may theme a tag's background and text color together, for
	// example a dark card with light text: the text color drawn on a
	// background must come from the same tag, or the page could draw its
	// light text on another tag's pale card. Without a theme, the colors
	// stay the authored ones.
	it.each([
		{
			name: "a background alone takes the earlier text color",
			styles: [{tag: "Component", background: "#eff5ff", color: "#0f172a"}, {tag: "Pale", background: "#e6e6ea"}],
			tags: "Component,Pale",
			want: {background: "var(--mdl-pale-bg, #e6e6ea)", color: "var(--mdl-pale-color, #0f172a)"},
		},
		{
			name: "a background with no earlier text color takes the default one",
			styles: [{tag: "Component", background: "#e6e6ea", stroke: "#5b6b82"}],
			tags: "Component",
			want: {
				background: "var(--mdl-component-bg, #e6e6ea)", color: "var(--mdl-component-color, #334155)",
				stroke: "var(--mdl-component-stroke, #5b6b82)",
			},
		},
		{
			name: "a text color alone takes the earlier background",
			styles: [{tag: "Component", background: "#eff5ff", color: "#0f172a"}, {tag: "Authored", color: "#7c2d12"}],
			tags: "Component,Authored",
			want: {background: "var(--mdl-authored-bg, #eff5ff)", color: "var(--mdl-authored-color, #7c2d12)"},
		},
	])("draws text with the tag that sets its background: $name", ({styles, tags, want}) => {
		const model = componentModel();
		model.model.softwareSystems[0].containers[0].components[0].tags = tags;
		model.views.styles.elements = styles;
		const graph = parseView(model, {}, "components");
		expect(graph.nodesMap.get("handler").style).toMatchObject(want);
	});

	it("names a deployment node in the group text color when its tag sets only a background", () => {
		const model = componentModel();
		model.model.deploymentNodes = [{
			id: "region", name: "Region", tags: "Element,Deployment Node,Cloud",
			containerInstances: [{id: "copy", containerId: "database"}],
		} as (typeof model.model.deploymentNodes)[number]];
		model.views.deploymentViews = [{
			key: "deployment", title: "Deployment", description: "", elements: [{id: "region"}, {id: "copy"}], relationships: [],
		} as (typeof model.views.deploymentViews)[number]];
		model.views.styles.elements = [{tag: "Cloud", background: "#e6e6ea"}];
		const graph = parseView(model, {}, "deployment");
		expect(graph.groupsMap.get("region").style).toMatchObject({
			background: "var(--mdl-cloud-bg, #e6e6ea)", color: "var(--mdl-cloud-color, #475569)",
		});
	});

	it("preserves shapes, colors and dimensions while honoring visible content", () => {
		const model = componentModel();
		model.views.styles.elements = [{
			tag: "Component", shape: "Cylinder", background: "#123456", stroke: "#abcdef",
			color: "#ffffff", width: 420, height: 300, fontSize: 24,
			metadata: false, description: false,
			icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
		}];
		const graph = parseView(model, {}, "components");
		const node = graph.nodesMap.get("handler");
		expect(node.style).toMatchObject({
			...model.views.styles.elements[0],
			background: "var(--mdl-component-bg, #123456)",
			stroke: "var(--mdl-component-stroke, #abcdef)",
			color: "var(--mdl-component-color, #ffffff)",
		});
		expect([node.width, node.height]).toEqual([420, 300]);
		expect(node.contentLayout.blocks.map(block => block.field)).toEqual(["name"]);
		expect(node.contentLayout.icon).toBe(model.views.styles.elements[0].icon);
	});

	it("draws a relationship whose styles set no color in the neutral tone", () => {
		const model = componentModel();
		model.views.styles.relationships = [{tag: "Relationship", thickness: 4}];
		const graph = parseView(model, {}, "components");
		expect(graph.edges[0].style).toMatchObject({thickness: 4, color: "var(--mdl-neutral, #64748b)"});
	});

	it("keeps ordinary metadata and descriptions and carries relationship technology", () => {
		const model = componentModel();
		const handler = model.model.softwareSystems[0].containers[0].components[0];
		handler.description = "Receives requests";
		handler.relationships[0].technology = "HTTPS";
		model.views.styles.relationships = [{tag: "Relationship", width: 320, color: "#123456", thickness: 4}];
		const graph = parseView(model, {}, "components");
		const node = graph.nodesMap.get("handler");
		expect(node.contentLayout.blocks.map(block => block.lines.join(" "))).toEqual([
			"Handler", "[Component]", "Receives requests",
		]);
		expect(graph.edges[0].label).toBe("save\n[HTTPS]");
		expect(graph.edges[0].style).toMatchObject({width: 320, color: "var(--mdl-rel-relationship-color, #123456)", thickness: 4});
		expect(graph.groupsMap.get("owner").nodes.map(node => node.id)).toEqual(["handler", "store"]);
	});
});

describe("dynamic view labels", () => {
	it("uses authored order and description on dynamic links", () => {
		const model = componentModel();
		const view = model.views.componentViews[0];
		const handler = model.model.softwareSystems[0].containers[0].components[0];
		handler.relationships[0].technology = "HTTPS";
		const notify = handler.relationships[2];
		notify.description = "";
		notify.technology = "gRPC";
		view.elements.push({id: "neighbor"});
		const [save, submit, read] = view.relationships;
		const relationships = [
			{...save, order: "2.1", description: "Records the accepted order"},
			{...submit, order: "1"},
			read,
			{id: "notify", order: "3", vertices: [], routing: ""},
		];
		model.views.dynamicViews.push({...view, key: "order", relationships});
		view.relationships = relationships;

		expect(parseView(model, {}, "order").edges.map(edge => edge.label)).toEqual([
			"2.1. Records the accepted order\n[HTTPS]", "1. submit", "read", "3\n[gRPC]",
		]);
		expect(parseView(model, {}, "components").edges.map(edge => edge.label)).toEqual([
			"save\n[HTTPS]", "submit", "read", "\n[gRPC]",
		]);
	});
});

describe("authored layout spacing", () => {
	it("uses renderer defaults for legacy JSON and honors only marked settings for new JSON", () => {
		const model = componentModel();
		model.views.componentViews[0].automaticLayout = {
			rankDirection: "LeftRight",
			rankSeparation: 300,
			nodeSeparation: 0,
			edgeSeparation: 200,
		};

		expect(parseView(model, {}, "components").layoutOptions).toEqual({
			direction: "RIGHT",
		});

		model.layoutSpacingOverrides = {components: {rank: true, node: true}};
		expect(parseView(model, {}, "components").layoutOptions).toEqual({
			direction: "RIGHT",
			layerSpacing: 300,
			nodeSpacing: 0,
		});

		model.layoutSpacingOverrides.components.edge = true;
		expect(parseView(model, {}, "components").layoutOptions.edgeSpacing).toBe(200);
	});
});

// componentModel includes two components in one container, an external component,
// and a standalone container so grouping cannot mistake a system for a container.
function componentModel(): Parameters<typeof parseView>[0] {
	return {
		name: "Component ownership", description: "", version: "1",
		model: {
			enterprise: {name: "Example"}, people: [], deploymentNodes: [],
			softwareSystems: [{
				id: "system", name: "Product", tags: "Software System", containers: [
					{id: "owner", name: "Application", tags: "Container", components: [
						{id: "handler", name: "Handler", tags: "Component", relationships: [
							relation("save", "handler", "store"), relation("submit", "handler", "worker"),
							relation("notify", "handler", "neighbor"),
						]},
						{id: "store", name: "Store", tags: "Component"},
					]},
					{id: "neighbor", name: "Jobs", tags: "Container", components: [
						{id: "worker", name: "Worker", tags: "Component", relationships: [relation("read", "worker", "database")]},
					]},
					{id: "database", name: "Database", tags: "Container"},
				],
			}],
		},
		views: {
			systemLandscapeViews: [], containerViews: [], dynamicViews: [], deploymentViews: [],
			styles: {elements: [], relationships: []},
			componentViews: [{
				key: "components", title: "Components", description: "", containerId: "owner",
				elements: ["handler", "store", "worker", "database"].map(id => ({id})),
				relationships: ["save", "submit", "read"].map(id => ({id, vertices: [] as {x: number; y: number}[], routing: ""})),
			}],
		},
	};
}

// landscapeModel holds a person and a software system that belong to the
// enterprise, when the design names one, and an external supplier. Its
// container view shows the person and the supplier beside the system's API.
function landscapeModel(enterprise?: string): Parameters<typeof parseView>[0] {
	const model: Parameters<typeof parseView>[0] = {
		name: "Dispatch", description: "", version: "1",
		model: {
			people: [{id: "technician", name: "Technician", tags: "Element,Person"}],
			softwareSystems: [
				{id: "dispatch", name: "Dispatch", tags: "Element,Software System", containers: [
					{id: "api", name: "API", tags: "Element,Container"},
				]},
				{id: "supplier", name: "Parts Supplier", tags: "Element,Software System", location: "External"},
			],
			deploymentNodes: [],
		},
		views: {
			systemLandscapeViews: [{
				key: "landscape", title: "Landscape", description: "",
				elements: ["technician", "dispatch", "supplier"].map(id => ({id})), relationships: [],
			}],
			containerViews: [{
				key: "containers", title: "Containers", description: "", softwareSystemId: "dispatch",
				elements: ["technician", "api", "supplier"].map(id => ({id})), relationships: [],
			}],
			componentViews: [], dynamicViews: [], deploymentViews: [],
			styles: {elements: [], relationships: []},
		},
	};
	if (enterprise) model.model.enterprise = {name: enterprise};
	return model;
}

function relation(id: string, sourceId: string, destinationId: string) {
	return {id, sourceId, destinationId, description: id, tags: "Relationship", technology: "", interactionStyle: "Synchronous"};
}
