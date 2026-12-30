import {encloses, GraphData, LayoutDirection, NodeLink} from "./graph-view/graph";
import {DEFAULT_NODE_STYLE, EdgeStyle, NodeStyle, SVG_STYLES} from "./graph-view/constants";
import {orderedSequence, sequenceParticipants, SequenceStep} from "./graph-view/sequence";
import {EdgeIdentity, Identity, layoutForView, loadSavedLayout, relationshipUse, SavedLayout} from "./viewer/identity";


interface Model {
	name: string
	description: string
	version: string
	layoutSpacingOverrides?: Record<string, {rank?: boolean; node?: boolean; edge?: boolean}>
	model: {
		/** enterprise is present only when the design declares one. */
		enterprise?: {
			name: string
		}
		people: Element[]
		softwareSystems: Element[]
		deploymentNodes: Element[]
	}
	views: {
		systemLandscapeViews: View[]
		containerViews: View[]
		componentViews: View[]
		dynamicViews: View[]
		deploymentViews: View[]
		styles: {
			elements: (NodeStyle & {tag: string})[];
			relationships: (EdgeStyle & {tag: string})[];
		}
	}
}

/**
 * Layouts holds the saved layout of each view by view key. A saved layout
 * names a node by its key when it has one and by its ID otherwise.
 */
interface Layouts {
	[key: string]: SavedLayout
}

interface Element {
	id: string;
	/** key is the stable identifier set in the design, if any. */
	key?: string;
	/** legacyIds lists the IDs the element had in earlier versions of the design. */
	legacyIds?: string[];
	name: string;
	technology?: string;
	description?: string;
	url?: string;
	parent?: Element;
	tags?: string;
	location?: string;
	containers?: Element[];
	components?: Element[];
	relationships?: Relation[];
	properties?: { [key: string]: string }
	children?: Element[];
	infrastructureNodes?: Element[];
}

interface Relation {
	id: string;
	/** key is the stable identifier set in the design, if any. */
	key?: string;
	/** legacyIds lists the IDs the relationship had in earlier versions of the design. */
	legacyIds?: string[];
	description: string;
	tags: string;
	sourceId: string;
	destinationId: string;
	technology: string;
	interactionStyle: string;
	/**
	 * impliedBy lists the IDs of the declared relationships that Model
	 * created this one from. A declared relationship has none, and a design
	 * saved before Model recorded them has none anywhere.
	 */
	impliedBy?: string[];
}

type RankDirection = 'TopBottom' | 'BottomTop' | 'LeftRight' | 'RightLeft';

interface View {
	key: string;
	title: string;
	description: string
	automaticLayout?: {
		rankDirection?: RankDirection;
		rankSeparation?: number;
		nodeSeparation?: number;
		edgeSeparation?: number;
	};
	elements: {
		id: string
	}[];
	relationships: {
		id: string;
		order?: string;
		description?: string;
		response?: boolean;
		vertices: { x: number; y: number }[];
		routing: string; // takes priority over style
		position?: number; // of the label, from 0 at the start to 100 at the end
	}[];
	notes?: {elementId: string; order: string; text: string}[];
	softwareSystemId?: string;
	containerId?: string;
	externalContainersBoundariesVisible?: boolean;
}

const layoutDirections: Record<RankDirection, LayoutDirection> = {
	TopBottom: 'DOWN',
	BottomTop: 'UP',
	LeftRight: 'RIGHT',
	RightLeft: 'LEFT',
};

interface Metadata {
	name: string
	description: string
	version: string
	elements: {
		id: string
		tags?: string;
		location?: string;
		properties?: { [key: string]: string };
		elementViewKey?: string;
		technology?: string;
		url?: string;
	}[]
}

export type ViewsList = {
	key: string;
	title: string;
	section: string;
}[]

/**
 * elementStyle applies a design's element styles in tag order; the last tag
 * that sets a property wins. The tag that sets a background or a text color
 * supplies both, so a page that themes one tag never draws that tag's text
 * color on another tag's background, or the reverse. The color the tag
 * leaves out keeps the earlier tags' color, or base's, as its fallback:
 * without a page theme the colors are the authored ones.
 */
