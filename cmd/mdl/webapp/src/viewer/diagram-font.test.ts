// @vitest-environment jsdom
//
// These tests check the font a page can turn on for its diagrams: when it is
// loaded, which text uses it, and what exported files carry. The simulated page
// has no fonts, so loading is replaced and measured text records its font.

import type {Root} from "react-dom/client";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import type {ModelViewerHandle, ModelViewerProps} from "./types";
// Loading the viewer here keeps its first compilation out of a test's time limit.
import "./ModelViewer";

const {measuredFonts} = vi.hoisted(() => ({measuredFonts: [] as string[]}));
/** measuredStyles records the style of the SVG around each text the viewer measures in the page. */
const measuredStyles: string[] = [];

const data = (weight: string) => ({default: `data:font/woff2;base64,${btoa(weight)}`});
vi.mock("@fontsource/inter/files/inter-latin-400-normal.woff2", () => data("regular"));
vi.mock("@fontsource/inter/files/inter-latin-600-normal.woff2", () => data("semibold"));
vi.mock("@fontsource/inter/files/inter-latin-700-normal.woff2", () => data("bold"));
vi.mock("@fontsource/inter/LICENSE?raw", () => ({default: "Font <license> & terms"}));
vi.mock("../graph-view/svg-text", () => ({
	measureSVGText: (text: string, attrs: Record<string, string>) => {
		measuredFonts.push(attrs["font-family"]);
		return {width: text.length * 8, height: 16};
	},
	svgTextWrap: (text: string, _: number, attrs: Record<string, string>) => {
		measuredFonts.push(attrs["font-family"]);
		return {lines: [text], maxW: text.length * 8};
	},
}));
vi.mock("../graph-view/graph.css?inline", () => ({default: ""}));
vi.mock("../graph-view/layout", () => ({
	validateCurrentLayout: () => ({bounds: {x: 0, y: 0, width: 1000, height: 1000}}),
}));

// ownStyles replaces each style the diagram would inherit from the page and that changes the width or position of text.
const ownStyles = "font-style: normal; font-variant: normal; font-weight: normal; font-kerning: auto; font-feature-settings: normal; " +
	"font-size-adjust: none; letter-spacing: normal; word-spacing: normal; text-transform: none; text-anchor: start; dominant-baseline: auto;";
const hostFonts = "Inter, -apple-system, BlinkMacSystemFont, sans-serif";
const bundledFonts = "Model Inter, -apple-system, BlinkMacSystemFont, sans-serif";

let container: HTMLDivElement;
let root: Root;
let act: typeof import("react").act;
let added: Array<{family: string; weight: string; bytes: string}>;
let release: () => void;
let fail: () => void;

