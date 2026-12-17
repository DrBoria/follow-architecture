"use strict";

// THE CHECKS ON A FILE'S FACTS. The record itself is produced by `normalize/
// record.ts` (data only); this file runs the checks on it — entity homes,
// unclassified, tree, rules — never on the AST. Everything that can be answered
// from the data is answered here; the two questions that need the PROJECT are
// named at the point they are asked:
//   • `resolution` of a CSS template — it reads the expressions the template
//     quoted, so the template's node is restored by position (`restoreResolution`);
//   • the object literals a rule resolves against — materialised by position
//     (`objectsFor`), never held in the record.
// `references` / `implementations` are the CHECKER's answers, and they are
// DATA — `normalize/record.ts` leaves them null, the usage pass
// (`usage/index.ts`) answers them once per published name and stores them in the
// index (`fa-usage`), and the checks read a number instead of opening a project.

import * as path from "node:path";
import type { Project, SourceFile } from "ts-morph";

import { needsUsage, collectFacts } from "@md-code/follow-architecture/normalize/facts";
import { restoreUsage, usageFor } from "@md-code/follow-architecture/usage/answers";
import type { FileRecord } from "@md-code/follow-architecture/normalize/record";
import { classifyEntities } from "@md-code/follow-architecture/code-entities/classify";
import { entityScope, objectsFor, fileObjects, projectEntityIndex } from "@md-code/follow-architecture/code-entities/project";
import { checkTree } from "@md-code/follow-architecture/entities/tree/index";
import { checkFinally } from "@md-code/follow-architecture/nodes/finally/index";
import { checkRules } from "@md-code/follow-architecture/rules/runtime";
import { findingFrom } from "@md-code/follow-architecture/report/cli-report";
import { checkEntityHomes } from "./entities";
import { checkUnclassified } from "./unclassified";
import { restoreResolution, forgetResolutions } from "@md-code/follow-architecture/css/index";
import { beginNotices, replayNotices } from "@md-code/follow-architecture/report/notices";
import { beginObserved, endObserved } from "@md-code/follow-architecture/report/observed";
import type { Usage } from "@md-code/follow-architecture/usage/index";
import type { Arch, Rule, QueryFilter } from "@md-code/follow-architecture/entities/architecture";
import type { Candidate, FileFacts } from "@md-code/follow-architecture/entities/facts";
import type { Finding } from "@md-code/follow-architecture/entities/findings";
import type { FileContext } from "@md-code/follow-architecture/entities/context";
import type { SeenStore } from "@md-code/follow-architecture/utils/seen";

// What one file's candidates keep of the checker's answers once they come back as
// data: each name's `references` and `implementations`, keyed by the declaration's
// start. A name the pass had nothing to say about keeps its `null`.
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


// What one check layer produces, kept apart so a run can take one layer from the
// file index and recompute the others: the layers that read only the file's own
// facts, the lookalike question (which reads OTHER files), and everything after
// it. Concatenated, the three are exactly the order a check has always reported.
type Parts = { before: Finding[]; nodes: Finding[]; after: Finding[] };

// Does any filter name the project-wide `entity` scope (as a field or a
// `$entity.…` reference)? Only then is the project-wide classify pass worth
// running — a config that never asks for it pays nothing.

const filterNamesCodeEntity = (filter: QueryFilter): boolean => {
	if (typeof filter === "string") return filter.includes("$entity");
	if (Array.isArray(filter)) return filter.some(filterNamesCodeEntity);
	if (filter === null || typeof filter !== "object") return false;

	return Object.entries(filter).some(([key, value]) => key === "entity" || filterNamesCodeEntity(value));
};

const ruleNamesCodeEntity = (inv: Rule): boolean =>
	inv.when !== null && filterNamesCodeEntity(inv.when)
		? true
		: inv.infer.some(filterNamesCodeEntity) || inv.children.some(ruleNamesCodeEntity);

const namesCodeEntity = (invs: readonly Rule[]): boolean => invs.some(ruleNamesCodeEntity);

// The lazy `entity` scope: entity slug → the project-wide classified pieces.
// Defined as a getter so the whole-project scan runs only when a filter reads
// it, and memoised in the closure so it runs once per file.
const defineCodeEntity = (facts: object | null | undefined, build: () => Record<string, Candidate[]>): void => {
	if (!facts) return;
	let cached: Record<string, Candidate[]> | null = null;
	Object.defineProperty(facts, "entity", {
		enumerable: true,
		configurable: true,
		get: () => (cached ??= build()),
	});
};

