// @vitest-environment jsdom
//
// These tests mount the viewer in a simulated page and check what a page that
// embeds it relies on: the viewer never navigates, never takes keys meant for
// the rest of the page, draws again when the page changes the view or the
// layout, and reports what the user does. The simulated page computes no
// geometry, so text and boxes get fixed sizes and the automatic layout is
// replaced; the geometry itself is checked by the browser tests of the mdl
// tool.

import React, {act, createRef} from "react";
import {createRoot, Root} from "react-dom/client";
import {afterEach, beforeEach, describe, expect, it, type Mock, vi} from "vitest";

import {defs} from "../graph-view/defs";
import {createEdgePath} from "../graph-view/edge-utils";
import {buildGraph} from "../graph-view/graph";
import * as graphLayout from "../graph-view/layout";
import {drawnBox, shapes} from "../graph-view/shapes";
import {parseView} from "../parseModel";
import {ModelViewer} from "./ModelViewer";
import {DrawnItem, ModelViewerHandle, ModelViewerProps} from "./types";

type DrawnItemsReport = NonNullable<ModelViewerProps["onDrawnItems"]>;

vi.mock("../graph-view/svg-text", () => ({
	measureSVGText: (text: string) => ({width: text.length * 8, height: 16}),
	svgTextWrap: (text: string) => ({lines: [text], maxW: text.length * 8}),
	loadDiagramFonts: async () => {},
}));
// The viewer imports the styles of a drawn diagram as text.
vi.mock("../graph-view/graph.css?inline", () => ({default: ""}));
// The automatic layout measures what the browser drew, which the simulated
// page cannot do: here it puts the nodes in a row, 400 apart, and the
// bounds a saved layout is exported with are fixed.
vi.mock("../graph-view/layout", () => ({
	autoLayout: async (graph: {nodes(): {id: string}[]}) => ({
		validated: {bounds: {x: 0, y: 0, width: 1000, height: 1000}},
		nodes: graph.nodes().map((placed, index) => ({id: placed.id, x: index * 400, y: 0})),
		groups: [] as unknown[],
		edges: [] as unknown[],
	}),
	validateCurrentLayout: () => ({bounds: {x: 0, y: 0, width: 1000, height: 1000}}),
}));

let container: HTMLDivElement;
let root: Root;
const location = window.location.href;

beforeEach(() => {
	(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
	// The simulated page computes no geometry: every box is 100 by 20.
	(SVGElement.prototype as unknown as {getBBox: () => DOMRect}).getBBox =
		() => ({x: 0, y: 0, width: 100, height: 20}) as DOMRect;
	Object.defineProperty(document, "fonts", {configurable: true, value: {ready: Promise.resolve()}});
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	document.getElementById("mdl-viewer-styles")?.remove();
});

describe("selection", () => {
	it("selects a linked element without following its link", async () => {
		const onSelect = vi.fn();
		await mount({viewKey: "context", layoutJson: layout("context", {shop: [0, 0], customer: [0, 400]}), onSelect});
		// The shop has a container view and the customer a URL: the editor
		// would draw both as links.
		expect(container.querySelectorAll("a").length).toBe(0);
		click(node("s1"));
		expect(onSelect).toHaveBeenLastCalledWith("shop");
		click(node("cu"));
		expect(onSelect).toHaveBeenLastCalledWith("customer");
		expect(window.location.href).toBe(location);
	});

	it("selects the element a badge is drawn on, and nothing on the background", async () => {
		const onSelect = vi.fn();
		await mount({
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			badges: {orders: {label: "Checked", tone: "success"}},
			onSelect,
		});
		click(container.querySelector(".mdl-overlays g.mdl-badge"));
		expect(onSelect).toHaveBeenLastCalledWith("orders");
		click(container.querySelector(".mdl-viewer svg"));
		expect(onSelect).toHaveBeenLastCalledWith(null);
	});

	it("moves with the arrow keys and clears with Escape when the keyboard is on the viewer", async () => {
		const onSelect = vi.fn();
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}), onSelect});
		const viewer = container.querySelector<HTMLElement>(".mdl-viewer");
		expect(key(viewer, "ArrowRight").defaultPrevented).toBe(true);
		expect(onSelect).toHaveBeenLastCalledWith("gateway");
		key(viewer, "ArrowRight");
		expect(onSelect).toHaveBeenLastCalledWith("orders");
		key(viewer, "ArrowLeft");
		expect(onSelect).toHaveBeenLastCalledWith("gateway");
		key(viewer, "ArrowLeft");
		expect(onSelect).toHaveBeenLastCalledWith("r3"); // wraps to the last relationship
		expect(key(viewer, "Escape").defaultPrevented).toBe(true);
		expect(onSelect).toHaveBeenLastCalledWith(null);
	});

	it("continues from a selection the page names by ID", async () => {
		const onSelect = vi.fn();
		await mount({
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			selectedKey: "gw2", // the ID of the element keyed "gateway"
			onSelect,
		});
		expect(node("gw2").classList.contains("selected")).toBe(true);
		key(container.querySelector<HTMLElement>(".mdl-viewer"), "ArrowRight");
		expect(onSelect).toHaveBeenLastCalledWith("orders");
	});
});

describe("keys meant for the page", () => {
	it("are left alone outside the viewer", async () => {
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})});
		const input = document.createElement("input");
		document.body.append(input);
		// Every one of these is a shortcut of the editor.
		for (const name of ["t", "?", "Backspace", "Delete", "ArrowLeft", "Escape", "a"]) {
			expect(key(input, name).defaultPrevented, name).toBe(false);
		}
		expect(key(input, "z", {metaKey: true}).defaultPrevented).toBe(false);
		expect(key(input, "s", {ctrlKey: true}).defaultPrevented).toBe(false);
		input.remove();
	});

	it("are left alone on the viewer when it has no use for them", async () => {
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})});
		const viewer = container.querySelector<HTMLElement>(".mdl-viewer");
		for (const name of ["t", "?", "Backspace", "Tab", "Escape"]) {
			expect(key(viewer, name).defaultPrevented, name).toBe(false);
		}
		expect(key(viewer, "s", {ctrlKey: true}).defaultPrevented).toBe(false);
	});
});

describe("repeated uses of a relationship", () => {
	const first = "step:place:1:1";
	const retry = "step:place:3:1";
	const edges = () => [...container.querySelectorAll<SVGGElement>("g.edges > g.edge")];
	const flow = () => {
		const sample = model();
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "flow",
			relationships: [
				{id: "r1", order: "1", description: "Starts work"},
				{id: "r3", order: "2"},
				{id: "r1", order: "3", description: "Tries again"},
			],
		});
		return JSON.stringify(sample);
	};

	it("reports each use and accepts both specific and relationship-wide controls", async () => {
		const onSelect = vi.fn();
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		const options = {modelJson: flow(), viewKey: "flow", onSelect, onDrawnItems};
		await mount({
			...options, selectedKey: retry, highlightedKeys: new Set([first]),
			diffMarks: {[retry]: "added", place: "changed"},
		});
		const [start, result, end] = edges();
		expect(start.classList.contains("mdl-highlighted")).toBe(true);
		expect(start.classList.contains("mdl-diff-changed")).toBe(true);
		expect(start.classList.contains("mdl-selected")).toBe(false);
		expect(end.classList.contains("mdl-highlighted")).toBe(false);
		expect(end.classList.contains("mdl-diff-added")).toBe(true);
		expect(end.classList.contains("mdl-selected")).toBe(true);
		expect(result.classList.contains("mdl-selected")).toBe(false);
		expect(latestDrawnItems(onDrawnItems).filter(item => item.kind === "relationship")).toMatchObject([
			{key: first, tags: "Relationship", diffMark: "changed", highlighted: true},
			{key: "r3", highlighted: false},
			{key: retry, diffMark: "added", highlighted: false},
		]);
		click(start.querySelector("path.edge"));
		click(end.querySelector("path.edge"));
		expect(onSelect.mock.calls).toEqual([[first], [retry]]);

		await mount({
			...options, selectedKey: "place", highlightedKeys: new Set(["r1"]),
			diffMarks: {place: "removed"},
		});
		for (const edge of [start, end]) {
			expect(edge.classList.contains("mdl-highlighted")).toBe(true);
			expect(edge.classList.contains("mdl-diff-removed")).toBe(true);
			expect(edge.classList.contains("mdl-selected")).toBe(true);
		}
		expect(result.classList.contains("mdl-selected")).toBe(false);
		expect(latestDrawnItems(onDrawnItems).filter(item => item.kind === "relationship")).toMatchObject([
			{key: first, diffMark: "removed", highlighted: true},
			{key: "r3", highlighted: false},
			{key: retry, diffMark: "removed", highlighted: true},
		]);
	});

	it("keeps matching bends without reassigning a stale or ambiguous bend", async () => {
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		await mount({
			modelJson: flow(), viewKey: "flow", onSaveLayout,
			layoutJson: JSON.stringify({flow: {
				gateway: {x: 0, y: 0}, orders: {x: 600, y: 0}, db: {x: 600, y: 600},
				["e-" + retry]: [{x: 300, y: 100}],
				"e-step:place:7:1": [{x: 300, y: 210}],
				"e-place": [{x: 300, y: 320}],
				"e-step:absent:7:1": [{x: 300, y: 420}],
			}}),
		}, ref);
		expect(position("or2")).toEqual([600, 0]);
		let svg: string;
		act(() => { svg = ref.current.exportSVG(); });
		const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
		const saved = JSON.parse(doc.querySelector('script[type="application/json"]').textContent).layout;
		const paths = () => [edges()[0], edges()[2]].map(edge => edge.querySelector("path.edge").getAttribute("d"));
		const [start, end] = paths();
		expect(start).not.toEqual(end);
		expect(start.match(/ L/g)).toHaveLength(2);
		expect(saved["e-" + retry]).toEqual([{x: 300, y: 100}]);
		expect(saved).not.toHaveProperty("e-" + first);
		expect(saved).not.toHaveProperty("e-step:place:7:1");
		expect(saved).not.toHaveProperty("e-place");
		await act(async () => { await ref.current.resetLayout(); });
		const stored = onSaveLayout.mock.lastCall[1];
		expect(stored["e-step:absent:7:1"]).toEqual([{x: 300, y: 420}]);
		expect(stored).not.toHaveProperty("e-step:place:7:1");
		expect(stored).not.toHaveProperty("e-place");
		await mount({modelJson: flow() + " ", viewKey: "flow", layoutJson: JSON.stringify({flow: saved})}, ref);
		expect(paths()).toEqual([start, end]);
	});
});

describe("the menu", () => {
	it("opens on the selection from the keyboard and returns the keyboard when closed", async () => {
		const chosen = vi.fn();
		await mount({
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			selectedKey: "orders",
			contextActions: target => [{label: `Rename ${target.key}`, onSelect: () => chosen(target)}],
		});
		const viewer = container.querySelector<HTMLElement>(".mdl-viewer");
		viewer.focus();
		key(viewer, "F10", {shiftKey: true});
		const entry = container.querySelector<HTMLButtonElement>(".mdl-menu button");
		expect(entry.textContent).toBe("Rename orders");
		expect(document.activeElement).toBe(entry);
		key(entry, "Escape");
		expect(container.querySelector(".mdl-menu")).toBeNull();
		expect(document.activeElement).toBe(viewer);

		key(viewer, "Enter");
		act(() => container.querySelector<HTMLButtonElement>(".mdl-menu button").click());
		expect(chosen).toHaveBeenCalledWith({kind: "element", key: "orders"});
		expect(container.querySelector(".mdl-menu")).toBeNull();
	});

	it("does not open without actions and closes on a press elsewhere", async () => {
		const actions = vi.fn(() => [] as {label: string; onSelect: () => void}[]);
		await mount({
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			contextActions: actions,
		});
		const event = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});
		act(() => { node("or2").dispatchEvent(event); });
		expect(actions).toHaveBeenCalledWith({kind: "element", key: "orders"});
		expect(event.defaultPrevented).toBe(false);
		expect(container.querySelector(".mdl-menu")).toBeNull();

		actions.mockReturnValue([{label: "Ask", onSelect: () => {}}]);
		act(() => { node("or2").dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true})); });
		expect(container.querySelector(".mdl-menu")).not.toBeNull();
		act(() => { document.body.dispatchEvent(new Event("pointerdown", {bubbles: true})); });
		expect(container.querySelector(".mdl-menu")).toBeNull();
	});
});

describe("layouts from the page", () => {
	it("draws each view from its own layout when the view changes", async () => {
		const layouts = JSON.stringify({
			containers: {gateway: {x: 10, y: 20}, orders: {x: 30, y: 440}, db: {x: 500, y: 440}},
			context: {shop: {x: 700, y: 800}, customer: {x: 700, y: 1200}},
		});
		await mount({viewKey: "containers", layoutJson: layouts});
		expect(position("gw2")).toEqual([10, 20]);
		const before = drawingNumber();
		await mount({viewKey: "context", layoutJson: layouts});
		expect(position("s1")).toEqual([700, 800]);
		expect(position("cu")).toEqual([700, 1200]);
		expect(container.querySelectorAll(".mdl-viewer svg").length).toBe(1);
		// The new view is drawn once, from its own layout, not first from
		// the layout of the view it replaces.
		expect(drawingNumber()).toBe(before + 1);
	});

	it("draws again when the page changes the layout, and not when it hands back what is drawn", async () => {
		const first = {gateway: [0, 0], orders: [0, 400], db: [500, 400]};
		await mount({layoutJson: layout("containers", first)});
		const drawn = container.querySelector(".mdl-viewer svg");
		// The same positions in a new text: nothing to draw.
		await mount({layoutJson: layout("containers", {...first})});
		expect(container.querySelector(".mdl-viewer svg")).toBe(drawn);
		await mount({layoutJson: layout("containers", {...first, db: [900, 400]})});
		expect(container.querySelector(".mdl-viewer svg")).not.toBe(drawn);
		expect(position("db")).toEqual([900, 400]);
	});

	it("lays the view out again when the page takes the layout away", async () => {
		await mount({layoutJson: layout("containers", {gateway: [5000, 5000], orders: [5000, 5400], db: [5500, 5400]})});
		expect(position("gw2")).toEqual([5000, 5000]);
		await mount({layoutJson: "{}"});
		expect(container.querySelector("[role=alert]")).toBeNull();
		expect([position("gw2"), position("or2"), position("db")]).toEqual([[0, 0], [400, 0], [800, 0]]);
	});

	it("reports a layout that is not valid without failing the page", async () => {
		await mount({layoutJson: "{not json"});
		expect(container.querySelector("[role=alert]").textContent).toContain("The layout is not valid JSON");
		expect(container.querySelector(".mdl-viewer svg")).toBeNull();
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})});
		expect(container.querySelector("[role=alert]")).toBeNull();
		expect(position("gw2")).toEqual([0, 0]);
	});

	it("places a node the model gains at the position the page gives with it", async () => {
		const first = {gateway: [0, 0], orders: [0, 400], db: [500, 400]};
		await mount({layoutJson: layout("containers", first)});
		// The page shows another model and hands its layout at the same
		// time: the drawn nodes have not moved, the new one has a place.
		const grown = model();
		grown.model.softwareSystems[0].containers.push({id: "bi", key: "billing", name: "Billing", tags: "Element,Container"} as never);
		grown.views.containerViews[0].elements.push({id: "bi"});
		await mount({modelJson: JSON.stringify(grown), layoutJson: layout("containers", {...first, billing: [1234, 5678]})});
		expect(position("bi")).toEqual([1234, 5678]);
		expect(position("gw2")).toEqual([0, 0]);
	});

	it("reports a layout of the wrong shape and ignores an entry that is not a position", async () => {
		await mount({layoutJson: JSON.stringify({containers: "bad"})});
		expect(container.querySelector("[role=alert]").textContent)
			.toBe('The layout of view "containers" must be an object holding the position of each node.');
		// One entry is not a position: its node is placed like a new one.
		await mount({layoutJson: JSON.stringify({containers: {gateway: null, orders: {x: 0, y: 400}, db: {x: 500, y: 400}}})});
		expect(container.querySelector("[role=alert]")).toBeNull();
		expect(position("or2")).toEqual([0, 400]);
		expect(position("gw2")[1]).toBeGreaterThan(400);
	});

	it("reports a view the model does not have", async () => {
		await mount({viewKey: "missing"});
		expect(container.querySelector("[role=alert]").textContent).toBe('The model has no view with key "missing".');
	});
});

