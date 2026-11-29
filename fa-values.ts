"use strict";

// WHAT A RUN MUST KNOW ABOUT A FILE IT DOES NOT CHECK, and how a stored value is
// recognised as ours before it is handed back as a typed one. Pure shape code: it
// touches no file and knows no run.

import type { Json } from "@md-code/utils/node/index-cache";
import type { Candidate, RecordObject, ReferencesFact } from "@md-code/follow-architecture/entities/facts";
import type { FileRecord, Parts } from "@md-code/follow-architecture/facts-record";

// A summary is the little a run needs about a file it does NOT check: exactly the
// fields the checks read about other files. The file's classified pieces are NOT
// here — they are the bulk of the index (~150 MB on this repo), and a run needs
// them about other files only when a rule names a code entity; they live in their
// own section (`fa-peers`), read on that condition alone.
type Summary = {
	entities: string[];
	objects: RecordObject[];
	deps: string[];
};

// One file's light value: the verdicts the checks derived (`findings` stays null
// until they have run against these facts), the notices the reading produced, and
// the summary above. A record is ~100 kB, a summary ~1 kB.
type Light = { findings: Parts | null; notices: string[]; summary: Summary };

// A record, reduced to what answers a question about OTHER files: the literals'
// places, the entities and the deps.
const summaryOf = (record: FileRecord): Summary => ({
	entities: [...(record.facts.entities ?? [])],
	objects: record.objects,
	deps: [...record.deps],
});

// A record without its pieces: the pieces are stored once, in `fa-peers`, and a
// check puts them back. Two copies of the same list were half the index.
const slimRecord = (record: FileRecord): FileRecord => ({ ...record, candidates: [] });

// One member of a JSON value, or undefined when there is none — the shape tests
// below read a stored value without a single type assertion.
const member = (value: Json | undefined, key: string): Json | undefined =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? value[key] : undefined;

const isBag = (value: Json | undefined): boolean =>
	typeof value === "object" && value !== null && !Array.isArray(value);

// The typed view of a value about to be stored: the index takes plain JSON, and
// this package compiles without a single type assertion.
const jsonOf = <T>(value: T): Json => {
	const copy: Json = JSON.parse(JSON.stringify(value));

	return copy;
};

// A STORED VALUE MUST BE PLAIN DATA. A ts-morph node is not: every Node keeps its
// `SourceFile` and every `SourceFile` keeps itself (`__sourceFile`), so ONE node
// anywhere inside a record makes `JSON.stringify` throw "Converting circular
// structure to JSON" and takes the whole run down before a single finding is
// reported. The walk below names the key that holds it, so the producer can be
// found from the notice alone; `keepFacts` stores `null` for the value instead of
// dying, and the section then reads as stale (the file is read again next run).
const DETECT_DEPTH = 40;

const nodeName = (value: object): string | null => {
	if (!("__sourceFile" in value) && !("_compilerNode" in value)) return null;
	const name = (value as { constructor?: { name?: string } }).constructor?.name ?? "";

	return name === "" ? "ts-morph node" : name;
};

// The first ts-morph node in a value, with the key path that reaches it
// (`facts.css.templates[3].rules[0].node`): breadth-first, seen-set, depth-limited.
const nodePathOf = (value: unknown): { path: string; ctor: string } | null => {
	const seen = new Set<object>();
	const queue: { value: unknown; path: string; depth: number }[] = [{ value, path: "", depth: 0 }];
	for (let at = 0; at < queue.length; at += 1) {
		const here = queue[at] as { value: unknown; path: string; depth: number };
		if (typeof here.value !== "object" || here.value === null || seen.has(here.value)) continue;
		seen.add(here.value);
		const ctor = nodeName(here.value);
		if (ctor !== null) return { path: here.path === "" ? "(root)" : here.path, ctor };
		if (here.depth >= DETECT_DEPTH) continue;
		const list: unknown[] | null = Array.isArray(here.value) ? here.value : null;
		const entries: [string, unknown][] =
			list === null
				? Object.entries(here.value)
				: list.map((child, index) => [`[${index}]`, child]);
		for (const [key, child] of entries) {
			const path = list === null ? (here.path === "" ? key : `${here.path}.${key}`) : `${here.path}${key}`;
			queue.push({ value: child, path, depth: here.depth + 1 });
		}
	}

	return null;
};

