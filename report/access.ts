"use strict";

// The access graph the Entities screen draws: folder→folder edges of the
// declared entity actions (mirrored pairs drawn once), violations from the
// run's findings, per-folder adjacency, the entity-level projection and the
// observed relation pairs from the shared EdgeCSR.

import { RELATION_KINDS } from "@md-code/eslint-plugin/rule/relation-codes";

import type { FaActionCell, FaPredicate, FaScopeAccess } from "../config/schema.js";
import type { CompiledFaPlan } from "../config/yaml-compiler.js";
import type { FaClassification } from "../filter/classify.js";
import type { FaMatch } from "../matcher/run.js";
import type {
	AccessEdge,
	AccessGraph,
	Adjacency,
	EntityNode,
	EnrichedFinding,
	GraphViolation,
	Mention,
	NodeSummary,
	ObservedEdge,
	Unplaceable,
} from "./user-report/shared/types.js";
import {
	predicateEntitiesOf,
	predicateGlobOf,
	predicateLabelOf,
	predicateNodeOf,
	predicateSameOf,
	predicateViaOf,
} from "./predicates.js";
import type { NodeIndex } from "./nodes.js";
import { observedEdgesOf } from "./observed.js";
import type { ReportStream } from "./types.js";

type ParsedWhere =
	| {
			readonly type: "entity";
			readonly entity: string;
			readonly entities: string[];
			readonly same: boolean;
			readonly via: string | null;
	  }
	| { readonly type: "node"; readonly node: string }
	| { readonly type: "glob"; readonly glob: string }
	| { readonly type: "query" };

const parseWhere = (predicate: FaPredicate): ParsedWhere => {
	const entities = predicateEntitiesOf(predicate);
	if (entities.length > 0) {
		return {
			type: "entity",
			entity: entities[0] ?? "",
			entities,
			same: predicateSameOf(predicate),
			via: predicateViaOf(predicate),
		};
	}
	const node = predicateNodeOf(predicate);
	if (node !== null) return { type: "node", node };
	const glob = predicateGlobOf(predicate);
	if (glob !== null) return { type: "glob", glob };
	return { type: "query" };
};

const accessorLabelOf = (access: FaScopeAccess): string => {
	const segments = access.segments ?? [];
	if (segments.length === 0) {
		if (access.type !== undefined && access.type.length > 0) {
			return `(value: ${access.type.slice(access.type.lastIndexOf(".") + 1)})`;
		}
		return "";
	}
	const joined = segments.join(".");
	return access.scope === "function" || access.scope === "method" ? `${joined}(…)` : joined;
};

const scopeOf = (entry: ParsedWhere, cell: FaActionCell): string[] => {
	if (entry.type === "entity" && entry.via === "import") return [];
	// One pass: every accessor is labelled and the empty ones are dropped inline —
	// the previous `map(...).filter(...)` allocated two arrays per edge.
	const out: string[] = [];
	for (const access of cell.scopeAccess ?? []) {
		const label = accessorLabelOf(access);
		if (label.length > 0) out.push(label);
	}

	return out;
};

const viaOf = (entry: ParsedWhere): string => {
	if (entry.type === "entity") return `entity ${entry.entities.join(", ")}`;
	if (entry.type === "node") return `node ${entry.node}`;
	if (entry.type === "glob") return `glob ${entry.glob}`;
	return "filter";
};

const isVarSegment = (segment: string): boolean => /^\{[^}]+\}$/.test(segment);
const segmentsOfPath = (path: string): string[] => path.split("/").filter((segment) => segment.length > 0);
const dirsOf = (node: NodeSummary): string[] => segmentsOfPath(node.paths[0] ?? "").slice(0, -1);

const dirsAgree = (left: readonly string[], right: readonly string[]): boolean => {
	if (left.length !== right.length) return false;
	return left.every((segment, index) => {
		const other = right[index] ?? "";
		return isVarSegment(segment) && isVarSegment(other) ? true : segment === other;
	});
};

const sameInstance = (actor: NodeSummary, subject: NodeSummary): boolean => {
	const last = segmentsOfPath(subject.paths[0] ?? "").slice(-1)[0] ?? "";
	const single = !isVarSegment(last);
	const repeats = dirsOf(subject).some(isVarSegment);
	return single && (!repeats || dirsAgree(dirsOf(actor), dirsOf(subject)));
};

const actionKinds = (plan: CompiledFaPlan): string[] => {
	const kinds: string[] = [...RELATION_KINDS];
	const seen = new Set<string>(kinds);
	for (const entity of plan.entities) {
		for (const kind of Object.keys(entity.actions)) {
			if (seen.has(kind)) continue;
			seen.add(kind);
			kinds.push(kind);
		}
	}
	return kinds;
};