describe("proposals", () => {
	it("draws a proposed element with the same authored style as its kind", async () => {
		const design = model();
		const styled = {
			...design,
			views: {
				...design.views,
				styles: {
					...design.views.styles,
					elements: [
						{tag: "Element", stroke: "#236158"},
						{tag: "Container", shape: "Circle", background: "#d4f4ec", icon: "https://example.com/icon.png"},
					],
				},
			},
		};
		await mount({
			modelJson: JSON.stringify(styled),
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			icons: false,
			proposed: {elements: [{key: "notifier", name: "Notifier", kind: "Container"}], relationships: []},
		});

		const real = node("or2").querySelector(".nodeBorder");
		const proposal = node("proposed:notifier");
		const border = proposal.querySelector(".nodeBorder");
		expect(real.tagName).toBe("ellipse");
		expect(border.tagName).toBe(real.tagName);
		expect(border.getAttribute("stroke")).toBe("var(--mdl-element-stroke, #236158)");
		expect(border.getAttribute("fill")).toBe("var(--mdl-container-bg, #d4f4ec)");
		expect(proposal.classList.contains("mdl-proposed")).toBe(true);
		expect(proposal.querySelector("image")).toBeNull();
	});

	it("draws a proposed relationship with the model's Relationship style, dashed and as legible as the model", async () => {
		const design = model();
		const styled = {
			...design,
			views: {
				...design.views,
				styles: {...design.views.styles, relationships: [{tag: "Relationship", color: "#5b6b82", dashed: false}]},
			},
		};
		await mount({
			modelJson: JSON.stringify(styled),
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			diffMarks: {db: "removed"},
			proposed: {
				elements: [{key: "notifier", name: "Notifier", kind: "Container"}],
				relationships: [{key: "notify", sourceKey: "orders", destinationKey: "notifier", description: "Sends notices"}],
			},
		});

		const edge = container.querySelector("g.edge.mdl-proposed");
		const line = edge.querySelector("path.edge");
		expect(line.getAttribute("stroke")).toBe("var(--mdl-rel-relationship-color, #5b6b82)");
		expect(edge.querySelector("text").getAttribute("fill")).toBe("var(--mdl-rel-relationship-color, #5b6b82)");
		// The Relationship style draws solid lines; the proposal stays dashed.
		expect(getComputedStyle(line).getPropertyValue("stroke-dasharray")).toBe("10 6");
		// Proposals and removed elements keep their names and labels at full strength.
		for (const drawn of [edge, node("proposed:notifier"), node("db")]) {
			expect(getComputedStyle(drawn).opacity).toBe("1");
		}
	});

	it("keeps a selected proposal dashed and a bare one at its authored width when the host sets a minimum stroke width", async () => {
		Object.defineProperty(SVGElement.prototype, "getScreenCTM", {configurable: true, value: () => ({c: 0, d: 1})});
		/** outline reads a property of the visible outline of a drawn item. */
		const outline = (drawn: Element, property: string) => {
			const paint = drawn.querySelector(".mdl-marked-outline");
			return paint ? getComputedStyle(paint).getPropertyValue(property) : "no outline";
		};
		const dashes = (drawn: Element) => outline(drawn, "stroke-dasharray");
		const edge = (id: string) => [...container.querySelectorAll("g.edge")].find(g => g.id.replace(/^g\d+-/, "") === id);
		const design = model();
		const shown = {
			modelJson: JSON.stringify({
				...design,
				views: {...design.views, styles: {...design.views.styles, relationships: [{tag: "Relationship", thickness: 4}]}},
			}),
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			minimumMarkedStrokeWidth: 1.5,
			proposed: {
				elements: [{key: "notifier", name: "Notifier", kind: "Container"}],
				relationships: [{key: "notify", sourceKey: "orders", destinationKey: "notifier", description: "Sends notices"}],
			},
		};
		try {
			await mount({...shown, selectedKey: "notify"});
			const proposalDashes = dashes(edge("proposed:notify"));
			expect(proposalDashes).toBe("10px 6px");

			await mount({...shown, selectedKey: "notifier"});
			expect(dashes(node("proposed:notifier"))).toBe(proposalDashes);
			// Nothing marks the proposed relationship now: it keeps its own dashed line.
			const line = edge("proposed:notify").querySelector("path.edge");
			expect(dashes(edge("proposed:notify"))).toBe("no outline");
			expect(line.getAttribute("stroke-width")).toBe("4");
			expect(getComputedStyle(line).getPropertyValue("stroke-dasharray")).toBe("10 6");

			await mount({...shown, selectedKey: "r1"});
			expect(dashes(edge("r1"))).toBe("none");
		} finally {
			Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
		}
	});

	it.each([
		{kind: "Container", tags: ["Database"], subtitle: "Container"},
		{kind: "Database", tags: ["Container", "Database"], subtitle: "Database"},
		{kind: undefined, tags: ["Container", "Database"], subtitle: "Database"},
	])("applies an ordered role style with kind $kind and tags $tags", async ({kind, tags, subtitle}) => {
		const design = model();
		design.model.softwareSystems[0].containers.find(element => element.id === "db").tags = "Element,Container,Database";
		const styled = {
			...design,
			views: {
				...design.views,
				styles: {
					...design.views.styles,
					elements: [
						{tag: "Container", shape: "RoundedBox", background: "#438dd5", color: "#ffffff"},
						{tag: "Database", shape: "Cylinder"},
					],
				},
			},
		};
		await mount({
			modelJson: JSON.stringify(styled),
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			proposed: {
				elements: [{key: "audit", name: "Audit Database", kind, tags, technology: "PostgreSQL"}],
				relationships: [],
			},
		});

		const real = node("db").querySelector(".nodeBorder");
		const added = node("proposed:audit").querySelector(".nodeBorder");
		expect(real.tagName).toBe("path");
		expect(added.tagName).toBe(real.tagName);
		expect(added.getAttribute("fill")).toBe("var(--mdl-container-bg, #438dd5)");
		expect(node("proposed:audit").textContent).toContain(`[${subtitle}: PostgreSQL]`);
	});

	it("shows only the latest proposals when they change quickly", async () => {
		const base = {layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})};
		const proposal = (key: string) => ({
			elements: [{key, name: key, kind: "Container", technology: "Go", parentKey: "shop"}],
			relationships: [{key: `to-${key}`, sourceKey: "orders", destinationKey: key, description: "Notifies", technology: "gRPC"}],
		});
		// Three changes in a row, without waiting for any drawing to finish.
		act(() => root.render(<ModelViewer {...props({...base, proposed: proposal("first")})} />));
		act(() => root.render(<ModelViewer {...props({...base, proposed: proposal("second")})} />));
		await mount({...base, proposed: proposal("third")});
		expect(container.querySelectorAll(".mdl-viewer svg").length).toBe(1);
		const drawn = [...container.querySelectorAll("g.node.mdl-proposed")];
		expect(drawn.map(g => g.id.replace(/^g\d+-/, ""))).toEqual(["proposed:third"]);
		expect(drawn[0].textContent).toContain("[Container: Go]");
		expect(container.querySelectorAll("g.edge.mdl-proposed").length).toBe(1);
		// Saved nodes did not move to make room.
		expect(position("gw2")).toEqual([0, 0]);
		expect(position("db")).toEqual([500, 400]);
	});
});

describe("a proposed element whose parent is drawn as a boundary", () => {
	const saved = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]});
	const proposing = (parentKey: string | undefined) => ({
		elements: [{key: "notifier", name: "Notifier", kind: "Container", parentKey}], relationships: [] as never[],
	});
	/** members watches the automatic layouts and returns what the Shop boundary held in each. */
	const members = () => {
		const laidOut: string[][] = [];
		const autoLayout = graphLayout.autoLayout;
		vi.spyOn(graphLayout, "autoLayout").mockImplementation((graph, options) => {
			laidOut.push(graph.groupsMap.get("s1").nodes.map(member => member.id));
			return autoLayout(graph, options);
		});
		return laidOut;
	};
	/** height returns the height of the Shop outline. A proposal added to a saved view goes below it. */
	const height = () => container.querySelector("g.group rect").getAttribute("height");
	const drawn = ["gw2", "or2", "db"];
	/** drag moves a node 60 to the right, which gives the view an arrangement of its own. */
	const drag = (id: string) => act(() => {
		for (const [target, type, clientX] of [
			[node(id), "pointerdown", 0], [document, "pointermove", 60], [document, "pointerup", 60],
		] as const) {
			target.dispatchEvent(new PointerEvent(type, {
				bubbles: true, cancelable: true, clientX, pointerId: 1, pointerType: "mouse", isPrimary: true,
			}));
		}
	});

	afterEach(() => { vi.restoreAllMocks(); });

	it.each([
		{parent: "key", parentKey: "shop", inside: ["proposed:notifier"]},
		{parent: "ID", parentKey: "s1", inside: ["proposed:notifier"]},
		{parent: "key of an element drawn as a node", parentKey: "orders", inside: []},
		{parent: "key that is unknown", parentKey: "billing", inside: []},
		{parent: "key left out", parentKey: undefined, inside: []},
	])("is laid out inside it only when named by its $parent", async ({parentKey, inside}) => {
		const laidOut = members();
		await mount({proposed: proposing(parentKey)});
		expect(laidOut).toEqual([[...drawn, ...inside]]);
	});

	it("is laid out inside it when no saved position matches the view", async () => {
		const laidOut = members();
		await mount({layoutJson: layout("containers", {retired: [0, 0]}), proposed: proposing("shop")});
		expect(laidOut).toEqual([[...drawn, "proposed:notifier"]]);
	});

	it("leaves a saved arrangement and its outline as they are, until the view is laid out again", async () => {
		const laidOut = members();
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: saved}, ref);
		const before = height();
		await mount({layoutJson: saved, proposed: proposing("shop")}, ref);
		expect(height()).toBe(before);
		expect(laidOut).toEqual([]);
		// Resetting twice still counts the proposal once.
		await act(async () => { await ref.current.resetLayout(); });
		await act(async () => { await ref.current.resetLayout(); });
		expect(laidOut).toEqual(Array(2).fill([...drawn, "proposed:notifier"]));
	});

	/** edited returns the test model after change. */
	const edited = (change: (
		shop: ReturnType<typeof model>["model"]["softwareSystems"][0],
		view: {elements: {id: string}[]; relationships: {id: string}[]},
		styles: {tag: string; width?: number}[],
	) => void) => {
		const next = model();
		change(next.model.softwareSystems[0], next.views.containerViews[0], next.views.styles.elements);
		return JSON.stringify(next);
	};
	const grown = edited((shop, _, styles) => {
		shop.containers[2].tags += ",Large";
		styles.push({tag: "Large", width: 1200});
	});
	const renamed = edited(shop => { shop.name = "Store"; });

	it.each<{when: string; props: Partial<ModelViewerProps>; outline?: "changes"}>([
		{when: "the model changes", props: {modelJson: renamed}},
		{when: "an element is added", outline: "changes", props: {modelJson: edited((shop, view) => {
			shop.containers.push({id: "new", key: "new", name: "New", tags: "Element,Container", relationships: []});
			view.elements.push({id: "new"});
		})}},
		{when: "an element is removed", outline: "changes", props: {modelJson: edited((_, view) => { view.elements.shift(); })}},
		{when: "the fields of the proposal change order", props: {proposed: {relationships: [], elements: [
			{parentKey: "shop", kind: "Container", name: "Notifier", key: "notifier"},
		]}}},
	])("stays where it is after a drag when $when", async ({props: next, outline}) => {
		const onSaveLayout = vi.fn();
		await mount({proposed: proposing("shop"), onSaveLayout});
		drag("db");
		const [arranged] = onSaveLayout.mock.lastCall.slice(1);
		expect(Object.keys(arranged).join()).not.toContain("notifier");
		const at = position("proposed:notifier");
		const rect = container.querySelector("g.group rect").outerHTML;
		const first = drawingNumber();
		// The page gives the arrangement back, then the view is drawn again, twice.
		const layoutJson = JSON.stringify({containers: arranged});
		await mount({proposed: proposing("shop"), layoutJson, onSaveLayout});
		expect(drawingNumber()).toBe(first);
		await mount({proposed: proposing("shop"), layoutJson, onSaveLayout, ...next});
		expect(drawingNumber()).toBeGreaterThan(first);
		expect(position("proposed:notifier")).toEqual(at);
		if (outline !== "changes") {
			expect(container.querySelector("g.group rect").outerHTML).toBe(rect);
		}
		await mount({proposed: proposing("shop"), layoutJson, onSaveLayout});
		expect(position("proposed:notifier")).toEqual(at);
		expect(container.querySelector("g.group rect").outerHTML).toBe(rect);
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
	});

	it("stays beside a new element of its boundary over a saved layout", async () => {
		// The new element stretches the outline of the boundary around both.
		await mount({layoutJson: saved, proposed: proposing("shop"), modelJson: edited((shop, view) => {
			shop.containers.push({id: "new", key: "new", name: "New", tags: "Element,Container", relationships: []});
			view.elements.push({id: "new"});
		})});
		expect(position("proposed:notifier")[1]).toBe(position("new")[1]);
	});

	describe("with a call", () => {
		const proposed = {...proposing("shop"), relationships: [
			// The caller is named by its ID, which another element can have in the next model.
			{key: "notify", sourceKey: "gw2", destinationKey: "notifier", description: "Sends"},
			{key: "audit", sourceKey: "gateway", destinationKey: "db", description: "Records"},
		]};
		const calls = (key = "notify") => [...container.querySelectorAll("g.edge")]
			.filter(edge => edge.id.endsWith(key)).map(edge => edge.querySelector("path").getAttribute("d"));
		/** bent matches a route through the bend automatic layout gave the call. */
		const bent = /L600,300 /;
		const removed = edited((_, view) => { view.elements.shift(); });

		beforeEach(async () => {
			const autoLayout = graphLayout.autoLayout;
			vi.spyOn(graphLayout, "autoLayout").mockImplementation(async (graph, options) => ({
				...await autoLayout(graph, options),
				edges: graph.edges.map(edge => ({
					id: edge.id, sections: [[{x: 140, y: 70}, {x: 600, y: 300}, {x: 1060, y: 70}]],
				})) as never[],
			}));
			await mount({proposed});
			drag("db");
			expect(calls()).toEqual([expect.stringMatching(bent)]);
			expect(calls("audit")).toEqual([expect.stringMatching(bent)]);
		});

		it("keeps its route each time the view is drawn again", async () => {
			const [route] = calls();
			// Drawing from the arrangement leaves it as it was, so it can be drawn from again.
			for (const modelJson of [renamed, JSON.stringify(model()), renamed]) {
				await mount({proposed, modelJson});
				expect(container.querySelector(".mdl-error")).toBeNull();
				expect(calls()).toEqual([route]);
			}
		});

		it("is not drawn without its caller, and has its route again when the caller is back in place", async () => {
			const [route] = calls();
			await mount({proposed, modelJson: removed});
			expect(container.querySelector(".mdl-error")).toBeNull();
			expect(calls()).toEqual([]);
			await mount({proposed});
			expect(calls()).toEqual([route]);
		});

		it("loses its route when the user moves something while its caller is away", async () => {
			await mount({proposed, modelJson: removed});
			drag("db");
			await mount({proposed});
			expect(calls()).toEqual([expect.not.stringMatching(bent)]);
		});

		it.each<{when: string; modelJson: string; key?: string}>([
			{when: "another element has the ID of its caller", modelJson: edited(shop => {
				const [gateway, orders] = shop.containers;
				[gateway.id, orders.id] = [orders.id, gateway.id];
				gateway.relationships = [];
				orders.relationships = [];
			})},
			{when: "what it calls is placed again", modelJson: grown},
			{when: "its caller comes back under another key", modelJson: edited(shop => { shop.containers[0].key = "entrance"; })},
			{when: "the model has its own element and call by those keys", modelJson: edited((shop, view) => {
				shop.containers.push({id: "n1", key: "notifier", name: "Notifier", tags: "Element,Container", relationships: []});
				shop.containers[0].relationships.push({
					...shop.containers[0].relationships[0], id: "notify", key: "notify", destinationId: "n1",
				});
				view.elements.push({id: "n1"});
				view.relationships.push({id: "notify"});
			})},
			{when: "the model has its own call by that key between the same elements", key: "audit", modelJson: edited((shop, view) => {
				shop.containers[0].relationships.push({
					...shop.containers[0].relationships[0], id: "audit", key: "audit", destinationId: "db",
				});
				view.relationships.push({id: "audit"});
			})},
		])("does not lend its route when $when", async ({modelJson, key}) => {
			await mount({proposed, modelJson});
			expect(container.querySelector(".mdl-error")).toBeNull();
			expect(calls(key)).toEqual([expect.not.stringMatching(bent)]);
		});

		it("does not lend its route to a call to the element once that is in the model, at a saved place", async () => {
			// The page stores where the element goes before the model has it.
			const layoutJson = layout("containers", {
				gateway: position("gw2"), orders: position("or2"), db: position("db"), notifier: [0, 900],
			});
			const arranged = JSON.parse(layoutJson).containers;
			for (const name of ["place", "query", "r3"]) {
				arranged["e-" + name] = [{x: 600, y: 300, auto: true}];
			}
			const first = drawingNumber();
			await mount({proposed, layoutJson: JSON.stringify({containers: arranged})});
			expect(drawingNumber()).toBe(first);
			await mount({proposed, layoutJson: JSON.stringify({containers: arranged}), modelJson: edited((shop, view) => {
				shop.containers.push({id: "n1", key: "notifier", name: "Notifier", tags: "Element,Container", relationships: []});
				view.elements.push({id: "n1"});
			})});
			expect(position("n1")).toEqual([0, 900]);
			expect(calls()).toEqual([expect.not.stringMatching(bent)]);
		});
	});

	it("keeps the page's latest position for a proposal until its element joins the model", async () => {
		const onSaveLayout = vi.fn();
		const proposed = proposing("shop");
		const given = (y: number) => JSON.stringify({containers: {
			...JSON.parse(saved).containers, notifier: {x: 0, y}, "e-notify": [{x: 50, y}],
		}});
		await mount({layoutJson: given(800), proposed, onSaveLayout});
		const first = drawingNumber();
		await mount({layoutJson: given(900), proposed, onSaveLayout});
		expect(drawingNumber()).toBe(first);
		drag("proposed:notifier");
		expect(onSaveLayout).not.toHaveBeenCalled();
		drag("db");
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
		const stored = onSaveLayout.mock.lastCall[1];
		expect(stored["e-notify"]).toEqual([{x: 50, y: 900}]);
		expect(stored).not.toHaveProperty("proposed:notifier");
		await mount({layoutJson: JSON.stringify({containers: stored}), modelJson: edited((shop, view) => {
			shop.containers.push({id: "n1", key: "notifier", name: "Notifier", tags: "Element,Container", relationships: []});
			view.elements.push({id: "n1"});
		})});
		expect(position("n1")).toEqual([0, 900]);
	});

	it("does not lend its place to an element of the model with its key", async () => {
		await mount({proposed: proposing(undefined)});
		drag("db");
		const at = position("proposed:notifier");
		await mount({proposed: proposing(undefined), modelJson: edited((shop, view) => {
			shop.containers.push({id: "n1", key: "notifier", name: "Notifier", tags: "Element,Container", relationships: []});
			view.elements.push({id: "n1"});
		})});
		expect(position("n1")).not.toEqual(at);
	});

	it("stays where the user drags it, and the page is not told", async () => {
		const onSaveLayout = vi.fn();
		await mount({proposed: proposing("shop"), onSaveLayout});
		drag("proposed:notifier");
		const at = position("proposed:notifier");
		expect(at).not.toEqual([1200, 0]);
		await mount({proposed: proposing("shop"), onSaveLayout, modelJson: renamed});
		expect(position("proposed:notifier")).toEqual(at);
		expect(onSaveLayout).not.toHaveBeenCalled();
	});

	it("stays inside after a reset when the view is drawn again", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: saved, proposed: proposing("shop")}, ref);
		await act(async () => { await ref.current.resetLayout(); });
		const rect = container.querySelector("g.group rect").outerHTML;
		await mount({layoutJson: saved, proposed: proposing("shop"), modelJson: renamed}, ref);
		expect(position("proposed:notifier")).toEqual([1200, 0]);
		expect(container.querySelector("g.group rect").outerHTML).toBe(rect);
	});

	it.each<{when: string; props: Partial<ModelViewerProps>; parentKey?: string}>([
		{when: "the page gives another layout", props: {layoutJson: saved}},
		{when: "the proposal changes", props: {proposed: {...proposing("shop"), elements: [
			{key: "notifier", name: "Mailer", kind: "Container", parentKey: "shop"},
		]}}},
		{when: "a box it was clear of grows over it", props: {modelJson: grown}},
		{when: "its parent is no longer drawn", props: {modelJson: edited(shop => { shop.key = "store"; })}},
		{when: "another boundary has the ID of its parent", parentKey: "s1", props: {modelJson: edited(shop => { shop.key = "store"; })}},
	])("is placed again after a drag when $when", async ({props: next, parentKey = "shop"}) => {
		await mount({proposed: proposing(parentKey)});
		drag("db");
		const at = position("proposed:notifier");
		await mount({proposed: proposing(parentKey), ...next});
		expect(position("proposed:notifier")[1]).toBeGreaterThan(at[1]);
	});

	it("keeps the outline when laying the view out again fails", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: saved, proposed: proposing("shop")}, ref);
		const before = height();
		vi.spyOn(graphLayout, "autoLayout").mockRejectedValue(new Error("no room"));
		await act(async () => { await expect(ref.current.resetLayout()).rejects.toThrow("no room"); });
		// Moving a node draws the outline again from its members.
		drag("db");
		expect(position("db")[0]).not.toBe(500);
		expect(height()).toBe(before);
	});
});

