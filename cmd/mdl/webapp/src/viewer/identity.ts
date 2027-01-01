// This file decides under which name the position of a diagram element is
// saved and found again, and where elements that have no saved position go.
//
// A model element has an ID that changes when the element or one of its
// parents is renamed, and optionally a key that never changes. Positions are
// saved under the key when there is one and under the ID otherwise. They are
// looked up under the key, then the ID, then each ID the element used to
// have, so renaming an element or giving it a key keeps its position.

/** Identity lists the names one element or relationship of a model answers to. */
export interface Identity {
	/** id is the ID of the element in the model being shown. */
	id: string;
	/** key is the stable identifier set in the design, if any. */
	key?: string;
	/** legacyIds lists the IDs the element had in earlier versions of the design. */
	legacyIds?: string[];
}

/** EdgeIdentity keeps a repeated use's model relationship available to the host. */
export interface EdgeIdentity extends Identity {
	relationship?: Identity;
}

/** Identities lists the nodes and edges of one view. */
export interface Identities {
	nodes: Identity[];
	edges: EdgeIdentity[];
}

/** Position is the center of a node. */
export interface Position {
	x: number;
	y: number;
}

/** Box is a node of known size; x and y are its center. */
export interface Box extends Position {
	id: string;
	width: number;
	height: number;
}

/** UnplacedNode is a node of known size that has no saved position. */
export interface UnplacedNode {
	id: string;
	width: number;
	height: number;
	/** neighbors lists the IDs of the nodes it has a relationship with. */
	neighbors: string[];
}

/** FlowDirection is the direction relationships point in an automatic layout. */
export type FlowDirection = "UP" | "DOWN" | "LEFT" | "RIGHT";

/**
 * SavedLayout is the layout of one view as it is stored: a position per node
 * name, the bend points of an edge under "e-" followed by the edge name, and
 * true under "e-<edge name>-deleted" when the user removed its bend points.
 */
export type SavedLayout = Record<string, unknown>;

/** LoadedLayout is a saved layout rewritten for the model being shown. */
export interface LoadedLayout {
	/** layout holds the saved entries of current nodes and edges, by ID. */
	layout: SavedLayout;
	/** missing lists the IDs of the nodes that have no saved position. */
	missing: string[];
	/** unmatched holds the saved entries that name no current node or edge. */
	unmatched: SavedLayout;
}

const edgePrefix = "e-";
const deletedSuffix = "-deleted";

/** layoutForView returns the layout saved under the view's authored key. */
export function layoutForView(layouts: Record<string, SavedLayout>, key: string): SavedLayout | undefined {
	return Object.prototype.hasOwnProperty.call(layouts, key) ? layouts[key] : undefined;
}

/** isPosition reports whether value is the saved position of a node. */
export function isPosition(value: unknown): value is Position {
	return typeof value === "object" && value !== null &&
		Number.isFinite((value as Position).x) && Number.isFinite((value as Position).y);
}

/** tokenOf returns the name data is saved under: the key, or the ID without one. */
export function tokenOf(identity: Identity): string {
	return identity.key || identity.id;
}

/**
 * relationshipUse names one of several uses of a relationship in the view.
 * Ties within one authored order are numbered in declaration order. A key
 * or earlier ID of the relationship identifies the same slot in a saved view.
 */
export function relationshipUse(relationship: Identity, order: string, index: number): EdgeIdentity {
	const slot = `${encodeURIComponent(order)}:${index}`;
	const forName = (name: string) => `step:${encodeURIComponent(name)}:${slot}`;
	return {
		id: forName(relationship.id),
		key: relationship.key && forName(relationship.key),
		legacyIds: relationship.legacyIds?.map(forName),
		relationship,
	};
}

/**
 * lookupTokens returns the names saved data may be found under, most recent
 * first: the key, the ID, then the IDs from earlier versions of the design.
 */
export function lookupTokens(identity: Identity): string[] {
	const tokens: string[] = [];
	for (const token of [identity.key, identity.id, ...(identity.legacyIds ?? [])]) {
		if (token && !tokens.includes(token)) {
			tokens.push(token);
		}
	}
	return tokens;
}

/**
 * loadSavedLayout rewrites a saved layout so that each entry is named by the
 * ID its node or edge has in the model being shown. An entry saved under a
 * key or under an earlier ID is found and renamed; a node with no entry is
 * listed in missing; an entry that matches nothing is returned in unmatched.
 *
 * An entry belongs to a node only if it holds a position, and to an edge
 * only if it holds a list of bend points or the deleted flag. The names of
 * the three kinds of entries can coincide across versions of a design (a
 * node keyed "e-mail" and the bend points of an edge keyed "mail"): the
 * kind of value tells them apart, and an entry of the wrong kind stays in
 * unmatched.
 */