const edgeOf = (args: {
	readonly kind: string;
	readonly entry: ParsedWhere;
	readonly cell: FaActionCell;
	readonly actor: NodeSummary;
	readonly subject: NodeSummary;
	readonly targetSlug: string;
	readonly entitiesAt: ReadonlyMap<string, readonly string[]>;
}): AccessEdge => {
	const { kind, entry, cell, actor, subject, targetSlug, entitiesAt } = args;
	return {
		kind,
		kinds: [kind],
		scope: scopeOf(entry, cell),
		from: subject.slug,
		to: actor.slug,
		fromPath: subject.paths[0] ?? "",
		toPath: actor.paths[0] ?? "",
		actor: actor.slug,
		actorPath: actor.paths[0] ?? "",
		actorEntities: [...(entitiesAt.get(actor.slug) ?? [])],
		actorEntity: entry.type === "entity" ? entry.entity : null,
		subject: subject.slug,
		subjectPath: subject.paths[0] ?? "",
		fromEntities: [...(entitiesAt.get(subject.slug) ?? [])],
		same: entry.type === "entity" ? entry.same : false,
		via: viaOf(entry),
		target: targetSlug,
	};
};

const collectEdges = (
	plan: CompiledFaPlan,
	nodeIndex: NodeIndex,
): {
	readonly edges: AccessEdge[];
	readonly unplaceable: Unplaceable[];
	readonly mentions: Record<string, Mention[]>;
} => {
	const bySlug = nodeIndex.summaryBySlug;
	const unplaceable: Unplaceable[] = [];
	const mentions: Record<string, Mention[]> = {};
	const seen = new Set<string>();
	const edges: AccessEdge[] = [];

	const homesOf = (slug: string): readonly NodeSummary[] => nodeIndex.homeNodesOf(slug);
	const sourcesOf = (entry: ParsedWhere): NodeSummary[] => {
		if (entry.type === "entity") {
			const out: NodeSummary[] = [];
			for (const slug of entry.entities) {
				for (const home of homesOf(slug)) {
					if (!out.includes(home)) out.push(home);
				}
			}
			return out;
		}
		if (entry.type === "node") {
			const node = bySlug.get(entry.node);
			return node === undefined ? [] : [node];
		}
		return [];
	};

	for (const entity of plan.entities) {
		const targets = homesOf(entity.slug);
		for (const [kind, cell] of Object.entries(entity.actions)) {
			for (const predicate of cell.where) {
				const entry = parseWhere(predicate);
				const sources = sourcesOf(entry);
				if (sources.length === 0) {
					unplaceable.push({ kind, targetEntity: entity.slug, who: predicateLabelOf(predicate) });
					if (entry.type === "entity") {
						for (const actor of entry.entities) {
							const list = mentions[actor] ?? [];
							list.push({
								kind,
								targetEntity: entity.slug,
								targetPaths: targets.map((target) => target.paths[0] ?? ""),
							});
							mentions[actor] = list;
						}
					}
					continue;
				}
				for (const actor of sources) {
					for (const subject of targets) {
						if (entry.type === "entity" && entry.same && !sameInstance(actor, subject)) continue;
						const key = `${kind}:${subject.slug}->${actor.slug}`;
						if (seen.has(key)) continue;
						seen.add(key);
						edges.push(
							edgeOf({
								kind,
								entry,
								cell,
								actor,
								subject,
								targetSlug: entity.slug,
								entitiesAt: nodeIndex.entitiesAtNode,
							}),
						);
					}
				}
			}
		}
	}
	return { edges, unplaceable, mentions };
};

const withoutMirrored = (edges: readonly AccessEdge[], bySlug: ReadonlyMap<string, NodeSummary>): AccessEdge[] => {
	const depthOf = (slug: string): number => (bySlug.get(slug)?.paths[0] ?? "").split("/").length;
	const pairs = new Map<string, AccessEdge[]>();
	for (const edge of edges) {
		if (edge.same || edge.from === edge.to) continue;
		const key = `${edge.via}|${edge.kind}|${[edge.from, edge.to].sort().join("|")}`;
		const list = pairs.get(key) ?? [];
		list.push(edge);
		pairs.set(key, list);
	}
	const mirrored = new Set<AccessEdge>();
	for (const list of pairs.values()) {
		if (list.length < 2) continue;
		const into = [...list].sort((left, right) => depthOf(right.from) - depthOf(left.from))[0];
		for (const edge of list) {
			if (edge !== into) mirrored.add(edge);
		}
	}
	return edges.filter((edge) => !mirrored.has(edge));
};