describe("a proposal for a software system of a container view", () => {
	/** warehouse returns the test model with a second system, which the gateway calls, in the container view. */
	const warehouse = (change: (view: {elements: {id: string}[]; relationships: {id: string}[]}) => void = () => {}) => {
		const next = model();
		const [shop] = next.model.softwareSystems;
		const [gateway] = shop.containers;
		gateway.relationships.push({...gateway.relationships[0], id: "r4", key: "reserve", destinationId: "wh1", description: "Reserves"});
		next.model.softwareSystems.push({
			id: "wh1", key: "warehouse", name: "Warehouse", tags: "Element,Software System",
			containers: [{id: "st1", key: "stock", name: "Stock", tags: "Element,Container", relationships: []}],
		});
		const [view] = next.views.containerViews;
		view.elements.push({id: "wh1"});
		view.relationships.push({id: "r4"});
		change(view);
		return JSON.stringify(next);
	};
	const saved = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400], warehouse: [1000, 0]});
	const base = {modelJson: warehouse(), layoutJson: saved};
	const call = (key: string, sourceKey: string, destinationKey: string) => ({key, sourceKey, destinationKey, description: "Calls"});
	const picker = {elements: [{key: "picker", name: "Picker", kind: "Container", parentKey: "warehouse"}], relationships: [] as never[]};
	/** outlines returns the drawn boundaries by name, each with its outline. */
	const outlines = () => Object.fromEntries([...container.querySelectorAll("g.group")].map(group => {
		const [x, y, width, height] = ["x", "y", "width", "height"].map(name => Number(group.querySelector("rect").getAttribute(name)));
		return [group.querySelector("text").textContent, {left: x, right: x + width, top: y, bottom: y + height}];
	}));
	/** route returns the first and last points of a drawn relationship. */
	const route = (id: string) => {
		const line = [...container.querySelectorAll("g.edge")].find(edge => edge.id.endsWith(id)).querySelector("path").getAttribute("d");
		const points = [...line.matchAll(/([-\d.]+),([-\d.]+)/g)].map(([, x, y]) => ({x: Number(x), y: Number(y)}));
		return {from: points[0], to: points[points.length - 1]};
	};
	/** right drags a node 60 to the right. */
	const right = (id: string) => act(() => {
		for (const [target, type, clientX] of [
			[node(id), "pointerdown", 0], [document, "pointermove", 60], [document, "pointerup", 60],
		] as const) {
			target.dispatchEvent(new PointerEvent(type, {
				bubbles: true, cancelable: true, clientX, pointerId: 1, pointerType: "mouse", isPrimary: true,
			}));
		}
	});

	afterEach(() => {
		vi.restoreAllMocks();
		Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
	});

	it("ends a proposed call on the outline of a system named by its key or ID", async () => {
		const modelJson = warehouse(view => { view.elements.pop(); view.elements.push({id: "st1"}); });
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		const relationships = [call("by-key", "orders", "warehouse"), call("by-id", "wh1", "gateway"),
			call("place", "gateway", "orders"), call("lost", "orders", "billing")];
		await mount({
			modelJson, onDrawnItems, layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400], stock: [1500, 0]}),
			proposed: {
				// The system is in the view already, as an outline.
				elements: [{key: "warehouse", name: "Warehouse", kind: "Software System"}],
				relationships,
			},
		});
		expect(container.querySelector(".mdl-error")).toBeNull();
		expect([...container.querySelectorAll(".mdl-proposed")].map(item => item.id.replace(/^g\d+-/, "")))
			.toEqual(["proposed:by-key", "proposed:by-id"]);
		const {left} = outlines().Warehouse;
		expect(route("by-key").to.x).toBeCloseTo(left);
		expect(route("by-id").from.x).toBeCloseTo(left);
		const items = latestDrawnItems(onDrawnItems);
		expect(items.find(item => item.key === "warehouse")).toMatchObject({kind: "boundary", tags: "Element,Software System"});
		const calls = new Map(items.filter(item => item.kind === "relationship").map(item => [item.key, item.proposed]));
		expect(calls.get("place")).toBe(false);
		expect(calls.get("by-key")).toBe(true);
		expect(calls.get("by-id")).toBe(true);
		expect(relationships.filter(rel => !calls.has(rel.key)).map(rel => rel.key)).toEqual(["lost"]);
	});

	it("draws the system around the first container proposed in it, where the system was", async () => {
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		await mount({...base, onDrawnItems});
		expect(outlines()).not.toHaveProperty("Warehouse");
		expect(latestDrawnItems(onDrawnItems).find(item => item.key === "warehouse")).toMatchObject({kind: "node"});
		await mount({...base, onDrawnItems, proposed: {...picker, relationships: [call("pick", "warehouse", "db")]}});
		expect(container.querySelector(".mdl-error")).toBeNull();
		const items = latestDrawnItems(onDrawnItems);
		expect(items.filter(item => item.key === "warehouse")).toMatchObject([
			{kind: "boundary", tags: "Element,Software System", proposed: false},
		]);
		expect(items.find(item => item.key === "picker")).toMatchObject({kind: "node", tags: "Element,Container", proposed: true});
		expect([...container.querySelectorAll("g.node")].map(item => item.id.replace(/^g\d+-/, "")))
			.toEqual(["gw2", "or2", "db", "proposed:picker"]);
		expect(position("proposed:picker")).toEqual([1000, 0]);
		const {left, right: end, top, bottom} = outlines().Warehouse;
		expect([left < 1000, end > 1000, top < 0, bottom > 0]).toEqual([true, true, true, true]);
		// The calls of the system end on its outline, in the model and proposed.
		expect(route("r4").to.x).toBeCloseTo(left);
		expect(route("proposed:pick").from.x).toBeCloseTo(left);
	});

	it("keeps the saved arrangement, and gives it back when the proposal is gone", async () => {
		const onSaveLayout = vi.fn();
		await mount({...base, onSaveLayout});
		const places = () => ["gw2", "or2", "db", "wh1"].map(position);
		const [before, line] = [places(), route("r4")];
		await mount({...base, onSaveLayout, proposed: picker});
		await mount({...base, onSaveLayout});
		expect([places(), route("r4")]).toEqual([before, line]);
		expect(onSaveLayout).not.toHaveBeenCalled();
	});

	it.each([
		{when: "it has room there", db: [500, 400], at: [1000, 0]},
		// Db is 40 below the box: on the outline, which is 55 lower. Below everything is the outline of Shop, at 545.
		{when: "it has no room there", db: [1000, 220], at: [1000, 740]},
	])("keeps the saved place of the system while its proposal is moved, when $when", async ({db, at}) => {
		const onSaveLayout = vi.fn();
		const places = {gateway: [0, 0], orders: [0, 400], db, warehouse: [1000, 0]};
		const given = {...base, layoutJson: layout("containers", places), onSaveLayout};
		await mount({...given, proposed: picker});
		expect(position("proposed:picker")).toEqual(at);
		right("proposed:picker");
		const moved = position("proposed:picker");
		expect(moved[0]).toBeGreaterThan(at[0]);
		expect(onSaveLayout).not.toHaveBeenCalled();

		// Moving an element of the model saves the layout, without the proposal.
		right("or2");
		const arranged = onSaveLayout.mock.lastCall[1];
		expect(arranged).toMatchObject({warehouse: {x: 1000, y: 0}});
		expect(Object.keys(arranged).sort()).toEqual(["db", "gateway", "orders", "warehouse"]);
		const reopened = {...given, layoutJson: JSON.stringify({containers: arranged})};
		await mount({...reopened, proposed: picker, modelJson: warehouse() + " "});
		expect(position("proposed:picker")).toEqual(moved);
		await mount(reopened);
		expect([position("wh1"), position("db")]).toEqual([[1000, 0], db]);
	});

	it("leaves the proposals of a system where the user puts them, over another element too", async () => {
		const given = {
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400], warehouse: [-340, 0]}),
			onSaveLayout: vi.fn(),
			proposed: {...picker, elements: [...picker.elements, {key: "packer", name: "Packer", kind: "Container", parentKey: "wh1"}]},
		};
		const places = () => ["proposed:picker", "proposed:packer"].map(position);
		await mount({...given, modelJson: warehouse()});
		expect(places()).toEqual([[-340, -130], [-340, 130]]);
		right("proposed:packer");
		const moved = places();
		// The outline now reaches the gateway. Drawing the view again changes nothing.
		expect(outlines().Warehouse.right).toBeGreaterThan(-140);
		await mount({...given, modelJson: warehouse() + " "});
		expect(places()).toEqual(moved);
	});

	it.each([
		{proposed: ["picker"], at: [[1200, 0]]},
		// Its name takes 392: the outline then starts where the automatic layout put it, at 1000.
		{proposed: ["picker"], name: "Warehouse and distribution of the northern region", at: [[1221, 0]]},
		// The automatic layout puts them beside each other, and a saved one puts them one above another.
		{proposed: ["picker", "packer"], at: [[1400, -130], [1400, 130]]},
	])("keeps the place of $proposed when the layout is reset and opened again, in $name", async ({proposed: keys, name = "Warehouse", at}) => {
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		const autoLayout = graphLayout.autoLayout;
		vi.spyOn(graphLayout, "autoLayout").mockImplementation(async (graph, options) => ({
			...await autoLayout(graph, options),
			// The room it leaves around the elements is not the same on every side.
			groups: [{id: "wh1", bounds: {x: 1000, y: -200, width: 900, height: 330}, titleBounds: {x: 1025, y: -190, width: 90, height: 20}}],
		}));
		const proposed = {...picker, elements: keys.map(key => ({key, name: key, kind: "Container", parentKey: "warehouse"}))};
		const places = () => keys.map(key => position("proposed:" + key));
		const modelJson = base.modelJson.replace('"name":"Warehouse"', JSON.stringify({name}).slice(1, -1));
		await mount({...base, modelJson, onSaveLayout, proposed}, ref);
		await act(async () => { await ref.current.resetLayout(); });
		expect(places()).toEqual(keys.map((_, index) => [1200 + index * 400, 0]));
		const layoutJson = JSON.stringify({containers: onSaveLayout.mock.lastCall[1]});
		act(() => root.render(null));
		await mount({...base, modelJson, onSaveLayout, layoutJson, proposed});
		expect(places()).toEqual(at);
		expect(outlines()[name].left).toBeGreaterThanOrEqual(1000);
		await mount({...base, modelJson, onSaveLayout, layoutJson});
		expect(position("wh1")).toEqual([at[0][0], 0]);
	});

	it.each(Object.keys(shapes))("holds a %s and its own name in its outline", async shape => {
		const next = JSON.parse(base.modelJson);
		next.model.softwareSystems[1].name = "Warehouse and distribution of the northern region";
		next.views.styles = {elements: [{tag: "Shaped", shape}]};
		await mount({...base, modelJson: JSON.stringify(next), proposed: {
			...picker, elements: [{...picker.elements[0], tags: ["Shaped"]}],
		}});
		const {left, right: end, top, bottom} = outlines()[next.model.softwareSystems[1].name];
		const drawn = drawnBox({width: 280, height: 180, style: {shape}}, {x: 1000, y: 0});
		const [x, y] = position("proposed:picker");
		const box = {left: drawn.x + x - 1000, top: drawn.y + y, right: drawn.x + drawn.width + x - 1000, bottom: drawn.y + drawn.height + y};
		expect([box.left - left, end - box.right, box.top - top].every(room => room >= 25 - 1e-6)).toBe(true);
		const name = [...container.querySelectorAll("g.group text")].find(text => text.textContent.startsWith("Warehouse"));
		// The name is below the shape, between the sides of the outline.
		expect(Number(name.getAttribute("y"))).toBeGreaterThan(box.bottom);
		expect(Number(name.getAttribute("y"))).toBeLessThan(bottom);
		expect(Number(name.getAttribute("x"))).toBeGreaterThanOrEqual(left);
		expect(Number(name.getAttribute("x")) + name.textContent.length * 8).toBeLessThanOrEqual(end);
	});

	it("lays out every container proposed in the system inside its outline", async () => {
		const laidOut: string[][] = [];
		const autoLayout = graphLayout.autoLayout;
		vi.spyOn(graphLayout, "autoLayout").mockImplementation((graph, options) => {
			laidOut.push(graph.groupsMap.get("wh1").nodes.map(member => member.id));
			return autoLayout(graph, options);
		});
		await mount({modelJson: warehouse(), proposed: {...picker, elements: [
			...picker.elements, {key: "packer", name: "Packer", kind: "Container", parentKey: "wh1"},
		]}});
		expect(laidOut).toEqual([["proposed:picker", "proposed:packer"]]);
	});

	it("keeps the system a box in a view of systems", async () => {
		await mount({viewKey: "context", layoutJson: layout("context", {customer: [0, 0], shop: [0, 400]}), proposed: {
			elements: [{key: "picker", name: "Picker", kind: "Container", parentKey: "shop"}], relationships: [],
		}});
		expect(position("s1")).toEqual([0, 400]);
	});

	it.each([
		{place: "saved", layoutJson: saved, warehouse: [1000, 0]},
		{place: "new", layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})},
	])("exports the model without the proposal when the system's place is $place", async ({layoutJson, warehouse}) => {
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		await mount({...base, layoutJson, onSaveLayout, proposed: picker}, ref);
		expect(container.querySelector(".mdl-error")).toBeNull();
		const drawn = container.querySelector("svg").outerHTML;
		const [x, y] = warehouse ?? position("proposed:picker");
		const exported = new DOMParser().parseFromString(ref.current.exportSVG(), "image/svg+xml");
		expect(exported.querySelector("#wh1.node")?.textContent).toContain("Warehouse");
		expect(exported.querySelector("g.nodes")?.textContent).not.toContain("Picker");
		const metadata = JSON.parse(exported.querySelector('script[type="application/json"]').textContent);
		expect(metadata.layout).toMatchObject({...JSON.parse(layoutJson).containers, warehouse: {x, y}});
		expect(container.querySelector("svg").outerHTML).toBe(drawn);
		expect(onSaveLayout).not.toHaveBeenCalled();

		await mount({...base, layoutJson: JSON.stringify({containers: metadata.layout}), onSaveLayout}, ref);
		expect(container.querySelector(".mdl-error")).toBeNull();
		expect(position("wh1")).toEqual([x, y]);
	});

	/** parallelWarehouse adds a second call between the same boxes. */
	const parallelWarehouse = () => {
		const twice = JSON.parse(warehouse(view => { view.relationships.push({id: "r5"}); }));
		const calls = twice.model.softwareSystems[0].containers[0].relationships;
		calls.push({...calls[calls.length - 1], id: "r5", key: "release", description: "Releases"});
		return twice;
	};

	it("exports separated routes and derives their untouched bends again after reopening", async () => {
		const ref = createRef<ModelViewerHandle>();
		const modelJson = JSON.stringify(parallelWarehouse());
		const exported = () => {
			const doc = new DOMParser().parseFromString(ref.current.exportSVG(), "image/svg+xml");
			const saved = JSON.parse(doc.querySelector('script[type="application/json"]').textContent).layout;
			const paths = ["r4", "r5"].map(id => doc.querySelector(`#${id} path.edge`).getAttribute("d"));
			return {saved, paths};
		};
		await mount({...base, modelJson}, ref);
		const alone = exported();
		expect(new Set(alone.paths).size).toBe(2);
		expect(alone.saved).not.toHaveProperty("e-reserve");
		expect(alone.saved).not.toHaveProperty("e-release");
		await mount({...base, modelJson, proposed: {...picker, relationships: [call("pick", "gateway", "warehouse")]}}, ref);
		expect(exported()).toEqual(alone);
		await mount({modelJson, layoutJson: JSON.stringify({containers: alone.saved}), onSaveLayout: vi.fn()}, ref);
		expect(exported()).toEqual(alone);
		right("wh1");
		const moved = exported();
		expect(moved.paths).not.toEqual(alone.paths);
		expect(moved.saved).not.toHaveProperty("e-reserve");
		expect(moved.saved).not.toHaveProperty("e-release");
	});

	it("restores derived lanes on undo and keeps a user-moved bend fixed", async () => {
		const graph = parseView(parallelWarehouse(), JSON.parse(saved), "containers");
		container.append(buildGraph(graph, () => {}, "pan").svg);
		const edge = graph.edges.find(edge => edge.id === "r4");
		const original = edge.vertices[0].x;
		const finished = () => new Promise(resolve => setTimeout(resolve, 320));
		await finished();
		await graph.autoLayout();
		await finished();

		graph.undo();
		graph.moveNode(graph.nodesMap.get("wh1"), 1100, 0);
		const moved = edge.vertices[0];
		expect(moved.x).not.toBe(original);
		expect(graph.exportLayout()).not.toHaveProperty("e-r4");

		graph.moveEdgeVertex(moved, moved.x, moved.y - 20);
		const authored = {x: moved.x, y: moved.y, auto: false};
		graph.moveNode(graph.nodesMap.get("wh1"), 1200, 0);
		expect(graph.exportLayout()["e-r4"]).toEqual([authored]);
		await finished();

		graph.deleteEdgeVertex(moved);
		expect(graph.exportLayout()).not.toHaveProperty("e-r4");
		expect(graph.exportLayout()["e-r4-deleted"]).toBe(true);
		await finished();
		graph.undo();
		expect(graph.exportLayout()).not.toHaveProperty("e-r4-deleted");
		expect(graph.exportLayout()["e-r4"]).toEqual([authored]);
	});

	it("exports the retained calls inside their boundary and reopens their arrangement", async () => {
		const sample = model();
		const view = sample.views.containerViews[0];
		view.elements = [{id: "gw2"}, {id: "or2"}];
		view.relationships = [{id: "r1"}, {id: "r2"}];
		const modelJson = JSON.stringify(sample);
		const ref = createRef<ModelViewerHandle>();
		const bend = {x: 240, y: 300, auto: true};
		const layoutJson = JSON.stringify({containers: {
			gateway: {x: 0, y: 0}, orders: {x: 0, y: 600}, "e-place": [bend],
		}});
		const proposed: ModelViewerProps["proposed"] = {elements: [], relationships: [call("notify", "gateway", "orders")]};
		await mount({modelJson, layoutJson, proposed}, ref);
		const drawnEdges = () => [...container.querySelectorAll("g.edge path.edge")]
			.map(path => path.getAttribute("d"));
		const before = drawnEdges();
		const svg = new DOMParser().parseFromString(ref.current.exportSVG(), "image/svg+xml");
		const boundary = svg.querySelector("#s1 > rect");
		const right = Number(boundary.getAttribute("x")) + Number(boundary.getAttribute("width"));
		expect(right).toBeGreaterThan(bend.x);
		expect([...svg.querySelectorAll("g.edge")].map(edge => edge.id)).toEqual(["r1", "r2"]);
		expect(drawnEdges()).toEqual(before);
		const saved = JSON.parse(svg.querySelector('script[type="application/json"]').textContent).layout;
		expect(saved).toMatchObject({gateway: {x: 0, y: 0}, orders: {x: 0, y: 600}, "e-place": [bend]});
		await mount({modelJson, layoutJson: JSON.stringify({containers: saved})}, ref);
		expect(drawnEdges()).toEqual([...svg.querySelectorAll("g.edge path.edge")].map(path => path.getAttribute("d")));
	});

	/** implied is the warehouse with its stock beside it, where Model implied the call of the gateway from one to the stock. */
	const implied = (members: string[]) => {
		const design = JSON.parse(warehouse(view => {
			view.elements.push(...members.map(id => ({id})));
			view.relationships.push(...members.map(() => ({id: "r5"})));
		}));
		const calls = design.model.softwareSystems[0].containers[0].relationships;
		const reserve = calls[calls.length - 1];
		calls.push({...reserve, id: "r5", key: "reserve-stock", destinationId: "st1"});
		Object.assign(reserve, {key: undefined, impliedBy: ["r5"]});
		return JSON.stringify(design);
	};
	const drawn = (root: ParentNode = container) =>
		[...root.querySelectorAll("g.edge")].map(edge => edge.id.replace(/^g\d+-/, "")).sort();

	it("draws the same calls after a reset, a save, a reopening and an export, and saves the bend of one it leaves out", async () => {
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		const exported = () => {
			const svg = new DOMParser().parseFromString(ref.current.exportSVG(), "image/svg+xml");
			return {drawn: drawn(svg), layout: JSON.parse(svg.querySelector("script").textContent).layout};
		};
		const stored = () => onSaveLayout.mock.lastCall[1];
		const reopen = (extra: Partial<ModelViewerProps> = {}) =>
			mount({modelJson: implied(["st1"]), layoutJson: JSON.stringify({containers: stored()}), onSaveLayout, ...extra}, ref);
		const calls = ["r1", "r2", "r3", "r5"];

		const bend = [{x: 700, y: -300}];
		const positions = {gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400}, stock: {x: 1500, y: 0}};
		await mount({modelJson: implied(["st1"]), layoutJson: JSON.stringify({containers: {...positions, "e-r4": bend}}), onSaveLayout, onDrawnItems}, ref);
		expect(drawn()).toEqual(calls);
		expect(latestDrawnItems(onDrawnItems).filter(item => item.kind === "relationship").map(item => item.key))
			.toEqual(["place", "query", "r3", "reserve-stock"]);
		expect(onSaveLayout).not.toHaveBeenCalled();
		right("db");
		expect(stored()["e-r4"]).toEqual(bend);
		expect(exported()).toMatchObject({drawn: calls, layout: {"e-r4": bend}});
		// The page passes back what it was given: nothing is drawn again.
		const svg = container.querySelector("svg");
		await reopen();
		expect(container.querySelector("svg")).toBe(svg);
		// An export beside a proposal draws the model again, from the layout on screen.
		await reopen({proposed: picker});
		expect(exported()).toMatchObject({drawn: calls, layout: {"e-r4": bend}});

		await reopen();
		await act(async () => { await ref.current.resetLayout(); });
		expect(stored()).not.toHaveProperty("e-r4");
		expect([drawn(), exported().drawn]).toEqual([calls, calls]);
		await reopen({modelJson: implied(["st1"]).replace(/$/, " ")});
		expect([drawn(), exported().drawn]).toEqual([calls, calls]);
		await reopen({proposed: picker});
		expect([drawn(), exported().drawn]).toEqual([calls, calls]);
	});

	it("puts back the bend of a call the editor leaves out when an automatic layout is undone", async () => {
		const bend = [{x: 700, y: -300}];
		const graph = parseView(JSON.parse(implied(["st1"])), {containers: {
			gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400}, stock: {x: 1500, y: 0}, "e-r4": bend,
		}} as never, "containers");
		container.append(buildGraph(graph, () => {}, "pan").svg);
		// The editor takes a change as finished after 300 ms.
		const finished = () => new Promise(resolve => setTimeout(resolve, 320));
		await finished();
		expect(graph.exportLayout()).toMatchObject({"e-r4": bend});
		await graph.autoLayout();
		await finished();
		expect(graph.exportLayout()).not.toHaveProperty("e-r4");
		graph.undo();
		expect(graph.exportLayout()).toMatchObject({"e-r4": bend});
		expect(drawn()).toEqual(["r1", "r2", "r3", "r5"]);
	});

	it("draws an implied call again, with its bend, when its system is a box again", async () => {
		const onSaveLayout = vi.fn();
		const bend = [{x: 700, y: -300}];
		const at = (positions: object) => JSON.stringify({containers: {...JSON.parse(saved).containers, "e-r4": bend, ...positions}});
		const box = {modelJson: implied([]), layoutJson: at({}), onSaveLayout};
		await mount(box);
		const bends = () => [...container.querySelectorAll("g.edge")].find(edge => edge.id.endsWith("r4"))
			?.querySelector("path").getAttribute("d").includes("700,-300");
		expect(bends()).toBe(true);
		await mount({...box, modelJson: implied(["st1"]).replace('{"id":"wh1"},', ""), layoutJson: at({stock: {x: 1500, y: 0}})});
		expect(bends()).toBeUndefined();
		right("db");
		await mount({...box, layoutJson: JSON.stringify({containers: onSaveLayout.mock.lastCall[1]})});
		expect(bends()).toBe(true);
	});

	it("keeps the selection, marks, menu and clicks of the system while a proposal turns it into an outline", async () => {
		Object.defineProperty(SVGElement.prototype, "getScreenCTM", {configurable: true, value: () => ({c: 0, d: 1})});
		const onSelect = vi.fn();
		const contextActions = vi.fn(() => []);
		const laid = {
			...base, onSelect, contextActions, diffMarks: {warehouse: "changed" as const}, badges: {warehouse: {label: "Late", tone: "warning" as const}},
			highlightedKeys: new Set(["warehouse"]), selectedKey: "warehouse", minimumMarkedStrokeWidth: 1.5,
		};
		const outline = () => [...container.querySelectorAll("g.group")].find(group => group.querySelector("text").textContent === "Warehouse");
		const styled = (element: Element) => ({
			marks: ["mdl-highlighted", "mdl-diff-changed"].filter(name => element.classList.contains(name)),
			selected: element.matches(".selected, .mdl-selected"),
			calls: edgeClasses("r4").includes("selected"),
			pills: [...container.querySelectorAll(".mdl-overlays g[data-node]")].map(pill => pill.textContent),
			painted: element.querySelectorAll(".mdl-marked-outline").length,
		});
		const edgeClasses = (id: string) => [...[...container.querySelectorAll("g.edge")].find(edge => edge.id.endsWith(id)).classList];
		const press = (target: Element, type = "click") =>
			act(() => { target.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true})); });

		await mount(laid);
		const before = styled(node("wh1"));
		expect(before).toMatchObject({marks: ["mdl-highlighted", "mdl-diff-changed"], selected: true, calls: true, painted: 1});
		expect(before.pills).toHaveLength(2);
		await mount({...laid, proposed: picker});
		expect(styled(outline())).toEqual(before);
		// Moving a member draws the outline again.
		right("proposed:picker");
		expect(styled(outline())).toEqual(before);

		// The outline and its name answer for the system, a member for itself and the space between for nothing.
		for (const [target, key] of [
			[outline().querySelector("text"), "warehouse"], [outline().querySelector("rect"), "warehouse"],
			[node("proposed:picker"), "picker"], [container.querySelector("svg"), null],
		] as const) {
			press(target);
			expect(onSelect).toHaveBeenLastCalledWith(key);
		}
		expect(outline().querySelector("rect").getAttribute("fill")).toBe("none");
		press(outline().querySelector("text"), "contextmenu");
		expect(contextActions).toHaveBeenLastCalledWith({kind: "element", key: "warehouse"});

		await mount(laid);
		expect(styled(node("wh1"))).toEqual(before);
		// An outline of the model was never a box here: it still stands for nothing.
		press([...container.querySelectorAll("g.group")].find(group => group.querySelector("text").textContent === "Shop").querySelector("text"));
		expect(onSelect).toHaveBeenLastCalledWith(null);
	});
});