export function elementStyle(model: Model, tags: readonly string[], base: NodeStyle = DEFAULT_NODE_STYLE): NodeStyle {
	const style: NodeStyle = {};
	let {background, color} = base;
	for (const tag of tags) {
		const authored = model.views.styles?.elements?.find(element => element.tag === tag);
		if (!authored) continue;
		Object.assign(style, authored);
		if (authored.background || authored.color) {
			background = authored.background || background;
			color = authored.color || color;
			style.background = tagColor(tag, "bg", background);
			style.color = tagColor(tag, "color", color);
		}
		if (authored.stroke) style.stroke = tagColor(tag, "stroke", authored.stroke);
	}
	return style;
}

/** relationshipStyle applies a design's relationship styles in tag order. */
export function relationshipStyle(model: Model, tags: readonly string[]): EdgeStyle {
	const style: EdgeStyle = {};
	for (const tag of tags) {
		const authored = model.views.styles?.relationships?.find(relationship => relationship.tag === tag);
		if (!authored) continue;
		Object.assign(style, authored);
		if (authored.color && tag) style.color = tagColor(`rel-${tag}`, "color", authored.color);
	}
	return style;
}

/** tagColor binds a color to its style tag and keeps the authored fallback. */
function tagColor(tag: string, property: "bg" | "stroke" | "color", fallback: string): string {
	if (!tag) return fallback;
	const slug = tag.toLowerCase().replace(/[^a-z0-9-]/g, "-");
	return `var(--mdl-${slug}-${property}, ${fallback})`;
}

