import {describe, expect, it} from "vitest";

import {resolveAutomatic} from "./automatic-layout";
import {MeasuredDiagram, ResolvedLayout, validateResolvedLayout} from "./geometry";

describe("resolveAutomatic", () => {
	it("measures each nested title once and returns the same compound layout each time", async () => {
		const diagram = compoundDiagram();
		diagram.groups = [
			{id: "region", titleSize: {width: 560, height: 24}},
			...diagram.groups.map(group => ({
				...group, parentId: "region", titleSize: {width: 340, height: group.titleSize.height},
			})),
		];
		const layouts = await Promise.all([
			resolveAutomatic(diagram),
			resolveAutomatic(diagram),
			resolveAutomatic(diagram),
		]);
		for (const layout of layouts) {
			expect(() => validateResolvedLayout(diagram, layout)).not.toThrow();
			for (const node of layout.nodes) {
				const measured = diagram.nodes.find(candidate => candidate.id === node.id);
				expect(node.bounds.width).toBe(measured?.size.width);
				expect(node.bounds.height).toBe(measured?.size.height);
			}
			for (const edge of layout.edges) {
				const measured = diagram.edges.find(candidate => candidate.id === edge.id);
				expect(edge.labelBounds?.width).toBe(measured?.labelSize?.width);
				expect(edge.labelBounds?.height).toBe(measured?.labelSize?.height);
			}
		}
		expect(JSON.stringify(layouts[1])).toBe(JSON.stringify(layouts[0]));
		expect(JSON.stringify(layouts[2])).toBe(JSON.stringify(layouts[0]));

		const taller: MeasuredDiagram = {...diagram, groups: diagram.groups.map(group => ({
			...group, titleSize: {...group.titleSize, height: group.titleSize.height + 24},
		}))};
		const tallLayout = await resolveAutomatic(taller);
		validateResolvedLayout(taller, tallLayout);
		for (const {id} of diagram.groups) {
			// A taller title takes its own space. The gap below it is padding
			// and stays the same for a node or another boundary.
			expect(gapBelowTitle(tallLayout, id)).toBeCloseTo(gapBelowTitle(layouts[0], id));
		}
	});

	it("fails when a node names a missing parent group", async () => {
		const diagram = compoundDiagram();
		diagram.nodes[0].parentId = "missing";
		await expect(resolveAutomatic(diagram)).rejects.toThrow(
			"node source has missing parent group missing",
		);
	});

	it.each(["DOWN", "RIGHT"] as const)("ends relationships on the outline of a boundary in %s", async direction => {
		const diagram = compoundDiagram();
		diagram.nodes.push(node("visitor", undefined, 180, 100), node("worker", "jobs", 180, 100));
		diagram.groups.push({id: "jobs", parentId: "cloud", titleSize: {width: 90, height: 24}});
		diagram.edges.push(
			edge("from outside", "visitor", "cloud", 90),
			edge("back outside", "cloud", "visitor", 90),
			edge("from a member of another", "reader", "cloud", 90),
			edge("between two", "edge", "cloud", 90),
			edge("to a nested one", "visitor", "jobs", 90),
			edge("from its own member", "action", "cloud", 90),
			edge("to its own member", "cloud", "worker", 90),
		);
		const layout = await resolveAutomatic(diagram, {direction});
		expect(() => validateResolvedLayout(diagram, layout)).not.toThrow();
	});

	it("keeps the arrowheads on one side of an outline apart", async () => {
		const diagram = compoundDiagram();
		const calls = ["places", "changes", "cancels"];
		diagram.nodes.push(node("visitor", undefined, 180, 100));
		diagram.edges.push(...calls.map(id => edge(id, "visitor", "cloud", 90)));
		const {edges} = await resolveAutomatic(diagram);
		const heads = edges.filter(({id}) => calls.includes(id)).map(({sections}) => sections.flat().pop().x).sort((a, b) => a - b);
		expect(heads).toHaveLength(3);
		expect(Math.min(heads[1] - heads[0], heads[2] - heads[1])).toBeCloseTo(40);
	});

	it("fails when a relationship names a missing end", async () => {
		const diagram = compoundDiagram();
		diagram.edges.push(edge("lost", "source", "missing", 90));
		await expect(resolveAutomatic(diagram)).rejects.toThrow("edge lost connects missing element source or missing");
	});

	it("lays out several labeled relationships between the same groups", async () => {
		const diagram = compoundDiagram();
		diagram.edges.push(
			edge("evidence", "reader", "trigger", 95),
			edge("status", "reader", "trigger", 65),
		);
		const layout = await resolveAutomatic(diagram);
		expect(() => validateResolvedLayout(diagram, layout)).not.toThrow();
	});

	it.each([
		{direction: "DOWN", axis: "y", sign: 1},
		{direction: "RIGHT", axis: "x", sign: 1},
		{direction: "UP", axis: "y", sign: -1},
		{direction: "LEFT", axis: "x", sign: -1},
	] as const)(
		"packs unconnected siblings after the start of the connected flow in $direction",
		async ({direction, axis, sign}) => {
			const diagram = stationDiagram();
			const layout = await resolveAutomatic(diagram, {direction});

			validateResolvedLayout(diagram, layout);
			const scale = widescreenFit(layout);
			expect(scale).toBeGreaterThan(0.4);
			const consoleBox = layout.nodes.find(node => node.id === "console")!.bounds;
			const stationBoxes = layout.nodes.filter(node => node.id.startsWith("station-"));
			for (const {bounds} of stationBoxes) {
				expect(sign * bounds[axis]).toBeGreaterThan(sign * consoleBox[axis]);
			}
			expect(await resolveAutomatic(diagram, {direction})).toEqual(layout);
		},
	);

	it("packs within each real boundary, including a nested boundary with only stations", async () => {
		const diagram = stationDiagram();
		diagram.groups.push({
			id: "isolated-pack-0",
			parentId: "service",
			titleSize: {width: 140, height: 24},
		});
		for (const [index, item] of diagram.nodes.slice(3).entries()) {
			if (index % 3 !== 0) {
				item.parentId = index % 3 === 1 ? "service" : "isolated-pack-0";
			}
		}
		diagram.edges.push(edge("inspect", "station-0", "station-0", 70));

		const layout = await resolveAutomatic(diagram);
		validateResolvedLayout(diagram, layout);
		expect(layout.bounds.width).toBeLessThan(7000);
		expect(layout.groups.map(({id, parentId}) => ({id, parentId}))).toEqual([
			{id: "service", parentId: undefined},
			{id: "isolated-pack-0", parentId: "service"},
		]);
	});

	it("packs a view with no relationships", async () => {
		const diagram = stationDiagram();
		diagram.edges = [];

		const layout = await resolveAutomatic(diagram);
		validateResolvedLayout(diagram, layout);
		expect(Math.max(layout.bounds.width, layout.bounds.height)).toBeLessThan(4000);
	});

	it.each([
		{direction: "DOWN", count: 4, minimumScale: 900 / 2389},
		{direction: "RIGHT", count: 4, minimumScale: 1600 / 3483},
		{direction: "DOWN", count: 12, minimumScale: 900 / 2389},
		{direction: "RIGHT", count: 12, minimumScale: 900 / 2163},
	] as const)(
		"keeps the better fit with $count unconnected nodes in $direction",
		async ({direction, count, minimumScale}) => {
			const diagram = dispatchDiagram(count);
			const layout = await resolveAutomatic(diagram, {direction});

			validateResolvedLayout(diagram, layout);
			// The ungrouped layout defines the minimum fit in this frame.
			expect(widescreenFit(layout)).toBeGreaterThanOrEqual(minimumScale);
		},
	);

	it.each([
		{direction: "DOWN", axis: "y", routeBudget: 2000},
		{direction: "RIGHT", axis: "x", routeBudget: 2300},
		{direction: "UP", axis: "y", routeBudget: 2000},
		{direction: "LEFT", axis: "x", routeBudget: 2300},
	] as const)(
		"shortens reciprocal boundary routes in $direction even when the return is listed first",
		async ({direction, axis, routeBudget}) => {
			const order = edge("order", "terminal", "controller", 70);
			const confirm = edge("confirm", "controller", "terminal", 70);
			const diagram = warehouseDiagram([
				edge("start", "operator", "terminal", 70),
				edge("lookup", "terminal", "inventory", 70),
				order,
				confirm,
				edge("dispatch", "controller", "robot", 70),
				edge("deliver", "robot", "warehouse", 70),
			]);
			const returnFirst = [confirm, ...diagram.edges.filter(edge => edge !== confirm)];
			for (const edges of [diagram.edges, returnFirst]) {
				const input = {...diagram, edges};
				const layout = await resolveAutomatic(input, {direction});
				expect(() => validateResolvedLayout(input, layout)).not.toThrow();
				const request = layout.edges.find(edge => edge.id === order.id)!;
				const response = layout.edges.find(edge => edge.id === confirm.id)!;
				const requestEnd = request.sections.slice(-1)[0].slice(-1)[0];
				const responseStart = response.sections[0][0];
				// The arrows meet different points on the controller's same face.
				expect(responseStart[axis]).toBeCloseTo(requestEnd[axis]);
				expect(responseStart).not.toEqual(requestEnd);

				// Include all relationships so another arrow cannot inherit the detour.
				expect(routeLength(layout)).toBeLessThan(routeBudget);
			}
		},
	);

	it("keeps the first layout when rerouting the pair lengthens the diagram", async () => {
		const diagram = warehouseDiagram([
			edge("order", "terminal", "controller", 70),
			edge("confirm", "controller", "terminal", 70),
			edge("acknowledge", "terminal", "operator", 112),
			edge("manual", "operator", "robot", 93),
			edge("lookup", "controller", "inventory", 46),
			edge("status", "inventory", "terminal", 99),
		]);
		const layout = await resolveAutomatic(diagram, {direction: "UP"});
		expect(() => validateResolvedLayout(diagram, layout)).not.toThrow();
		// With the inventory cycle present, the original layout totals 3,840px
		// and orienting the reciprocal pair raises that to 4,092px.
		expect(routeLength(layout)).toBeLessThan(4000);
	});
});