const slugOfPath = (path: string | null | undefined, plan: CompiledFaPlan): string | null => {
	if (!path) return null;
	if (path.startsWith("node_modules/") || path.startsWith("global#")) return null;
	const targetFile = path.split("#")[0] ?? path;
	return plan.nodes.ownerNodeOf(targetFile);
};

const graphViolations = (findings: readonly EnrichedFinding[], plan: CompiledFaPlan): GraphViolation[] => {
	const out: GraphViolation[] = [];
	for (const finding of findings) {
		const violation = finding.violation;
		if (violation === null || finding.ownerNode === null || violation.targetNode.length === 0) continue;
		out.push({
			kind: violation.kind,
			from: finding.ownerNode,
			to: slugOfPath(violation.targetPath, plan) ?? violation.targetNode,
			entity: violation.targetNode,
			file: finding.file,
			line: finding.line,
			title: finding.title,
		});
	}
	return out;
};

const markBroken = (edges: readonly AccessEdge[], violations: readonly GraphViolation[]): AccessEdge[] => {
	const brokenBy = new Map<string, GraphViolation[]>();
	for (const violation of violations) {
		const key = `${violation.kind}|${violation.from}|${violation.to}`;
		const list = brokenBy.get(key) ?? [];
		list.push(violation);
		brokenBy.set(key, list);
	}
	return edges.map((edge) => {
		const broken = brokenBy.get(`${edge.kind}|${edge.from}|${edge.to}`) ?? null;
		return {
			...edge,
			kinds: [edge.kind],
			scope: [...(edge.scope ?? [])],
			...(broken === null ? {} : { broken: true, brokenCount: broken.length }),
		};
	});
};

const adjacencyOf = (nodes: readonly NodeSummary[], edges: readonly AccessEdge[]): Record<string, Adjacency> => {
	const byNode: Record<string, Adjacency> = {};
	for (const node of nodes) byNode[node.slug] = { in: [], out: [] };
	for (const edge of edges) {
		byNode[edge.from]?.out.push(edge);
		byNode[edge.to]?.in.push(edge);
	}
	return byNode;
};

const entityKinds = (edges: readonly AccessEdge[]): string[] => {
	const out: string[] = [];
	for (const edge of edges) {
		if (!out.includes(edge.target)) out.push(edge.target);
	}
	return out;
};

const entityNodesOf = (plan: CompiledFaPlan): EntityNode[] =>
	plan.entities.map((entity) => {
		const places: string[] = [];
		for (const home of plan.nodes.entityHomes[entity.slug] ?? []) {
			if (!places.includes(home.template)) places.push(home.template);
		}
		return {
			slug: entity.slug,
			name: entity.name ?? entity.slug,
			paths: [...places],
			places,
			note: places.length > 0 ? null : "no home — lives beside its caller",
			fileCount: 0,
		};
	});

/**
 * The violation count per (kind, target entity), nested by kind so no key can
 * collide. Built once and read per edge: counting over the whole violation list
 * for every edge was O(edges × violations).
 */
const brokenCountsOf = (violations: readonly GraphViolation[]): Map<string, Map<string, number>> => {
	const byKind = new Map<string, Map<string, number>>();
	for (const violation of violations) {
		let byEntity = byKind.get(violation.kind);
		if (byEntity === undefined) {
			byEntity = new Map<string, number>();
			byKind.set(violation.kind, byEntity);
		}
		byEntity.set(violation.entity, (byEntity.get(violation.entity) ?? 0) + 1);
	}

	return byKind;
};

const brokenCountOf = (counts: ReadonlyMap<string, ReadonlyMap<string, number>>, kind: string, targetEntity: string): number =>
	counts.get(kind)?.get(targetEntity) ?? 0;

const actorEntitiesOf = (edge: AccessEdge): string[] =>
	edge.actorEntity ? [edge.actorEntity] : (edge.actorEntities ?? []);

const entityEdgeOf = (edge: AccessEdge, fromEntity: string, brokenCount: number): AccessEdge => ({
	kind: edge.kind,
	kinds: [...edge.kinds],
	scope: [...edge.scope],
	...(brokenCount > 0 ? { broken: true, brokenCount } : {}),
	from: fromEntity,
	to: edge.target,
	fromPath: fromEntity,
	toPath: edge.target,
	actor: fromEntity,
	actorEntity: fromEntity,
	subject: edge.target,
	same: edge.same,
	via: `entity ${fromEntity}`,
	target: edge.target,
});