describe("the icons of element styles", () => {
	const saved = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]});
	const images = () => [...container.querySelectorAll("g.node image")].map(image => image.getAttribute("href"));

	it("are drawn unless the page turns them off", async () => {
		await mount({layoutJson: saved});
		expect(images()).toEqual(Array(3).fill("https://example.com/icon.png"));
		await mount({layoutJson: saved, icons: false});
		expect(images()).toEqual([]);
		await mount({layoutJson: saved, icons: true});
		expect(images()).toHaveLength(3);
	});
});

describe("a model whose IDs look like the viewer's own", () => {
	it("still tells a proposal from the element with that ID", async () => {
		const odd = model();
		odd.model.softwareSystems[0].containers.push({id: "proposed:notifier", name: "Old Notifier", tags: "Element,Container"} as never);
		odd.views.containerViews[0].elements.push({id: "proposed:notifier"});
		await mount({
			modelJson: JSON.stringify(odd),
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400], "proposed:notifier": [900, 400]}),
			proposed: {elements: [{key: "notifier", name: "Notifier"}], relationships: []},
		});
		const drawn = [...container.querySelectorAll("g.node")].map(g => [g.id.replace(/^g\d+-/, ""), g.classList.contains("mdl-proposed")]);
		expect(drawn).toContainEqual(["proposed:notifier", false]);
		expect(drawn).toContainEqual(["proposed:_notifier", true]);
		expect(position("proposed:notifier")).toEqual([900, 400]);
	});
});

describe("the size of the viewer", () => {
	const resized: Array<() => void> = [];
	const saved = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]});
	const viewer = () => container.querySelector<HTMLElement>(".mdl-viewer");
	const drawing = () => container.querySelector("g.zoom");
	// The simulated page supplies the viewport size and the resize notification.
	beforeEach(() => {
		resized.length = 0;
		vi.stubGlobal("ResizeObserver", class {
			constructor(callback: () => void) { resized.push(callback); }
			observe() {}
			disconnect() {}
		});
	});
	afterEach(() => { vi.unstubAllGlobals(); });
	/** resize gives the observer the latest visible dimensions and reads the resulting viewport. */
	const resize = (width: number, height: number) => {
		Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: width});
		Object.defineProperty(viewer(), "clientHeight", {configurable: true, value: height});
		act(() => resized.forEach(callback => callback()));
		return drawing().getAttribute("transform");
	};

	it("refits an untouched drawing and keeps the reader's zoom after it becomes visible", async () => {
		await mount({layoutJson: saved});
		const hidden = drawing().getAttribute("transform");
		const narrow = resize(620, 600);
		expect(narrow).not.toBe(hidden);
		const wide = resize(1400, 600);
		expect(wide).not.toBe(narrow); // shown whole again in the larger viewer
		expect(resize(620, 600)).toBe(narrow);

		key(viewer(), "+"); // the user zooms in
		const zoomed = drawing().getAttribute("transform");
		expect(zoomed).not.toBe(narrow);
		expect(resize(1400, 600)).toBe(zoomed);
		resize(0, 0);
		expect(resize(620, 600)).toBe(zoomed);
	});

	it("keeps the page's position when the drawing first gets a real size", async () => {
		await mount({layoutJson: saved});
		const positioned = "translate(37, 49) scale(1.25)";
		drawing().setAttribute("transform", positioned);
		expect(resize(620, 600)).toBe(positioned);
	});
});

