import {describe, expect, it} from "vitest";

import {resolveAutomatic} from "../graph-view/automatic-layout";
import {MeasuredDiagram} from "../graph-view/geometry";
import {
	Box,
	Identities,
	loadSavedLayout,
	lookupTokens,
	ownBends,
	parallelBends,
	placeNewNodes,
	tokenLayout,
	tokenOf,
	UnplacedNode,
} from "./identity";

describe("names of an element", () => {
	it("saves under the key when there is one and under the ID otherwise", () => {
		expect(tokenOf({id: "1a2b", key: "orders"})).toBe("orders");
		expect(tokenOf({id: "1a2b"})).toBe("1a2b");
	});

	it("looks up the key, then the ID, then earlier IDs", () => {
		expect(lookupTokens({id: "new", key: "orders", legacyIds: ["old", "older"]}))
			.toEqual(["orders", "new", "old", "older"]);
		expect(lookupTokens({id: "new", legacyIds: ["new", "old"]})).toEqual(["new", "old"]);
	});
});

describe("loading a saved layout", () => {
	const identities: Identities = {
		nodes: [
			{id: "gw2", key: "gateway", legacyIds: ["gw1"]},
			{id: "or2", legacyIds: ["or1"]},
			{id: "db"},
			{id: "new"},
		],
		edges: [
			{id: "r2", key: "place", legacyIds: ["r1"]},
			{id: "q"},
		],
	};

	it("keeps the position of a renamed element saved before it had a key", () => {
		// The layout was saved when the gateway had ID gw1 and no key.
		const loaded = loadSavedLayout({gw1: {x: 10, y: 20}}, {nodes: [identities.nodes[0]], edges: []});
		expect(loaded.layout).toEqual({gw2: {x: 10, y: 20}});
		expect(loaded.missing).toEqual([]);
	});

	it("keeps the position of a renamed keyed element", () => {
		// The layout was saved under the key; the ID has changed since.
		const loaded = loadSavedLayout({gateway: {x: 10, y: 20}}, {nodes: [identities.nodes[0]], edges: []});
		expect(loaded.layout).toEqual({gw2: {x: 10, y: 20}});
	});

	it("prefers the key over an entry saved under an earlier ID", () => {
		const loaded = loadSavedLayout(
			{gateway: {x: 1, y: 1}, gw1: {x: 9, y: 9}},
			{nodes: [identities.nodes[0]], edges: []},
		);
		expect(loaded.layout).toEqual({gw2: {x: 1, y: 1}});
		expect(loaded.unmatched).toEqual({gw1: {x: 9, y: 9}});
	});

	it("renames edge entries, lists nodes without a position and returns stale entries", () => {
		const saved = {
			gateway: {x: 10, y: 20},
			or1: {x: 30, y: 40},
			db: {x: 50, y: 60},
			"e-r1": [{x: 1, y: 2}],
			"e-r1-deleted": true,
			"e-q-deleted": true,
			gone: {x: 0, y: 0},
			"e-gone": [] as unknown[],
		};
		const loaded = loadSavedLayout(saved, identities);
		expect(loaded.layout).toEqual({
			gw2: {x: 10, y: 20},
			or2: {x: 30, y: 40},
			db: {x: 50, y: 60},
			"e-r2": [{x: 1, y: 2}],
			"e-r2-deleted": true,
			"e-q-deleted": true,
		});
		expect(loaded.missing).toEqual(["new"]);
		expect(loaded.unmatched).toEqual({gone: {x: 0, y: 0}, "e-gone": []});
		expect(saved).toHaveProperty("gateway"); // the saved layout is not changed
	});

	it("gives an entry to the element that has its ID today before one that used to", () => {
		// "old" was renamed and "taker" now has the ID "old" used to have.
		const loaded = loadSavedLayout({x1: {x: 1, y: 1}}, {
			nodes: [{id: "x2", legacyIds: ["x1"]}, {id: "x1"}],
			edges: [],
		});
		expect(loaded.layout).toEqual({x1: {x: 1, y: 1}});
		expect(loaded.missing).toEqual(["x2"]);
	});

	it("tells entries with the same name apart by what they hold", () => {
		// An earlier design had an edge "buy" whose bend points were
		// removed; this one has an edge keyed "buy-deleted" and a node keyed
		// "e-mail" beside an edge keyed "mail".
		const loaded = loadSavedLayout({
			"e-buy-deleted": true,
			"e-mail": {x: 1, y: 2},
			broken: null,
			"e-wrong": {x: 3, y: 4},
		}, {
			nodes: [{id: "n1", key: "e-mail"}, {id: "n2", key: "broken"}],
			edges: [{id: "r1", key: "buy-deleted"}, {id: "r2", key: "mail"}, {id: "r3", key: "wrong"}],
		});
		expect(loaded.layout).toEqual({n1: {x: 1, y: 2}});
		expect(loaded.missing).toEqual(["n2"]);
		expect(loaded.unmatched).toEqual({"e-buy-deleted": true, broken: null, "e-wrong": {x: 3, y: 4}});
	});

	it("reports every node as missing when nothing was saved", () => {
		const loaded = loadSavedLayout(undefined, identities);
		expect(loaded.layout).toEqual({});
		expect(loaded.missing).toEqual(["gw2", "or2", "db", "new"]);
	});
});