const looksParts = (value: Json | undefined): boolean =>
	isBag(value) && ["before", "nodes", "after"].every((name) => Array.isArray(member(value, name)));

// A heavy value is ours only when it still carries a record. Anything else
// (another schema, a hand edit, a truncated write) reads as stale.
const looksRecord = (value: Json): boolean =>
	typeof member(value, "rel") === "string" && Array.isArray(member(value, "deps")) && isBag(member(value, "facts"));

// A light value is ours only when it carries a summary and the verdict slot: a
// `findings` key that is absent means another schema, one that is null means the
// facts are stored and the checks have not run against them.
const looksLight = (value: Json): boolean => {
	if (typeof member(value, "notices") === "undefined") return false;
	const findings = member(value, "findings");
	if (findings !== null && findings !== undefined && !looksParts(findings)) return false;
	const summary = member(value, "summary");
	if (!isBag(summary)) return false;

	return Array.isArray(member(summary, "deps")) && Array.isArray(member(summary, "entities"));
};

const recordOf = (value: Json): FileRecord | null => {
	if (!looksRecord(value)) return null;
	const record: FileRecord = JSON.parse(JSON.stringify(value));

	return record;
};

// A file's pieces, read back from their own section: plain data, one file at a time.
const candidatesOf = (value: Json): Candidate[] | null => {
	if (!Array.isArray(value)) return null;
	const list: Candidate[] = JSON.parse(JSON.stringify(value));

	return list;
};

const lightOf = (value: Json): Light | null => {
	if (!looksLight(value)) return null;
	const light: Light = JSON.parse(JSON.stringify(value));

	return light;
};

// The checker's answers for one file, as the index keeps them: keyed by the
// declaration's start position — the one thing a record keeps that finds its node
// again — plus the notices the asking produced. A name the checker had nothing to
// say about (not published, not exported) is simply absent: the record already
// says `null`, and rebuilding that here would be a second answer where there is
// one.
type UsageAnswer = { references: ReferencesFact | null; implementations: number | null };
type Usage = { answers: Record<string, UsageAnswer>; notices: string[] };

const looksUsage = (value: Json): boolean => {
	if (typeof member(value, "notices") === "undefined") return false;
	const answers = member(value, "answers");
	if (!isBag(answers)) return false;

	return Object.keys(answers).every((key) => isBag(member(answers, key)));
};

const usageOf = (value: Json): Usage | null => {
	if (!looksUsage(value)) return null;
	const usage: Usage = JSON.parse(JSON.stringify(value));

	return usage;
};

// The checker's answers, put back on the declarations they belong to: the record
// keeps a position per candidate (what a record can keep) and the answers are
// keyed by it. A name the pass had nothing to say about keeps its `null`.
const applyUsage = (candidates: readonly Candidate[], usage: Usage | null): void => {
	if (usage === null) return;
	for (const candidate of candidates) {
		if (candidate.at === undefined) continue;
		const answer = usage.answers[String(candidate.at)];
		if (answer === undefined) continue;
		candidate.references = answer.references;
		candidate.implementations = answer.implementations;
	}
};

export type { Light, Summary, Usage, UsageAnswer };
export {
	summaryOf,
	slimRecord,
	member,
	isBag,
	jsonOf,
	nodePathOf,
	looksParts,
	looksRecord,
	looksLight,
	looksUsage,
	recordOf,
	candidatesOf,
	lightOf,
	usageOf,
	applyUsage,
};