const mentionEdgesOf = (
	mentions: Record<string, Mention[]>,
	violations: readonly GraphViolation[],
): AccessEdge[] => {
	const out: AccessEdge[] = [];
	const seen = new Set<string>();
	const brokenCounts = brokenCountsOf(violations);
	for (const [actor, list] of Object.entries(mentions)) {
		for (const mention of list) {
			const key = `${mention.kind}:${actor}->${mention.targetEntity}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const brokenCount = brokenCountOf(brokenCounts, mention.kind, mention.targetEntity);
			out.push({
				kind: mention.kind,
				kinds: [mention.kind],
				scope: [],
				...(brokenCount > 0 ? { broken: true, brokenCount } : {}),
				from: actor,
				to: mention.targetEntity,
				fromPath: actor,
				toPath: mention.targetEntity,
				actor,
				actorEntity: actor,
				subject: mention.targetEntity,
				same: false,
				via: `entity ${actor}`,
				target: mention.targetEntity,
			});
		}
	}
	return out;
};

const observedEdgeOf = (observed: ObservedEdge): AccessEdge => ({
	kind: observed.kind,
	kinds: [observed.kind],
	scope: [],
	...(observed.broken > 0 ? { broken: true, brokenCount: observed.broken } : {}),
	from: observed.from,
	to: observed.to,
	fromPath: observed.from,
	toPath: observed.to,
	actor: observed.from,
	actorEntity: observed.from,
	subject: observed.to,
	same: false,
	via: `entity ${observed.from}`,
	target: observed.to,
	count: observed.count,
	sample: observed.sample,
});

const pairKeyOf = (kind: string, from: string, to: string): string => `${kind}|${from}|${to}`;

const withObserved = (declared: readonly AccessEdge[], observed: readonly ObservedEdge[]): AccessEdge[] => {
	const out: AccessEdge[] = declared.map((edge) => ({
		...edge,
		kinds: [...edge.kinds],
		scope: [...edge.scope],
		declared: true,
	}));
	const byPair = new Map(out.map((edge) => [pairKeyOf(edge.kind, edge.from, edge.to), edge] as const));
	for (const row of observed) {
		const at = byPair.get(pairKeyOf(row.kind, row.from, row.to));
		if (at !== undefined) {
			at.count = row.count;
			at.sample = row.sample;
			if (row.broken > 0) {
				at.broken = true;
				at.brokenCount = row.broken;
			}
			continue;
		}
		const edge = observedEdgeOf(row);
		byPair.set(pairKeyOf(row.kind, row.from, row.to), edge);
		out.push(edge);
	}
	return out;
};

const entityEdgesOf = (
	edges: readonly AccessEdge[],
	violations: readonly GraphViolation[],
	mentions: Record<string, Mention[]>,
	observed: readonly ObservedEdge[],
): AccessEdge[] => {
	const out: AccessEdge[] = [];
	const seen = new Set<string>();
	const brokenCounts = brokenCountsOf(violations);
	for (const edge of edges) {
		const targetEntity = edge.target;
		const brokenCount = brokenCountOf(brokenCounts, edge.kind, targetEntity);
		for (const fromEntity of actorEntitiesOf(edge)) {
			if (fromEntity.length === 0) continue;
			const key = `${edge.kind}:${fromEntity}->${targetEntity}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push(entityEdgeOf(edge, fromEntity, brokenCount));
		}
	}
	out.push(...mentionEdgesOf(mentions, violations));
	return withObserved(out, observed);
};

export interface AccessInput {
	readonly stream: ReportStream;
	readonly plan: CompiledFaPlan;
	readonly classification: FaClassification;
	readonly matches: readonly FaMatch[];
	readonly nodeIndex: NodeIndex;
	readonly findings: readonly EnrichedFinding[];
}

/** Build the complete access graph of the run. */
export const buildAccessGraph = (input: AccessInput): AccessGraph => {
	const { plan, nodeIndex, findings } = input;
	const bySlug = nodeIndex.summaryBySlug;
	const observed = observedEdgesOf({
		stream: input.stream,
		classification: input.classification,
		matches: input.matches,
	});
	const { edges, unplaceable, mentions } = collectEdges(plan, nodeIndex);
	const drawn = withoutMirrored(edges, bySlug);
	const violations = graphViolations(findings, plan);
	const merged = markBroken(drawn, violations);
	return {
		kinds: actionKinds(plan),
		entities: entityKinds(merged),
		edges: merged,
		violations,
		unplaceable,
		mentions,
		byNode: adjacencyOf(nodeIndex.summaries, merged),
		entityNodes: entityNodesOf(plan),
		entityEdges: entityEdgesOf(edges, violations, mentions, observed),
		observed,
	};
};
