"use strict";

// Reading a compiled YAML predicate back as data: its entity / node / glob
// reference, the old `where` label wording, and its condition lines through
// the shared query describer.

import type { FaPredicate } from "../config/schema.js";
import type { FaFoundValue } from "../matcher/run.js";
import { describeQuery } from "./user-report/shared/describe.js";
import type { FieldValue } from "./user-report/shared/field.js";

/** A match value as display text (arrays joined with `, `). */
export const foundValueText = (value: FaFoundValue | undefined): string => {
	if (value === undefined) return "";
	if (typeof value === "object") return value.join(", ");
	return String(value);
};

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Plain-data view of a config value (predicates are plain JSON objects/lists). */
export const toFieldValue = (value: unknown): FieldValue => {
	if (value === null || value === undefined) return null;
	if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
	if (Array.isArray(value)) return value.map((item) => toFieldValue(item));
	if (typeof value === "object") {
		const out: Record<string, FieldValue> = {};
		for (const [key, child] of Object.entries(value)) out[key] = toFieldValue(child);
		return out;
	}
	return String(value);
};

const fieldOfPredicate = (predicate: FaPredicate, key: string): unknown =>
	(predicate as unknown as UnknownRecord)[key];

/** The node slug a predicate names (`{ node: slug }`), or null. */
export const predicateNodeOf = (predicate: FaPredicate): string | null => {
	const node = fieldOfPredicate(predicate, "node");
	return typeof node === "string" ? node : null;
};

/** The entity slug(s) a predicate names (`{ entity: slug }` or `{ entity: { in: [...] } }`). */
export const predicateEntitiesOf = (predicate: FaPredicate): string[] => {
	const entity = fieldOfPredicate(predicate, "entity");
	if (typeof entity === "string") return [entity];
	if (Array.isArray(entity)) {
		return entity.filter((item): item is string => typeof item === "string");
	}
	if (isRecord(entity)) {
		const direct = entity["equals"];
		if (typeof direct === "string") return [direct];
		const list = entity["in"];
		if (Array.isArray(list)) return list.filter((item): item is string => typeof item === "string");
	}
	return [];
};

/** The glob a predicate names (`{ glob: pattern }`), or null. */
export const predicateGlobOf = (predicate: FaPredicate): string | null => {
	const glob = fieldOfPredicate(predicate, "glob");
	return typeof glob === "string" ? glob : null;
};

/** Whether a predicate asks for the same repeating node instance (`same: true`). */
export const predicateSameOf = (predicate: FaPredicate): boolean =>
	fieldOfPredicate(predicate, "same") === true;

/** The declared access route of a predicate (`via: "import"`), or null. */
export const predicateViaOf = (predicate: FaPredicate): string | null => {
	const via = fieldOfPredicate(predicate, "via");
	return typeof via === "string" ? via : null;
};

/**
 * The one `where` entry wording (same vocabulary as the old `labelOf`):
 * `entity <slug>`, `node <slug>`, a glob/template pattern, or `filter`.
 */
export const predicateLabelOf = (predicate: FaPredicate): string => {
	const entities = predicateEntitiesOf(predicate);
	const node = predicateNodeOf(predicate);
	const glob = predicateGlobOf(predicate);
	const template = fieldOfPredicate(predicate, "template");
	if (entities.length > 0 && node === null && glob === null) {
		const same = predicateSameOf(predicate) ? " (same instance)" : "";
		return `entity ${entities.join(", ")}${same}`;
	}
	if (node !== null) return `node ${node}`;
	if (glob !== null) return glob;
	if (typeof template === "string") return template;
	return "filter";
};

const IGNORED_CONDITION_KEYS = ["report", "message", "fix", "key", "line"];

/** The readable condition lines of a predicate (the old `describeCondition`). */
export const predicateConditionsOf = (predicate: FaPredicate | null): string[] =>
	predicate === null
		? []
		: describeQuery(toFieldValue(predicate), { ignore: IGNORED_CONDITION_KEYS, setValue: "" });

/** One predicate as a single readable line for summaries. */
export const predicateTextOf = (predicate: FaPredicate): string => {
	const conditions = predicateConditionsOf(predicate);
	return conditions.length > 0 ? conditions.join("; ") : predicateLabelOf(predicate);
};
