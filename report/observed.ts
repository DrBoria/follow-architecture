"use strict";

// WHAT THE RUN SAW, aggregated: every shared EdgeCSR relation between two
// files folded into one row per (kind, from entity, to entity) with the number
// of places, the number refused by the actions matrix, and the first place as
// an example sentence + `file:line` read from the record forms.

import { edgesFrom } from "@md-code/utils/csr";
import { relationKindOf } from "@md-code/eslint-plugin/rule/relation-codes";
import type { RecordMeta } from "@md-code/eslint-plugin/rule/types";

import type { FaClassification } from "../filter/classify.js";
import type { FaMatch } from "../matcher/run.js";
import { ACTIONS_MATRIX_RULE } from "../matcher/run.js";
import type { FaRecordForm } from "../normalize/tap.js";
import type { ObservedEdge, ObservedPlace } from "./user-report/shared/types.js";
import { foundValueText } from "./predicates.js";
import type { ReportStream } from "./types.js";

interface Row {
	readonly kind: string;
	readonly from: string;
	readonly to: string;
	count: number;
	broken: number;
	sample: ObservedPlace;
}

const isEarlier = (left: ObservedPlace, right: ObservedPlace): boolean =>
	left.file < right.file || (left.file === right.file && left.line < right.line);

const sampleOfKind = (
	kind: string,
	form: FaRecordForm | null,
	meta: RecordMeta | null,
	file: string,
	targetSymbol: string,
): ObservedPlace => {
	const line = meta?.lineStart ?? 1;
	switch (kind) {
		case "declare":
			return { file, line, sentence: "is declared here" };
		case "call": {
			const call = form?.calls[0];
			if (call === undefined) return { file, line, sentence: `calls \`${targetSymbol}\`` };
			return {
				file,
				line: call.line > 0 ? call.line : line,
				sentence: `calls \`${call.action}\` of \`${call.origin}\``,
			};
		}
		case "import":
		case "typeImport": {
			const imported = form?.imports[0];
			if (imported === undefined) {
				return {
					file,
					line,
					sentence: kind === "import" ? `imports \`${targetSymbol}\`` : `names a type of \`${targetSymbol}\``,
				};
			}
			return {
				file,
				line,
				sentence:
					kind === "import" ? `imports \`${imported.source}\`` : `names a type of \`${imported.source}\``,
			};
		}
		case "export": {
			const exported = form?.exports[0];
			if (exported === undefined) return { file, line, sentence: `exports \`${targetSymbol}\`` };
			return {
				file,
				line,
				sentence:
					exported.from.length > 0
						? `re-exports \`${exported.from}\``
						: `exports \`${form?.name ?? targetSymbol}\``,
			};
		}
		case "assign": {
			const assignment = form?.assignments[0];
			return assignment === undefined
				? { file, line, sentence: `writes into \`${targetSymbol}\`` }
				: {
						file,
						line: assignment.line > 0 ? assignment.line : line,
						sentence: `writes into \`${assignment.target}\``,
					};
		}
		case "mutate": {
			const assignment = form?.assignments[0];
			return assignment === undefined
				? { file, line, sentence: `changes \`${targetSymbol}\`` }
				: {
						file,
						line: assignment.line > 0 ? assignment.line : line,
						sentence: `changes \`${assignment.target}\``,
					};
		}
		case "read":
			return { file, line, sentence: `reads \`${form?.name ?? targetSymbol}\`` };
		default:
			return { file, line, sentence: `${kind} \`${targetSymbol}\`` };
	}
};

/** Aggregate the shared EdgeCSR into the observed entity pair rows. */
export const observedEdgesOf = (input: {
	readonly stream: ReportStream;
	readonly classification: FaClassification;
	readonly matches: readonly FaMatch[];
}): ObservedEdge[] => {
	const { stream, classification, matches } = input;
	const view = stream.edges;
	const fileKeyByFileId = classification.fileKeyByFileId;
	const fileEntities = classification.fileEntities;
	const fileIdByKey = new Map<string, number>();
	for (const [fileId, key] of fileKeyByFileId) fileIdByKey.set(key, fileId);

	const brokenBy = new Map<string, number>();
	for (const match of matches) {
		if (match.rule !== ACTIONS_MATRIX_RULE) continue;
		const from = classification.recordEntity.get(match.recordId);
		if (from === undefined) continue;
		const relation = foundValueText(match.found["relation"]);
		const target = foundValueText(match.found["target"]);
		if (relation.length === 0 || target.startsWith("node_modules/") || target.startsWith("global#")) {
			continue;
		}
		const targetFileKey = target.split("#")[0] ?? target;
		const targetFileId = fileIdByKey.get(targetFileKey);
		if (targetFileId === undefined) continue;
		for (const to of fileEntities.get(targetFileId) ?? []) {
			const key = `${relation}|${from}|${to}`;
			brokenBy.set(key, (brokenBy.get(key) ?? 0) + 1);
		}
	}

	const firstRecordCache = new Map<number, { readonly meta: RecordMeta | null; readonly form: FaRecordForm | null }>();
	const firstRecordOf = (
		fileId: number,
	): { readonly meta: RecordMeta | null; readonly form: FaRecordForm | null } => {
		const cached = firstRecordCache.get(fileId);
		if (cached !== undefined) return cached;
		const recordId = classification.recordsByFile.get(fileId)?.[0];
		let entry: { readonly meta: RecordMeta | null; readonly form: FaRecordForm | null } = {
			meta: null,
			form: null,
		};
		if (recordId !== undefined) {
			const meta = stream.recordMeta(recordId);
			const form = meta === null ? null : stream.readBlob<FaRecordForm>(recordId);
			entry = { meta, form };
		}
		firstRecordCache.set(fileId, entry);
		return entry;
	};

	const rows = new Map<string, Row>();
	for (let srcFileId = 0; srcFileId < view.nodeCount; srcFileId += 1) {
		const sources = fileEntities.get(srcFileId) ?? [];
		if (sources.length === 0) continue;
		const edges = edgesFrom(view, srcFileId);
		if (edges.length === 0) continue;
		const sourceFile = fileKeyByFileId.get(srcFileId);
		if (sourceFile === undefined) continue;
		const first = firstRecordOf(srcFileId);
		for (const edge of edges) {
			if (edge.dstNodeId === 0) continue;
			const targets = fileEntities.get(edge.dstNodeId) ?? [];
			if (targets.length === 0) continue;
			const kind = relationKindOf(edge.edgeKind);
			const sample = sampleOfKind(kind, first.form, first.meta, sourceFile, edge.target);
			for (const from of sources) {
				for (const to of targets) {
					const key = `${kind}|${from}|${to}`;
					const row = rows.get(key);
					if (row === undefined) {
						rows.set(key, { kind, from, to, count: 1, broken: 0, sample });
						continue;
					}
					row.count += 1;
					if (isEarlier(sample, row.sample)) row.sample = sample;
				}
			}
		}
	}

	return [...rows.values()]
		.map((row) => ({
			...row,
			broken: brokenBy.get(`${row.kind}|${row.from}|${row.to}`) ?? 0,
		}))
		.sort(
			(left, right) =>
				left.from.localeCompare(right.from) ||
				left.to.localeCompare(right.to) ||
				left.kind.localeCompare(right.kind),
		);
};