describe("zoom", () => {
	// The viewer is 960 by 690 pixels, the size in which reviewers could not
	// read a tall diagram shown whole.
	const width = 960;
	const height = 690;
	/** readable is READABLE_ZOOM, the smallest zoom the viewer picks by itself. */
	const readable = 0.6;
	// Three containers 1200 apart: shown whole, the view would be tiny.
	const tall = layout("containers", {gateway: [0, 0], orders: [0, 1200], db: [0, 2400]});
	const wide = layout("containers", {gateway: [0, 0], orders: [2000, 0], db: [4000, 0]});
	// A view readable whole.
	const small = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]});
	const viewer = () => container.querySelector<HTMLElement>(".mdl-viewer");
	const button = (name: string) => container.querySelector<HTMLButtonElement>(`.mdl-zoom button[aria-label="${name}"]`);
	const transform = () => container.querySelector("g.zoom").getAttribute("transform");

	beforeEach(() => {
		// The simulated page has no layout: the viewer gets its size here.
		for (const [name, value] of [["clientWidth", width], ["clientHeight", height]] as const) {
			Object.defineProperty(HTMLElement.prototype, name, {
				configurable: true,
				get(this: HTMLElement) { return this.classList.contains("mdl-viewer") ? value : 0; },
			});
		}
	});

	afterEach(() => {
		Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
		Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
		vi.unstubAllGlobals();
	});

	it.each([
		{shape: "tall", saved: tall, along: "y", across: "x"},
		{shape: "wide", saved: wide, along: "x", across: "y"},
	] as const)("first shows a view too $shape to read whole at a readable zoom, from its start", async ({saved, along, across}) => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: saved}, ref);
		const first = shown();
		act(() => ref.current.fit());
		const whole = shown();
		expect(whole.zoom).toBeLessThan(readable);
		expect(first.zoom).toBe(readable);
		// Shown whole, the view fills its length from the padding to the
		// padding: the drawing point shown 40 pixels from the top (left) is
		// where the view starts. Shown readable it starts there too, and it
		// stays centered across.
		const middle = (across === "x" ? width : height) / 2;
		expect(drawingAt(first, along, 40)).toBeCloseTo(drawingAt(whole, along, 40));
		expect(drawingAt(first, across, middle)).toBeCloseTo(drawingAt(whole, across, middle));
	});

	it("shows a view laid out again as when it is first drawn", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: small}, ref);
		// The automatic layout puts the containers in a row, too wide to
		// read whole in a viewer this narrow.
		Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: 400});
		await act(async () => { await ref.current.resetLayout(); });
		expect(shown().zoom).toBe(readable);
	});

	it("first shows a view readable whole exactly as the whole diagram", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: small}, ref);
		const first = transform();
		expect(shown().zoom).toBeGreaterThan(readable);
		act(() => ref.current.fit());
		expect(transform()).toBe(first);
	});

	it("shows the whole diagram, however small, with 0, the button and the ref", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: tall}, ref);
		click(button("Show the whole diagram"));
		const whole = transform();
		const {left, top, zoom} = shown();
		expect(zoom).toBeLessThan(readable);
		for (const id of ["gw2", "or2", "db"]) {
			const [x, y] = position(id);
			expect(left + zoom * x, id).toBeGreaterThan(0);
			expect(left + zoom * x, id).toBeLessThan(width);
			expect(top + zoom * y, id).toBeGreaterThan(0);
			expect(top + zoom * y, id).toBeLessThan(height);
		}
		key(viewer(), "+");
		key(viewer(), "0");
		expect(transform()).toBe(whole);
		key(viewer(), "+");
		act(() => ref.current.fit());
		expect(transform()).toBe(whole);
	});

	it("hides unreadable labels on request and keeps selection, layout and export", async () => {
		const property = "getScreenCTM";
		Object.defineProperty(SVGElement.prototype, property, {
			configurable: true,
			value: () => ({c: 0, d: shown().zoom}),
		});
		// The simulated page does not apply font-size presentation attributes.
		const computedStyle = getComputedStyle;
		const style = vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element) => {
			const computed = computedStyle(element);
			const font = element.getAttribute("font-size");
			if (font) {
				Object.defineProperty(computed, "fontSize", {value: font});
			}
			return computed;
		});
		const resized: Array<() => void> = [];
		vi.stubGlobal("ResizeObserver", class {
			constructor(callback: () => void) { resized.push(callback); }
			observe() {}
			disconnect() {}
		});
		const saved = layout("containers", {gateway: [0, 0], orders: [1800, 0], db: [3600, 0]});
		const ref = createRef<ModelViewerHandle>();
		const onSelect = vi.fn();
		const sample = model();
		Object.assign(sample.model.softwareSystems[0].containers[0], {description: "Accepts orders"});
		const options: Partial<ModelViewerProps> = {
			modelJson: JSON.stringify(sample),
			layoutJson: saved,
			onSelect,
			badges: {orders: {label: "Checked", tone: "success"}},
			diffMarks: {gateway: "changed"},
		};
		const managedLabels = [
			'g.node text[data-field="name"]',
			'g.node text[data-field="description"]',
			"g.node text:not([data-field])",
			"g.groups > g.group > text",
			"g.edges > g.edge > text",
			"g.edges > g.edge > rect",
			".mdl-badge",
			".mdl-diff-mark",
		];
		const visibility = () => managedLabels.map(selector =>
			getComputedStyle(container.querySelector(selector)).visibility,
		);
		const exported = () => {
			let svg: string;
			act(() => { svg = ref.current.exportSVG(); });
			return svg;
		};
		const resize = async (width: number) => {
			Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: width});
			await act(async () => resized.forEach(callback => callback()));
		};
		try {
			await mount(options, ref);
			act(() => ref.current.fit());
			const whole = shown();
			const positions = [position("gw2"), position("or2"), position("db")];
			const visible = managedLabels.map(() => "visible");
			const hidden = managedLabels.map(() => "hidden");
			expect(visibility()).toEqual(visible);
			const defaultExport = exported();

			await mount({...options, minimumTextSize: 6}, ref);
			expect(shown()).toEqual(whole);
			expect(visibility()).toEqual(hidden);
			expect(node("gw2").querySelector(":scope > title")?.textContent).toBe("Gateway");
			expect(node("gw2").getAttribute("aria-label")).toBe("Gateway");
			expect(node("gw2").getAttribute("role")).toBe("img");
			expect(node("gw2").classList.contains("mdl-diff-changed")).toBe(true);
			key(viewer(), "ArrowRight");
			expect(onSelect).toHaveBeenCalledWith(expect.any(String));
			expect([position("gw2"), position("or2"), position("db")]).toEqual(positions);
			expect(exported()).toBe(defaultExport);

			await act(async () => {
				for (let index = 0; index < 4; index++) {
					key(viewer(), "+");
				}
			});
			expect(visibility()).toEqual(visible);
			await act(async () => ref.current.fit());
			expect(shown()).toEqual(whole);
			expect(visibility()).toEqual(hidden);
			await resize(2600);
			expect(visibility()).toEqual(visible);
			await resize(width);
			expect(visibility()).toEqual(hidden);

			const edge = container.querySelector("g.edges > g.edge");
			const label = edge.querySelector("text");
			const redrawn = label.cloneNode(true) as SVGTextElement;
			redrawn.removeAttribute("data-mdl-text-size");
			await act(async () => label.replaceWith(redrawn));
			expect(getComputedStyle(redrawn).visibility).toBe("hidden");

			await mount(options, ref);
			expect(shown()).toEqual(whole);
			expect(visibility()).toEqual(visible);
			expect(node("gw2").hasAttribute("aria-label")).toBe(false);
		} finally {
			style.mockRestore();
			Reflect.deleteProperty(SVGElement.prototype, property);
		}
	});

	it("keeps the original mark rules when the host omits a stroke minimum", async () => {
		await mount({diffMarks: {gateway: "changed", orders: "removed", r1: "changed"}});
		const declarations = document.getElementById("mdl-viewer-styles").textContent;
		const defaultRules = [
			".node.mdl-diff-added .nodeBorder { stroke: var(--mdl-success, #15803d); stroke-width: 4; }",
			".node.mdl-diff-changed .nodeBorder { stroke: var(--mdl-warning, #b45309); stroke-width: 4; stroke-dasharray: 12 4; }",
			".node.mdl-diff-removed .nodeBorder { stroke: var(--mdl-danger, #b91c1c); stroke-width: 4; stroke-dasharray: 3 5; }",
			".edge.mdl-diff-added path.edge { stroke: var(--mdl-success, #15803d); stroke-width: 4; }",
			".edge.mdl-diff-changed path.edge { stroke: var(--mdl-warning, #b45309); stroke-width: 4; stroke-dasharray: 12 4; }",
			".edge.mdl-diff-removed path.edge { stroke: var(--mdl-danger, #b91c1c); stroke-width: 3; stroke-dasharray: 3 5; }",
			".node.mdl-highlighted .nodeBorder { stroke: var(--mdl-accent, #2563eb); stroke-width: 6; }",
			".edge.mdl-highlighted path.edge { stroke: var(--mdl-accent, #2563eb); stroke-width: 5; }",
			".node.mdl-proposed .nodeBorder { stroke-dasharray: 10 6; }",
			".edge.mdl-proposed path.edge { stroke-dasharray: 10 6; }",
			".node.selected .nodeBorder { stroke: var(--mdl-selection, #7e22ce); stroke-width: 5; }",
			".edge.mdl-selected path.edge { stroke: var(--mdl-selection, #7e22ce); stroke-width: 5; }",
		];
		for (const rule of defaultRules) {
			expect(declarations).toContain(rule);
		}
		expect(declarations).toContain("svg[data-mdl-marked-strokes] {");
		expect(container.querySelector("svg").hasAttribute("data-mdl-marked-strokes")).toBe(false);
	});

	it("updates marked outlines with the viewport and exports the drawing without them", async () => {
		Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
			configurable: true,
			value: () => ({c: 0, d: shown().zoom}),
		});
		const ref = createRef<ModelViewerHandle>();
		const options: Partial<ModelViewerProps> = {
			layoutJson: layout("containers", {gateway: [0, 0], orders: [1800, 0], db: [3600, 0]}),
			diffMarks: {gateway: "changed", orders: "removed", r1: "changed"},
			selectedKey: "r1",
		};
		const exported = () => {
			let svg: string;
			act(() => { svg = ref.current.exportSVG(); });
			return svg;
		};
		const floor = () => {
			const style = container.querySelector("svg + style");
			const width = /--mdl-stroke-floor: ([\d.]+)px/.exec(style?.textContent ?? "");
			return width ? Number(width[1]) : undefined;
		};
		try {
			await mount(options, ref);
			const original = exported();
			await mount({...options, minimumMarkedStrokeWidth: 1.5}, ref);
			await act(async () => ref.current.fit());
			const fitFloor = floor();
			expect(fitFloor * shown().zoom).toBeCloseTo(1.5);
			expect(node("gw2").querySelector(".mdl-marked-outline")).not.toBeNull();
			expect(node("or2").querySelector(".mdl-marked-outline")).not.toBeNull();
			expect(node("db").querySelector(".mdl-marked-outline")).toBeNull();
			const relationship = container.querySelector("g.edge.mdl-selected");
			const path = relationship.querySelector("path.edge");
			const paint = relationship.querySelector(".mdl-marked-outline");
			expect(paint.getAttribute("d")).toBe(path.getAttribute("d"));
			expect(paint.hasAttribute("marker-end")).toBe(false);
			expect(path.hasAttribute("marker-end")).toBe(true);
			await act(async () => click(button("Zoom in")));
			expect(floor()).toBeLessThan(fitFloor);
			expect(relationship.querySelector(".mdl-marked-outline")).toBe(paint);
			expect(exported()).toBe(original);
			await mount(options, ref);
			expect(container.querySelector(".mdl-marked-outline")).toBeNull();
			expect(floor()).toBeUndefined();
		} finally {
			Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
		}
	});

	it("fits a diagram that needs a scale below ten percent and zooms from that fit", async () => {
		const spread = layout("containers", {gateway: [0, 0], orders: [12000, 0], db: [24000, 0]});
		await mount({layoutJson: spread});
		expect(shown().zoom).toBe(readable);

		click(button("Show the whole diagram"));
		const whole = shown();
		expect(whole.zoom).toBeGreaterThan(0);
		expect(whole.zoom).toBeLessThan(0.1);
		for (const id of ["gw2", "or2", "db"]) {
			const [x] = position(id);
			expect(whole.left + whole.zoom * x).toBeGreaterThan(0);
			expect(whole.left + whole.zoom * x).toBeLessThan(width);
		}
		click(button("Zoom in"));
		expect(shown().zoom / whole.zoom).toBeCloseTo(1.2);
		click(button("Zoom out"));
		expect(shown().zoom).toBeCloseTo(whole.zoom, 6);
	});

	it("can zoom back to a whole fit after crossing ten percent", async () => {
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [4800, 0], db: [9600, 0]})});
		click(button("Show the whole diagram"));
		const whole = shown().zoom;
		expect(whole).toBeLessThan(0.1);
		click(button("Zoom in"));
		expect(shown().zoom).toBeGreaterThan(0.1);
		click(button("Zoom out"));
		expect(shown().zoom).toBeCloseTo(whole, 6);
	});

	it("does not zoom in when asked to zoom out after the viewer widens", async () => {
		await mount({layoutJson: layout("containers", {gateway: [0, 0], orders: [4800, 0], db: [9600, 0]})});
		Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: 390});
		click(button("Show the whole diagram"));
		click(button("Zoom in"));
		const zoomed = shown().zoom;
		Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: width});
		click(button("Zoom out"));
		expect(shown().zoom).toBeLessThanOrEqual(zoomed);
	});

	it("zooms with the buttons by the step and within the bounds of the keys, keeping the selection", async () => {
		const onSelect = vi.fn();
		await mount({layoutJson: small, onSelect, contextActions: () => [{label: "Ask", onSelect: () => {}}]});
		key(viewer(), "ArrowRight");
		expect(onSelect).toHaveBeenLastCalledWith("gateway");
		const start = shown().zoom;
		click(button("Zoom in"));
		expect(shown().zoom / start).toBeCloseTo(1.2);
		key(viewer(), "+");
		expect(shown().zoom / start).toBeCloseTo(1.2 * 1.2);
		click(button("Zoom out"));
		key(viewer(), "-");
		expect(shown().zoom).toBeCloseTo(start);
		for (let press = 0; press < 30; press++) {
			click(button("Zoom in"));
		}
		expect(shown().zoom).toBe(5);
		for (let press = 0; press < 30; press++) {
			click(button("Zoom out"));
		}
		expect(shown().zoom).toBe(0.1);
		// The buttons are not the background: pressing them selects nothing.
		expect(onSelect).toHaveBeenCalledTimes(1);

		// The keyboard reaches the buttons. On one, Enter presses it rather
		// than opening the menu of the selection, and the viewer's own keys
		// keep working.
		const zoomIn = button("Zoom in");
		expect(zoomIn.tabIndex).toBe(0);
		expect(zoomIn.title).toBe("Zoom in");
		expect(key(zoomIn, "Enter").defaultPrevented).toBe(false);
		expect(container.querySelector(".mdl-menu")).toBeNull();
		expect(key(zoomIn, "+").defaultPrevented).toBe(true);
		expect(key(zoomIn, "ArrowRight").defaultPrevented).toBe(true);
		expect(onSelect).toHaveBeenLastCalledWith("orders");
	});

	it("keeps its buttons out of the exported diagram and shows them only with something to zoom", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({layoutJson: small}, ref);
		const names = () => [...container.querySelectorAll(".mdl-zoom button")].map(b => b.getAttribute("aria-label"));
		expect(names()).toEqual(["Zoom in", "Zoom out", "Show the whole diagram"]);
		let svg = "";
		act(() => { svg = ref.current.exportSVG(); });
		expect(svg).toContain("Order Service");
		expect(svg).not.toContain("mdl-zoom");
		expect(svg).not.toContain("Zoom in");
		expect(svg).not.toContain("whole diagram");

		const empty = model();
		empty.views.containerViews[0].elements = [];
		empty.views.containerViews[0].relationships = [];
		await mount({modelJson: JSON.stringify(empty), layoutJson: small});
		expect(container.querySelector("[role=alert]")).toBeNull();
		expect(names()).toEqual([]);
		await mount({layoutJson: small});
		expect(names()).toHaveLength(3);
		await mount({viewKey: "missing"});
		expect(names()).toEqual([]);
	});

	it("fits a view the user asked to see whole again whole when the viewer changes size", async () => {
		const resized: Array<() => void> = [];
		vi.stubGlobal("ResizeObserver", class {
			constructor(callback: () => void) { resized.push(callback); }
			observe() {}
			disconnect() {}
		});
		await mount({layoutJson: tall});
		const resize = (w: number, h: number) => {
			Object.defineProperty(viewer(), "clientWidth", {configurable: true, value: w});
			Object.defineProperty(viewer(), "clientHeight", {configurable: true, value: h});
			act(() => resized.forEach(callback => callback()));
		};
		// Untouched, the view stays readable.
		resize(width, 2 * height);
		expect(shown().zoom).toBe(readable);
		key(viewer(), "0");
		const whole = shown().zoom;
		expect(whole).toBeLessThan(readable);
		resize(0, 0);
		resize(width, height);
		expect(shown().zoom).toBeLessThan(whole);
	});

	// A view drawn again with its nodes where they were keeps how it was
	// shown: fitted, it is fitted the same way again when the viewer
	// changes size.
	const both = JSON.stringify({
		containers: {gateway: {x: 0, y: 0}, orders: {x: 0, y: 1200}, db: {x: 0, y: 2400}},
		context: {shop: {x: 0, y: 0}, customer: {x: 0, y: 400}},
	});
	const audit = {
		elements: [] as never[],
		relationships: [{key: "audit", sourceKey: "orders", destinationKey: "db", description: "Audits"}],
	};
	it.each([
		{after: "another view", away: {viewKey: "context"}},
		{after: "a proposed relationship", away: {proposed: audit}},
	])("fits a view shown whole again whole after $after, when the viewer changes size", async ({away}) => {
		const resized: Array<() => void> = [];
		vi.stubGlobal("ResizeObserver", class {
			constructor(callback: () => void) { resized.push(callback); }
			observe() {}
			disconnect() {}
		});
		await mount({layoutJson: both});
		key(viewer(), "0");
		const whole = shown();
		await mount({layoutJson: both, ...away});
		await mount({layoutJson: both});
		expect(shown()).toEqual(whole);
		// Twice as tall, the viewer shows the whole diagram larger, yet
		// still below the zoom the viewer would pick by itself.
		Object.defineProperty(viewer(), "clientHeight", {configurable: true, value: 2 * height});
		act(() => resized.forEach(callback => callback()));
		expect(shown().zoom).toBeGreaterThan(whole.zoom);
		expect(shown().zoom).toBeLessThan(readable);
	});

	it("keeps its buttons and menu under what the page draws over the viewer", async () => {
		await mount({layoutJson: small});
		// The buttons and the menu are stacked within the viewer only.
		expect(getComputedStyle(viewer()).isolation).toBe("isolate");
	});
});

describe("the page's colors", () => {
	// initial holds each color of the viewer, as the viewer draws it when
	// the page sets none.
	const initial: Record<string, string> = {
		"--mdl-accent": "rgb(37, 99, 235)",
		"--mdl-neutral": "rgb(71, 85, 105)",
		"--mdl-success": "rgb(21, 128, 61)",
		"--mdl-warning": "rgb(180, 83, 9)",
		"--mdl-danger": "rgb(185, 28, 28)",
		"--mdl-selection": "rgb(126, 34, 206)",
		"--mdl-surface": "rgb(255, 255, 255)",
		"--mdl-text": "rgb(15, 23, 42)",
	};
	// places lists marks and controls drawn with each color. The text of a
	// badge or mark takes the surface color, which the page keeps in
	// contrast with the tones.
	const places = [
		{name: "--mdl-accent", drawn: "g.mdl-badge.mdl-tone-accent rect", property: "fill"},
		{name: "--mdl-neutral", drawn: "g.mdl-badge.mdl-tone-neutral rect", property: "fill"},
		{name: "--mdl-success", drawn: "g.mdl-diff-mark-added rect", property: "fill"},
		{name: "--mdl-warning", drawn: "g.mdl-diff-mark-changed rect", property: "fill"},
		{name: "--mdl-danger", drawn: "g.mdl-diff-mark-removed rect", property: "fill"},
		{name: "--mdl-selection", drawn: "g.node.selected .nodeBorder", property: "stroke"},
		{name: "--mdl-surface", drawn: ".mdl-zoom", property: "background-color"},
		{name: "--mdl-surface", drawn: "g.mdl-badge text", property: "fill"},
		{name: "--mdl-surface", drawn: "g.mdl-diff-mark text", property: "fill"},
		{name: "--mdl-text", drawn: ".mdl-zoom button", property: "color"},
	];
	const marked: Partial<ModelViewerProps> = {
		layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
		badges: {gateway: {label: "Owned", tone: "accent"}, orders: {label: "Shared", tone: "neutral"}},
		diffMarks: {gateway: "added", orders: "changed", db: "removed"},
		selectedKey: "db",
	};
	const drawn = () => places.map(({drawn, property}) =>
		getComputedStyle(container.querySelector(drawn)).getPropertyValue(property));
	/**
	 * paint sets every color, each to its own value, on the given element,
	 * and returns the value each place is then drawn with.
	 */
	const paint = (element: HTMLElement, blue: number) => {
		const names = Object.keys(initial);
		names.forEach((name, index) => element.style.setProperty(name, `rgb(${index + 1}, 2, ${blue})`));
		return places.map(({name}) => `rgb(${names.indexOf(name) + 1}, 2, ${blue})`);
	};
	/** mixed returns a color at the given opacity, as the page computes color-mix with transparent. */
	const mixed = (value: string, percent: number) => {
		const probe = document.createElement("div");
		probe.style.color = `color-mix(in srgb, ${value} ${percent}%, transparent)`;
		document.body.append(probe);
		const result = getComputedStyle(probe).color;
		probe.remove();
		return result;
	};

	it("are those the page sets around the viewer or on it", async () => {
		// The viewer is drawn inside container.
		const around = paint(container, 3);
		await mount(marked);
		expect(drawn()).toEqual(around);
		const on = paint(container.querySelector<HTMLElement>(".mdl-viewer"), 4);
		expect(drawn()).toEqual(on);
	});

	it("are the viewer's own when the page sets none", async () => {
		await mount(marked);
		expect(drawn()).toEqual(places.map(({name}) => initial[name]));
	});

	it("draw the menu, whose entry with the keyboard shows an outline", async () => {
		container.style.setProperty("--mdl-text", "rgb(1, 2, 3)");
		container.style.setProperty("--mdl-accent", "rgb(4, 5, 6)");
		await mount({...marked, contextActions: () => [{label: "Ask", onSelect: () => {}}]});
		key(container.querySelector<HTMLElement>(".mdl-viewer"), "Enter");
		const menu = getComputedStyle(container.querySelector(".mdl-menu"));
		const entry = container.querySelector<HTMLButtonElement>(".mdl-menu button");
		expect(document.activeElement).toBe(entry);
		expect(menu.borderTopColor).toBe(mixed("rgb(1, 2, 3)", 16));
		expect(getComputedStyle(entry).backgroundColor).toBe(mixed("rgb(4, 5, 6)", 12));
		expect(getComputedStyle(entry).outlineStyle).toBe("solid");
		expect(getComputedStyle(entry).outlineColor).toBe("rgb(4, 5, 6)");
	});
});

describe("highlight focus", () => {
	it("dims the rest of the current view only while there is a visible highlight", async () => {
		const ref = createRef<ModelViewerHandle>();
		const onSelect = vi.fn();
		const props = {
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			highlightedKeys: new Set(["orders", "place"]),
			onSelect,
		};
		await mount(props, ref);
		const svg = container.querySelector(".mdl-viewer > svg");
		expect(svg.classList.contains("mdl-dim-unhighlighted")).toBe(false);

		await mount({...props, dimUnhighlighted: true}, ref);
		expect(svg.classList.contains("mdl-dim-unhighlighted")).toBe(true);
		expect(node("or2").classList.contains("mdl-highlighted")).toBe(true);
		expect(container.querySelectorAll("g.edge.mdl-highlighted").length).toBe(1);
		click(node("db"));
		expect(onSelect).toHaveBeenLastCalledWith("db");
		expect(node("db").classList.contains("selected")).toBe(true);
		const interactive = svg.outerHTML;
		act(() => {
			expect(ref.current.exportSVG()).not.toContain("mdl-dim-unhighlighted");
			expect(svg.outerHTML).toBe(interactive);
		});
		expect(svg.classList.contains("mdl-dim-unhighlighted")).toBe(true);

		await mount({...props, dimUnhighlighted: true, highlightedKeys: new Set(["shop"])}, ref);
		expect(svg.classList.contains("mdl-dim-unhighlighted")).toBe(false);
		expect(container.querySelectorAll("g.mdl-highlighted").length).toBe(0);
	});
});