export function loadSavedLayout(saved: SavedLayout | undefined, identities: Identities): LoadedLayout {
	const remaining: SavedLayout = {...(saved ?? {})};
	const layout: SavedLayout = {};

	const take = (name: string): unknown => {
		const value = remaining[name];
		delete remaining[name];
		return value;
	};
	// An entry saved under an earlier ID may be the entry of another
	// element that has that ID today. Every element first takes the entry
	// saved under its own key or ID; only then are earlier IDs tried.
	const current = (identity: Identity) => [identity.key, identity.id].filter(Boolean);
	const earlier = (identity: Identity) => identity.legacyIds ?? [];

	const placed = new Set<string>();
	for (const tokens of [current, earlier]) {
		for (const node of identities.nodes) {
			if (placed.has(node.id)) {
				continue;
			}
			const token = tokens(node).find(candidate => isPosition(remaining[candidate]));
			if (token !== undefined) {
				layout[node.id] = take(token);
				placed.add(node.id);
			}
		}
	}
	const routed = new Set<string>();
	for (const tokens of [current, earlier]) {
		for (const edge of identities.edges) {
			if (routed.has(edge.id)) {
				continue;
			}
			// The bend points and the deleted flag of an edge are saved
			// under the same name, so they are looked up together.
			const bends = (candidate: string) => Array.isArray(remaining[edgePrefix + candidate]);
			const deleted = (candidate: string) => remaining[edgePrefix + candidate + deletedSuffix] === true;
			const token = tokens(edge).find(candidate => bends(candidate) || deleted(candidate));
			if (token === undefined) {
				continue;
			}
			routed.add(edge.id);
			if (bends(token)) {
				layout[edgePrefix + edge.id] = take(edgePrefix + token);
			}
			if (deleted(token)) {
				layout[edgePrefix + edge.id + deletedSuffix] = take(edgePrefix + token + deletedSuffix);
			}
		}
	}
	const missing = identities.nodes.map(node => node.id).filter(id => !placed.has(id));
	return {layout, missing, unmatched: remaining};
}

/**
 * hiddenLayout keeps positions and routes for items absent from this view.
 * Unlike loading, saving replaces every name of a visible item, even when
 * the drawing has no bend left to save. A relationship also owns its old
 * step routes and the single route it had before it was used twice.
 */
export function hiddenLayout(saved: SavedLayout | undefined, identities: Identities): SavedLayout {
	if (!saved) {
		return {};
	}
	const nodes = new Set(identities.nodes.flatMap(lookupTokens));
	const relationships = new Set(identities.edges.flatMap(edge => lookupTokens(edge.relationship ?? edge)));
	const steps = new Set(Array.from(relationships, name => encodeURIComponent(name)));
	return Object.fromEntries(Object.entries(saved).filter(([name, value]) => {
		if (isPosition(value)) {
			return !nodes.has(name);
		}
		if (!name.startsWith(edgePrefix)) {
			return false;
		}
		const deleted = value === true && name.endsWith(deletedSuffix);
		if (!deleted && !Array.isArray(value)) {
			return false;
		}
		const token = name.slice(edgePrefix.length, deleted ? -deletedSuffix.length : undefined);
		const step = /^step:([^:]+):[^:]*:[1-9]\d*$/.exec(token);
		return !relationships.has(token) && (!step || !steps.has(step[1]));
	}));
}

/**
 * tokenLayout rewrites a layout named by current IDs so that each entry is
 * named by the key of its node or edge when it has one. Entries of nodes and
 * edges without a key keep their name.
 */
export function tokenLayout(layout: SavedLayout, identities: Identities): SavedLayout {
	const nodeTokens = new Map(identities.nodes.map(node => [node.id, tokenOf(node)]));
	const edgeTokens = new Map(identities.edges.map(edge => [edge.id, tokenOf(edge)]));
	// Build own data properties so every authored key survives JSON encoding.
	return Object.fromEntries(Object.entries(layout).map(([name, value]): [string, unknown] => {
		const nodeToken = nodeTokens.get(name);
		if (nodeToken !== undefined) {
			return [nodeToken, value];
		}
		if (name.startsWith(edgePrefix)) {
			const deleted = name.endsWith(deletedSuffix) && !edgeTokens.has(name.slice(edgePrefix.length));
			const id = deleted
				? name.slice(edgePrefix.length, -deletedSuffix.length)
				: name.slice(edgePrefix.length);
			const edgeToken = edgeTokens.get(id);
			if (edgeToken !== undefined) {
				return [edgePrefix + edgeToken + (deleted ? deletedSuffix : ""), value];
			}
		}
		return [name, value];
	}));
}

