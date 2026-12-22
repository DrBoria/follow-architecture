"use strict";

// Code-entity summaries: identity, infer, report, actions, homes and the real
// examples the NEW classification matched (record metadata first, source
// snippets for the capped example list).

import type { FaScopeAccess } from "../config/schema.js";
import type { CompiledFaPlan, FaCompiledEntity } from "../config/yaml-compiler.js";
import type { FaClassification } from "../filter/classify.js";
import type { FaRecordForm } from "../normalize/tap.js";
import type {
	EntityAction,
	EntityExample,
	EntityHome,
	EntitySummary,
	MatchedRange,
	ScopeAccessor,
} from "./user-report/shared/types.js";
import { predicateLabelOf, toFieldValue } from "./predicates.js";
import type { NodeIndex } from "./nodes.js";
import type { SourceReader } from "./scan.js";
import type { ReportStream } from "./types.js";

const MAX_EXAMPLES_PER_ENTITY = 8;

const scopeAccessorOf = (access: FaScopeAccess): ScopeAccessor => ({
	scope: access.scope,
	segments: [...access.segments],
	...(access.type === undefined ? {} : { type: access.type }),
	...(access.entity === undefined
		? {}
		: { entity: Array.isArray(access.entity) ? [...access.entity] : [access.entity] }),
});

const actionsOf = (entity: FaCompiledEntity): EntityAction[] =>
	Object.entries(entity.actions).map(([kind, cell]) => ({
		kind,
		of: null,
		from: cell.where.map(predicateLabelOf),
		scopeAccess: (cell.scopeAccess ?? []).map(scopeAccessorOf),
	}));

const homesOf = (slug: string, plan: CompiledFaPlan, nodeIndex: NodeIndex): EntityHome[] => {
	const homes: EntityHome[] = [];
	for (const entry of plan.nodes.entityHomes[slug] ?? []) {
		const nodeSlug = entry.node ?? "";
		const existing = homes.find((home) => home.slug === nodeSlug);
		if (existing !== undefined) {
			if (entry.template.length > 0 && !existing.labels.includes(entry.template)) {
				existing.labels.push(entry.template);
			}
			continue;
		}
		const node = nodeIndex.summaryBySlug.get(nodeSlug);
		homes.push({
			slug: nodeSlug,
			paths: node === undefined ? [] : [...node.paths],
			label: entry.template,
			labels: entry.template.length > 0 ? [entry.template] : [],
		});
	}
	return homes;
};

interface ExampleCandidate {
	readonly recordId: number;
	readonly file: string;
	readonly line: number;
	readonly lineEnd: number;
	readonly name: string;
	readonly rank: number;
}

const collectExamples = (
	stream: ReportStream,
	classification: FaClassification,
	slug: string,
	reader: SourceReader,
): { readonly examples: EntityExample[]; readonly exampleCount: number } => {
	const recordIds = classification.entityRecordIds.get(slug) ?? [];
	const seen = new Set<string>();
	const candidates: ExampleCandidate[] = [];
	for (const recordId of recordIds) {
		const meta = stream.recordMeta(recordId);
		if (meta === null) continue;
		const named = meta.name.length > 0;
		const name = named ? meta.name : "(anonymous)";
		const key = `${meta.fileKey}|${String(meta.lineStart)}|${name}`;
		if (seen.has(key)) continue;
		seen.add(key);
		candidates.push({
			recordId,
			file: meta.fileKey,
			line: meta.lineStart,
			lineEnd: meta.lineEnd,
			name,
			rank: named ? 0 : 1,
		});
	}
	candidates.sort((left, right) => left.rank - right.rank);
	const examples = candidates.slice(0, MAX_EXAMPLES_PER_ENTITY).map((candidate): EntityExample => {
		const form = stream.readBlob<FaRecordForm>(candidate.recordId);
		const code = reader.snippet(candidate.file, candidate.line);
		const why = form?.framework.component === true ? "renders JSX" : "function-shaped piece";
		const lastIndex = code === null ? -1 : code.lines.length - 1;
		const to = Math.max(0, Math.min(lastIndex, candidate.lineEnd - candidate.line));
		const matched: MatchedRange[] = lastIndex >= 0 ? [{ from: 0, to, why }] : [];
		return {
			file: candidate.file,
			line: candidate.line,
			name: candidate.name,
			rank: candidate.rank,
			code,
			matched,
		};
	});
	return { examples, exampleCount: candidates.length };
};

/** Build the entity summaries of the run: homes, actions, examples and counts. */
export const buildEntities = (input: {
	readonly plan: CompiledFaPlan;
	readonly classification: FaClassification;
	readonly stream: ReportStream;
	readonly nodeIndex: NodeIndex;
	readonly reader: SourceReader;
}): EntitySummary[] =>
	input.plan.entities.map((entity) => {
		const { examples, exampleCount } = collectExamples(
			input.stream,
			input.classification,
			entity.slug,
			input.reader,
		);
		return {
			slug: entity.slug,
			name: entity.name ?? entity.slug,
			infer: entity.predicate === null ? null : toFieldValue(entity.predicate),
			report: {
				message: entity.report?.description ?? null,
				fix: entity.report?.fix ?? null,
			},
			actions: actionsOf(entity),
			homes: homesOf(entity.slug, input.plan, input.nodeIndex),
			examples,
			exampleCount,
		};
	});
