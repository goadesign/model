// These tests check what the editor relies on when a gesture is taken back:
// a change undone before it is saved leaves nothing to undo and does not
// make the document changed, while a change that stays is saved as usual.

import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {Undo} from "./undo";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

/** edited returns a document and its history, saved as it starts. */
function edited() {
	const doc = {x: 0};
	const undo = new Undo<{x: number}>("doc", () => ({...doc}), saved => Object.assign(doc, saved));
	undo.beforeChange();
	undo.change();
	vi.advanceTimersByTime(300);
	undo.setSaved();
	return {doc, undo};
}

describe("dropUnchanged", () => {
	it("forgets a change taken back before it is saved", () => {
		const {doc, undo} = edited();
		undo.beforeChange();
		doc.x = 5;
		undo.change();
		doc.x = 0;
		undo.dropUnchanged();
		vi.advanceTimersByTime(300);
		expect(undo.changed()).toBe(false);
		// The next change is undone to where the document started.
		undo.beforeChange();
		doc.x = 7;
		undo.change();
		vi.advanceTimersByTime(300);
		undo.undo();
		expect(doc.x).toBe(0);
	});

	it("keeps a change that left the document different", () => {
		const {doc, undo} = edited();
		undo.beforeChange();
		doc.x = 5;
		undo.change();
		undo.dropUnchanged();
		vi.advanceTimersByTime(300);
		expect(undo.changed()).toBe(true);
		undo.undo();
		expect(doc.x).toBe(0);
	});
});
