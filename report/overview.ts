"use strict";

// The FA overview document the restored view renders: nodes flattened from the
// compiled plan, entities, rules, the access graph, the findings of the run and
// the summary groups. Built from the new engine's plan, records, classification
// and matcher output in one pass.

import type {
	CountGroup,
	EnrichedFinding,
	EntitySummary,
	FileTreeEntry,
	NodeSummary,
	OverviewData,
	OverviewStats,
	RuleSummary,
} from "./user-report/shared/types.js";
import { buildAccessGraph } from "./access.js";
import { buildEntities } from "./entities.js";
import { buildFileTree } from "./file-tree.js";
import { buildFindings } from "./findings.js";
import { buildNodeIndex } from "./nodes.js";
import { buildRules } from "./rules.js";
import { createSourceReader } from "./scan.js";
import type { FaReportContext, OverviewRow, ReportStream } from "./types.js";

const repoNameOf = (rootDir: string): string => {
	const parts = rootDir.replace(/\\/g, "/").split("/").filter(Boolean);
	return parts[parts.length - 1] ?? rootDir;
};

/** Count items by key, most frequent first; ties keep first-seen order. */
const countBy = <Item>(items: readonly Item[], keyOf: (item: Item) => string): CountGroup[] => {
	const counts = new Map<string, number>();
	for (const item of items) {
		const key = keyOf(item);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return [...counts.entries()].sort((left, right) => right[1] - left[1]).map(([key, count]) => ({ key, count }));
};

const runFilesOf = (context: FaReportContext): string[] => [
	...new Set([...context.classification.fileKeyByFileId.values()]),
].sort((left, right) => left.localeCompare(right));

/**
 * Build the overview document from the compiled plan, the formatted verdict
 * rows and the run context: findings resolved to their owner nodes, the node
 * tree with the real run files, entities with classification examples, rules,
 * the access graph and the summary groups.
 */
export const buildOverviewDocument = (
	stream: ReportStream,
	rows: readonly OverviewRow[],
	context: FaReportContext,
): OverviewData => {
	const plan = stream.config.plan;
	const reader = createSourceReader(stream.rootDir);
	const files = runFilesOf(context);
	const nodeIndex = buildNodeIndex(plan, files, reader);
	const entities: EntitySummary[] = buildEntities({
		plan,
		classification: context.classification,
		stream,
		nodeIndex,
		reader,
	});
	const rules: RuleSummary[] = buildRules(
		plan,
		rows.map((row) => row.verdict),
	);
	const findings: EnrichedFinding[] = buildFindings({
		plan,
		rows,
		classification: context.classification,
		nodeIndex,
	});
	const access = buildAccessGraph({
		stream,
		plan,
		classification: context.classification,
		matches: context.matches,
		nodeIndex,
		findings,
	});
	const fileTree: FileTreeEntry = buildFileTree({
		files,
		findings,
		ownerOf: (file) => plan.nodes.ownerNodeOf(file),
	});

	const nodes: NodeSummary[] = [...nodeIndex.summaries];
	const nodeCounts = new Map<string, number>();
	for (const node of nodes) nodeCounts.set(node.slug, 0);
	for (const finding of findings) {
		if (finding.ownerNode === null) continue;
		const count = nodeCounts.get(finding.ownerNode);
		if (count !== undefined) nodeCounts.set(finding.ownerNode, count + 1);
	}
	const byNode: CountGroup[] = [...nodeCounts.entries()]
		.sort((left, right) => right[1] - left[1])
		.map(([key, count]) => ({ key, count }));
	const folders = nodes.filter((node) => !node.isFile).length;
	const orphans: string[] = [];
	const stats: OverviewStats = {
		nodes: nodes.length,
		folders,
		fileNodes: nodes.length - folders,
		entities: entities.length,
		rules: rules.length,
		findings: findings.length,
		filesWithFindings: new Set(findings.map((finding) => finding.file)).size,
		edges: access.edges.length,
		orphans: orphans.length,
	};
	const repoName = repoNameOf(stream.rootDir);

	return {
		meta: {
			repoRoot: stream.rootDir,
			repoName,
			architecturePath: stream.config.architecturePath ?? "",
			generatedAt: new Date().toISOString(),
			filesScanned: stream.indexedFileCount,
			orphans,
		},
		stats,
		nodes,
		access,
		entities,
		rules,
		findings,
		fileTree,
		groups: {
			byCategory: countBy(findings, (finding) => finding.category),
			byRule: countBy(findings, (finding) => finding.ruleId ?? "structure"),
			byNode,
		},
	};
};

export type { FaReportContext, OverviewRow, ReportStream };