export const parseView = (
	model: Model, layouts: Layouts, viewKey: string, presentation?: "name-only" | "sequence",
	spatialExportDirectory = "",
) => {

	const elements = new Map<string, Element>();
	const relations = new Map<string, Relation>();

	const collectRels = (el: Element) => {
		if (Array.isArray(el.relationships)) {
			el.relationships.forEach(rel => {
				relations.set(rel.id, rel)
			})
		}
	}

	// People
	model.model.people && model.model.people.forEach((el: Element) => {
		elements.set(el.id, el)
		if (Array.isArray(el.relationships)) {
			el.relationships.forEach(rel => {
				relations.set(rel.id, rel)
			})
		}
	})
	// Software Systems
	model.model.softwareSystems && model.model.softwareSystems.forEach((el: Element) => {
		elements.set(el.id, el)
		collectRels(el)

		if (Array.isArray(el.containers)) {
			el.containers.forEach((el1: Element) => {
				el1.parent = el;
				elements.set(el1.id, el1)
				collectRels(el1)
				if (Array.isArray(el1.components)) {
					el1.components.forEach((el2: Element) => {
						el2.parent = el1;
						elements.set(el2.id, el2)
						collectRels(el2)
					})
				}
			})
		}
	})

	// Deployment Nodes
	if (model.model.deploymentNodes) {
		const containerInstances = (el: any) => {
			el.containerInstances && el.containerInstances.forEach((item: any) => {
				// An instance shows its container but is another element:
				// it has its own ID and earlier IDs, and no key.
				const el1: Element = {...elements.get(item.containerId), id: item.id, key: undefined, legacyIds: item.legacyIds}
				elements.set(el1.id, el1)
				el1.parent = el
				collectRels(item)
			})
		}

		const recAddNodes = (el: Element, parent: Element) => {
			el.parent = parent;
			elements.set(el.id, el)
			collectRels(el)
			containerInstances(el)
			el.children && el.children.forEach((el1: Element) => recAddNodes(el1, el))
			el.infrastructureNodes && el.infrastructureNodes.forEach((el1: Element) => recAddNodes(el1, el))
		}

		model.model.deploymentNodes.forEach((el: Element) => recAddNodes(el, null))
	}

	// Create graph from selected view
	const {view, section} = getView(model, viewKey)

	if (!view) return null

	const sequence = presentation === "sequence";
	if (sequence && section !== "dynamicViews") {
		throw new Error(`Sequence presentation requires a dynamic view. "${viewKey}" is not dynamic.`);
	}
	const graph = new GraphData(view.key, view.title || view.key, presentation !== undefined)
	const steps: SequenceStep[] | undefined = sequence ? [] : undefined;
	const participants = new Set<string>();
	if (sequence) {
		for (const ref of view.relationships ?? []) {
			if (!ref.order) continue;
			const relationship = relations.get(ref.id);
			if (!relationship || !elements.has(relationship.sourceId) || !elements.has(relationship.destinationId)) {
				throw new Error(`Sequence step ${ref.order} of "${viewKey}" is missing a relationship or participant.`);
			}
			participants.add(relationship.sourceId);
			participants.add(relationship.destinationId);
		}
		for (const note of view.notes ?? []) {
			if (typeof note.order !== "string" || !note.order || typeof note.text !== "string" ||
				!note.text.trim() || !elements.has(note.elementId)) {
				throw new Error(`A note in "${viewKey}" requires an order, text and a model participant.`);
			}
			participants.add(note.elementId);
		}
		if (participants.size === 0) {
			throw new Error(`Dynamic view "${viewKey}" has no ordered steps.`);
		}
	}
	const automaticLayout = view.automaticLayout
	if (automaticLayout) {
		const {rankDirection, rankSeparation, nodeSeparation, edgeSeparation} = automaticLayout
		const overrides = model.layoutSpacingOverrides?.[view.key]
		graph.layoutOptions = {
			direction: rankDirection ? layoutDirections[rankDirection] : undefined,
			layerSpacing: overrides?.rank ? rankSeparation : graph.layoutOptions.layerSpacing,
			nodeSpacing: overrides?.node ? nodeSeparation : graph.layoutOptions.nodeSpacing,
			edgeSpacing: overrides?.edge ? edgeSeparation : graph.layoutOptions.edgeSpacing,
		}
	}
	const metadata: Metadata = {name: graph.name, description: view.description, version: model.version, elements: []}
	graph.metadata = metadata

	const displayedElements = sequence ? [...participants].map(id => ({id})) : view.elements;
	if (!displayedElements) return graph

	//grouping rules - elements that are groups will not be nodes
	const groupingIDs: { [key: string]: boolean } = {}
	// enterprise is the boundary a system landscape view draws around its
	// internal people and software systems when the design names an
	// enterprise. Its members belong to this drawing only: the editor parses
	// every view it opens from the same model.
	let enterprise: {name: string; members: string[]} | undefined
	if (section == 'deploymentViews' || section == 'containerViews') {
		view.elements.forEach(ref => {
			const el = elements.get(ref.id)
			if (el?.parent) {
				groupingIDs[el.parent.id] = true
			}
		})
	} else if (section === 'componentViews') {
		// Selected components belong to the view's container. Other containers
		// receive boundaries only when the view requests them.
		view.elements.forEach(ref => {
			const parent = elements.get(ref.id)?.parent;
			if (!parent?.components) return;
			if (parent.id !== view.containerId && !view.externalContainersBoundariesVisible) return;
			// A container listed as a node keeps its own relationships; it cannot
			// also be replaced by a group with the same identifier.
			if (!view.elements.some(candidate => candidate.id === parent.id)) {
				groupingIDs[parent.id] = true;
			}
		});
	} else if (view.softwareSystemId && !sequence) {
		//don't show grouping if the element is listed in the view
		if (!view.elements.find(ref => ref.id == view.softwareSystemId))
			groupingIDs[view.softwareSystemId] = true
	} else if (section == 'systemLandscapeViews' && model.model.enterprise) {
		// A landscape view shows only people and software systems.
		const members = view.elements.filter(ref => {
			const el = elements.get(ref.id)
			return el !== undefined && el.location !== 'External'
		})
		enterprise = {name: model.model.enterprise.name, members: members.map(ref => ref.id)}
	}

	//nodes
	displayedElements.forEach((ref) => {
		// except grouping elements
		if (groupingIDs[ref.id]) return

		const el = elements.get(ref.id)
		const elementViewKey = el ? lookupContainerViewKey(model, el.id) : undefined

		let sub = ''
		let style = {}
		if (el) {
			const tags = el.tags.split(',')
			sub = tags[tags.length - 1] // subtitle is [<last tag>]
			if (el.technology)
				sub += ': ' + el.technology // or [<technology>: <last tag>]

			style = elementStyle(model, tags)
		}

		graph.addNode(
			ref.id,
			el ? (el.name || ref.id) : ref.id,
			sub,
			(el && el.description) ? el.description : '',
			style,
			nodeLink(el, elementViewKey, spatialExportDirectory),
			el?.tags
		)
		el && metadata.elements.push({
			id: el.id,
			tags: el.tags,
			location: el.location,
			properties: el.properties,
			elementViewKey,
			technology: el.technology,
			url: el.url
		})
	})

	//groups
	//sort by depth to solve dependency
	const level = (el: Element) => {
		let i = 0
		for (let p = el.parent; p; p = p.parent) i++;
		return i
	}
	const gElements = Object.keys(groupingIDs)
		.map(id => elements.get(id))
		.sort((a, b) => level(a) > level(b) ? -1 : 1)

	gElements.forEach(parent => {
		let style = {}
		if (section == 'deploymentViews') {
			const el = elements.get(parent.id)
			style = elementStyle(model, el.tags.split(','), {background: "none", color: SVG_STYLES.groupText.fill})
		}

		const groupMembers = view.elements
			.map(ref => elements.get(ref.id))
			.filter(el => el && el.parent === parent)
			.map(el => el.id);

		// Only create group if it has members
		if (groupMembers.length > 0) {
			graph.addGroup(
				parent.id,
				parent.name,
				groupMembers,
				style,
				parent.key,
				parent.tags
			)
		}
	})
	if (enterprise && enterprise.members.length > 0) {
		graph.addGroup('__enterprise__', enterprise.name, enterprise.members, {})
	}

	// A dynamic view can show several uses of one model relationship. Only
	// repeated relationships need a view-specific drawing and layout key.
	const edges: EdgeIdentity[] = [];
	if (Array.isArray(view.relationships)) {
		const redundant = redundantSummaries(graph, view.relationships, relations);
		const totals = new Map<string, number>();
		const ties = new Map<string, number>();
		if (section === "dynamicViews") {
			for (const {id} of view.relationships) {
				totals.set(id, (totals.get(id) ?? 0) + 1);
			}
		}
		view.relationships.forEach(ref => {
			if (sequence && !ref.order) return;
			const rel = relations.get(ref.id)
			if (!rel) return;
			if (redundant.has(ref)) {
				// Its saved route is still found, and kept for when it is drawn again.
				edges.push(identityOf(rel.id, rel));
				return;
			}

			// Each end is drawn as a node, or as a boundary when the view shows its members.
			const missing = [rel.sourceId, rel.destinationId].find(id => !graph.end(id))
			if (missing !== undefined) {
				const el = elements.get(missing)
				if (el) {
					console.warn('Element not found in this view: ', el.id, el.name)
				} else {
					console.warn('Element not found: ', missing)
				}
				return;
			}
			const style: EdgeStyle & {routing?: string} = relationshipStyle(model, rel.tags.split(','))
			if (ref.routing) style.routing = ref.routing

			let description = rel.description
			if (section === 'dynamicViews') {
				description = ref.description || description
				if (ref.order) {
					description = description ? `${ref.order}. ${description}` : ref.order
				}
			}
			const label = rel.technology ? `${description}\n[${rel.technology}]` : description
			const relationship = identityOf(rel.id, rel);
			let identity: EdgeIdentity = relationship;
			if (totals.get(rel.id) > 1) {
				const order = ref.order ?? "";
				const slot = JSON.stringify([rel.id, order]);
				const index = (ties.get(slot) ?? 0) + 1;
				ties.set(slot, index);
				identity = relationshipUse(relationship, order, index);
			}
			edges.push(identity);
			const edge = graph.addEdge(
				identity.id, rel.sourceId, rel.destinationId, label, sequence ? undefined : ref.vertices, style, rel.tags,
			);
			if (steps) {
				steps.push({
					kind: "link",
					edge,
					from: graph.nodesMap.get(rel.sourceId),
					to: graph.nodesMap.get(rel.destinationId),
					order: ref.order,
					text: [ref.description || rel.description, rel.technology && `[${rel.technology}]`]
						.filter(Boolean).join(" "),
					asynchronous: rel.interactionStyle === "Asynchronous",
					response: ref.response === true,
				});
			}
		})
	}

	// Positions are saved under the key of an element when it has one, and
	// may have been saved under an ID it no longer has: find each entry and
	// name it by the element's current ID. Entries that match nothing are
	// passed on unchanged so that a stale layout is still reported.
	graph.identities = {
		nodes: graph.nodes().map(node => identityOf(node.id, elements.get(node.id))),
		edges,
	}
	if (steps) {
		const ties = new Map<string, number>();
		for (const {elementId, order, text} of view.notes ?? []) {
			const participant = elements.get(elementId);
			const slot = `${encodeURIComponent(participant.key || elementId)}:${encodeURIComponent(order)}`;
			const index = (ties.get(slot) ?? 0) + 1;
			ties.set(slot, index);
			steps.push({
				kind: "note", id: `note:${slot}:${index}`, node: graph.nodesMap.get(elementId), order, text,
			});
		}
		graph.sequence = orderedSequence(steps);
		graph.edges = graph.sequence.flatMap(step => step.kind === "link" ? [step.edge] : []);
		graph.nodesMap = new Map(graph.sequence.flatMap(sequenceParticipants).map(node => [node.id, node]));
		return graph;
	}
	const saved = layoutForView(layouts, graph.id)
	if (saved) {
		const loaded = loadSavedLayout(saved, graph.identities)
		graph.init({...loaded.layout, ...loaded.unmatched} as Parameters<GraphData["init"]>[0])
	} else {
		graph.init()
	}
	return graph
}