/**
 * placeNewNodes returns a position for each node that has none, without
 * moving any placed node. New nodes go in one line just outside the box that
 * contains every placed node, on the side relationships point to (below for
 * DOWN, right for RIGHT and so on). Along that line a node sits level with
 * the first placed node it has a relationship with when that spot is free,
 * and after the nodes already there otherwise. It returns no position when
 * no node is placed: the caller then lays out the whole diagram.
 */
export function placeNewNodes(
	placed: Box[],
	added: UnplacedNode[],
	direction: FlowDirection,
	spacing: number,
): Map<string, Position> {
	const positions = new Map<string, Position>();
	if (placed.length === 0 || added.length === 0) {
		return positions;
	}
	const left = Math.min(...placed.map(box => box.x - box.width / 2));
	const right = Math.max(...placed.map(box => box.x + box.width / 2));
	const top = Math.min(...placed.map(box => box.y - box.height / 2));
	const bottom = Math.max(...placed.map(box => box.y + box.height / 2));
	const placedByID = new Map(placed.map(box => [box.id, box]));

	// The new line runs along the cross axis: x when relationships point up
	// or down, y when they point left or right.
	const horizontalLine = direction === "DOWN" || direction === "UP";
	const lineStart = horizontalLine ? left : top;
	// taken holds the spans already used along the line, as [from, to].
	const taken: Array<[number, number]> = [];

	for (const node of added) {
		const length = horizontalLine ? node.width : node.height;
		const depth = horizontalLine ? node.height : node.width;
		const neighbor = node.neighbors.map(id => placedByID.get(id)).find(Boolean);
		let from = neighbor
			? (horizontalLine ? neighbor.x : neighbor.y) - length / 2
			: lineStart;
		// Move past every span the node would overlap, closest first.
		for (const [usedFrom, usedTo] of [...taken].sort((a, b) => a[0] - b[0])) {
			if (from < usedTo + spacing && from + length + spacing > usedFrom) {
				from = usedTo + spacing;
			}
		}
		taken.push([from, from + length]);

		const along = from + length / 2;
		let across: number;
		switch (direction) {
			case "DOWN":
				across = bottom + spacing + depth / 2;
				break;
			case "UP":
				across = top - spacing - depth / 2;
				break;
			case "RIGHT":
				across = right + spacing + depth / 2;
				break;
			case "LEFT":
				across = left - spacing - depth / 2;
				break;
		}
		positions.set(node.id, horizontalLine ? {x: along, y: across} : {x: across, y: along});
	}
	return positions;
}

/** Link is a relationship between two nodes, named by their IDs. */
export interface Link {
	id: string;
	from: string;
	to: string;
}

/**
 * parallelBends returns a bend point for each relationship that shares both
 * of its nodes with another one, so that they are drawn side by side rather
 * than on top of each other. The bend points sit on the line that crosses
 * the middle of the two nodes at a right angle, gap apart and centered on
 * it. Relationships that are alone between their nodes get no bend point.
 */
export function parallelBends(links: Link[], centers: Map<string, Position>, gap: number): Map<string, Position> {
	const groups = new Map<string, Link[]>();
	for (const link of links) {
		if (link.from === link.to || !centers.has(link.from) || !centers.has(link.to)) {
			continue;
		}
		const pair = [link.from, link.to].sort().join("\n");
		groups.set(pair, [...(groups.get(pair) ?? []), link]);
	}
	const bends = new Map<string, Position>();
	for (const group of groups.values()) {
		if (group.length < 2) {
			continue;
		}
		// Every relationship of the group is measured from the same end so
		// that two relationships in opposite directions are still apart.
		const [first, second] = [group[0].from, group[0].to].sort();
		const a = centers.get(first);
		const b = centers.get(second);
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		const across = {x: -(b.y - a.y) / length, y: (b.x - a.x) / length};
		group.forEach((link, index) => {
			const offset = (index - (group.length - 1) / 2) * gap;
			bends.set(link.id, {
				x: (a.x + b.x) / 2 + across.x * offset,
				y: (a.y + b.y) / 2 + across.y * offset,
			});
		});
	}
	return bends;
}
