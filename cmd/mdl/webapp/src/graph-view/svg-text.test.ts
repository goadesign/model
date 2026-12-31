// @vitest-environment jsdom

import {afterAll, beforeAll, expect, it, vi} from "vitest";

import {svgTextWrap} from "./svg-text";

// The simulated page does not measure SVG text. Fixed-width glyphs make each
// expected break independent of the fonts installed on the test machine.
const originalGetBBox = Object.getOwnPropertyDescriptor(SVGElement.prototype, "getBBox");

beforeAll(() => {
	Object.defineProperty(SVGElement.prototype, "getBBox", {
		configurable: true,
		value(this: SVGElement) {
			return {width: Array.from(this.textContent ?? "").length * 8, height: 16};
		},
	});
});

afterAll(() => {
	if (originalGetBBox) {
		Object.defineProperty(SVGElement.prototype, "getBBox", originalGetBBox);
	} else {
		Reflect.deleteProperty(SVGElement.prototype, "getBBox");
	}
});

it.each([
	["payment-authorization-worker", 14, ["payment-", "authorization-", "worker"]],
	["payment_authorization_worker", 14, ["payment_", "authorization_", "worker"]],
	["archive-abcdefghijklmnop", 11, ["archive-", "abcdefghijk", "lmnop"]],
	["_reporting--archive", 12, ["_reporting--", "archive"]],
	["abcdefghijklmnop", 7, ["abcdefg", "hijklmn", "op"]],
	["Check broken links", 12, ["Check broken", "links"]],
	["a-bcdefghijklmnopqrstu vwxyz", 21, ["a-", "bcdefghijklmnopqrstu", "vwxyz"]],
	["A enormous final", 8, ["A", "enormous", "final"]],
	["été-naïve-façade", 5, ["été-", "naïve", "-faça", "de"]],
])("wraps %s to fit %i glyphs", (label, columns, expected) => {
	const {lines, maxW} = svgTextWrap(label, columns * 8, {});
	expect(lines).toEqual(expected);
	expect(maxW).toBe(Math.max(...expected.map(line => line.length)) * 8);
});

it("measures with the page's text styles until the diagram has a font of its own", async () => {
	let measuredIn: string;
	const getBBox = vi.spyOn(SVGElement.prototype as unknown as {getBBox: () => DOMRect}, "getBBox")
		.mockImplementation(function (this: SVGElement) {
			measuredIn = this.closest("svg").style.letterSpacing;
			return {width: 8, height: 16} as DOMRect;
		});
	const measuredWith = async (family?: string) => {
		vi.resetModules();
		if (family) {
			(await import("./constants")).setDiagramFontFamily(family);
		}
		(await import("./svg-text")).measureSVGText("Web", {});
		return measuredIn;
	};
	expect(await measuredWith()).toBe("");
	expect(await measuredWith("Model Inter")).toBe("normal");
	getBBox.mockRestore();
});
