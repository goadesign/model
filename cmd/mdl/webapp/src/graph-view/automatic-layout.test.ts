import {describe, expect, it} from "vitest";

import {resolveAutomatic} from "./automatic-layout";
import {MeasuredDiagram, ResolvedLayout, validateResolvedLayout} from "./geometry";

describe("resolveAutomatic", () => {
	it("uses exact sizes and returns the same compound layout each time", async () => {
		const diagram = compoundDiagram();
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
	});

	it("fails when a node names a missing parent group", async () => {
		const diagram = compoundDiagram();
		diagram.nodes[0].parentId = "missing";
		await expect(resolveAutomatic(diagram)).rejects.toThrow(
			"node source has missing parent group missing",
		);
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
