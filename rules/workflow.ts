"use strict";

// THE WORKFLOW — the product's pipeline: every file's facts record → the
// architecture's checks → the findings. The workflow moved here from
// `rules/index.ts` byte for byte.

import * as path from "node:path";

import type { RuleReport, Match as EslintMatch } from "@md-code/eslint-plugin/report/cli";
import { readEntities, type IndexedScope, type StoredEntity } from "@md-code/eslint-plugin/index/worker";

import type { DEFAULTS } from "@md-code/follow-architecture/config/defaults";
import { checkRecord } from "@md-code/follow-architecture/checks/record";
import { classifyEntities } from "@md-code/follow-architecture/code-entities/classify";
import { adoptIndex, indexFromRows } from "@md-code/follow-architecture/code-entities/project";
import { isFileRecord, type FileRecord } from "@md-code/follow-architecture/normalize/record";
import { needsUsage } from "@md-code/follow-architecture/normalize/facts";
import { ensureUsageIndex, usageFromIndex, type Usage } from "@md-code/follow-architecture/usage/index";
import { collectOverviewData, writeOverview } from "@md-code/follow-architecture/report/user-report/index";
import { RULE_ID } from "@md-code/follow-architecture/constants";
import { findingMatch, architectureOf } from "./runtime";
import type { SeenStore } from "@md-code/follow-architecture/utils/seen";
import type { Finding } from "@md-code/follow-architecture/entities/findings";
import type { Arch } from "@md-code/follow-architecture/entities/architecture";
import type { FileFacts, Candidate } from "@md-code/follow-architecture/entities/facts";

// The occurrence index counts uses of a NAME in the repo's text; it answers only
// for a published name. A `references` fact is a count over every OTHER file, so —
// unlike the record's own facts — it is a WORKFLOW input: the normalizer cannot
// know the scanned file list. The workflow primes the index once from the scanned
// files, then answers each record's candidates from the candidates' own stored
// declaration data (`name`, `exported`, `kindName`) — no second reading of syntax.
const usageForRecord = (record: FileRecord, arch: Arch, repoFiles: readonly string[], root: string): Usage | null => {
	if (!needsUsage(arch)) return null;
	ensureUsageIndex(root, repoFiles);
	const rel = record.rel;
	const answers: Usage["answers"] = {};
	for (const candidate of record.candidates) {
		if (candidate.name === null || candidate.name === undefined) continue;
		if (!candidate.exported) continue;
		const references = usageFromIndex(candidate.name, rel, true, candidate.kindName ?? null);
		if (references === null) continue;
		if (candidate.at === undefined) continue;
		answers[String(candidate.at)] = { references, implementations: candidate.implementations ?? null };
	}

	return { answers, notices: [] };
};

// Apply a `references` answer back onto the candidate it was asked for: the
// workflow answers from the occurrence index, the checks read the number.
const applyUsage = (record: FileRecord, usage: Usage | null): void => {
	if (usage === null) return;
	for (const candidate of record.candidates) {
		if (candidate.at === undefined) continue;
		const answer = usage.answers[String(candidate.at)];
		if (answer === undefined) continue;
		candidate.references = answer.references;
		candidate.implementations = answer.implementations;
	}
};

/**
 * One stored entity row → the file's facts record, or `null` when the row holds
 * no record. The pure §5.4 normalizer answered each file's facts; the workflow
 * reads them back through this.
 */
const recordOf = (path: string, row: StoredEntity): FileRecord | null => {
	const form = row.form;
	if (typeof form !== "object" || form === null) return null;
	if (!isFileRecord(form)) return null;
	// The worker stores the path it indexed; the record's own `rel` is the file's
	// repo-relative path the normalizer read. Both name the same file.
	// `isFileRecord` above is a type predicate: after it, `form` is already a
	// `FileRecord`, so the spread needs no assertion and only `rel` is replaced.
	return { ...form, rel: path };
};

// THE RECORDS: the pure §5.4 normalizer answered each file's facts; the
// workflow reads them back, path by path, from the rows the worker stored.
const recordsOf = (indexed: IndexedScope): FileRecord[] => {
	const records: FileRecord[] = [];
	for (const [path, rows] of readEntities(indexed, RULE_ID)) {
		for (const row of rows) {
			const record = recordOf(path, row);
			if (record !== null) records.push(record);
		}
	}
	return records;
};

