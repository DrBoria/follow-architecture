"use strict";

// A SCAN THAT READS ITS OWN PAST: what a run can answer from the file index, what
// it has to ask the syntax again, and how the two are stitched back into one
// answer.
//
// THE ORDER OF A RUN (any mode):
//   1. read the LIGHT section (`fa-out`) of every scanned file: the summary — the
//      classified pieces, the literals' places, the entities, the deps — and the
//      verdicts an earlier run derived. Small (a few MB over a whole repo) and
//      the only thing a warm run reads;
//   2. the zone is what must be read again — see `index-zone.ts` for what makes a
//      summary stale and how far a change reaches;
//   3. the project-wide entity index is rebuilt from the SUMMARIES: every summary
//      carries the classified pieces and the object-literal places of its file, so
//      the pass over every file's syntax does not happen at all;
//   4. the zone is read again and written back in chunks: its record goes to `fa`,
//      its summary to `fa-out`, and the objects are dropped as each chunk lands —
//      a cold run never holds the records of the files it has already read;
//   5. one pass in scan order answers every file: a file whose verdicts are stored
//      and whose facts did not change is REPLAYED from `fa-out` (nothing is read
//      twice), a file in the zone is read back from `fa`, checked, and its verdicts
//      written into `fa-out` alone — the record it was checked from is dropped as
//      its chunk goes by.
//
// WHY THE VERDICTS ARE STORED: everything except the lookalike question is a pure
// function of one record plus the run's shared state, so replaying it from the
// index would replay findings that were deduped per PLACE (`dedupeBy`) against a
// population that no longer exists — the first file of a place wins, and editing a
// file can change the winner. That is why a file whose facts changed is checked
// together with everything the change can reach (the zone): a stored verdict is
// the answer its own facts gave, and the zone is the boundary of what a change
// invalidates.

import * as path from "node:path";
import {
	finish,
	openFactsIndex,
	prune,
	readLight,
	scanChunks,
	settle,
	type Cut,
	type Index,
	type Light,
	type ScanScope,
} from "./fa-index";
import { adoptEntityIndex, projectsOpened } from "./scan-run";
import { chunkProjectsOpened, DEFAULT_CHUNK, openSyntaxProject } from "./config/project";
import { ensureGraph, planCuts } from "@md-code/utils/import-graph";
import { readZone, type ZoneArgs } from "./index-read";
import { memoryWatch, type MemoryWatch } from "./memory-watch";
import { replayNotices } from "./report/notices";
import { extendZone, zoneOf } from "./index-zone";
import { primeUsageIndex } from "./usage-index";
import { needsUsage } from "./pipeline-facts";
import { checkOne, type ScanArgs } from "./index-file";
import { lightIndex } from "./index-light";
import type { Arch } from "./entities/architecture";
import type { Finding } from "./entities/findings";
import type { Project } from "ts-morph";
import type { SeenStore } from "./utils/seen";

type RunArgs = {
	arch: Arch;
	repoFiles: string[];
	absFiles: readonly string[];
	scope: ScanScope;
	option: string | boolean | null | undefined;
	dedupe: SeenStore;
	// Only these files are REPORTED (`--files`). The rest still feed the index and
	// the project-wide answers, exactly as in a full scan.
	shouldCheck?: ((abs: string) => boolean) | null;
	// How many files the zone is read in at a time above the whole-repo limit.
	// `chunk` in the ESLint config, `--chunk` on the command line, or 50.
	chunk?: number;
	// The heap this run may spend, in MB: `memoryBudget` in the ESLint config,
	// `--memory-budget` on the command line, or the heap Node was started with.
	// Near it the run settles what it holds and carries on.
	memoryBudget?: number;
};

type RunStats = {
	mode: "warm" | "hybrid" | "cold";
	stale: number;
	zone: number;
	extracted: number;
	written: number;
	bytes: number;
	// Writes the run performed (one flush each), how many of them the index had to
	// compact the file inside, and the sections a prune dropped.
	chunks: number;
	compactions: number;
	pruned: number;
	warning: string | null;
	// A compaction the write asked for and did not get: the records landed and the
	// file keeps its size. Said once, apart from `warning`.
	compactionWarning: string | null;
	// The files this run asked the occurrence index about, and the names an answer
	// was stored for.
	usageFiles: number;
	usageNames: number;
	// Whole-repo projects this run built, and how many the checks built (must be 0).
	projectsOpened: number;
	checksProjects: number;
	// Chunk projects this run built: zero below the whole-repo limit.
	chunkProjects: number;
	// Times the run found itself near its budget and settled early: zero on a repo
	// that fits in the heap it was given.
	flushes: number;
};