/** widescreenFit measures how large a drawing appears in a 1600 × 900 frame. */
function widescreenFit({bounds}: ResolvedLayout): number {
	return Math.min(1600 / bounds.width, 900 / bounds.height);
}

/** stationDiagram represents a connected service alongside an unconnected inventory. */
function stationDiagram(): MeasuredDiagram {
	return {
		id: "station-inventory",
		nodes: [
			node("console", undefined, 140, 70),
			node("gateway", "service", 140, 70),
			node("store", "service", 140, 70),
			...stations(97),
		],
		groups: [{id: "service", titleSize: {width: 80, height: 24}}],
		edges: [
			edge("request", "console", "gateway", 70),
			edge("persist", "gateway", "store", 70),
		],
	};
}

/** dispatchDiagram combines a branch and cross-boundary routes with idle stations. */
function dispatchDiagram(stationCount: number): MeasuredDiagram {
	return {
		id: "dispatch-diagram",
		nodes: [
			node("operator", undefined, 140, 70),
			node("terminal", undefined, 140, 70),
			node("classifier", "dispatch", 140, 70),
			node("planner", "dispatch", 140, 70),
			node("inventory", "dispatch", 140, 70),
			node("relay", "dispatch", 140, 70),
			node("worker", "dispatch", 140, 70),
			node("receiver", undefined, 140, 70),
			node("audit", undefined, 140, 70),
			node("observer", undefined, 140, 70),
			...stations(stationCount),
		],
		groups: [{id: "dispatch", titleSize: {width: 80, height: 24}}],
		edges: [
			["operator", "terminal"],
			["terminal", "classifier"],
			["classifier", "planner"],
			["classifier", "inventory"],
			["planner", "relay"],
			["relay", "worker"],
			["inventory", "worker"],
			["worker", "receiver"],
			["receiver", "audit"],
			["audit", "observer"],
		].map(([source, target], index) => edge(`action-${index}`, source, target, 70)),
	};
}