describe("moving nodes with the pointer", () => {
	const saved = {gateway: [0, 0], orders: [0, 400], db: [500, 400]};
	const viewer = () => container.querySelector<HTMLElement>(".mdl-viewer");
	const selectedIDs = (selector: string) => [...container.querySelectorAll(selector)].map(g => g.id.replace(/^g\d+-/, ""));
	/** selectedNodes reads the highlighted selection from the drawing. */
	const selectedNodes = () => selectedIDs("g.node.selected");
	/** selectedEdges reads which relationships are highlighted with the element selected at one of their ends. */
	const selectedEdges = () => selectedIDs("g.edge.selected").sort();
	/**
	 * pointer dispatches a pointer event as the browser sends it: from the
	 * mouse unless init says otherwise.
	 */
	const pointer = (target: EventTarget, type: string, x: number, y: number, init: PointerEventInit = {}) => {
		const event = new PointerEvent(type, {
			bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
			pointerId: 1, pointerType: "mouse", isPrimary: true, ...init,
		});
		target.dispatchEvent(event);
		return event;
	};
	/** finger dispatches a pointer event of the given finger; the first one down is the primary. */
	const finger = (target: EventTarget, type: string, x: number, y: number, id = 1, isPrimary = true) =>
		pointer(target, type, x, y, {pointerId: id, pointerType: "touch", isPrimary});
	/** classes returns what the page laid over the relationship with the given model ID. */
	const classes = (id: string) => {
		const edge = [...container.querySelectorAll("g.edge")].find(g => g.id.replace(/^g\d+-/, "") === id);
		return [...edge.classList].filter(name => name.startsWith("mdl-"));
	};
	const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });

	it("reports a move that ends outside the viewer and keeps the selected box and relationship styles", async () => {
		const onSaveLayout = vi.fn();
		const onSelect = vi.fn();
		await mount({
			layoutJson: layout("containers", saved), selectedKey: "orders", onSelect, onSaveLayout,
			highlightedKeys: new Set(["place"]), diffMarks: {query: "added"},
		});
		// The editor follows the drag over the whole document.
		act(() => {
			pointer(node("gw2"), "pointerdown", 10, 10);
			pointer(document, "pointermove", 60, 40);
			pointer(document, "pointermove", 110, 70);
		});
		await settle();
		// Still held: the relationships of the moving node were drawn again.
		expect(position("gw2")).not.toEqual([0, 0]);
		expect(selectedNodes()).toEqual(["or2"]);
		expect({place: classes("r1"), query: classes("r2")}).toEqual({place: ["mdl-highlighted"], query: ["mdl-diff-added"]});
		expect(onSaveLayout).not.toHaveBeenCalled();
		// Released over the page, outside the viewer.
		act(() => {
			pointer(document, "pointerup", 110, 70);
		});
		await settle();
		const [x, y] = position("gw2");
		expect(onSaveLayout.mock.calls).toEqual([["containers", {
			gateway: {x, y}, orders: {x: 0, y: 400}, db: {x: 500, y: 400},
		}]]);
		expect(onSelect).not.toHaveBeenCalled();
		expect(selectedNodes()).toEqual(["or2"]);
		expect({place: classes("r1"), query: classes("r2")}).toEqual({place: ["mdl-highlighted"], query: ["mdl-diff-added"]});
	});

	describe("with a layout from the page while the user holds a drag", () => {
		const context = {shop: {x: 700, y: 800}, customer: {x: 700, y: 1200}};
		const onDrawnItems = vi.fn();
		const layouts = {
			containers: {gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400}, "e-query": [{x: 300, y: 650}]},
			context,
		};
		const onSaveLayout = vi.fn();
		/** moved is the layout the page got for a first move, which it stores while the user goes on. */
		let moved: Record<string, unknown>;
		/** first counts the drawings up to the held drag. */
		let first: number;
		const give = (given: object, props: Partial<ModelViewerProps> = {}) =>
			mount({layoutJson: JSON.stringify({...layouts, ...given}), onSaveLayout, onDrawnItems, ...props});
		const bend = () => container.querySelector('[id*="-v-r2-"]');
		/** together selects every element with a box around them, from no selection, and returns one of them. */
		const together = () => {
			const svg = container.querySelector("svg");
			act(() => {
				svg.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
				pointer(svg, "pointerdown", -5000, -5000, {shiftKey: true});
				pointer(document, "pointermove", 5000, 5000, {shiftKey: true});
				pointer(document, "pointerup", 5000, 5000, {shiftKey: true});
			});
			return node("db");
		};
		const hold = (target: Element) => act(() => {
			pointer(target, "pointerdown", 500, 400);
			pointer(document, "pointermove", 560, 440);
		});
		const release = async () => {
			act(() => {
				pointer(document, "pointermove", 600, 480);
				pointer(document, "pointerup", 600, 480);
			});
			await settle();
		};

		beforeEach(async () => {
			onSaveLayout.mockClear();
			onDrawnItems.mockClear();
			await give({});
			hold(node("gw2"));
			await release();
			moved = onSaveLayout.mock.calls[0][1];
			first = drawingNumber();
		});

		it.each([
			{held: "an element", target: () => node("db"), changed: ["db"]},
			{held: "elements selected together", target: together, changed: ["db", "e-place", "e-query", "gateway", "orders"]},
			{held: "a bend", target: bend, changed: ["e-query"], selectedKey: "orders"},
		])("keeps the drag of $held when the page stores the move before it, or another view", async ({target, changed, selectedKey}) => {
			const props = {selectedKey};
			await give({}, props);
			const item = target();
			const selected = selectedNodes();
			const highlighted = selectedEdges();
			hold(item);
			expect(selectedEdges()).toEqual(highlighted);
			await give({containers: moved}, props);
			await give({containers: moved, context: {...context, shop: {x: 900, y: 800}}}, props);
			await release();
			expect(drawingNumber()).toBe(first);
			expect(selectedNodes()).toEqual(selected);
			expect(selectedEdges()).toEqual(highlighted);
			expect(onDrawnItems).toHaveBeenCalledTimes(1);
			expect(onSaveLayout).toHaveBeenCalledTimes(2);
			const layout = onSaveLayout.mock.calls[1][1];
			expect(Object.keys(layout).filter(name => JSON.stringify(layout[name]) !== JSON.stringify(moved[name])).sort()).toEqual(changed);
		});

		it("keeps the drag and the move before it when another view changes before the page stores that move", async () => {
			hold(node("db"));
			await give({context: {...context, shop: {x: 900, y: 800}}});
			await release();
			expect(drawingNumber()).toBe(first);
			expect(onSaveLayout).toHaveBeenCalledTimes(2);
			const layout = onSaveLayout.mock.calls[1][1];
			expect(layout.gateway).toEqual(moved.gateway);
			expect(layout.db).not.toEqual(moved.db);
			// Stored, then taken back by the page: its first layout is drawn again.
			await give({containers: layout});
			expect(drawingNumber()).toBe(first);
			await give({});
			expect(drawingNumber()).toBe(first + 1);
			expect([position("gw2"), position("db")]).toEqual([[0, 0], [500, 400]]);
		});

		it.each<{end: string; given: () => object; props?: Partial<ModelViewerProps>; shown: () => unknown; at: unknown}>([
			{
				end: "another place for an element of the view",
				given: () => ({containers: {...moved, db: {x: 900, y: 900}}}), shown: () => position("db"), at: [900, 900],
			},
			{end: "no layout for the view", given: () => ({containers: undefined}), shown: () => position("gw2"), at: [0, 0]},
			{end: "another view", given: () => ({containers: moved}), props: {viewKey: "context"}, shown: () => position("s1"), at: [700, 800]},
		])("draws $end instead of the drag", async ({given, props, shown, at}) => {
			hold(node("db"));
			await give(given(), props);
			await release();
			expect(drawingNumber()).toBe(first + 1);
			expect(shown()).toEqual(at);
			expect(onSaveLayout).toHaveBeenCalledTimes(1);
		});

		it("puts everything back when the drag is taken away, also a proposal when the view is drawn again", async () => {
			const proposed = {elements: [{key: "notifier", name: "Notifier", kind: "container" as const}], relationships: [] as never[]};
			await give({containers: moved}, {proposed});
			const places = () => ["db", "proposed:notifier"].map(position);
			const before = places();
			for (const id of ["db", "proposed:notifier"]) {
				hold(node(id));
				// A new text for the layout that is drawn: the same names in another order.
				moved = Object.fromEntries(Object.entries(moved).reverse());
				await give({containers: moved}, {proposed});
				act(() => { pointer(document, "pointercancel", 560, 440); });
				await settle();
				expect(places()).toEqual(before);
			}
			const renamed = model();
			renamed.model.softwareSystems[0].name = "Store";
			await give({containers: moved}, {proposed, modelJson: JSON.stringify(renamed)});
			expect(places()).toEqual(before);
			expect(onSaveLayout).toHaveBeenCalledTimes(1);
		});
	});

	it("keeps the nodes the user selected together selected when the pointer is released", async () => {
		await mount({layoutJson: layout("containers", saved), badges: {gateway: {label: "Checked", tone: "success"}}});
		const svg = container.querySelector("svg");
		// Shift and a drag over empty space select every node under the box.
		act(() => {
			pointer(svg, "pointerdown", -5000, -5000, {shiftKey: true});
			pointer(document, "pointermove", 0, 0, {shiftKey: true});
			pointer(document, "pointermove", 5000, 5000, {shiftKey: true});
			pointer(document, "pointerup", 5000, 5000, {shiftKey: true});
		});
		await settle();
		expect(selectedNodes().sort()).toEqual(["db", "gw2", "or2"]);
	});

	it.each([
		{first: "nothing else happened", dragged: []},
		{first: "an element outside the selection moved", dragged: ["db"]},
	])("moves only the element the page selects after a click on a bend, when $first", async ({dragged}) => {
		const start = {gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400}, "e-query": [{x: 300, y: 650}]};
		const onSaveLayout = vi.fn();
		const show = (selectedKey: string) =>
			mount({layoutJson: JSON.stringify({containers: start}), selectedKey, onSaveLayout});
		const drag = (target: Element) => {
			pointer(target, "pointerdown", 10, 10);
			pointer(document, "pointermove", 60, 40);
		};
		// The page already shows the relationship, so the click changes nothing there.
		await show("query");
		act(() => {
			const bend = container.querySelector('[id*="-v-r2-"]');
			pointer(bend, "pointerdown", 300, 650);
			pointer(document, "pointerup", 300, 650);
			pointer(bend, "click", 300, 650);
		});
		for (const id of dragged) {
			act(() => {
				drag(node(id));
				pointer(document, "pointerup", 60, 40);
			});
			expect(onSaveLayout.mock.lastCall[1]["e-query"]).toEqual(start["e-query"]);
		}
		await show("gateway");
		const before = onSaveLayout.mock.lastCall?.[1] ?? start;
		const saves = onSaveLayout.mock.calls.length;
		// A second pointer takes the drag back, and the next one moves the same element.
		act(() => {
			drag(node("gw2"));
			pointer(document, "pointerdown", 200, 200, {pointerId: 2, isPrimary: false});
		});
		expect(position("gw2")).toEqual([0, 0]);
		expect(onSaveLayout).toHaveBeenCalledTimes(saves);
		act(() => {
			drag(node("gw2"));
			pointer(document, "pointerup", 60, 40);
		});
		const [x, y] = position("gw2");
		expect([x, y]).not.toEqual([0, 0]);
		expect(onSaveLayout).toHaveBeenCalledTimes(saves + 1);
		expect(onSaveLayout.mock.lastCall[1]).toEqual({...before, gateway: {x, y}});
	});

	it("leaves a finger to the page, which scrolls with it, while the page does not save the layout", async () => {
		await mount({layoutJson: layout("containers", saved)});
		expect(viewer().classList.contains("mdl-arranging")).toBe(false);
		let pressed: PointerEvent;
		act(() => {
			pressed = finger(node("gw2"), "pointerdown", 10, 10);
			finger(document, "pointermove", 60, 40);
			finger(document, "pointerup", 60, 40);
		});
		await settle();
		expect(pressed.defaultPrevented).toBe(false);
		expect(position("gw2")).toEqual([0, 0]);
	});

	it("lets a finger move nodes once the page saves the layout, and not after, without drawing again", async () => {
		const onSaveLayout = vi.fn();
		const drag = () => act(() => {
			finger(node("gw2"), "pointerdown", 10, 10);
			finger(document, "pointermove", 60, 40);
			finger(document, "pointerup", 60, 40);
		});
		await mount({layoutJson: layout("containers", saved)});
		const first = drawingNumber();
		await mount({layoutJson: layout("containers", saved), onSaveLayout});
		expect(viewer().classList.contains("mdl-arranging")).toBe(true);
		drag();
		await settle();
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
		const moved = position("gw2");
		expect(moved).not.toEqual([0, 0]);
		// The page stores the layout and stops saving it.
		await mount({layoutJson: JSON.stringify({containers: onSaveLayout.mock.calls[0][1]})});
		expect(viewer().classList.contains("mdl-arranging")).toBe(false);
		drag();
		await settle();
		expect(position("gw2")).toEqual(moved);
		expect(drawingNumber()).toBe(first);
	});

	// Each interruption takes the pointer from a finger that is dragging
	// the gateway: a second finger, which zooms the page, or the browser.
	const interruptions: Record<string, () => void> = {
		"a second finger outside the diagram": () => {
			finger(document.body, "pointerdown", 300, 300, 2, false);
			finger(document, "pointermove", 160, 100);
			finger(document, "pointerup", 160, 100);
			finger(document, "pointerup", 300, 300, 2, false);
		},
		"a second finger on a node": () => {
			finger(node("or2"), "pointerdown", 300, 300, 2, false);
			finger(document, "pointermove", 350, 350, 2, false);
			finger(document, "pointermove", 160, 100);
			finger(document, "pointerup", 160, 100);
			finger(document, "pointerup", 350, 350, 2, false);
		},
		"the browser": () => {
			finger(document, "pointercancel", 110, 70);
			finger(document, "pointermove", 160, 100);
		},
	};
	for (const [by, interrupt] of Object.entries(interruptions)) {
		it(`puts back a drag of one finger taken over by ${by}, and moves with the next finger`, async () => {
			const onSaveLayout = vi.fn();
			const onSelect = vi.fn();
			// The automatic layout also places the routes, the labels and the
			// group boxes, which a move clears.
			const layOut = graphLayout.autoLayout;
			const placing = vi.spyOn(graphLayout, "autoLayout").mockImplementationOnce(async (graph, options) => ({
				...await layOut(graph, options),
				groups: [...graph.groupsMap.keys()].map(id => ({
					id,
					bounds: {x: -150, y: -120, width: 1150, height: 240},
					titleBounds: {x: -140, y: -110, width: 40, height: 16},
				})),
				edges: [{
					id: "r1",
					sections: [[{x: 50, y: 0}, {x: 200, y: -60}, {x: 350, y: 0}]],
					labelBounds: {x: 180, y: -90, width: 40, height: 16},
				}],
			}));
			await mount({
				onSaveLayout, onSelect, selectedKey: "orders", highlightedKeys: new Set(["place"]),
				badges: {gateway: {label: "Checked", tone: "success"}},
			});
			placing.mockRestore();
			const drawn = container.querySelector("svg").innerHTML;
			const start = position("gw2");
			act(() => {
				finger(node("gw2"), "pointerdown", 10, 10);
				finger(document, "pointermove", 60, 40);
				finger(document, "pointermove", 110, 70);
			});
			// The badge of the gateway followed it.
			await settle();
			expect(position("gw2")).not.toEqual(start);
			expect(selectedNodes()).toEqual(["or2"]);
			act(interrupt);
			expect(container.querySelector("svg").innerHTML).toBe(drawn);
			expect(classes("r1")).toEqual(["mdl-highlighted"]);
			await settle();
			expect(onSaveLayout).not.toHaveBeenCalled();
			// Once every finger is lifted, the next one drags again.
			act(() => {
				finger(node("gw2"), "pointerdown", 10, 10, 3);
				finger(document, "pointermove", 60, 40, 3);
				finger(document, "pointerup", 60, 40, 3);
			});
			await settle();
			expect(onSaveLayout).toHaveBeenCalledTimes(1);
			expect(onSelect).not.toHaveBeenCalled();
			expect(selectedNodes()).toEqual(["or2"]);
			const [x, y] = position("gw2");
			expect(onSaveLayout.mock.calls[0][1].gateway).toEqual({x, y});
		});
	}

	// A sequence and a view of names only have no layout to save.
	const unsaved: Record<string, Partial<ModelViewerProps>> = {
		"a sequence": {viewKey: "flow", presentation: "sequence"},
		"a view of names only": {nameOnly: true},
	};
	for (const [what, options] of Object.entries(unsaved)) {
		it(`leaves a finger to the page over ${what}, which stays as drawn when a pan of the mouse is taken back`, async () => {
			const sample = model();
			// Both containers of the flow belong to the shop, which groups them.
			sample.views.dynamicViews.push({
				...sample.views.containerViews[0], key: "flow",
				relationships: [{id: "r1", order: "1", description: "Starts work"}, {id: "r3", order: "2"}],
			});
			const failures: string[] = [];
			const failed = (event: ErrorEvent) => { failures.push(event.message); };
			window.addEventListener("error", failed);
			await mount({modelJson: JSON.stringify(sample), onSaveLayout: vi.fn(), ...options});
			expect(viewer().classList.contains("mdl-arranging")).toBe(false);
			const svg = container.querySelector("svg");
			const drawn = svg.innerHTML;
			let pressed: PointerEvent;
			act(() => {
				pressed = finger(svg, "pointerdown", 10, 10, 5);
				finger(document, "pointerup", 10, 10, 5);
				pointer(svg, "pointerdown", 10, 10);
				pointer(document, "pointermove", 60, 40);
				finger(document.body, "pointerdown", 300, 300, 6);
			});
			window.removeEventListener("error", failed);
			expect(pressed.defaultPrevented).toBe(false);
			expect(failures).toEqual([]);
			expect(svg.innerHTML).toBe(drawn);
		});
	}

	it("lets a pen move nodes as the mouse does, whether or not the page saves the layout", async () => {
		await mount({layoutJson: layout("containers", saved)});
		const pen = {pointerId: 4, pointerType: "pen"};
		act(() => {
			pointer(node("gw2"), "pointerdown", 10, 10, pen);
			pointer(document, "pointermove", 60, 40, pen);
			pointer(document, "pointerup", 60, 40, pen);
		});
		expect(position("gw2")).not.toEqual([0, 0]);
		expect(selectedNodes()).toEqual([]);
	});

	it("reports a tap once and the click that ends a drag not at all, and keeps the selection shown while it pans", async () => {
		const onSelect = vi.fn();
		await mount({layoutJson: layout("containers", saved), selectedKey: "orders", onSelect});
		act(() => {
			finger(node("gw2"), "pointerdown", 10, 10, 5);
			finger(document, "pointerup", 10, 10, 5);
			node("gw2").dispatchEvent(new PointerEvent("click", {bubbles: true, cancelable: true, detail: 1, pointerId: 5}));
		});
		expect(onSelect.mock.calls).toEqual([["gateway"]]);
		// The keys of the viewer work from here on.
		expect(document.activeElement).toBe(viewer());
		await mount({layoutJson: layout("containers", saved), selectedKey: "gateway", onSelect});
		const svg = container.querySelector("svg");
		act(() => {
			pointer(svg, "pointerdown", 10, 10);
			pointer(document, "pointermove", 60, 40);
			pointer(document, "pointerup", 60, 40);
			svg.dispatchEvent(new PointerEvent("click", {bubbles: true, cancelable: true, detail: 1, pointerId: 1}));
		});
		expect(onSelect).toHaveBeenCalledTimes(1);
		expect(node("gw2").classList.contains("selected")).toBe(true);
	});

	it("saves a drag finished on the old drawing while the page switches views", async () => {
		const onSaveLayout = vi.fn();
		function Page({viewKey}: {viewKey: string}) {
			const layoutJson = JSON.stringify({
				containers: {...JSON.parse(layout("containers", saved)).containers, absent: {x: 1, y: viewKey === "context" ? 2 : 0}},
				context: {shop: {x: 300, y: 20}, customer: {x: 20, y: 20}, absent: {x: 8, y: 9}},
			});
			React.useLayoutEffect(() => {
				if (viewKey === "context") {
					pointer(document, "pointerup", 80, 70);
				}
			}, [viewKey]);
			return <ModelViewer {...props({viewKey, layoutJson, onSaveLayout})} />;
		}
		await act(async () => { root.render(<Page viewKey="containers" />); });
		act(() => {
			pointer(node("gw2"), "pointerdown", 10, 10);
			pointer(document, "pointermove", 80, 70);
		});
		const [x, y] = position("gw2");
		expect([x, y]).not.toEqual([0, 0]);
		await act(async () => { root.render(<Page viewKey="context" />); });
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
		expect(onSaveLayout).toHaveBeenCalledWith("containers", expect.objectContaining({gateway: {x, y}, absent: {x: 1, y: 2}}));
		expect(position("s1")).toEqual([300, 20]);
	});

	it("takes a drag back when the page changes the view, and tells nothing about it then or later", async () => {
		const onSaveLayout = vi.fn();
		const options = {layoutJson: layout("containers", saved), onSaveLayout};
		await mount(options);
		// The user panned the view: it is shown there again later.
		act(() => {
			finger(container.querySelector("svg"), "pointerdown", 10, 10);
			finger(document, "pointermove", 70, 45);
			finger(document, "pointerup", 70, 45);
		});
		const start = shown();
		act(() => {
			finger(node("gw2"), "pointerdown", 10, 10, 2);
			finger(document, "pointermove", 60, 40, 2);
			finger(document, "pointermove", 110, 70, 2);
		});
		expect(position("gw2")).not.toEqual([0, 0]);
		await mount({...options, viewKey: "context"});
		act(() => {
			finger(document, "pointermove", 160, 100, 2);
			finger(document, "pointerup", 160, 100, 2);
		});
		await mount(options);
		await settle();
		expect(position("gw2")).toEqual([0, 0]);
		expect(shown()).toEqual(start);
		expect(onSaveLayout).not.toHaveBeenCalled();
	});

	it("puts back a pan of one finger taken over by the browser", async () => {
		await mount({layoutJson: layout("containers", saved), onSaveLayout: vi.fn()});
		const start = shown();
		act(() => {
			finger(container.querySelector("svg"), "pointerdown", 10, 10);
			finger(document, "pointermove", 60, 40);
		});
		expect(shown()).toEqual({...start, left: start.left + 50, top: start.top + 30});
		act(() => {
			finger(document, "pointercancel", 60, 40);
		});
		expect(shown()).toEqual(start);
	});

	it("follows only the pointer that pressed, and reports where that one drops the node", async () => {
		const onSaveLayout = vi.fn();
		await mount({layoutJson: layout("containers", saved), onSaveLayout});
		act(() => {
			finger(node("gw2"), "pointerdown", 10, 10);
			finger(document, "pointermove", 60, 40);
		});
		const dragged = position("gw2");
		// A mouse and a pen pressed elsewhere before the finger was.
		act(() => {
			pointer(document, "pointermove", 400, 400, {pointerId: 8});
			pointer(document, "pointerup", 400, 400, {pointerId: 8});
			pointer(document, "pointercancel", 400, 400, {pointerId: 9, pointerType: "pen"});
		});
		await settle();
		expect(position("gw2")).toEqual(dragged);
		expect(onSaveLayout).not.toHaveBeenCalled();
		act(() => {
			finger(document, "pointermove", 110, 70);
			finger(document, "pointerup", 110, 70);
		});
		await settle();
		const [x, y] = position("gw2");
		expect([x, y]).not.toEqual(dragged);
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
		expect(onSaveLayout.mock.calls[0][1].gateway).toEqual({x, y});
	});
});