type RunOut = { findings: Finding[]; stats: RunStats };

// Nothing to recompute: the verdicts of this file were derived from these very
// facts in an earlier run, and the zone says no change reached it.
const replayStored = (entry: Light | undefined, findings: Finding[]): boolean => {
	if (entry === undefined || entry.findings === null) return false;
	replayNotices(entry.notices);
	findings.push(...entry.findings.before, ...entry.findings.nodes, ...entry.findings.after);

	return true;
};

// One file, checked and — when this run read it again or its verdicts are missing
// — written back at once.
const scanOne = (args: ScanArgs, at: number, findings: Finding[], project: Project | null): boolean => {
	const { run, light, absFiles, live } = args;
	const abs = absFiles[at];
	const entry = light.get(abs);
	// A file outside `--files` is not checked, but what its READING could not read
	// is still part of the report — the light value carries those lines.
	if (run.shouldCheck && !run.shouldCheck(abs)) {
		replayNotices(entry?.notices ?? []);

		return false;
	}
	const fresh = live.has(run.repoFiles[at]);
	if (!fresh && replayStored(entry, findings)) return false;

	return checkOne(args, { abs, entry, fresh }, findings, project);
};

// The scan itself: one pass in scan order, so the dedupe store, the folder
// counters and the entity scope see every file in the order a cold run saw them —
// and the index is opened once per chunk of files, not once per file.
// The project the checks of one chunk share: a project of the chunk, dropped when
// the next chunk begins, so the scan holds one chunk of syntax and no more. Never
// the whole repo — the checks read facts the extraction already stored, and the one
// question that needs every file (`references`) was asked before this pass. Null
// when nothing in this run needs syntax at all.
const chunkProject = (args: ScanArgs, from: number, to: number): Project | null => {
	if (!args.projectOpen) return null;

	return openSyntaxProject(args.run.arch.repoRoot ?? ".", args.absFiles.slice(from, to), args.run.arch);
};

const scanAll = (args: ScanArgs, watch: MemoryWatch): { findings: Finding[]; written: number } => {
	const findings: Finding[] = [];
	let written = 0;
	// One chunk of the scan is one project, at the same size the extraction read:
	// `--chunk` is the run's memory knob, and both passes obey it.
	// The cuts along the islands of the shared import graph, as lengths of the
	// scan's own list: the list is walked in its own order, so the cut changes
	// only which files share a project, never the order they are scanned in.
	const graph = ensureGraph({
		file: path.join(path.resolve(args.run.arch.repoRoot ?? ".", "node_modules"), ".cache", "md-code", "shared", "imports.sqlite"),
		root: path.resolve(args.run.arch.repoRoot ?? "."),
		files: args.absFiles,
	});
	const cuts: number[] = planCuts(graph, args.absFiles, args.run.chunk ?? DEFAULT_CHUNK, path.resolve(args.run.arch.repoRoot ?? ".")).map((batch) => batch.length);
	graph.close();
	// The cut lengths as [from, to) ranges of the scan's own list.
	const ranges: Cut[] = [];
	let at = 0;
	for (const length of cuts) {
		ranges.push([at, at + length]);
		at += length;
	}
	scanChunks(
		args.index,
		args.absFiles,
		(from, to) => {
			const project = chunkProject(args, from, to);
			for (let at = from; at < to; at += 1) if (scanOne(args, at, findings, project)) written += 1;
			// The same look at the heap the read pass takes: a chunk of the scan is where
			// a big repository spends its memory, and the write of this chunk is already
			// done — the line only says where the run was when it got there.
			watch.at("scan", args.absFiles[to - 1] ?? null, { written });
		},
		args.run.chunk ?? DEFAULT_CHUNK,
		ranges,
	);

	return { findings, written };
};

const modeOf = (stale: number, zone: number, total: number): RunStats["mode"] => {
	if (stale === 0) return "warm";

	return zone >= total ? "cold" : "hybrid";
};

