"use strict";

// packages/follow-architecture/normalize/keys.ts — the ONE place the FA stream-2
// keys are produced (§2.6 step 3, §4.2). The keys are the compiled predicate keys
// of architecture.yaml evaluated against the FINISHED projection: the YAML is
// compiled once (`config.plan.indexKeys`), and the same evaluation serves the tap
// at write time and `reindexFromStream1` at L2 reindex time (zero TS parsing).

import { lookupOf } from "@md-code/utils/collection/lookup";
import { blake2b64 } from "@md-code/utils/hash/layer-hash";

import type { FaConfig } from "../config/schema.js";
import type { DynamicIndexKeySpec } from "../config/yaml-compiler.js";

/** One posting: the hashed key string and how many times the form holds it. */
export interface FaPosting {
	readonly keyHash: bigint;
	readonly count: number;
}

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const lengthOfValue = (value: unknown): number | undefined => {
	if (Array.isArray(value) || typeof value === "string") return value.length;
	if (isRecord(value) && typeof value.length === "number") return value.length;
	return undefined;
};

const leafKeyMatches = (value: unknown, spec: DynamicIndexKeySpec): boolean => {
	const key = spec.keyString;
	if (key.endsWith("=unset")) return value === null || value === undefined;
	if (key.endsWith("=set")) return value !== null && value !== undefined;
	if (key.endsWith("=nonnull")) return value !== null && value !== undefined;
	if (key.endsWith("=null")) return value === null || value === undefined;
	if (spec.mode === "NONEMPTY") {
		const length = typeof value === "number" ? value : lengthOfValue(value);
		return length !== undefined && length > 0;
	}
	const expected = spec.expectedValue;
	if (expected === null) return value === null || value === undefined;
	return value === expected;
};

const keyPathMatches = (value: unknown, path: readonly string[], index: number, spec: DynamicIndexKeySpec): boolean => {
	if (index >= path.length) return leafKeyMatches(value, spec);
	const segment = path[index];
	if (segment === undefined) return leafKeyMatches(value, spec);
	if (segment === "any" || segment === "where") {
		if (!Array.isArray(value)) return false;
		return (value as readonly unknown[]).some((element) => keyPathMatches(element, path, index + 1, spec));
	}
	if (segment === "length") {
		const length = lengthOfValue(value);
		if (length === undefined) return leafKeyMatches(undefined, spec);
		return keyPathMatches(length, path, index + 1, spec);
	}
	const next = isRecord(value) ? lookupOf(value, segment) : undefined;
	return keyPathMatches(next, path, index + 1, spec);
};

/** The key strings of the compiled index whose path matches one record view. */
export const collectInferKeyStrings = (
	view: unknown,
	indexKeys: readonly DynamicIndexKeySpec[],
): string[] => {
	const out: string[] = [];
	for (const spec of indexKeys) {
		if (keyPathMatches(view, spec.path, 0, spec)) out.push(spec.keyString);
	}
	return out;
};

/**
 * Derive the FA stream-2 postings from the finished projection (a decoded
 * `FaRecordForm`): every compiled index key whose path matches the record view,
 * hashed with blake2b64.
 */
export const faPostingsOfForm = (form: unknown, config: FaConfig): readonly FaPosting[] =>
	collectInferKeyStrings(form, config.plan.indexKeys).map((keyString) => ({
		keyHash: blake2b64(keyString),
		count: 1,
	}));
