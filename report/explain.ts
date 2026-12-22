"use strict";

// The finding's words and its highlight: every `{placeholder}` of the report
// templates filled from the verdict's `found` values and the record form, the
// `{files}` folder count from the run's file list, the `{destination}` path from
// the report's own `fix.location`, and the highlight range read from the CSS
// declaration the finding's literals came from. Nothing is invented: when a
// template names a value neither the verdict nor the form carries, the
// placeholder is left as written.

import type { FaActionCell } from "../config/schema.js";
import type { CompiledFaPlan, FaCompiledEntity, FaNodeTreeNode, FaReportPlace } from "../config/yaml-compiler.js";
import type { FaVerdict } from "../decision-maker/decide.js";
import type { FaClassification } from "../filter/classify.js";
import type { FaFoundValue } from "../matcher/run.js";
import { ACTIONS_MATRIX_RULE } from "../matcher/run.js";
import type { FaRecordForm } from "../normalize/tap.js";
import { nounOf, verbOf } from "./errorTypes/vocabulary/verbs.js";
import { foundValueText, predicateEntitiesOf } from "./predicates.js";
import type { ReportStream } from "./types.js";
import type { FindingHighlight } from "./user-report/shared/types.js";

/** The facts one explanation pass reads beyond the verdict. */
export interface ExplainContext {
	readonly stream: ReportStream;
	readonly classification: FaClassification;
	readonly plan: CompiledFaPlan;
	/** dirname → how many run files sit directly in it (`location.files` count). */
	readonly folderCounts: ReadonlyMap<string, number>;
	/** One record's Stream 1 form, cached (read lazily, only for a finding that needs it). */
	readonly formOf: (recordId: number) => FaRecordForm | null;
}

/** One finding's explained text: message, fix, highlight and named destination. */
export interface ExplainedVerdict {
	readonly message: string;
	readonly fix: string | null;
	readonly highlight: FindingHighlight | null;
	readonly destination: { readonly node: string; readonly path: string } | null;
}

const dirnameOf = (fileKey: string): string => {
	const cut = fileKey.lastIndexOf("/");
	return cut <= 0 ? "." : fileKey.slice(0, cut);
};

const basenameOf = (fileKey: string): string => {
	const segments = fileKey.split("/");
	return segments[segments.length - 1] ?? fileKey;
};

const nodePathOf = (node: FaNodeTreeNode, slug: string): string | null => {
	if (node.slug === slug) return node.path;
	for (const child of node.children) {
		const found = nodePathOf(child, slug);
		if (found !== null) return found;
	}
	return null;
};

/** The entities an action cell allows (`where` predicates' entity slugs). */
export const allowedActorsOf = (cell: FaActionCell | undefined): string[] => {
	const out: string[] = [];
	for (const predicate of cell?.where ?? []) {
		for (const slug of predicateEntitiesOf(predicate)) {
			if (!out.includes(slug)) out.push(slug);
		}
	}
	return out;
};

/** Build the cached explanation context of one report run. */
export const createExplainContext = (
	stream: ReportStream,
	classification: FaClassification,
): ExplainContext => {
	const folderCounts = new Map<string, number>();
	const seen = new Set<string>();
	for (const key of classification.fileKeyByFileId.values()) {
		if (seen.has(key)) continue;
		seen.add(key);
		const dir = dirnameOf(key);
		folderCounts.set(dir, (folderCounts.get(dir) ?? 0) + 1);
	}
	const cache = new Map<number, FaRecordForm | null>();
	const formOf = (recordId: number): FaRecordForm | null => {
		if (cache.has(recordId)) return cache.get(recordId) ?? null;
		let form: FaRecordForm | null = null;
		try {
			form = stream.readBlob<FaRecordForm>(recordId);
		} catch {
			form = null;
		}
		cache.set(recordId, form);
		return form;
	};
	return { stream, classification, plan: stream.config.plan, folderCounts, formOf };
};

const SUBSTITUTE = /\{([A-Za-z0-9_]+)\}/g;

const substitute = (template: string, values: Readonly<Record<string, string>>): string =>
	template.replace(SUBSTITUTE, (placeholder, key: string) => {
		const value = values[key];
		return value === undefined ? placeholder : value;
	});

const placeholderNames = (template: string | null): readonly string[] => {
	if (template === null) return [];
	const out: string[] = [];
	for (const match of template.matchAll(SUBSTITUTE)) {
		const key = match[1];
		if (key !== undefined && !out.includes(key)) out.push(key);
	}
	return out;
};

const foundListOf = (value: FaFoundValue | undefined): readonly string[] => {
	if (value === undefined) return [];
	if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
	return typeof value === "string" ? [value] : [String(value)];
};

/** The document the finding states: a path resolved from a `{ node }` location entry. */
const destinationOf = (
	context: ExplainContext,
	places: readonly FaReportPlace[],
): { readonly node: string; readonly path: string } | null => {
	for (const place of places) {
		if (place.node === undefined) continue;
		const path = nodePathOf(context.plan.nodes.root, place.node);
		if (path !== null) return { node: place.node, path };
	}
	return null;
};