// null means "this run may not use an index" — the caller then takes the plain
// path, which remembers nothing and reads every file.
const runIndexed = (run: RunArgs): RunOut | null => {
	const root = run.arch.repoRoot ?? ".";
	// `references` is a statement about every file, so the names are counted over
	// the whole repo before the first file is read: an answer must not depend on
	// which chunk a run happened to read first.
	if (needsUsage(run.arch)) primeUsageIndex(root, run.repoFiles);
	const index = openFactsIndex({ root, option: run.option, arch: run.arch, scope: run.scope });
	if (index === null) return null;

	// THE LIGHT PASS: every file's summary and stored verdicts, one decode each. No
	// record is touched, so what a run holds from here on is a few MB, not the repo.
	const light = readLight(index, run.absFiles);
	const absOf = new Map(run.repoFiles.map((rel, at): [string, string] => [rel, run.absFiles[at]]));
	const { zone, stale } = zoneOf({ index, light, absFiles: run.absFiles, repoFiles: run.repoFiles, root });
	const watch = memoryWatch(run.memoryBudget);
	const { registry, pieces, named, kept, known, depsOf } = lightIndex({ index, light, absFiles: run.absFiles, repoFiles: run.repoFiles, arch: run.arch });
	// The usage stat is counted as each record is written (`countUsage`): reading the
	// zone back to count it decoded every record a second time and, on a repository
	// of 6000 files, held all of them at once — the one pass that ignored the chunk.
	const zoneArgs: ZoneArgs = {
		run,
		index,
		light,
		pieces,
		named,
		kept,
		registry,
		absOf,
		watch,
		usage: { files: 0, answered: 0 },
		progress: { read: 0, total: zone.size },
	};
	let extracted = readZone(zoneArgs, zone);
	extracted += extendZone({ zone, known, depsOf, absOf, repoFiles: run.repoFiles }, (paths) => readZone(zoneArgs, paths));
	// The depth cache answers a question about a file's TEXT, and every answer is
	// already in a record: dropped here, so the scan pass does not keep the
	// candidates of every file the extraction happened to look at.
	delete run.arch.depthCache;
	// Everything extracted is on disk before the checks read it back.
	settle(index);
	// The answers are on disk before the first check reads one.
	settle(index);
	// A file whose facts are stored but whose verdicts never landed (a run that
	// stopped between the two) is checked without being read again.
	const partial = [...light.values()].some((entry) => entry.findings === null);
	adoptEntityIndex(registry);
	// Counted from here: a project built AFTER this point would be a second parse of
	// the repo for a question the pass has already answered.
	const beforeChecks = projectsOpened();
	const scanned = scanAll(
		{
			run,
			index,
			light,
			kept,
			absFiles: run.absFiles,
			live: zone,
			// The lookalike question and the css templates a re-read file carries are
			// the two things that still need syntax in the checks; the checker's answers
			// are already stored and read as data.
			projectOpen: zone.size > 0 || partial,
		},
		watch,
	);
	const done = finish(index);
	// A run that has the whole file list is the one that can tombstone the rest.
	const pruned = prune(index, run.absFiles);
	adoptEntityIndex(null);

	return statsOf({ run, index, watch, done, scanned, pruned, stale, zone: zone.size, extracted, beforeChecks, usage: zoneArgs.usage });
};

// The numbers a run reports, in one place: every one of them is something the run
// did, so a reader of `core.stats` can tell a warm replay from a cold extraction.
const statsOf = (args: {
	run: RunArgs;
	index: Index;
	watch: MemoryWatch;
	done: ReturnType<typeof finish>;
	scanned: ReturnType<typeof scanAll>;
	pruned: { dropped: number };
	stale: number;
	zone: number;
	extracted: number;
	beforeChecks: number;
	usage: { files: number; answered: number };
}): RunOut => {
	const { run, index, watch, done, scanned, pruned, usage } = args;

	return {
		findings: scanned.findings,
		stats: {
			mode: modeOf(args.stale, args.zone, run.repoFiles.length),
			stale: args.stale,
			zone: args.zone,
			extracted: args.extracted,
			written: scanned.written,
			bytes: done.bytes,
			chunks: done.chunks,
			compactions: done.compactions,
			pruned: pruned.dropped,
			warning: done.warning,
			// The names the usage pass stored an answer for, and those that are not null.
			usageFiles: usage.files,
			usageNames: usage.answered,
			// Whole-repo projects this run built, and how many of them the checks built.
			projectsOpened: projectsOpened(),
			checksProjects: projectsOpened() - args.beforeChecks,
			// Zero below the limit: above it, one per chunk the zone was read in and
			// one per chunk of the scan.
			chunkProjects: chunkProjectsOpened(),
			// Near-budget settles: each one is a line on stderr, and both passes count.
			flushes: watch.flushes,
			// Read after the prune: a flush there can be the one that deferred.
			compactionWarning: index.compactionWarning,
		},
	};
};

export { runIndexed };
export { checkIndexed, registryFromIndex } from "./index-file";
export type { RunArgs, RunOut, RunStats };