beforeEach(async () => {
	// The font stays on for the life of a page, so each test loads the viewer
	// and the React it runs in anew.
	vi.resetModules();
	act = (await import("react")).act;
	measuredFonts.length = 0;
	measuredStyles.length = 0;
	added = [];
	(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
	(SVGElement.prototype as unknown as {getBBox: () => DOMRect}).getBBox =
		function (this: SVGElement) {
			if (this.tagName === "text") {
				measuredStyles.push(this.closest("svg").style.cssText);
			}
			return {x: 0, y: 0, width: 100, height: 20} as DOMRect;
		};
	const loaded = new Promise<void>((resolve, reject) => {
		release = resolve;
		fail = () => reject(new Error("bad font"));
	});
	vi.stubGlobal("FontFace", class {
		weight: string;
		constructor(readonly family: string, readonly data: Uint8Array, {weight}: {weight: string}) {
			this.weight = weight;
		}
		load() { return loaded.then(() => this); }
	});
	Object.defineProperty(document, "fonts", {configurable: true, value: {
		ready: Promise.resolve(),
		add: ({family, weight, data}: {family: string; weight: string; data: Uint8Array}) =>
			added.push({family, weight, bytes: String.fromCharCode(...data)}),
	}});
	container = document.createElement("div");
	document.body.append(container);
	root = (await import("react-dom/client")).createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

describe("with the bundled font", () => {
	it("measures no text before the font is loaded, then uses it everywhere", async () => {
		await enable();
		await mount({viewKey: "containers"});
		expect(measuredFonts).toEqual([]);
		expect(container.querySelector("svg")).toBeNull();

		await act(async () => release());
		expect(added).toEqual([
			{family: "Model Inter", weight: "400", bytes: "regular"},
			{family: "Model Inter", weight: "600", bytes: "semibold"},
			{family: "Model Inter", weight: "700", bytes: "bold"},
		]);
		expect(container.querySelector("g.group")).not.toBeNull();
		expectFont(bundledFonts);
	});

	it.each([
		["a diagram", {viewKey: "containers"}],
		["a sequence", {viewKey: "flow", presentation: "sequence"}],
		["a preview with a proposal", {viewKey: "containers", proposed: {elements: [{key: "queue", name: "Queue", kind: "Container", parentKey: "shop"}], relationships: []}}],
	] as Array<[string, Partial<ModelViewerProps>]>)("puts the font and its license only in the exported file of %s", async (_, props) => {
		await enable();
		release();
		const viewer = await mount(props);
		expectFont(bundledFonts);
		expect(container.querySelector("svg style, svg metadata")).toBeNull();

		const file = new DOMParser().parseFromString(viewer.exportSVG(), "image/svg+xml");
		expect(file.querySelectorAll("style").length).toBe(1);
		const css = file.querySelector("defs > style").textContent;
		for (const [weight, bytes] of [[400, "regular"], [600, "semibold"], [700, "bold"]]) {
			expect(css).toContain(`@font-face{font-family:"Model Inter";font-style:normal;font-weight:${weight};` +
				`src:url("data:font/woff2;base64,${btoa(String(bytes))}") format("woff2");}`);
		}
		expect(file.getElementById("inter-font-license").textContent).toBe("Font <license> & terms");
		expect(container.querySelector("svg style, svg metadata")).toBeNull();
	});

	it.each([
		["a diagram with a badge", {badges: {web: {label: "Deployed", tone: "success"}}}],
		["a sequence", {viewKey: "flow", presentation: "sequence"}],
		["a preview with a proposal", {proposed: {elements: [{key: "queue", name: "Queue", kind: "Container", parentKey: "shop"}], relationships: []}}],
	] as Array<[string, Partial<ModelViewerProps>]>)("keeps the page's text styles out of %s and its exported file", async (_, props) => {
		await enable();
		release();
		const viewer = await mount(props);
		expect(container.querySelector<SVGSVGElement>(".mdl-viewer > svg").style.cssText).toBe(ownStyles);
		const file = new DOMParser().parseFromString(viewer.exportSVG(), "image/svg+xml");
		expect(file.documentElement.getAttribute("style")).toBe(ownStyles);
		if (props.badges) {
			expect(measuredStyles.length).toBeGreaterThan(0);
		}
		expect(new Set([ownStyles, ...measuredStyles])).toEqual(new Set([ownStyles]));
	});

	it("shows an error in the diagram when the font cannot be loaded", async () => {
		await enable();
		await mount({viewKey: "containers"});
		await act(async () => fail());
		expect(container.querySelector("[role=alert]").textContent).toBe("The diagram font could not be loaded.");
		expect(measuredFonts).toEqual([]);
	});

	it("refuses a second call and data that is not a font", async () => {
		const {registerBundledFont} = await import("./diagram-font");
		const url = data("x").default;
		const files = {regular: url, semibold: url, bold: url, license: ""};
		expect(() => registerBundledFont({...files, bold: url + '");} text{display:none}'})).toThrow("must be WOFF2 data");
		registerBundledFont(files);
		expect(() => registerBundledFont(files)).toThrow("already enabled");
	});
});

describe("without the bundled font", () => {
	it("draws with the page's fonts, exports none, and refuses to change afterwards", async () => {
		const viewer = await mount({viewKey: "containers", badges: {web: {label: "Deployed", tone: "success"}}});
		expectFont(hostFonts);
		expect(viewer.exportSVG()).not.toMatch(/<style|<metadata|font-face/);
		expect(viewer.exportSVG()).not.toContain("letter-spacing");
		expect(container.querySelector<SVGSVGElement>(".mdl-viewer > svg").style.cssText).toBe("");
		expect(new Set(measuredStyles)).toEqual(new Set([""]));
		await expect(enable()).rejects.toThrow("before the page shows its first diagram");
		expect(added).toEqual([]);
		expect(viewer.exportSVG()).toContain(hostFonts);
		expect(viewer.exportSVG()).not.toContain("Model Inter");
	});
});

/** enable turns the font on as a page does. */
async function enable(): Promise<void> {
	(await import("./bundled-font")).enableBundledFont();
}

/** mount shows a view and returns its handle, which works once the view is drawn. */
async function mount(props: Partial<ModelViewerProps>): Promise<ModelViewerHandle> {
	const {createElement, createRef} = await import("react");
	const {ModelViewer} = await import("./ModelViewer");
	const ref = createRef<ModelViewerHandle>();
	await act(async () => {
		root.render(createElement(ModelViewer, {
			ref, modelJson: model, viewKey: "containers", layoutJson: props.presentation ? undefined : layout, ...props,
		}));
	});
	return ref.current;
}

/** expectFont checks every measured text and every font named in the drawing. */
function expectFont(family: string): void {
	expect(container.querySelector("[role=alert]")?.textContent).toBeUndefined();
	expect(measuredFonts.length).toBeGreaterThan(0);
	expect(new Set(measuredFonts)).toEqual(new Set([family]));
	const named = [...container.querySelectorAll("svg [font-family]")].map(text => text.getAttribute("font-family"));
	expect(named.length).toBeGreaterThan(0);
	expect(new Set(named)).toEqual(new Set([family]));
}

const layout = JSON.stringify({containers: {web: {x: 0, y: 0}, db: {x: 0, y: 400}}});
const drawn = {
	elements: [{id: "web"}, {id: "db"}],
	relationships: [{id: "reads", order: "1", description: "Reads"}],
};
const model = JSON.stringify({
	name: "Shop",
	model: {
		softwareSystems: [{id: "shop", key: "shop", name: "Shop", tags: "Element,Software System", containers: [
			{id: "web", key: "web", name: "Web", tags: "Element,Container", relationships: [
				{id: "reads", key: "reads", sourceId: "web", destinationId: "db", description: "Reads", tags: "Relationship"},
			]},
			{id: "db", key: "db", name: "Database", tags: "Element,Container"},
		]}],
	},
	views: {
		componentViews: [], deploymentViews: [],
		containerViews: [{key: "containers", softwareSystemId: "shop", ...drawn}],
		dynamicViews: [{key: "flow", elementId: "shop", ...drawn}],
	},
});