// The files this one depends on: every import that resolved INSIDE the repo.
// An import of a library package resolves to nothing, which is exactly right —
// a library cannot change between two runs of this repo.
// Every in-repo module this file reads FROM: what it imports, and what it
// re-exports. A barrel's `export { x } from "./x"` is a real read — a change
// behind it changes this file, and a file that starts to use the barrel changes
// the files behind it. Without the re-export edges a dependency chain stops at
// the barrel and a reverse walk cannot reach what the barrel hides.
// The context a check layer needs, built from the record alone. `sf` is absent
// on purpose: a check that reached for the syntax would be a second reading of
// the file, not a reading of its facts.
const recordContext = (
	record: FileRecord,
	run: { arch: Arch; repoFiles: string[]; dedupe: SeenStore },
): FileContext => {
	const repoRoot = run.arch.repoRoot ?? ".";
	const rel = record.rel;

	return {
		abs: path.resolve(repoRoot, rel),
		rel,
		dir: path.posix.dirname(rel),
		basename: path.posix.basename(rel),
		repoRoot,
		aliases: run.arch.aliases ?? {},
		arch: run.arch,
		entities: [],
		entityCtx: null,
		facts: null,
		repoFiles: run.repoFiles,
		dedupe: run.dedupe,
	};
};

// A record's css templates are data: the expressions they quoted are the
// template node's, found by the position the fact kept. `syntax` is the file's
// OWN project — the one place a record path still needs live syntax: the
// template's expressions and the literals resolution reads against them live in
// the node, and no stored row holds that node.
const restoreTemplates = (candidates: readonly Candidate[], rel: string, syntax: Project): void => {
	for (const candidate of candidates) {
		for (const template of candidate.framework?.css?.templates ?? []) restoreResolution(template, rel, syntax);
	}
};

// The checks themselves, in the order the pipeline runs them. Both entry points
// below end here: the record path hands over data, the live reference path hands
// over the context `collectFacts` built. A difference between the two is then a
// difference in the translation to data, never in the checks.
const runChecks = (
	ctx: FileContext,
	withEntities: Candidate[],
	run: {
		arch: Arch;
		project: Project | null;
		repoFiles: string[];
		dedupe: SeenStore;
		present: string[];
		live: boolean;
		parts: Parts;
	},
): void => {
	const { arch, project, repoFiles, dedupe, present, live, parts } = run;
	const { before, nodes, after } = parts;
	// WHAT THE SCAN SEES: the judged relations are the graph's arrows, so this
	// file's answer is recorded while the checks run and committed when they end.
	beginObserved(ctx.rel, ctx.repoRoot ?? "");
	// The project-wide entity index serves two things, both lazy: the `entity`
	// scope a filter can navigate, and the objects resolution resolves against.
	// THE ANSWERS COME FROM THE STORED ROWS (`adoptIndex`): a fold of every file's
	// classified pieces and literal places — never from live syntax of other
	// files.
	if (namesCodeEntity(arch.rules)) defineCodeEntity(ctx.facts, () => entityScope(projectEntityIndex(repoFiles)));
	// The literals themselves live in the record as positions; a rule that names
	// an object entity is the one asking for the nodes, so only then is the
	// project consulted. A record read back from the index carries the resolution
	// it was written with — there is no project to re-resolve against, and a rule's
	// resolution step must then leave the stored answer alone.
	if (project) {
		ctx.objectsFor = (slugs) => objectsFor(projectEntityIndex(repoFiles), slugs);
		// A record's css templates are data: the expressions they quoted are the
		// template node's, found by the position the fact kept. The live path read
		// the template from its node, so its resolution is already registered.
		if (!live) restoreTemplates(withEntities, ctx.rel, project);
	}
	// ENTITY HOMES: every candidate must fit its entity's declared home.
	checkEntityHomes(withEntities, ctx, arch, before);
	// UNCLASSIFIED: the pieces no entity describes, and the file nothing
	// describes. The lookalike question is about folders other than this file's:
	// its folder's entities come from the stored pieces, and the file is judged by
	// its OWN facts — no whole-repo project is opened. The live path keeps a
	// project for its buffer; the record path passes none and reads only the file
	// it was asked about.
	checkUnclassified(withEntities, { present, ctx, arch, project, repoFiles, out: nodes });
	// STRUCTURE: the node tree, then the built-in structure rule (kind +
	// declaration), then the rules.
	checkTree(ctx.rel, arch, after, findingFrom, ctx.facts, ctx.repoFiles);
	checkFinally(ctx, arch, after, findingFrom);
	checkRules(arch.rules, ctx, after, findingFrom, dedupe);
	// The rules are the only reader of a template's capability; the readings they
	// materialised are written on the facts, so the closures (and the live source
	// they hold) go now rather than at the end of the process.
	forgetResolutions(withEntities);
	endObserved(ctx.rel);
};