/**
 * redundantSummaries returns the entries of a view that would draw a call
 * twice. A relationship that Model created for the parent of an element
 * summarizes the calls of what is inside. When the parent is drawn as an
 * outline, those calls already cross it, and the summary beside them adds
 * nothing. A summary is drawn when one of its calls is not, when the parent is
 * a box of its own, and when the view says how to draw it. A saved layout has
 * no say: it places what is drawn, so resetting it changes no relationship.
 */
function redundantSummaries(
	graph: GraphData, listed: View["relationships"], relations: ReadonlyMap<string, Relation>,
): Set<View["relationships"][number]> {
	const drawn = new Map(listed.map(ref => relations.get(ref.id))
		.filter(rel => rel && graph.end(rel.sourceId) && graph.end(rel.destinationId))
		.map(rel => [rel.id, rel]));
	return new Set(listed.filter(ref => {
		const {sourceId, destinationId, impliedBy} = drawn.get(ref.id) ?? {};
		const arranged = ref.order || ref.vertices?.length > 0 || ref.routing || ref.position !== undefined;
		return impliedBy?.length > 0 && !arranged && impliedBy.every(origin => {
			const call = drawn.get(origin);
			return call !== undefined && encloses(graph.end(sourceId), graph.end(call.sourceId)) &&
				encloses(graph.end(destinationId), graph.end(call.destinationId));
		});
	}));
}

