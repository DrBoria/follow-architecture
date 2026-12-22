"use strict";

// packages/follow-architecture/filter/classify.ts — classification of entities
// in YAML order (§4.3, fa-workflow 3.1): `matched = evalEntity(e) ANDNOT
// assigned`, `assigned |= matched`. The derived keys and the record ids per
// entity are returned to the caller; the filter itself writes neither.
//
// Stream 1 is read one record at a time and released (§2.6 step 6): nothing
// here accumulates `Map<recordId, FaRecordForm>`. Classification is driven by
// the index — each entity's mask comes from its `fa:infer:*` keys, only the
// records the mask names are decoded for the residual `matches()`. Later stages
// receive the small derived facts (entity slug, file pieces, folder entries,
// file names) and build a record view for ONE record when they consume it.

import { andNot, createBitSet, forEachSetBit, or as orBits, setBit } from "@md-code/utils/csr";
import type { DerivedPostingEntry } from "@md-code/utils/csr";
import { relationKindOf } from "@md-code/eslint-plugin/rule/relation-codes";
import type { RecordMeta, SagaStreamContext } from "@md-code/eslint-plugin/rule/types";

import type { FaConfig } from "../config/schema.js";
import type { CompiledFaPlan, FaCompiledEntity } from "../config/yaml-compiler.js";
import { KEY_PREFIX } from "../index/spec.js";
import { collectInferKeyStrings } from "../normalize/keys.js";
import {
	fileBaseName,
	FILE_PIECE_SET_FIELD,
	normalizedExprText,
	valueSegmentsOf,
	wordsOf,
} from "../normalize/tap.js";
import type {
	FaCssDeclaration,
	FaCssResolution,
	FaCssTemplate,
	FaPieceView,
	FaRecordForm,
	FaRecordView,
	FaUnresolvedValue,
} from "../normalize/tap.js";
import { gateMask, postingsRecordIds } from "./gates.js";
import { matches } from "../matcher/queries.js";

/** One file of a folder: its key, file name and name words. */
export interface FolderEntry {
	readonly key: string;
	readonly fileName: string;
	readonly words: readonly string[];
}

/** The classification result: small facts only, never decoded record forms. */
export interface FaClassification {
	readonly entityRecordIds: ReadonlyMap<string, readonly number[]>;
	readonly recordEntity: ReadonlyMap<number, string>;
	readonly derivedKeys: readonly DerivedPostingEntry[];
	/** The record ids of one file, ascending — needed to build the file piece set. */
	readonly recordsByFile: ReadonlyMap<number, readonly number[]>;
	/** The entity slugs of one file, in YAML order. */
	readonly fileEntities: ReadonlyMap<number, readonly string[]>;
	/** The canonical key of one file id. */
	readonly fileKeyByFileId: ReadonlyMap<number, string>;
	/** Folder entries by dirname of the canonical key. */
	readonly folders: ReadonlyMap<string, readonly FolderEntry[]>;
}

/** What a record view needs beyond the stored form: resolution and/or piece set. */
export interface FaViewNeeds {
	readonly resolution: boolean;
	readonly filePieces: boolean;
}

/** One theme provider: its record name and the literal tree of its members. */
export interface FaProvider {
	readonly name: string;
	readonly tree: Readonly<Record<string, unknown>>;
}

/**
 * Everything a transient record view is built from: the stream (only for the
 * piece set's records), the compiled plan, the small classification facts and
 * the run's `usedIn` / provider derivations (computed in the consuming stage).
 */
export interface FaViewContext {
	readonly stream: SagaStreamContext<FaConfig>;
	readonly plan: CompiledFaPlan;
	readonly classification: FaClassification;
	readonly usedInByFile: ReadonlyMap<number, readonly string[]>;
	readonly providers: readonly FaProvider[];
}

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const dirnameOf = (fileKey: string): string => {
	const index = fileKey.lastIndexOf("/");
	return index === -1 ? "" : fileKey.slice(0, index);
};

// --- the theme provider tree (resolution, fa-workflow 3.2) --------------------------