/** stations returns unconnected siblings with different measured sizes. */
function stations(count: number) {
	return Array.from({length: count}, (_, index) => node(
		`station-${index}`,
		undefined,
		125 + index % 5 * 31,
		60 + index % 3 * 24,
	));
}

/** warehouseDiagram gives crossing relationships sibling nodes to route around. */
function warehouseDiagram(edges: MeasuredDiagram["edges"]): MeasuredDiagram {
	return {
		id: "warehouse-control",
		nodes: [
			node("operator", undefined, 140, 70),
			node("terminal", undefined, 140, 70),
			node("warehouse", undefined, 140, 70),
			node("controller", "automation", 140, 70),
			node("inventory", "automation", 140, 70),
			node("robot", "automation", 140, 70),
		],
		groups: [{id: "automation", titleSize: {width: 80, height: 24}}],
		edges,
	};
}

/** routeLength measures all segments, including those on unrelated relationships. */
function routeLength(layout: ResolvedLayout): number {
	let length = 0;
	for (const {sections} of layout.edges) {
		for (const points of sections) {
			for (let index = 1; index < points.length; index++) {
				const start = points[index - 1];
				const end = points[index];
				length += Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
			}
		}
	}
	return length;
}

/** gapBelowTitle measures the space between a title and its first child. */
function gapBelowTitle({nodes, groups}: ResolvedLayout, id: string): number {
	const title = groups.find(group => group.id === id)!.titleBounds;
	const childTop = Math.min(...[...nodes, ...groups]
		.filter(child => child.parentId === id)
		.map(child => child.bounds.y));
	return childTop - title.y - title.height;
}

/** compoundDiagram covers groups, cross-group edges, labels, and exact node sizes. */
function compoundDiagram(): MeasuredDiagram {
	return {
		id: "compound",
		nodes: [
			node("source", "edge", 180, 100),
			node("reader", "edge", 220, 120),
			node("trigger", "cloud", 190, 110),
			node("action", "cloud", 200, 100),
		],
		groups: [
			{id: "edge", titleSize: {width: 100, height: 24}},
			{id: "cloud", titleSize: {width: 110, height: 24}},
		],
		edges: [
			edge("readings", "source", "reader", 80),
			edge("events", "reader", "trigger", 70),
			edge("actions", "trigger", "action", 75),
		],
	};
}

/** node creates one measured fixture node with content smaller than its box. */
function node(
	id: string,
	parentId: string | undefined,
	width: number,
	height: number,
) {
	return {
		id,
		parentId,
		size: {width, height},
		contentSize: {width: width - 20, height: height - 20},
		centerOffset: {x: width / 2, y: height / 2},
		shape: "box",
	};
}

/** edge creates one measured fixture edge with a fixed-height label. */
function edge(
	id: string,
	sourceId: string,
	targetId: string,
	labelWidth: number,
) {
	return {
		id,
		sourceId,
		targetId,
		labelSize: {width: labelWidth, height: 24},
	};
}