/** identityOf returns the names the node or edge with the given ID answers to. */
function identityOf(id: string, source: Element | Relation | undefined): Identity {
	return {id, key: source?.key, legacyIds: source?.legacyIds}
}

function nodeLink(
	element: Element | undefined, elementViewKey: string | undefined, spatialExportDirectory: string,
): NodeLink | undefined {
	if (elementViewKey) {
		const encodedViewKey = encodeURIComponent(elementViewKey)
		return {
			href: `?id=${encodedViewKey}`,
			exportHref: `${spatialExportDirectory}${encodedViewKey}.svg`,
		}
	}
	if (element?.url) {
		return {
			href: element.url,
			exportHref: element.url,
		}
	}
	return undefined
}

// lookup the view in all Views sections in the model. return the view and the section
function getView(model: Model, viewKey: string) {
	let view: View = null, section: string = ''
	Object.keys(model.views).filter(s => s.endsWith('Views')).some((s: string) => {
		return ((model.views as any)[s]).some((v: View) => {
			if (v.key == viewKey) {
				view = v
				section = s
				return true
			}
		})
	})
	return {view, section}
}


function lookupContainerViewKey(model: Model, softwareSystemId: string) {
	const view = model.views.containerViews?.find(candidate => candidate.softwareSystemId == softwareSystemId)
	return view?.key
}

export const listViews = (model: any) => {
	const viewsList: ViewsList = []
	const sections = Object.keys(model.views).filter(section => section.endsWith('Views'))
	sections.forEach(s => {
		model.views[s].forEach((v: View) => {
			viewsList.push({key: v.key, title: v.title || v.key, section: s})
		})
	})
	return viewsList;
}