/** The CSS declaration a literal fact names, as an exact highlight range. */
const highlightOf = (
	found: Readonly<Record<string, FaFoundValue>>,
	form: FaRecordForm | null,
): FindingHighlight | null => {
	if (form === null) return null;
	const declarations = form.framework.css.templates.flatMap((template) => template.declarations);
	const literals = foundListOf(found["literals"]);
	for (const text of literals) {
		if (text.length === 0) continue;
		for (const declaration of declarations) {
			const start = declaration.rawValue.indexOf(text);
			if (start < 0) continue;
			const literal = declaration.literals.find((item) => item.text === text);
			return {
				text: declaration.rawValue,
				start,
				end: start + text.length,
				kind: literal?.kind ?? "literal",
			};
		}
	}
	const prop = found["prop"];
	if (typeof prop === "string" && prop.length > 0) {
		const declaration = declarations.find((item) => item.prop === prop && item.rawValue.length > 0);
		if (declaration !== undefined) {
			const kind = typeof found["kind"] === "string" && found["kind"].length > 0 ? found["kind"] : "value";
			return { text: declaration.rawValue, start: 0, end: declaration.rawValue.length, kind };
		}
	}
	return null;
};

const actionActorsOf = (
	context: ExplainContext,
	verdict: FaVerdict,
	relation: string,
): readonly string[] => {
	const actorEntity = context.classification.recordEntity.get(verdict.recordId) ?? null;
	if (actorEntity === null) return [];
	const spec: FaCompiledEntity | undefined = context.plan.entities.find((entity) => entity.slug === actorEntity);
	const cell = spec?.actions[relation];
	return allowedActorsOf(cell);
};

const actionFactText = (relation: string, targetPath: string): string => {
	if (relation === "import") return `imports \`${targetPath}\``;
	if (relation === "typeImport") return `names a type of \`${targetPath}\``;
	return `${verbOf(relation)} \`${targetPath}\``;
};

/** Explain one verdict: message, fix text, highlight, destination. */
export const explainVerdict = (
	verdict: FaVerdict,
	context: ExplainContext,
): ExplainedVerdict => {
	const file = verdict.fileKey;
	const meta = context.stream.recordMeta(verdict.recordId);
	const line = meta?.lineStart ?? 1;
	const lineEnd = meta?.lineEnd ?? line;
	const lines = String(Math.max(1, lineEnd - line + 1));
	const dir = dirnameOf(file);
	const values: Record<string, string> = {
		what: verdict.what,
		file,
		basename: basenameOf(file),
		lines,
		dir,
	};
	for (const [key, value] of Object.entries(verdict.found)) values[key] = foundValueText(value);

	const needed = [...placeholderNames(verdict.description), ...placeholderNames(verdict.fix)];
	const needsForm =
		needed.includes("chain") ||
		needed.includes("props") ||
		verdict.found["literals"] !== undefined ||
		verdict.found["prop"] !== undefined;
	const form = needsForm ? context.formOf(verdict.recordId) : null;

	if (needed.includes("files") && values["files"] === undefined) {
		const count = context.folderCounts.get(dir);
		if (count !== undefined) values["files"] = String(count);
	}
	if (form !== null) {
		if (needed.includes("chain") && values["chain"] === undefined && form.kind.chain.length > 0) {
			values["chain"] = form.kind.chain.join(" → ");
		}
		if (needed.includes("props") && values["props"] === undefined && form.framework.forwarded.length > 0) {
			values["props"] = form.framework.forwarded.join(", ");
		}
	}

	const destination = destinationOf(context, verdict.fixLocation);
	if (destination !== null && values["destination"] === undefined) values["destination"] = destination.path;

	const relation = verdict.rule === ACTIONS_MATRIX_RULE ? foundValueText(verdict.found["relation"]) : "";
	const target = verdict.rule === ACTIONS_MATRIX_RULE ? foundValueText(verdict.found["target"]) : "";
	const targetPath = target.split("#")[0] ?? target;

	let message = verdict.description.trim().length > 0 ? substitute(verdict.description, values) : "";
	if (message.length === 0 && relation.length > 0) {
		const actors = actionActorsOf(context, verdict, relation);
		const who = actors.length > 0 ? actors.map((slug) => `\`${slug}\``).join(", ") : "nobody";
		message = `\`${file}\` ${actionFactText(relation, targetPath)}, but only ${who} may do it.`;
	}

	let fix = verdict.fix !== null && verdict.fix.trim().length > 0 ? substitute(verdict.fix, values) : null;
	if ((fix === null || fix.length === 0) && relation.length > 0) {
		fix = `Remove the ${nounOf(relation)} of \`${targetPath}\` from \`${file}\` — this relation is not allowed here.`;
	}

	const highlight = highlightOf(verdict.found, form);
	return { message, fix, highlight, destination };
};