describe("saving a layout", () => {
	it("names entries by key and leaves entries without a key alone", () => {
		const identities: Identities = {
			nodes: [{id: "gw2", key: "gateway"}, {id: "db"}],
			edges: [{id: "r2", key: "place"}, {id: "q"}, {id: "x-deleted", key: "archive"}],
		};
		expect(tokenLayout({
			gw2: {x: 1, y: 2},
			db: {x: 3, y: 4},
			"e-r2": [{x: 5, y: 6}],
			"e-r2-deleted": true,
			"e-q": [],
			"e-x-deleted": [{x: 7, y: 8}],
			"e-x-deleted-deleted": true,
		}, identities)).toEqual({
			gateway: {x: 1, y: 2},
			db: {x: 3, y: 4},
			"e-place": [{x: 5, y: 6}],
			"e-place-deleted": true,
			"e-q": [],
			"e-archive": [{x: 7, y: 8}],
			"e-archive-deleted": true,
		});
	});

	it.each(["gateway", "__proto__", "constructor"])("reopens a saved layout after renaming the node with key %s", key => {
		const before: Identities = {nodes: [{id: "gw1", key}, {id: "or1"}], edges: [{id: "r1", key: "place"}]};
		const saved = tokenLayout({gw1: {x: 1, y: 2}, or1: {x: 3, y: 4}, "e-r1": [{x: 5, y: 6}]}, before);
		const reopened = JSON.parse(JSON.stringify(saved));
		// Both elements are renamed: every ID changes, the keys do not.
		const after: Identities = {
			nodes: [{id: "gw2", key}, {id: "or2", legacyIds: ["or1"]}],
			edges: [{id: "r2", key: "place"}],
		};
		expect(loadSavedLayout(reopened, after)).toEqual({
			layout: {gw2: {x: 1, y: 2}, or2: {x: 3, y: 4}, "e-r2": [{x: 5, y: 6}]},
			missing: [],
			unmatched: {},
		});
	});
});

describe("placing nodes that have no saved position", () => {
	const placed: Box[] = [
		{id: "a", x: 0, y: 0, width: 200, height: 100},
		{id: "b", x: 400, y: 0, width: 200, height: 100},
		{id: "c", x: 400, y: 300, width: 200, height: 100},
	];
	const node = (id: string, ...neighbors: string[]): UnplacedNode => ({id, width: 200, height: 100, neighbors});

	it("puts new nodes below the placed ones, level with a neighbor when it is free", () => {
		const positions = placeNewNodes(placed, [node("x", "b"), node("y", "b"), node("z")], "DOWN", 50);
		// Placed nodes span y -50..350; the new line starts 50 below.
		expect(positions.get("x")).toEqual({x: 400, y: 450});
		// The spot under b is taken: y moves past x.
		expect(positions.get("y")).toEqual({x: 650, y: 450});
		// No neighbor: starts at the left edge of the placed nodes.
		expect(positions.get("z")).toEqual({x: 0, y: 450});
	});

	it.each([
		["UP", {x: 400, y: -150}],
		["RIGHT", {x: 650, y: 0}],
		["LEFT", {x: -250, y: 0}],
	] as const)("puts new nodes on the %s side", (direction, want) => {
		expect(placeNewNodes(placed, [node("x", "b")], direction, 50).get("x")).toEqual(want);
	});

	it("never overlaps a placed node or another new node", () => {
		const added = [node("p", "a"), node("q", "a"), node("r", "c"), node("s"), node("t", "missing")];
		for (const direction of ["UP", "DOWN", "LEFT", "RIGHT"] as const) {
			const positions = placeNewNodes(placed, added, direction, 50);
			const boxes = [...placed, ...added.map(n => ({...n, ...positions.get(n.id)!}))];
			for (const [i, first] of boxes.entries()) {
				for (const second of boxes.slice(i + 1)) {
					const apart =
						Math.abs(first.x - second.x) >= (first.width + second.width) / 2 ||
						Math.abs(first.y - second.y) >= (first.height + second.height) / 2;
					expect(apart, `${first.id} overlaps ${second.id} (${direction})`).toBe(true);
				}
			}
		}
	});

	it("returns nothing when no node is placed, so the caller lays out everything", () => {
		expect(placeNewNodes([], [node("x")], "DOWN", 50).size).toBe(0);
	});

});