describe("a layout from the page", () => {
	const positions = {gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400}};
	const route = (id: string) => [...container.querySelectorAll("g.edge")]
		.find(g => g.id.replace(/^g\d+-/, "") === id).querySelector("path.edge").getAttribute("d");
	/** segments counts the straight parts of the route of a relationship. */
	const segments = (id: string) => (route(id).match(/L/g) ?? []).length;

	it("is drawn when it changes only a route, and not when it says what is drawn", async () => {
		await mount({layoutJson: JSON.stringify({containers: {...positions, "e-place": [{x: 150, y: 200}]}})});
		const first = drawingNumber();
		const routed = route("r1");
		// The same layout written another way: nothing to draw.
		await mount({layoutJson: JSON.stringify({containers: {"e-place": [{y: 200, x: 150}], db: positions.db, orders: positions.orders, gateway: positions.gateway}})});
		expect(drawingNumber()).toBe(first);
		// The page takes the route away and moves no node.
		await mount({layoutJson: JSON.stringify({containers: positions})});
		expect(drawingNumber()).toBeGreaterThan(first);
		expect(route("r1")).not.toBe(routed);
	});

	it("bends a relationship away from one the user routed between the same nodes", async () => {
		// "place" and "query" both go from the gateway to orders.
		await mount({layoutJson: JSON.stringify({containers: {...positions, "e-place": [{x: 150, y: 200}]}})});
		expect(segments("r2")).toBe(2);
		expect(segments("r3")).toBe(1); // alone between its nodes: straight
	});

	it("leaves straight a relationship whose bend point the user removed", async () => {
		await mount({layoutJson: JSON.stringify({containers: {...positions, "e-query-deleted": true}})});
		expect(segments("r2")).toBe(1);
		expect(segments("r1")).toBe(2);
	});
});

describe("the viewer's ref", () => {
	it("lays the view out again on request and reports the new positions", async () => {
		const onSaveLayout = vi.fn();
		const ref = createRef<ModelViewerHandle>();
		await mount({
			layoutJson: layout("containers", {gateway: [5000, 5000], orders: [5000, 5400], db: [5500, 5400]}),
			onSaveLayout,
		}, ref);
		await act(async () => { await ref.current.resetLayout(); });
		expect(onSaveLayout).toHaveBeenCalledTimes(1);
		const [viewKey, saved] = onSaveLayout.mock.calls[0];
		expect(viewKey).toBe("containers");
		expect(saved).toMatchObject({gateway: {x: 0, y: 0}, orders: {x: 400, y: 0}, db: {x: 800, y: 0}});
	});

	it("keeps what the page laid over relationships when they are drawn again", async () => {
		const ref = createRef<ModelViewerHandle>();
		await mount({
			layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]}),
			highlightedKeys: new Set(["place"]),
			diffMarks: {query: "added"},
			proposed: {
				elements: [{key: "notifier", name: "Notifier"}],
				relationships: [{key: "notify", sourceKey: "orders", destinationKey: "notifier", description: "Announces"}],
			},
		}, ref);
		const classes = (id: string) => {
			const edge = [...container.querySelectorAll("g.edge")].find(g => g.id.replace(/^g\d+-/, "") === id);
			return [...edge.classList].filter(name => name.startsWith("mdl-"));
		};
		const before = {place: classes("r1"), query: classes("r2"), notify: classes("proposed:notify")};
		expect(before).toEqual({place: ["mdl-highlighted"], query: ["mdl-diff-added"], notify: ["mdl-proposed"]});
		// Laying the view out again draws every relationship again.
		await act(async () => { await ref.current.resetLayout(); });
		expect({place: classes("r1"), query: classes("r2"), notify: classes("proposed:notify")}).toEqual(before);
	});

	it("reports the layout it was given, routes included, so that storing it loses nothing", async () => {
		const onSaveLayout = vi.fn();
		const ref = createRef<ModelViewerHandle>();
		// A layout made in the mdl editor: positions, and a route the user
		// shaped for the relationship keyed "place".
		const given = {
			gateway: {x: 0, y: 0}, orders: {x: 0, y: 400}, db: {x: 500, y: 400},
			"e-place": [{x: 150, y: 200}],
		};
		await mount({layoutJson: JSON.stringify({containers: given}), onSaveLayout}, ref);
		await act(async () => { await ref.current.resetLayout(); });
		const [, saved] = onSaveLayout.mock.calls[0];
		expect(saved["e-place"]).toMatchObject([{x: 150, y: 200}]);
		// What the page stored draws the same diagram again.
		await mount({layoutJson: JSON.stringify({containers: saved})}, ref);
		expect(position("gw2")).toEqual([saved.gateway.x, saved.gateway.y]);
	});
});

describe("drawing lifecycle", () => {
	it("reports only changed items to a page that stores the result and passes inline overlays", async () => {
		const onReport = vi.fn();
		const ref = createRef<ModelViewerHandle>();
		const options = props({layoutJson: layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})});
		function Page({mark}: {mark: "added" | "changed"}) {
			const [items, setItems] = React.useState<readonly DrawnItem[] | null>(null);
			return <>
				<output>{items?.find(item => item.key === "place")?.diffMark}</output>
				<ModelViewer {...options} ref={ref} diffMarks={{place: mark}} highlightedKeys={new Set(["place"])}
					onDrawnItems={items => {
						onReport(items);
						// Bound the test if saving the report triggers another identical report.
						if (onReport.mock.calls.length < 6) {
							setItems(items);
						}
					}} />
			</>;
		}
		const render = (mark: "added" | "changed") => act(async () => { root.render(<Page mark={mark} />); });
		await render("added");
		expect(container.querySelector("output").textContent).toBe("added");
		expect(onReport).toHaveBeenCalledTimes(1);
		const saved = onReport.mock.lastCall[0];
		expect(Object.isFrozen(saved)).toBe(true);
		expect(saved.every(Object.isFrozen)).toBe(true);
		await render("added");
		expect(onReport).toHaveBeenCalledTimes(1);
		act(() => { ref.current.exportSVG(); });
		expect(onReport).toHaveBeenCalledTimes(1);
		await render("changed");
		expect(container.querySelector("output").textContent).toBe("changed");
		expect(onReport).toHaveBeenCalledTimes(2);
		expect(saved).toContainEqual(expect.objectContaining({key: "place", diffMark: "added"}));
	});

	it("clears a removed drawing and reports only the latest replacement even under the same key", async () => {
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		await mount({onDrawnItems});
		const original = latestDrawnItems(onDrawnItems);
		expect(original).toContainEqual(expect.objectContaining({key: "gateway", kind: "node"}));
		const fonts = pauseDrawing();
		Object.defineProperty(document, "fonts", {configurable: true, value: {ready: fonts.ready}});
		await mount({onDrawnItems, nameOnly: true});
		expect(onDrawnItems.mock.calls).toEqual([[original], [null]]);
		await mount({onDrawnItems, modelJson: "{"});
		expect(container.querySelector('[role="alert"]')).not.toBeNull();
		expect(onDrawnItems.mock.calls).toEqual([[original], [null]]);
		await mount({onDrawnItems});
		const replacement = latestDrawnItems(onDrawnItems);
		expect(replacement).toEqual(original);
		expect(replacement).not.toBe(original);
		await act(async () => { fonts.release(); await fonts.ready; });
		expect(onDrawnItems.mock.calls).toEqual([[original], [null], [replacement]]);
	});

	it.each(["sequence", "name-only"] as const)("keeps the detailed view when a superseded %s draw finishes waiting for fonts", async (mode) => {
		const fonts = pauseDrawing();
		Object.defineProperty(document, "fonts", {configurable: true, value: {ready: fonts.ready}});
		const sample = model();
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "flow",
			relationships: [{id: "r1", order: "1"}],
		});
		const options = props({modelJson: JSON.stringify(sample), viewKey: "flow"});
		await act(async () => {
			root.render(<ModelViewer {...options} nameOnly={mode === "name-only"}
				presentation={mode === "sequence" ? "sequence" : undefined} />);
		});
		expect(container.querySelector("svg")).toBeNull();

		await act(async () => {
			root.render(<ModelViewer {...options}
				layoutJson={layout("flow", {gateway: [0, 0], orders: [0, 400], db: [500, 400]})} />);
		});
		const detailed = container.querySelector(".mdl-viewer > svg");
		expect(detailed).not.toBeNull();
		expect(detailed.querySelector("g.node")).not.toBeNull();
		await act(async () => { fonts.release(); await fonts.ready; });

		expect(container.querySelector(".mdl-viewer > svg")).toBe(detailed);
		expect(container.querySelector('[role="alert"]')).toBeNull();
	});

	it("disposes an unfinished drawing when the viewer unmounts during automatic layout", async () => {
		const pending = pauseDrawing();
		const layOut = graphLayout.autoLayout;
		const layoutRead = vi.spyOn(graphLayout, "autoLayout").mockImplementationOnce(async (...args) => {
			await pending.ready;
			return layOut(...args);
		});
		try {
			await act(async () => { root.render(<ModelViewer {...props({})} />); });
			const unfinished = container.querySelector(".mdl-viewer > svg");
			expect(layoutRead).toHaveBeenCalledTimes(1);
			expect(unfinished).not.toBeNull();
			await act(async () => { root.render(null); });
			expect(unfinished.parentNode).toBeNull();
		} finally {
			await act(async () => { pending.release(); await pending.ready; });
			layoutRead.mockRestore();
		}
	});
});

describe("name-only views", () => {
	it("measures names, keeps relationships and exports the compact drawing", async () => {
		const sample = model();
		Object.assign(sample.model.softwareSystems[0].containers[0], {description: "Accepts orders"});
		const modelJson = JSON.stringify(sample);
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		const onSelect = vi.fn();
		const layoutJson = layout("containers", {gateway: [360, 0], orders: [0, 400], db: [500, 400]});
		const options = {modelJson, onSaveLayout, onSelect};
		await mount({...options, layoutJson}, ref);
		expect(position("gw2")).toEqual([360, 0]);
		expect(node("gw2").querySelector('[data-field="description"]')?.textContent).toBe("Accepts orders");
		expect(container.querySelectorAll('g.edge > text[data-field="label"]')).toHaveLength(3);
		expect(node("gw2").querySelector(".nodeBorder").getAttribute("width")).toBe("280");

		await mount({...options, nameOnly: true}, ref);
		const title = node("gw2").querySelector('[data-field="name"]');
		expect(title.textContent).toBe("Gateway");
		expect(node("gw2").querySelectorAll("text")).toHaveLength(1);
		expect(node("gw2").querySelector(".nodeBorder").getAttribute("width")).toBe("116");
		expect(node("gw2").querySelector(".nodeBorder").getAttribute("height")).toBe("60");
		expect(node("or2").querySelector(".nodeBorder").getAttribute("width")).toBe("140");
		expect(container.querySelectorAll("g.edge > path")).toHaveLength(3);
		expect(container.querySelectorAll("g.edge > text, g.edge > rect")).toHaveLength(0);
		click(node("gw2"));
		expect(onSelect).toHaveBeenLastCalledWith("gateway");

		await act(async () => { await ref.current.resetLayout(); });
		expect(onSaveLayout).not.toHaveBeenCalled();
		let svg: string;
		act(() => { svg = ref.current.exportSVG(); });
		const exported = new DOMParser().parseFromString(svg, "image/svg+xml");
		expect(exported.querySelector('g.node[id="gw2"] text')?.textContent).toBe("Gateway");
		expect(exported.querySelectorAll("g.edge > text, g.edge > rect")).toHaveLength(0);
		expect(JSON.parse(exported.querySelector('script[type="application/json"]').textContent)).not.toHaveProperty("layout");

		await mount({...options, layoutJson}, ref);
		expect(position("gw2")).toEqual([360, 0]);
		expect(node("gw2").querySelector('[data-field="description"]')?.textContent).toBe("Accepts orders");
	});

	it("refuses a saved arrangement for the selected view", async () => {
		const layoutJson = layout("containers", {gateway: [0, 0], orders: [0, 400], db: [500, 400]});
		await mount({layoutJson, nameOnly: true});
		expect(container.textContent).toMatch(/name-only.*saved layout/i);
		expect(container.querySelector("svg")).toBeNull();

		const sample = model();
		sample.views.systemLandscapeViews[0].key = "constructor";
		await mount({modelJson: JSON.stringify(sample), layoutJson, viewKey: "constructor", nameOnly: true});
		expect(container.querySelectorAll("g.nodes > g.node").length).toBeGreaterThan(0);
	});
});

describe("relationship arrowheads", () => {
	it.each<{view: string; presentation?: ModelViewerProps["presentation"]}>([
		{view: "spatial"},
		{view: "sequence", presentation: "sequence"},
	])("keep their authored sizes on a marked $view relationship", async ({presentation}) => {
		const sample = model();
		sample.model.softwareSystems[0].containers[0].relationships[1].tags += ",Thick";
		sample.model.softwareSystems[0].containers[1].relationships[0].tags += ",Thick";
		sample.views.styles.relationships.push({tag: "Thick", thickness: 4});
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "flow",
			relationships: [{id: "r1", order: "1"}, {id: "r2", order: "2"}, {id: "r3", order: "3"}],
		});
		const options = {modelJson: JSON.stringify(sample), viewKey: "flow", presentation};
		await mount(options);
		const arrowheads = () => [...container.querySelectorAll("g.edges > g.edge > path.edge")].map(path => {
			const target = path.getAttribute("marker-end").slice(5, -1);
			const marker = document.getElementById(target);
			expect(marker.getAttribute("markerUnits")).toBe("userSpaceOnUse");
			expect(marker.getAttribute("markerWidth")).toBe(marker.getAttribute("markerHeight"));
			expect(marker.querySelector("path").getAttribute("fill")).toBe("context-stroke");
			return marker;
		});
		const ordinary = arrowheads();
		expect(ordinary.map(marker => Number(marker.getAttribute("markerHeight")))).toEqual([16, 32, 32]);
		expect(ordinary[1]).toBe(ordinary[2]);

		await mount({...options, selectedKey: "place", highlightedKeys: new Set(["query"]),
			diffMarks: {r3: "changed"}});
		expect(container.querySelector("g.edges > g.mdl-selected")).not.toBeNull();
		expect(container.querySelector("g.edges > g.mdl-highlighted")).not.toBeNull();
		expect(container.querySelector("g.edges > g.mdl-diff-changed")).not.toBeNull();
		arrowheads().forEach((marker, index) => expect(marker).toBe(ordinary[index]));
	});

	it("keep a valid position for every width of line", () => {
		const positions = [...defs("", [0, 2, 42]).matchAll(/refX="([^"]*)"/g)].map(([, position]) => position);
		expect(positions).toEqual(["9", "9", "9"]);
	});

	// Chrome turns an arrowhead to the right when its line ends in two equal points.
	it.each([
		{end: "with a bend at the same point", points: [{x: 0, y: 0}, {x: 0, y: 400}, {x: 0, y: 400}], path: "M0,0 L0,400"},
		{end: "with a bend a rounding error away", points: [{x: 0.3, y: 0}, {x: 0.1 + 0.2, y: 400}, {x: 0.3, y: 400}], path: "M0.3,0 L0.3,400"},
		{end: "just after a bend", points: [{x: 0, y: 0}, {x: 0, y: 400}, {x: 0.01, y: 400}], path: "M0,0 L0,400 L0.01,400"},
		{end: "just after a bend and far from where it starts", points: [{x: 1e8, y: 0}, {x: 0, y: -50}, {x: 0, y: 0}, {x: 5, y: 0}], path: "M100000000,0 L0,-50 L0,0 L5,0"},
		{end: "after repeating an earlier bend", points: [{x: 0, y: 0}, {x: 0, y: 9}, {x: 0, y: 9}, {x: 0, y: 400}], path: "M0,0 L0,9 L0,9 L0,400"},
		{end: "where it starts", points: [{x: 0, y: 400}, {x: 0, y: 400}], path: "M0,400 L0,400"},
	])("follow a line that ends $end", ({points, path}) => {
		expect(createEdgePath(points)).toBe(path);
	});
});

