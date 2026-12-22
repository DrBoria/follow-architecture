"use strict";

// The small shared walks the report's view performs: grouped lists, counted
// groups, distinct collects, path labels, plural words, text search, typed
// field reads and qualified reads.

import { fieldOf, isList, isObj } from "./field";
import type { FieldValue } from "./field";

const groupBy = <Item, Key>(items: readonly Item[], keyOf: (item: Item) => Key): [Key, Item[]][] => {
	const map = new Map<Key, Item[]>();
	for (const item of items) {
		const key = keyOf(item);
		const bucket = map.get(key);
		if (bucket) bucket.push(item);
		else map.set(key, [item]);
	}
	return [...map.entries()];
};

type Count = { key: string; count: number };

const countBy = <Item>(items: readonly Item[], keyOf: (item: Item) => string): Count[] => {
	const map = new Map<string, number>();
	for (const item of items) {
		const key = keyOf(item);
		map.set(key, (map.get(key) ?? 0) + 1);
	}
	return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count }));
};

const distinctFlat = <T>(items: readonly T[], namesOf: (item: T) => readonly string[]): string[] => [
	...new Set(items.flatMap(namesOf)),
];

const pathTemplate = (paths: readonly (string | null | undefined)[] | null | undefined): string => {
	const list = (paths ?? []).filter((p): p is string => Boolean(p));
	if (!list.length) return "";
	if (list.length === 1) return list[0];
	const split = list.map((p) => p.split("/"));
	const len = Math.max(...split.map((p) => p.length));
	const out: string[] = [];
	for (let i = 0; i < len; i += 1) {
		const seg = split[0][i];
		out.push(split.every((p) => p[i] === seg) ? seg : "*");
	}
	return out.join("/");
};

const tailPath = (template: string | null | undefined, keep = 2): string => {
	const segs = String(template ?? "")
		.split("/")
		.filter(Boolean);
	return segs.length <= keep ? segs.join("/") : segs.slice(-keep).join("/");
};

const nodeLabel = (
	node: { paths?: readonly (string | null | undefined)[] | null } | null | undefined,
	keep = 2,
): string => tailPath(pathTemplate(node?.paths), keep);

const plural = (n: number, one: string, many?: string): string => `${n} ${n === 1 ? one : (many ?? `${one}s`)}`;

const fileName = (p: string | null | undefined): string => (p ? (p.split("/").filter(Boolean).pop() ?? "") : "");

const matchesText = (haystack: string | null | undefined, needle: string): boolean =>
	!needle || String(haystack ?? "").toLowerCase().includes(needle.toLowerCase());

const stringField = (record: FieldValue, key: string, fallback = ""): string => {
	const value = fieldOf(record, key);
	return typeof value === "string" ? value : fallback;
};

const numberField = (record: FieldValue, key: string, fallback = 0): number => {
	const value = fieldOf(record, key);
	return typeof value === "number" ? value : fallback;
};

const booleanField = (record: FieldValue, key: string, fallback = false): boolean => {
	const value = fieldOf(record, key);
	return typeof value === "boolean" ? value : fallback;
};

const recordField = (record: FieldValue, key: string): Record<string, unknown> | null => {
	const value = fieldOf(record, key);
	return isObj(value) ? value : null;
};

const itemsOf = (value: FieldValue): FieldValue[] => {
	if (isList(value)) return [...value];
	if (value == null) return [];
	return [value];
};

const recordListField = (record: FieldValue, key: string): Record<string, unknown>[] =>
	itemsOf(fieldOf(record, key)).filter((item): item is Record<string, unknown> => isObj(item));

const stringListField = (record: FieldValue, key: string): string[] =>
	itemsOf(fieldOf(record, key)).filter((item): item is string => typeof item === "string");

const readWhen = <Subject, Answer>(
	subject: Subject | null | undefined,
	qualifies: (subject: Subject | null | undefined) => boolean,
	read: (subject: Subject) => Answer,
	fallback: Answer,
): Answer => {
	if (subject == null || !qualifies(subject)) return fallback;

	return read(subject);
};

export {
	groupBy,
	countBy,
	distinctFlat,
	pathTemplate,
	tailPath,
	nodeLabel,
	plural,
	fileName,
	matchesText,
	stringField,
	numberField,
	booleanField,
	recordField,
	recordListField,
	stringListField,
	readWhen,
};
export type { Count };
