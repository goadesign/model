// This page renders one requested view and reports the result to mdl svg.

import "@fortawesome/fontawesome-free/css/all.css";
import "./fonts.css";
import "./embedded-font";
import "./style.css";

import {buildGraphView, LayoutDirection} from "./graph-view/graph";
import {LayoutOptions} from "./graph-view/layout";
import {applySavedLayout} from "./graph-view/saved-layout";
import {parseView} from "./parseModel";
import {loadDiagramFonts} from "./graph-view/svg-text";
import type {SavedLayout} from "./viewer/identity";

interface RenderRequest {
	viewId: string;
	modelDigest: string;
	options: LayoutOptions;
	sequence: boolean;
	savedLayout: boolean;
}

type RenderResult =
	| {
		status: "complete";
		viewId: string;
		modelDigest: string;
		svg: string;
	}
	| {
		status: "error";
		viewId: string;
		modelDigest: string;
		error: string;
	};

/** run renders one view and reports one result to the local MDL process. */
async function run(): Promise<void> {
	let request: RenderRequest;
	try {
		request = readRequest();
	} catch (error) {
		throw new Error(`invalid headless request: ${errorMessage(error)}`);
	}

	try {
		const response = await fetch("/data/model.json");
		if (!response.ok) {
			throw new Error(`load model: HTTP ${response.status}`);
		}
		const model = await response.json();
		await loadDiagramFonts();
		// Sequence exports sit below the directory containing the spatial SVGs.
		const graph = request.sequence
			? parseView(model, {}, request.viewId, "sequence", "../")
			: parseView(model, {}, request.viewId);
		if (!graph) {
			throw new Error(`model does not contain view ${request.viewId}`);
		}
		const saved = request.savedLayout ? await readSavedLayout(request.viewId) : undefined;
		const restored = applySavedLayout(graph, saved, request.options.direction);
		const svg = buildGraphView(graph);
		document.body.append(svg);
		if (!graph.sequence && restored === undefined) {
			await graph.autoLayout(request.options);
		}
		await sendResult({
			status: "complete",
			viewId: request.viewId,
			modelDigest: request.modelDigest,
			svg: graph.exportSVG(),
		});
	} catch (error) {
		await sendResult({
			status: "error",
			viewId: request.viewId,
			modelDigest: request.modelDigest,
			error: errorMessage(error),
		});
	}
}

/** readSavedLayout selects the view from the layout supplied to this export. */
async function readSavedLayout(viewId: string): Promise<SavedLayout | undefined> {
	const response = await fetch("/data/layout.json");
	if (!response.ok) {
		throw new Error(`load saved layout: HTTP ${response.status}`);
	}
	const layouts: Record<string, SavedLayout> = await response.json();
	return Object.prototype.hasOwnProperty.call(layouts, viewId) ? layouts[viewId] : undefined;
}

/** readRequest reads the view, model digest, and explicit layout choices. */
function readRequest(): RenderRequest {
	const params = new URLSearchParams(document.location.search);
	const viewId = params.get("view") ?? "";
	const modelDigest = params.get("digest") ?? "";
	if (!viewId || !modelDigest) {
		throw new Error("view and digest are required");
	}
	const direction = readDirection(params.get("direction"));
	return {
		viewId,
		modelDigest,
		sequence: params.get("sequence") === "true",
		savedLayout: params.get("layout") === "true",
		options: {
			direction,
			compactLayout: params.get("compact") === "true",
		},
	};
}

/** readDirection accepts only the four directions supported by the Model DSL. */
function readDirection(value: string | null): LayoutDirection | undefined {
	switch (value) {
		case null:
		case "":
			return undefined;
		case "UP":
		case "DOWN":
		case "LEFT":
		case "RIGHT":
			return value;
		default:
			throw new Error(`invalid direction ${value}`);
	}
}

/** sendResult sends the complete typed result to the waiting Go request. */
async function sendResult(result: RenderResult): Promise<void> {
	const response = await fetch("/headless/result", {
		method: "POST",
		headers: {"Content-Type": "application/json"},
		body: JSON.stringify(result),
	});
	if (!response.ok) {
		throw new Error(`report result: HTTP ${response.status} ${await response.text()}`);
	}
}

/** errorMessage includes the stack so CLI failures name the browser code. */
function errorMessage(error: unknown): string {
	return error instanceof Error ? error.stack ?? error.message : String(error);
}

void run();
