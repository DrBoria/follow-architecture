"use strict";

// Node summaries for the overview: the declared nodes of the compiled plan
// with their resolved paths, real files of the run, line counts and source
// samples, plus the entity-home index derived from the same plan tree.

import type { CompiledFaPlan, FaEntityHome, FaNodeTreeNode } from "../config/yaml-compiler.js";
import type { NodeSummary } from "./user-report/shared/types.js";
import type { SourceReader } from "./scan.js";

/** One declared node of the compiled tree, flattened. */
export interface FlatNode {
	readonly slug: string;
	readonly name: string;
	readonly path: string;
	readonly parent: string | null;
	readonly children: string[];
	readonly entities: readonly string[];
	readonly closed: boolean;
	readonly isFile: boolean;
}

/** The node index the other report sections read. */
export interface NodeIndex {
	readonly flat: readonly FlatNode[];
	readonly bySlug: ReadonlyMap<string, FlatNode>;
	readonly summaries: readonly NodeSummary[];
	readonly summaryBySlug: ReadonlyMap<string, NodeSummary>;
	readonly homes: Readonly<Record<string, readonly FaEntityHome[]>>;
	/** The declared node summaries that give an entity a home, in home order. */
	readonly homeNodesOf: (entitySlug: string) => readonly NodeSummary[];
	/** Node slug → the entity slugs that have a home there. */
	readonly entitiesAtNode: ReadonlyMap<string, readonly string[]>;
}

const isFileNodePath = (path: string): boolean => {
	const last = path.split("/").pop() ?? path;
	return /\.[A-Za-z0-9]+$/.test(last);
};

/** Flatten the compiled node tree to declared nodes (structural children are skipped). */
export const flattenNodes = (root: FaNodeTreeNode): FlatNode[] => {
	const out: FlatNode[] = [];
	const visit = (node: FaNodeTreeNode, parentSlug: string | null): void => {
		if (node.slug === null) {
			for (const child of node.children) visit(child, parentSlug);
			return;
		}
		const record: FlatNode = {
			slug: node.slug,
			name: node.name,
			path: node.path,
			parent: parentSlug,
			children: node.children.map((child) => child.slug ?? child.name),
			entities: [...node.entities],
			closed: node.closed,
			isFile: isFileNodePath(node.path),
		};
		out.push(record);
		for (const child of node.children) visit(child, node.slug);
	};
	visit(root, null);
	return out;
};

/**
 * Build the node index from the compiled plan, the run's files and a source
 * reader: every file lands in its deepest declared node (`ownerNodeOf`), node
 * summaries carry the real file list, line count and a first-lines sample.
 */
export const buildNodeIndex = (
	plan: CompiledFaPlan,
	files: readonly string[],
	reader: SourceReader,
): NodeIndex => {
	const flat = flattenNodes(plan.nodes.root);
	const bySlug = new Map(flat.map((node) => [node.slug, node]));
	const homes = plan.nodes.entityHomes;

	const ownedBySlug = new Map<string, string[]>();
	for (const file of files) {
		const owner = plan.nodes.ownerNodeOf(file);
		if (owner === null) continue;
		const list = ownedBySlug.get(owner) ?? [];
		list.push(file);
		ownedBySlug.set(owner, list);
	}

	const entitiesAtNode = new Map<string, string[]>();
	for (const node of flat) entitiesAtNode.set(node.slug, []);
	for (const entity of plan.entities) {
		const seen = new Set<string>();
		for (const home of homes[entity.slug] ?? []) {
			if (home.node === null || seen.has(home.node)) continue;
			seen.add(home.node);
			const list = entitiesAtNode.get(home.node);
			if (list !== undefined && !list.includes(entity.slug)) list.push(entity.slug);
		}
	}

	const summaries: NodeSummary[] = flat.map((node) => {
		const owned = [...(ownedBySlug.get(node.slug) ?? [])].sort((left, right) => left.localeCompare(right));
		const lineCount = owned.reduce((sum, file) => sum + reader.lineCount(file), 0);
		const exampleFile = owned[0] ?? null;
		const snippet = exampleFile === null ? null : reader.snippet(exampleFile, 1, { max: 12 });
		return {
			slug: node.slug,
			name: node.name,
			paths: [node.path],
			isFile: node.isFile,
			parents: node.parent === null ? [] : [node.parent],
			children: [...node.children],
			report: null,
			files: owned.slice(0, 40),
			fileCount: owned.length,
			lineCount,
			exampleFile,
			sample: exampleFile !== null && snippet !== null ? { file: exampleFile, ...snippet } : null,
			entities: [...(entitiesAtNode.get(node.slug) ?? [])],
			closed: node.closed,
		};
	});
	const summaryBySlug = new Map(summaries.map((summary) => [summary.slug, summary]));

	const homeNodesOf = (entitySlug: string): readonly NodeSummary[] => {
		const out: NodeSummary[] = [];
		const seen = new Set<string>();
		for (const home of homes[entitySlug] ?? []) {
			if (home.node === null || seen.has(home.node)) continue;
			seen.add(home.node);
			const summary = summaryBySlug.get(home.node);
			if (summary !== undefined) out.push(summary);
		}
		return out;
	};

	return { flat, bySlug, summaries, summaryBySlug, homes, homeNodesOf, entitiesAtNode };
};