describe("reloading a layout drawn with another font", () => {
	it("keeps boxes apart when the font makes them larger", async () => {
		// A saved position is the center of a node; its size is measured
		// again each time the diagram is drawn. With a font whose text is
		// wider and taller every box grows around its saved center. The
		// automatic layout, at its tightest spacing, must leave room for
		// boxes 15% larger in both directions.
		const sizes: Record<string, [number, number]> = {
			customer: [280, 240], gateway: [280, 180], orders: [280, 200],
			billing: [280, 180], ledger: [320, 180], mailer: [280, 220],
		};
		const diagram: MeasuredDiagram = {
			id: "shop",
			nodes: Object.entries(sizes).map(([id, [width, height]]) => ({
				id,
				size: {width, height},
				contentSize: {width, height},
				centerOffset: {x: width / 2, y: height / 2},
				shape: "Box",
			})),
			groups: [],
			edges: [
				["customer", "gateway"], ["gateway", "orders"], ["gateway", "billing"],
				["orders", "ledger"], ["billing", "ledger"], ["orders", "mailer"],
			].map(([sourceId, targetId]) => ({id: `${sourceId}-${targetId}`, sourceId, targetId})),
		};
		const layout = await resolveAutomatic(diagram, {direction: "DOWN", nodeSpacing: 56, layerSpacing: 56});

		const grown = layout.nodes.map(node => ({
			id: node.id,
			x: node.bounds.x + node.bounds.width / 2,
			y: node.bounds.y + node.bounds.height / 2,
			width: node.bounds.width * 1.15,
			height: node.bounds.height * 1.15,
		}));
		for (const [i, first] of grown.entries()) {
			for (const second of grown.slice(i + 1)) {
				const apart =
					Math.abs(first.x - second.x) >= (first.width + second.width) / 2 ||
					Math.abs(first.y - second.y) >= (first.height + second.height) / 2;
				expect(apart, `${first.id} overlaps ${second.id}`).toBe(true);
			}
		}
	});
});

describe("relationships between the same two nodes", () => {
	const centers = new Map([["a", {x: 0, y: 0}], ["b", {x: 0, y: 400}], ["c", {x: 300, y: 0}]]);

	it("are bent apart, side by side around the middle", () => {
		const bends = parallelBends([
			{id: "one", from: "a", to: "b"},
			{id: "two", from: "a", to: "b"},
			{id: "back", from: "b", to: "a"},
			{id: "alone", from: "a", to: "c"},
		], centers, 100);
		expect(bends.get("one")).toEqual({x: 100, y: 200});
		expect(bends.get("two")).toEqual({x: 0, y: 200});
		expect(bends.get("back")).toEqual({x: -100, y: 200});
		expect(bends.has("alone")).toBe(false);
	});

	it("ignores relationships whose nodes are not drawn and loops", () => {
		const bends = parallelBends([
			{id: "one", from: "a", to: "missing"},
			{id: "two", from: "a", to: "missing"},
			{id: "loop1", from: "a", to: "a"},
			{id: "loop2", from: "a", to: "a"},
		], centers, 100);
		expect(bends.size).toBe(0);
	});
});

describe("bend points the viewer adds between parallel relationships", () => {
	it("are its own until the user moves them or a longer route replaces them", () => {
		const layout = {
			n1: {x: 0, y: 0},
			"e-kept": [{x: 10, y: 20, auto: true}],
			"e-moved": [{x: 10, y: 20, auto: false}],
			"e-routed": [{x: 10, y: 20, auto: true}, {x: 30, y: 40, auto: true}],
			"e-other": [{x: 10, y: 20, auto: true}], // never bent by the viewer
		};
		expect(ownBends(layout, new Set(["kept", "moved", "routed", "gone"]))).toEqual(["kept"]);
	});
});