// Classify the candidates and fill the context the checks read: the step both
// entry points share.
const classifyInto = (
	ctx: FileContext,
	candidates: Candidate[],
	fileFacts: FileFacts,
	run: { arch: Arch; repoFiles: readonly string[] },
): { present: string[]; withEntities: Candidate[] } => {
	const { arch, repoFiles } = run;
	const {
		present,
		entityCtx,
		candidates: withEntities,
	} = classifyEntities(candidates, arch.entities ?? {}, arch, fileFacts);
	ctx.entities = present;
	ctx.entityCtx = entityCtx;
	fileFacts.entities = [...new Set<string>(present)];
	// File facts (candidates attached) — the rules' filter target.
	ctx.facts = { ...fileFacts, candidates: withEntities, entities: [...new Set(present)], repoFiles: [...repoFiles] };

	return { present, withEntities };
};

// The record's checks. `project` is passed only to the two questions that need
// it (CSS resolution, the object literals a rule resolves against) and to the
// lookalike scan, which asks about OTHER files; `null` answers the rule layer
// from the record alone.
// `sf`: the file's syntax, when the run still has it (the object literals a record
// offers are read from the AST once and kept as places). `usage`: the `references`
// answers, absent when the config reads no usage fact — the record's `null`s stand.
type CheckRun = {
	arch: Arch;
	project: Project | null;
	repoFiles: string[];
	dedupe: SeenStore;
	sf?: SourceFile | null;
	usage?: Usage | null;
};

const checkRecord = (record: FileRecord, run: CheckRun): Parts => {
	const { arch, project, repoFiles, dedupe } = run;
	const ctx = recordContext(record, { arch, repoFiles, dedupe });
	// `c.file` is the snapshot every candidate carries — one shared object, put
	// back here so a record that went through JSON keeps the same answers.
	for (const candidate of record.candidates) candidate.file = record.facts;
	// The answers are data: asked here when the caller holds this file's syntax, and
	// otherwise already in the record.
	const usage = restoreUsage(run, arch, repoFiles) ?? (run.sf ? usageFor(run.sf, record.candidates, arch.repoRoot ?? ".") : null);
	applyUsage(record.candidates, usage);
	const { present, withEntities } = classifyInto(ctx, record.candidates, record.facts, { arch, repoFiles });
	// The record keeps the CLASSIFIED pieces: they are what the project-wide index
	// groups by entity, so a run that reads the record back needs no classify pass.
	record.candidates = withEntities;
	if (run.sf) record.objects = fileObjects(run.sf, withEntities);
	const parts: Parts = { before: [], nodes: [], after: [] };
	const capture = beginNotices();
	runChecks(ctx, withEntities, { arch, project, repoFiles, dedupe, present, live: false, parts });
	record.notices = [...(record.notices ?? []), ...capture.end()];
	// The report is the same whether this file was read now or in an earlier run:
	// its lines are repeated here, in the order the reading produced them — the
	// usage pass, which ran after the extraction, last.
	replayNotices(record.notices);
	replayNotices(usage?.notices ?? []);

	return parts;
};

// The REFERENCE path: the same checks on the context `collectFacts` built, with
// no record in between. It exists so a parity run can compare the two
// (`FA_CHECKS=live`); the editor's live check calls it too, with the BUFFER text
// (`run.text`), so an unsaved change is judged on screen — without it the walk
// reads the file on disk and the buffer would not be what is checked.
const checkLive = (
	abs: string,
	run: { arch: Arch; project: Project; repoFiles: string[]; dedupe: SeenStore; text?: string },
): Parts => {
	const { arch, project, repoFiles, dedupe, text } = run;
	// The live path still reads the file the project holds; the buffer text is the
	// editor's concern and is not this rule's lint path.
	const sf = project.getSourceFile(abs);
	if (sf === undefined) throw new Error(`follow-architecture: checkLive over ${abs} found no SourceFile in the project`);
	const { ctx, candidates, fileFacts } = collectFacts(abs, arch, sf, repoFiles, needsUsage(arch), false, text);
	for (const candidate of candidates) candidate.file = fileFacts;
	const { present, withEntities } = classifyInto(ctx, candidates, fileFacts, { arch, repoFiles });
	const parts: Parts = { before: [], nodes: [], after: [] };
	runChecks(ctx, withEntities, { arch, project, repoFiles, dedupe, present, live: true, parts });

	return parts;
};

// The record as the index keeps it: data only. The one field a run must not write
// is the shared facts snapshot every candidate points at (it is re-attached on
// read), and the file's own copy of its candidates is the `candidates` list.
const slimmable = (record: FileRecord): FileRecord => {
	for (const candidate of record.candidates) delete candidate.file;
	record.facts.candidates = [];

	return record;
};

export { checkRecord, checkLive, slimmable, namesCodeEntity };
export type { FileRecord, Parts };