describe("sequence presentation", () => {
	it("uses ordered links and common viewer keys while ignoring the spatial layout", async () => {
		const sample = model();
		sample.model.softwareSystems[0].containers[0].relationships[1].interactionStyle = "Asynchronous";
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "flow",
			relationships: [
				{id: "r1", order: "3", description: "Retries"},
				{id: "r1", order: "1", description: "Starts"},
				{id: "r2", order: "2.10", description: "Notifies"},
				{id: "r2", order: "2.2", description: "Checks status"},
				{id: "r3", order: "2.2", description: "Returns status", response: true},
			],
		});
		const ref = createRef<ModelViewerHandle>();
		const onSaveLayout = vi.fn();
		const onSelect = vi.fn();
		const layoutJson = layout("flow", {gateway: [600, 0], orders: [0, 400], db: [500, 400]});
		const props = {modelJson: JSON.stringify(sample), viewKey: "flow", layoutJson, onSaveLayout, onSelect};
		await mount({...props, nameOnly: true, presentation: "sequence", highlightedKeys: new Set(["step:place:3:1"])}, ref);
		const edges = [...container.querySelectorAll("g.edges > g.edge")];
		expect(edges.map(edge => [
			edge.querySelector(".sequence-step-badge text[data-field='order']").textContent,
			edge.querySelector("text[data-field='label']").textContent,
		])).toEqual([
			["1", "Starts"],
			["2.2", "Checks status"],
			["2.2", "Returns status"],
			["2.10", "Notifies"],
			["3", "Retries"],
		]);
		expect(edges.map(edge => edge.querySelector("title").textContent)).toEqual([
			"1 Starts", "2.2 Checks status", "2.2 Returns status", "2.10 Notifies", "3 Retries",
		]);
		// Single-digit step badges are circles; wider dotted orders expand into pills.
		const singlePill = edges[0].querySelector(".sequence-step-badge rect");
		const dottedPill = edges[3].querySelector(".sequence-step-badge rect");
		expect(Number(singlePill.getAttribute("width"))).toBe(Number(singlePill.getAttribute("height")));
		expect(Number(singlePill.getAttribute("rx"))).toBe(Number(singlePill.getAttribute("height")) / 2);
		expect(Number(dottedPill.getAttribute("width"))).toBeGreaterThan(Number(dottedPill.getAttribute("height")));
		expect(singlePill.getAttribute("fill")).toBe("var(--mdl-accent, #2563eb)");
		expect(edges[2].querySelector(".sequence-step-badge rect").getAttribute("fill")).toBe("var(--mdl-neutral, #475569)");
		// Selecting a participant node highlights connected paths without stroking nested step badge pills.
		click(node("gw2"));
		expect(edges[0].classList.contains("selected")).toBe(true);
		expect(getComputedStyle(singlePill).stroke).toBe("none");
		expect(edges[2].getAttribute("data-from")).toBe("db");
		expect(edges[2].getAttribute("data-to")).toBe("or2");
		expect(container.querySelector("g.sequence-band text").textContent).toBe("2.2 · At the same time");
		expect(edges[0].querySelector("path").hasAttribute("stroke-dasharray")).toBe(false);
		expect(edges[1].querySelector("path").hasAttribute("stroke-dasharray")).toBe(true);
		expect(edges[2].querySelector("path").getAttribute("opacity")).toBe("0.65");
		expect(edges[4].classList.contains("mdl-highlighted")).toBe(true);
		click(edges[4].querySelector(".sequence-step-badge rect"));
		expect(onSelect).toHaveBeenLastCalledWith("step:place:3:1");
		expect(position("gw2")).not.toEqual([600, 0]);
		await act(async () => { await ref.current.resetLayout(); });
		expect(onSaveLayout).not.toHaveBeenCalled();
		let svg: string;
		act(() => { svg = ref.current.exportSVG(); });
		const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
		expect(JSON.parse(doc.querySelector('script[type="application/json"]').textContent)).not.toHaveProperty("layout");

		await mount({...props, layoutJson: "{unreadable", presentation: "sequence"}, ref);
		expect(container.querySelector("g.sequence-band")).not.toBeNull();
		expect(container.querySelector('[role="alert"]')).toBeNull();

		await mount(props, ref);
		expect(position("gw2")).toEqual([600, 0]);
		expect(container.querySelector("g.sequence-band")).toBeNull();
	});

	it("draws the number and both participants for one step with no label", async () => {
		const sample = model();
		const relationship = sample.model.softwareSystems[0].containers[1].relationships[0];
		relationship.description = "";
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "single",
			relationships: [{id: "r3", order: "1"}],
		});
		await mount({modelJson: JSON.stringify(sample), viewKey: "single", presentation: "sequence"});
		expect(container.querySelectorAll("g.nodes > g.node")).toHaveLength(2);
		expect(node("db").querySelector("text[data-field=name]").textContent).toBe("Orders Database");
		const edge = container.querySelector("g.edges > g.edge");
		expect(edge.querySelector(".sequence-step-badge text[data-field='order']").textContent).toBe("1");
		expect(edge.querySelector("text[data-field='label']")).toBeNull();
		expect(edge.querySelector("title").textContent).toBe("1");
	});

	it("draws a note-only participant and marks and selects the shared-order note by key", async () => {
		const sample = model();
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "flow",
			relationships: [{id: "r1", order: "1"}, {id: "r3", order: "2"}],
			notes: [{elementId: "cu", order: "2", text: "Checks the confirmation"}],
		});
		const onSelect = vi.fn();
		const ref = createRef<ModelViewerHandle>();
		const noteKey = "note:customer:2:1";
		const onDrawnItems = vi.fn<DrawnItemsReport>();
		const props = {modelJson: JSON.stringify(sample), viewKey: "flow", onSelect, onDrawnItems};
		await mount({...props, presentation: "sequence", highlightedKeys: new Set([noteKey]),
			diffMarks: {[noteKey]: "changed"}}, ref);
		const note = container.querySelector("g.sequence-note");
		expect(node("cu").querySelector("text").textContent).toBe("Customer");
		expect(note.id.endsWith(noteKey)).toBe(true);
		expect(note.querySelector(".sequence-step-badge text[data-field='order']").textContent).toBe("2");
		expect(note.querySelector("text[data-field='label']").textContent).toBe("Checks the confirmation");
		expect(note.getAttribute("aria-label")).toBe("2 Checks the confirmation");
		expect(note.classList.contains("mdl-highlighted")).toBe(true);
		expect(note.classList.contains("mdl-diff-changed")).toBe(true);
		expect(latestDrawnItems(onDrawnItems).find(item => item.key === noteKey)).toMatchObject({
			kind: "note", diffMark: "changed", highlighted: true,
		});
		expect(note.querySelector("path")).toBeNull();
		expect(container.querySelector("g.sequence-band text").textContent).toBe("2 · At the same time");
		click(note.querySelector(".sequence-step-badge rect"));
		expect(note.classList.contains("mdl-selected")).toBe(true);
		expect(onSelect).toHaveBeenLastCalledWith(noteKey);
		key(container.querySelector(".mdl-viewer"), "ArrowLeft");
		expect(onSelect).toHaveBeenLastCalledWith("r3");

		let svg: string;
		act(() => { svg = ref.current.exportSVG(); });
		const exported = new DOMParser().parseFromString(svg, "image/svg+xml");
		expect(exported.querySelector("g.sequence-note").id).toBe(noteKey);
		expect(exported.querySelector("g.sequence-note").classList.contains("mdl-diff-changed")).toBe(false);

		await mount(props, ref);
		expect(container.querySelector("g.sequence-note")).toBeNull();
		expect(container.querySelector("g.node[id$='-cu']")).toBeNull();
	});

	it("draws separately selectable notes sharing an order, with or without a message", async () => {
		const sample = model();
		const notes = [
			{elementId: "or2", order: "3", text: "Checks the address"},
			{elementId: "or2", order: "3", text: "Reviews the payment"},
			{elementId: "db", order: "3", text: "Counts the stored records"},
			{elementId: "or2", order: "1", text: "Opens the order"},
		];
		sample.views.dynamicViews.push(
			{key: "mixed", relationships: [{id: "r1", order: "3"}], notes},
			{key: "local", notes},
		);
		const onSelect = vi.fn();
		const keys = ["note:orders:1:1", "note:orders:3:1", "note:orders:3:2", "note:db:3:1"];
		for (const [viewKey, arrows] of [["mixed", 1], ["local", 0]] as const) {
			await mount({modelJson: JSON.stringify(sample), viewKey, presentation: "sequence", onSelect});
			const rows = [...container.querySelectorAll("g.sequence-note")];
			expect(rows.map(row => row.id.replace(/^g[0-9]+-/, ""))).toEqual(keys);
			expect(container.querySelectorAll("g.edges > g.edge")).toHaveLength(arrows);
			const bands = [...container.querySelectorAll(".sequence-band")];
			expect(bands).toHaveLength(1);
			expect(bands[0].querySelector("text").textContent).toBe("3 · At the same time");
			const bandTop = Number(bands[0].querySelector("rect").getAttribute("y"));
			const positions = rows.map(row => Number(row.querySelector("rect").getAttribute("y")));
			expect(positions[0]).toBeLessThan(bandTop);
			expect(positions[1]).toBeGreaterThan(bandTop);
			expect(positions[1]).toBeLessThan(positions[2]);
			expect(positions[2]).toBeLessThan(positions[3]);
			for (const [index, row] of rows.entries()) {
				click(row.querySelector("rect"));
				expect(onSelect).toHaveBeenLastCalledWith(keys[index]);
			}
		}
	});

	it("draws a flow with only local notes", async () => {
		const sample = model();
		sample.views.dynamicViews.push({
			key: "local", notes: [
				{elementId: "or2", order: "2", text: "Records the result"},
				{elementId: "or2", order: "1", text: "Evaluates the request"},
			],
		});
		await mount({modelJson: JSON.stringify(sample), viewKey: "local", presentation: "sequence"});
		const lifelines = container.querySelectorAll(".sequence-lifeline");
		expect(lifelines).toHaveLength(1);
		expect(container.querySelectorAll("g.edges > g.edge")).toHaveLength(0);
		const notes = [...container.querySelectorAll("g.sequence-note")];
		expect(notes.map(note => [
			note.querySelector(".sequence-step-badge text[data-field='order']").textContent,
			note.querySelector("text[data-field='label']").textContent,
		])).toEqual([
			["1", "Evaluates the request"],
			["2", "Records the result"],
		]);
		// The lifeline ends cleanly at the bottom of the final note card with no dangling stub.
		const lastRect = notes[notes.length - 1].querySelector("rect.sequence-note-border");
		const lastBottom = Number(lastRect.getAttribute("y")) + Number(lastRect.getAttribute("height"));
		expect(Number(lifelines[0].getAttribute("y2"))).toBe(lastBottom);
	});

	it("hides sequence step badges with minimumTextSize across arrows and notes and trims arrow lifelines cleanly", async () => {
		const sample = model();
		sample.model.softwareSystems[0].containers[1].relationships[0].description = "";
		sample.views.dynamicViews.push({
			...sample.views.containerViews[0], key: "mixed-min",
			relationships: [
				{id: "r1", order: "1", description: "Places order"},
				{id: "r3", order: "2"},
			],
			notes: [{elementId: "or2", order: "3", text: "Checks inventory"}],
		});
		const computedStyle = getComputedStyle;
		const style = vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element) => {
			const computed = computedStyle(element);
			const font = element.closest("[font-size]")?.getAttribute("font-size");
			if (font) {
				Object.defineProperty(computed, "fontSize", {value: font});
			}
			return computed;
		});
		let currentScale = 0.4;
		Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
			configurable: true,
			value: () => ({c: 0, d: currentScale}),
		});
		const ref = createRef<ModelViewerHandle>();
		try {
			await mount({
				modelJson: JSON.stringify(sample), viewKey: "mixed-min",
				presentation: "sequence", minimumTextSize: 6,
			}, ref);
			const edges = [...container.querySelectorAll("g.edges > g.edge")];
			const note = container.querySelector("g.sequence-note");
			const labeledBadge = edges[0].querySelector("g.sequence-step-badge");
			const orderOnlyBadge = edges[1].querySelector("g.sequence-step-badge");
			const noteBadge = note.querySelector("g.sequence-step-badge");
			// At 0.4x scale, 13px step badges (5.2px) hide while 18px labels (7.2px) stay visible.
			expect(labeledBadge.getAttribute("data-mdl-text-size")).toBe("13");
			expect(orderOnlyBadge.getAttribute("data-mdl-text-size")).toBe("13");
			expect(noteBadge.getAttribute("data-mdl-text-size")).toBe("13");
			expect(getComputedStyle(labeledBadge).visibility).toBe("hidden");
			expect(getComputedStyle(orderOnlyBadge).visibility).toBe("hidden");
			expect(getComputedStyle(noteBadge).visibility).toBe("hidden");
			expect(getComputedStyle(edges[0].querySelector("text[data-field='label']")).visibility).toBe("visible");
			expect(getComputedStyle(note.querySelector("text[data-field='label']")).visibility).toBe("visible");

			// At 0.2x scale, zooming repaints and hides both badges and 18px labels (3.6px).
			currentScale = 0.2;
			await act(async () => ref.current.fit());
			expect(getComputedStyle(edges[0].querySelector("text[data-field='label']")).visibility).toBe("hidden");
			expect(getComputedStyle(note.querySelector("text[data-field='label']")).visibility).toBe("hidden");

			// Arrow-ending lifeline stops right past the last arrow line (y + 4), not an orphaned tail.
			sample.views.dynamicViews.push({
				...sample.views.containerViews[0], key: "arrow-end",
				relationships: [{id: "r1", order: "1", description: "Places order"}],
			});
			await mount({modelJson: JSON.stringify(sample), viewKey: "arrow-end", presentation: "sequence"});
			const lastArrow = container.querySelector("g.edges > g.edge path.edge");
			const arrowY = Number(/M[-\d.]+,([-\d.]+)/.exec(lastArrow.getAttribute("d"))[1]);
			for (const line of container.querySelectorAll(".sequence-lifeline")) {
				expect(Number(line.getAttribute("y2"))).toBe(arrowY + 4);
			}
		} finally {
			style.mockRestore();
			Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
		}
	});
});

/** latestDrawnItems returns the list the page was most recently given. */
function latestDrawnItems(report: Mock<DrawnItemsReport>): readonly DrawnItem[] {
	const items = report.mock.lastCall?.[0];
	if (!items) {
		throw new Error("The page has no report of drawn items.");
	}
	return items;
}

/** pauseDrawing lets a test resolve a pending font wait or layout explicitly. */
function pauseDrawing(): {ready: Promise<void>; release: () => void} {
	let release: () => void;
	const ready = new Promise<void>(resolve => { release = resolve; });
	return {ready, release};
}

/** mount renders the viewer with the given props and waits for its drawing. */
async function mount(overrides: Partial<ModelViewerProps>, ref?: React.Ref<ModelViewerHandle>): Promise<void> {
	await act(async () => {
		root.render(<ModelViewer ref={ref} {...props(overrides)} />);
	});
	// A view without a saved layout is laid out by the layout engine, which
	// answers after the page has drawn.
	await act(async () => {
		await new Promise(resolve => setTimeout(resolve, 50));
	});
}

function props(overrides: Partial<ModelViewerProps>): ModelViewerProps {
	return {modelJson: JSON.stringify(model()), viewKey: "containers", ...overrides};
}

/** layout returns the layoutJson that places the nodes of one view. */
function layout(viewKey: string, positions: Record<string, number[]>): string {
	return JSON.stringify({
		[viewKey]: Object.fromEntries(Object.entries(positions).map(([name, [x, y]]) => [name, {x, y}])),
	});
}

/** node returns the drawn group of the node with the given model ID. */
function node(id: string): Element {
	const found = [...container.querySelectorAll("g.node")].find(g => g.id.replace(/^g\d+-/, "") === id);
	if (!found) {
		throw new Error(`node ${id} is not drawn`);
	}
	return found;
}

/**
 * drawingNumber returns the number of the drawing on screen: each drawing
 * numbers its elements one above the drawing made before it.
 */
function drawingNumber(): number {
	return Number(/^g(\d+)-/.exec(container.querySelector("g.node").id)[1]);
}

/** position returns where the node with the given model ID is drawn. */
function position(id: string): number[] {
	const [, x, y] = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(node(id).getAttribute("transform"));
	return [Number(x), Number(y)];
}

/**
 * Shown is how the drawing is zoomed and positioned: the point (x, y) of the
 * drawing is shown at (left + zoom * x, top + zoom * y) in the viewer.
 */
interface Shown {
	left: number;
	top: number;
	zoom: number;
}

/** shown returns how the drawing on screen is zoomed and positioned. */
function shown(): Shown {
	const transform = container.querySelector("g.zoom").getAttribute("transform");
	const [, left, top, zoom] = /translate\(([^,]+),([^)]+)\)\s*scale\(([^)]+)\)/.exec(transform);
	return {left: Number(left), top: Number(top), zoom: Number(zoom)};
}

/** drawingAt returns the coordinate, on the given axis, of the drawing point shown at screen. */
function drawingAt(view: Shown, axis: "x" | "y", screen: number): number {
	return (screen - (axis === "x" ? view.left : view.top)) / view.zoom;
}

function click(target: Element): void {
	act(() => {
		target.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
	});
}

function key(target: Element, name: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
	const event = new KeyboardEvent("keydown", {key: name, bubbles: true, cancelable: true, ...modifiers});
	act(() => {
		target.dispatchEvent(event);
	});
	return event;
}

// model has a customer with a URL, and a shop system with a gateway, an
// orders service and a database. The shop has a container view, so the
// editor links it; the context view shows the shop and the customer.
function model() {
	const rel = (id: string, key: string | undefined, sourceId: string, destinationId: string, description: string) => ({
		id, key, sourceId, destinationId, description, tags: "Relationship", technology: "", interactionStyle: "Synchronous",
	});
	return {
		name: "Shop", description: "", version: "1",
		model: {
			enterprise: {name: "Example"},
			people: [{
				id: "cu", key: "customer", name: "Customer", tags: "Element,Person", url: "https://example.com/customers",
				relationships: [rel("r0", "browse", "cu", "s1", "Browses")],
			}],
			deploymentNodes: [] as unknown[],
			softwareSystems: [{
				id: "s1", key: "shop", name: "Shop", tags: "Element,Software System", containers: [
					{id: "gw2", key: "gateway", name: "Gateway", tags: "Element,Container", relationships: [
						rel("r1", "place", "gw2", "or2", "Calls"), rel("r2", "query", "gw2", "or2", "Calls"),
					]},
					{id: "or2", key: "orders", name: "Order Service", tags: "Element,Container", relationships: [
						rel("r3", undefined, "or2", "db", "Reads and writes"),
					]},
					{id: "db", name: "Orders Database", tags: "Element,Container"},
				],
			}],
		},
		views: {
			componentViews: [] as unknown[], dynamicViews: [] as unknown[], deploymentViews: [] as unknown[],
			styles: {
				elements: [{tag: "Container", icon: "https://example.com/icon.png"}],
				relationships: [] as unknown[],
			},
			systemLandscapeViews: [{
				key: "context", title: "Context", description: "",
				elements: ["s1", "cu"].map(id => ({id})),
				relationships: [{id: "r0"}],
			}],
			containerViews: [{
				key: "containers", title: "Containers", description: "", softwareSystemId: "s1",
				elements: ["gw2", "or2", "db"].map(id => ({id})),
				relationships: ["r1", "r2", "r3"].map(id => ({id})),
			}],
		},
	};
}
