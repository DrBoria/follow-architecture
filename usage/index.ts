"use strict";

// THE SOURCE OF `references`, IN EVERY RUN: an answer computed from an index of
// IDENTIFIER OCCURRENCES, never from a program that holds the whole repository.
// It is one pass over the text of every scanned file with `ts.createScanner` —
// tokens, no AST, no project, no checker — so an answer does not depend on how
// much of the repository fits in memory.
//
// Per name it keeps, per file: how many standalone occurrences, how many after a
// dot (`?.` included — a member, not the value), how many import specifiers (a
// binding, but the checker counts it as a reference too), how many `export … from`
// specifiers (a republish, which `usedIn` excludes), and whether the file declares
// the name at top level. The answer keeps the shape of `ReferencesFact`
// (`entities/facts.ts:138`): `total`, `outside`, `files`, `usedIn`.

import * as fs from "node:fs";
import * as path from "node:path";
import { scanInto, type NameIndex, type Occurrences } from "./scan";
import type { ReferencesFact } from "@md-code/follow-architecture/entities/facts";

/** The checker's answer for one declaration: how far its name reaches, and how many implementations it has. */
export type UsageAnswer = { references: ReferencesFact | null; implementations: number | null };
/** The checker's answers for one file's syntax, keyed by the declaration's start, plus the sentences the asking produced. */
export type Usage = { answers: Record<string, UsageAnswer>; notices: string[] };



// The running answer while the files of one name are counted.
type Sums = { total: number; outside: number; where: string[]; used: string[] };

const emptySums = (): Sums => ({ total: 0, outside: 0, where: [], used: [] });

let index: NameIndex | null = null;


// Build the index for the files this run can see. Called once, before any file is
// read: an answer about a name is a statement about every file, so a partial
// index would answer with a part of the truth.
const primeUsageIndex = (repoRoot: string, repoFiles: readonly string[]): void => {
	const into: NameIndex = new Map();
	for (const rel of repoFiles) {
		let text: string;
		try {
			text = fs.readFileSync(path.join(repoRoot, rel), "utf8");
		} catch {
			continue;
		}
		scanInto(into, rel, text);
	}
	index = into;
};

// The same index for a caller that holds the TEXT (an unsaved buffer, a project
// built in memory): the counting is the scan's, so where the bytes came from does
// not change an answer.
const primeUsageText = (files: ReadonlyMap<string, string>): void => {
	const into: NameIndex = new Map();
	for (const [rel, text] of files) scanInto(into, rel, text);
	index = into;
};

// A member of an object or a shape is named after the property; a value, a
// function, a class or a type is named after the binding. The two are counted from
// different occurrences, which is what keeps `a.foo` from reading as a use of `foo`.
const isMemberKind = (kindName: string | null | undefined): boolean =>
	kindName === "PropertyDeclaration" ||
	kindName === "MethodDeclaration" ||
	kindName === "PropertySignature" ||
	kindName === "MethodSignature" ||
	kindName === "EnumMember" ||
	kindName === "GetAccessor" ||
	kindName === "SetAccessor";

// How many uses of the name one file's part counts, given the role the
// declaration plays (a member is counted from its occurrences after a dot).
const tally = (member: boolean, found: Occurrences): number =>
	member ? found.member : found.plain + found.imported + found.exported;

// The name's parts in every file but the declaring one: `outside` counts the
// occurrences, `where` the files that mention it, `used` the files that would
// break without it. A file that owns the name is skipped — its occurrences are
// its own declaration, not a use.
const sumParts = (files: Map<string, Occurrences>, rel: string, member: boolean): Sums => {
	const sums = emptySums();
	for (const [file, found] of files) {
		if (file !== rel && found.declares) continue;
		const n = tally(member, found);
		sums.total += n;
		if (file === rel) continue;
		sums.outside += n;
		if (n > 0) sums.where.push(file);
		if (isUse(member, found)) sums.used.push(file);
	}

	return sums;
};

// Whether a file's occurrences are USES rather than a republish or a member of
// another object: `usedIn` counts places that would break if the name went away.
const isUse = (member: boolean, found: Occurrences): boolean =>
	member ? found.member > found.exported : found.plain + found.imported > 0;

// The answer for one name, in the shape `usageFact` returns. `null` where the
// question does not apply — the same rule as the checker path: only a named,
// exported piece has a reach beyond itself.
const usageFromIndex = (
	name: string | null,
	rel: string,
	exported: boolean,
	kindName: string | null | undefined,
): ReferencesFact | null => {
	if (index === null || name === null || !exported) return null;
	const files = index.get(name);
	if (files === undefined) return { total: 0, outside: 0, files: [], usedIn: [] };
	const sums = sumParts(files, rel, isMemberKind(kindName));

	return { total: sums.total, outside: sums.outside, files: sums.where.sort(), usedIn: sums.used.sort() };
};

// The index a caller that did not come through a run still needs: a check asks
// `references` about a file whose run never counted the names, and an unprimed
// index would answer "nobody" for a helper the repo calls. Primed once per
// (root, file list): a second read for the same repo is wasted work.
let primedFor: string | null = null;
let primedCount = -1;

const ensureUsageIndex = (repoRoot: string, repoFiles: readonly string[]): void => {
	if (primedFor === repoRoot && primedCount === repoFiles.length) return;
	primeUsageIndex(repoRoot, repoFiles);
	primedFor = repoRoot;
	primedCount = repoFiles.length;
};

export { primeUsageIndex, primeUsageText, ensureUsageIndex, usageFromIndex };