// THE REFERENCES FACT: a count over every other file, answered from the
// occurrence index the workflow primes over the scanned files. The normalizer
// could not know the file list, so the record carries no `references`.
const answerReferences = (records: readonly FileRecord[], arch: Arch, repoFiles: readonly string[], root: string): void => {
	if (!needsUsage(arch)) return;
	for (const record of records) applyUsage(record, usageForRecord(record, arch, repoFiles, root));
};

// THE PROJECT-WIDE ENTITY INDEX: every record's classified pieces and
// object-literal places, folded as data — no file is parsed for it. The
// classification needs the architecture's `entities:` — a workflow input.
const foldEntityIndex = (records: readonly FileRecord[], arch: Arch, repoFiles: readonly string[]): void => {
	const peers: { entity: string; path: string; rel: string; blob: string }[] = [];
	const stored: { path: string; objects: FileRecord["objects"]; entities: readonly string[] }[] = [];
	for (const record of records) {
		const classified = classifyEntities(record.candidates, arch.entities ?? {}, arch, record.facts);
		for (const candidate of classified.candidates) {
			if (!candidate.entity) continue;
			peers.push({ entity: candidate.entity, path: record.rel, rel: record.rel, blob: JSON.stringify(candidate) });
		}
		stored.push({ path: record.rel, objects: record.objects, entities: classified.present });
	}
	adoptIndex(indexFromRows(peers, stored, repoFiles), repoFiles);
};

// ── THE CHECKS: every record through the architecture's rules ──
const checkRecords = (records: readonly FileRecord[], arch: Arch, repoFiles: string[]): { findings: Finding[]; matches: EslintMatch[] } => {
	const dedupe: SeenStore = new Map();
	const findings: Finding[] = [];
	const matches: EslintMatch[] = [];
	for (const record of records) {
		const parts = checkRecord(record, { arch, project: null, repoFiles, dedupe, usage: null });
		for (const finding of [...parts.before, ...parts.nodes, ...parts.after]) {
			findings.push(finding);
			matches.push(findingMatch(finding, record.rel));
		}
	}
	return { findings, matches };
};

// ── THE PAGE: the same findings and records, when a path is configured ──
/** Everything the page needs, gathered as ONE object — the collector's own contract. */
type PageAsk = {
	arch: Arch;
	records: readonly FileRecord[];
	findings: Finding[];
	files: string[];
	repoRoot: string;
	architecturePath: string | null;
	outPath: string;
};
const writePage = (ask: PageAsk): void => {
	const { arch, records, findings, files, repoRoot, architecturePath, outPath } = ask;
	const recordsOf: { rel: string; facts: FileFacts | null; candidates: Candidate[] }[] = records.map((record) => ({
		rel: record.rel,
		facts: record.facts,
		candidates: record.candidates,
	}));
	try {
		writeOverview(
			collectOverviewData({
				arch,
				findings,
				orphans: [],
				files,
				repoFiles: files,
				repoRoot,
				architecturePath,
				records: recordsOf,
			}),
			outPath,
		);
	} catch {
		// The page is a courtesy: the lint result is the rule's job.
	}
};

/**
 * The workflow: normalized data → check → findings. The pure §5.4 normalizer
 * answers each file's facts record; the workflow reads those records back, supplies
 * the architecture and the scanned file list (§5.4's workflow inputs), answers the
 * `references` facts from the occurrence index, classifies the candidates against
 * the architecture's entities, folds the project-wide entity index, and runs the
 * checks. The normalizer creates no Project and holds no state.
 */
export const workflow = (indexed: IndexedScope, config: typeof DEFAULTS): RuleReport => {
	const arch = architectureOf(config, indexed.root);
	const repoFiles = indexed.files.map((file) => file.path);
	const records = recordsOf(indexed);
	answerReferences(records, arch, repoFiles, indexed.root);
	foldEntityIndex(records, arch, repoFiles);
	const { findings, matches } = checkRecords(records, arch, repoFiles);
	if (typeof config.overviewPath === "string" && config.overviewPath.length > 0)
		writePage({
			arch,
			records,
			findings,
			files: repoFiles,
			repoRoot: indexed.root,
			architecturePath: config.config,
			outPath: path.resolve(indexed.root, config.overviewPath),
		});

	return { matches };
};