const splitTopLevel = (text: string, separator: string): string[] => {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let current = "";
	for (let index = 0; index < text.length; index += 1) {
		const ch = text[index] ?? "";
		if (quote !== null) {
			current += ch;
			if (ch === quote && text[index - 1] !== "\\") quote = null;
			continue;
		}
		if (ch === "\"" || ch === "'" || ch === "`") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "{" || ch === "[" || ch === "(") depth += 1;
		else if (ch === "}" || ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
		if (ch === separator && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += ch;
	}
	if (current.trim().length > 0) parts.push(current);
	return parts;
};

const parseLiteralValue = (source: string): unknown => {
	const text = source.trim();
	if (text.length === 0) return undefined;
	if (text.startsWith("{") && text.endsWith("}")) {
		const result: Record<string, unknown> = {};
		for (const entry of splitTopLevel(text.slice(1, -1), ",")) {
			const trimmed = entry.trim();
			if (trimmed.length === 0) continue;
			const colon = trimmed.indexOf(":");
			if (colon === -1) continue;
			let key = trimmed.slice(0, colon).trim();
			if ((key.startsWith("\"") && key.endsWith("\"")) || (key.startsWith("'") && key.endsWith("'"))) {
				key = key.slice(1, -1);
			}
			result[key] = parseLiteralValue(trimmed.slice(colon + 1));
		}
		return result;
	}
	if (text.startsWith("[") && text.endsWith("]")) {
		return splitTopLevel(text.slice(1, -1), ",").map((entry) => parseLiteralValue(entry));
	}
	if ((text.startsWith("\"") && text.endsWith("\"")) || (text.startsWith("'") && text.endsWith("'"))) {
		return text.slice(1, -1);
	}
	if (text.startsWith("`") && text.endsWith("`")) return text.slice(1, -1);
	if (text === "true") return true;
	if (text === "false") return false;
	if (text === "null") return null;
	if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
	return undefined;
};

const THEME_REFERENCE = /theme(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+/g;

const lookupProvider = (
	providers: readonly FaProvider[],
	reference: string,
): { readonly provider: FaProvider | null; readonly value: unknown } => {
	const path = reference.slice("theme.".length).split(".").filter((segment) => segment.length > 0);
	for (const provider of providers) {
		let current: unknown = provider.tree;
		let found = true;
		for (const segment of path) {
			if (!isRecord(current) || !(segment in current)) {
				found = false;
				break;
			}
			current = current[segment];
		}
		if (found && current !== undefined) return { provider, value: current };
	}
	return { provider: null, value: undefined };
};

const resolutionOfDeclaration = (
	declaration: FaCssDeclaration,
	providers: readonly FaProvider[],
): FaCssResolution | null => {
	const segments = valueSegmentsOf(declaration.rawValue);
	if (!segments.some((segment) => segment.kind === "expr")) return null;
	let themeReferenced = false;
	const unresolved: FaUnresolvedValue[] = [];
	const resolvedObjects: string[] = [];
	const output: string[] = [];
	for (const segment of segments) {
		if (segment.kind === "text") {
			output.push(segment.text);
			continue;
		}
		const expression = normalizedExprText(segment.text);
		const references = Array.from(expression.matchAll(THEME_REFERENCE), (match) => match[0]);
		if (references.length === 0) {
			output.push(expression);
			continue;
		}
		themeReferenced = true;
		let replaced = expression;
		for (const reference of references) {
			const lookup = lookupProvider(providers, reference);
			const value = lookup.value;
			if (
				lookup.provider !== null &&
				(typeof value === "string" || typeof value === "number" || typeof value === "boolean")
			) {
				replaced = replaced.split(reference).join(String(value));
				if (!resolvedObjects.includes(lookup.provider.name)) resolvedObjects.push(lookup.provider.name);
			} else if (lookup.provider !== null) {
				unresolved.push({ kind: "not-concrete", object: lookup.provider.name });
			} else {
				unresolved.push({ kind: "absent", object: providers[0]?.name ?? null });
			}
		}
		output.push(replaced);
	}
	if (!themeReferenced) return null;
	if (unresolved.length > 0) return { resolvedValues: [], unresolved };
	return {
		resolvedValues: [{ value: output.join(""), object: resolvedObjects[0] ?? null, valid: true }],
		unresolved: [],
	};
};

const withResolution = (record: FaRecordForm, providers: readonly FaProvider[]): FaRecordForm => {
	if (providers.length === 0) return record;
	const templates = record.framework.css.templates;
	if (templates.length === 0) return record;
	let changed = false;
	const nextTemplates: FaCssTemplate[] = templates.map((template) => {
		let templateChanged = false;
		const declarations = template.declarations.map((declaration) => {
			const resolution = resolutionOfDeclaration(declaration, providers);
			if (resolution === null) return declaration;
			changed = true;
			templateChanged = true;
			return { ...declaration, resolution };
		});
		return templateChanged ? { ...template, declarations } : template;
	});
	if (!changed) return record;
	return { ...record, framework: { ...record.framework, css: { templates: nextTemplates } } };
};

// --- derived facts and transient record views ---------------------------------------

const flattenAliases = (
	aliasMaps: readonly Record<string, string | readonly string[]>[],
): Readonly<Record<string, string>> => {
	const out: Record<string, string> = {};
	for (const map of aliasMaps) {
		for (const [key, rawValue] of Object.entries(map)) {
			if (typeof rawValue === "string") out[key] = rawValue;
			else if (rawValue.length > 0 && rawValue[0] !== undefined) out[key] = rawValue[0];
		}
	}
	return out;
};

const foldersOf = (fileKeyByFileId: ReadonlyMap<number, string>): Map<string, FolderEntry[]> => {
	const folders = new Map<string, FolderEntry[]>();
	for (const key of fileKeyByFileId.values()) {
		const fileName = fileBaseName(key);
		const dir = dirnameOf(key);
		const list = folders.get(dir) ?? [];
		if (!list.some((entry) => entry.key === key)) {
			list.push({ key, fileName, words: wordsOf(fileName) });
		}
		folders.set(dir, list);
	}
	return folders;
};

/**
 * File id → the canonical keys of the files whose `call` / `import` edge points
 * at it (reverse edges). One linear pass over EdgeCSR; computed by the stage
 * that consumes it (classification for its derived keys, the matcher for its
 * predicates), never pre-materialized on every record.
 */
export const usedInByFileOf = (
	stream: SagaStreamContext<FaConfig>,
	fileKeyByFileId: ReadonlyMap<number, string>,
): ReadonlyMap<number, readonly string[]> => {
	const result = new Map<number, readonly string[]>();
	const view = stream.edges;
	for (const fileId of fileKeyByFileId.keys()) {
		const start = view.revOffsets[fileId];
		const end = view.revOffsets[fileId + 1];
		const sources: string[] = [];
		if (start !== undefined && end !== undefined) {
			for (let index = start; index < end; index += 1) {
				const edgeIndex = view.revEdgeIdx[index];
				if (edgeIndex === undefined) continue;
				const metaWord = view.edgeMeta[edgeIndex];
				if (metaWord === undefined) continue;
				const kind = relationKindOf((metaWord >> 8) & 0xff);
				if (kind !== "call" && kind !== "import") continue;
				const sourceNode = view.revSrcIds[index];
				if (sourceNode === undefined) continue;
				const sourceKey = fileKeyByFileId.get(sourceNode);
				if (sourceKey !== undefined && !sources.includes(sourceKey)) sources.push(sourceKey);
			}
		}
		result.set(fileId, sources);
	}
	return result;
};

/**
 * Read the provider records one at a time and keep only their parsed literal
 * trees (small derived facts); the decoded forms are released immediately.
 */
export const providersOfClassification = (
	stream: SagaStreamContext<FaConfig>,
	plan: CompiledFaPlan,
	classification: FaClassification,
): readonly FaProvider[] => {
	const providers: FaProvider[] = [];
	for (const slug of plan.providerEntities ?? []) {
		for (const recordId of classification.entityRecordIds.get(slug) ?? []) {
			const record = stream.readBlob<FaRecordForm>(recordId);
			if (record === null || record === undefined) continue;
			const tree: Record<string, unknown> = {};
			for (const member of record.kind.initializer?.members ?? []) {
				tree[member.name] = member.type === undefined ? undefined : parseLiteralValue(member.type);
			}
			providers.push({ name: record.name, tree });
		}
	}
	return providers;
};

const baseFormOf = (
	form: FaRecordForm,
	meta: RecordMeta,
	plan: CompiledFaPlan,
	folders: ReadonlyMap<string, readonly FolderEntry[]>,
	usedInByFile: ReadonlyMap<number, readonly string[]>,
): FaRecordForm => {
	const dir = dirnameOf(meta.fileKey);
	const entries = folders.get(dir) ?? [];
	const files = entries.map((entry) => entry.fileName);
	const siblings = entries
		.filter((entry) => entry.key !== meta.fileKey)
		.map((entry) => ({ fileName: entry.fileName, words: entry.words }));
	return {
		...form,
		location: {
			...form.location,
			node: plan.nodes.resolveNode(meta.fileKey),
			files,
			siblings,
		},
		references: { usedIn: usedInByFile.get(meta.fileId) ?? [] },
	};
};

/**
 * The file piece set of one file: every piece read one at a time (Stream 1)
 * with its entity slug, kept only for the duration of one `matches()` call.
 */
const pieceSetOf = (context: FaViewContext, meta: RecordMeta): readonly FaPieceView[] => {
	const pieces: FaPieceView[] = [];
	for (const pieceId of context.classification.recordsByFile.get(meta.fileId) ?? []) {
		const pieceMeta = context.stream.recordMeta(pieceId);
		if (pieceMeta === null) continue;
		const pieceForm = context.stream.readBlob<FaRecordForm>(pieceId);
		if (pieceForm === null || pieceForm === undefined) continue;
		const base = baseFormOf(
			pieceForm,
			pieceMeta,
			context.plan,
			context.classification.folders,
			context.usedInByFile,
		);
		const pieceEntity = context.classification.recordEntity.get(pieceId);
		pieces.push(pieceEntity === undefined ? base : { ...base, entity: pieceEntity });
	}
	return pieces;
};

/**
 * Build the transient `FaRecordView` of ONE record: the decoded form plus the
 * derived location / `usedIn` / entity facts; `resolution` and the file piece
 * set are computed only when the predicate being evaluated reads them.
 */
export const buildFaView = (
	context: FaViewContext,
	recordId: number,
	meta: RecordMeta,
	form: FaRecordForm,
	needs: FaViewNeeds,
): FaRecordView => {
	const base = baseFormOf(
		form,
		meta,
		context.plan,
		context.classification.folders,
		context.usedInByFile,
	);
	const resolved = needs.resolution ? withResolution(base, context.providers) : base;
	const entity = context.classification.recordEntity.get(recordId);
	const pieceSet = needs.filePieces ? pieceSetOf(context, meta) : [];
	return {
		...resolved,
		...(entity === undefined ? {} : { entity }),
		entities: context.classification.fileEntities.get(meta.fileId) ?? [],
		[FILE_PIECE_SET_FIELD]: pieceSet,
	};
};

// --- classification -----------------------------------------------------------------

/** Classify every record against the entities in YAML order. */
export const classifyFaRecords = (
	stream: SagaStreamContext<FaConfig>,
	entities: readonly FaCompiledEntity[],
): FaClassification => {
	const plan = stream.config.plan;
	const recordIds = postingsRecordIds(stream.postings);
	const maxRecordId = recordIds.length === 0 ? -1 : (recordIds[recordIds.length - 1] ?? -1);

	const fileKeyByFileId = new Map<number, string>();
	const recordsByFile = new Map<number, number[]>();
	for (const recordId of recordIds) {
		const meta = stream.recordMeta(recordId);
		if (meta === null) continue;
		if (!fileKeyByFileId.has(meta.fileId)) fileKeyByFileId.set(meta.fileId, meta.fileKey);
		const list = recordsByFile.get(meta.fileId) ?? [];
		list.push(recordId);
		recordsByFile.set(meta.fileId, list);
	}
	const folders = foldersOf(fileKeyByFileId);
	const usedInByFile = usedInByFileOf(stream, fileKeyByFileId);
	const aliases = flattenAliases(plan.aliases);

	const derivedKeys: DerivedPostingEntry[] = [];
	const recordEntity = new Map<number, string>();
	const entityRecordIds = new Map<string, readonly number[]>();
	const fileEntities = new Map<number, string[]>();
	const classification: FaClassification = {
		entityRecordIds,
		recordEntity,
		derivedKeys,
		recordsByFile,
		fileEntities,
		fileKeyByFileId,
		folders,
	};

	let assigned = createBitSet(maxRecordId + 1);
	for (const entity of entities) {
		if (entity.predicate === null) continue;
		const gate = gateMask(stream, entity.predicate, { nodes: plan.nodes, aliases });
		const eligible = andNot(gate.mask, assigned);
		const matched = createBitSet(maxRecordId + 1);
		const matchedIds: number[] = [];
		const predicate = entity.predicate;
		forEachSetBit(eligible, (recordId) => {
			const meta = stream.recordMeta(recordId);
			if (meta === null) return;
			const form = stream.readBlob<FaRecordForm>(recordId);
			if (form === null || form === undefined) return;
			const base = baseFormOf(form, meta, plan, folders, usedInByFile);
			const view: FaRecordView = { ...base, entities: [], [FILE_PIECE_SET_FIELD]: [] };
			if (!matches(view, predicate)) return;
			setBit(matched, recordId);
			matchedIds.push(recordId);
		});
		assigned = orBits(assigned, matched);
		entityRecordIds.set(entity.slug, matchedIds);
		for (const recordId of matchedIds) {
			recordEntity.set(recordId, entity.slug);
			const meta = stream.recordMeta(recordId);
			const fileId = meta?.fileId;
			if (fileId === undefined) continue;
			const list = fileEntities.get(fileId) ?? [];
			if (!list.includes(entity.slug)) list.push(entity.slug);
			fileEntities.set(fileId, list);
		}
	}

	// The entity key names a FILE's entity: every record of that file passes the
	// `where: { entity: … }` gate (fa-workflow 4.1: the file's entity).
	for (const entity of entities) {
		const allIds: number[] = [];
		for (const recordId of recordIds) {
			const meta = stream.recordMeta(recordId);
			if (meta === null) continue;
			if ((fileEntities.get(meta.fileId) ?? []).includes(entity.slug)) allIds.push(recordId);
		}
		if (allIds.length > 0) {
			derivedKeys.push({ keyString: `${KEY_PREFIX.entity}:${entity.slug}`, recordIds: allIds });
		}
	}

	const providers = providersOfClassification(stream, plan, classification);
	const indexNeedsResolution = plan.indexKeys.some((key) => key.keyString.includes("resolution"));
	const indexNeedsFilePieces = plan.indexKeys.some((key) => key.keyString.includes(FILE_PIECE_SET_FIELD));
	const viewContext: FaViewContext = {
		stream,
		plan,
		classification,
		usedInByFile,
		providers,
	};

	const inferKeys = new Map<string, number[]>();
	for (const recordId of recordIds) {
		const meta = stream.recordMeta(recordId);
		if (meta === null) continue;
		const form = stream.readBlob<FaRecordForm>(recordId);
		if (form === null || form === undefined) continue;
		const view = buildFaView(viewContext, recordId, meta, form, {
			resolution: indexNeedsResolution,
			filePieces: indexNeedsFilePieces,
		});
		for (const keyString of collectInferKeyStrings(view, plan.indexKeys)) {
			const list = inferKeys.get(keyString) ?? [];
			list.push(recordId);
			inferKeys.set(keyString, list);
		}
	}
	for (const [keyString, ids] of inferKeys) {
		if (ids.length > 0) derivedKeys.push({ keyString, recordIds: ids });
	}

	return classification;
};
