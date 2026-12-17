"use strict";

// THE ANSWERS FOR ONE FILE'S SYNTAX THAT THE CALLER ALREADY HOLDS. `references` is
// a statement about every other file, so it comes from the occurrence index
// (`usage/index.ts`), built once per run before any file is read; nothing here
// opens a project. The plain path (`checks/index.ts` — a file outside the scan
// scope, the ESLint rule) goes through this, and the indexed path asks the same
// source at extraction (`usageFromIndex` in `entities/ast/index.ts`), so a file's
// answer does not depend on whether a run had an index.

import { beginNotices } from "@md-code/follow-architecture/report/notices";
import { isExported } from "@md-code/follow-architecture/entities/ast/tree";
import { repoRelative } from "@md-code/follow-architecture/entities/ast/file";
import { needsUsage } from "@md-code/follow-architecture/normalize/facts";
import type { Usage } from "@md-code/follow-architecture/usage/index";
import type { Candidate } from "@md-code/follow-architecture/entities/facts";
import type { SourceFile } from "ts-morph";
import type { Arch } from "@md-code/follow-architecture/entities/architecture";

import { ensureUsageIndex, usageFromIndex } from "./index";

// Every name of one file, keyed by the declaration's start: what the record keeps
// and what a later check looks a candidate up by. A name the index has no answer
// for (a local binding, an interface's `implementations`) keeps the record's null.
const usageFor = (sf: SourceFile, candidates: readonly Candidate[], repoRoot: string): Usage => {
	const capture = beginNotices();
	const rel = repoRelative(sf.getFilePath(), repoRoot) ?? sf.getBaseName();
	const answers: Usage["answers"] = {};
	for (const candidate of candidates) {
		if (candidate.at === undefined || candidate.len === undefined) continue;
		const node = sf.getDescendantAtStartWithWidth(candidate.at, candidate.len);
		if (node === null || node === undefined) continue;
		const references = usageFromIndex(candidate.name ?? null, rel, isExported(node), node.getKindName());
		if (references === null) continue;
		answers[String(candidate.at)] = { references, implementations: null };
	}

	return { answers, notices: capture.end() };
};

// The checker's answers are data now: put them back before anything reads a
// candidate. A caller that holds this file's syntax and has no stored answer (the
// one-file path) has them asked here — cheap for one file, and the indexed run
// never does it.
const restoreUsage = (
	run: { usage?: Usage | null; sf?: SourceFile | null },
	arch: Arch,
	repoFiles: string[],
): Usage | null => {
	if (run.usage != null || !run.sf || !needsUsage(arch)) return run.usage ?? null;
	ensureUsageIndex(arch.repoRoot ?? ".", repoFiles);

	return null;
};


export { restoreUsage, usageFor };
