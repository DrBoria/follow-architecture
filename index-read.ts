"use strict";

// THE ZONE, READ: the pass that turns stale summaries back into records.
//
// A record is read on the SAME project the checks use — the whole repo, below the
// limit. Every fact that depends on type resolution (`parameters[].type`, an
// assignment's presence, a call's resolved module) has one answer per program, and
// a project holding only part of the repo gives a different one: `--index off`
// would then report findings the index cannot reproduce. So when the repo is small
// enough to hold, the project is the whole repo, and the answers are the ones
// `--index off` gives.
//
// Above the limit that project IS the run's memory — the owner's run reached a
// 12 GB heap and saved nothing — so the zone is read in chunks instead: a project
// of the chunk and whatever it imports directly, gone before the next chunk opens.
// It is bounded, and it is the same project shape the rule already used
// (`closure-project`) rather than a second idea of what a partial program is.
//
// A chunk lands before the next one is read (`settle`): a run that dies at any
// point keeps every chunk it finished, and the next run's plan finds those files
// fresh — the restart reads only the rest.

import { keepFacts, settle, type Index, type Light } from "./fa-index";
import type { MemoryWatch } from "./memory-watch";
import { summaryOf } from "./fa-values";
import { slimmable, type FileRecord } from "./facts-record";
import { DEFAULT_CHUNK, openChunkProject } from "./config/project";
import { ensureGraph, planCuts } from "@md-code/utils/import-graph";
import * as nodePath from "node:path";
import { addPieces, addSummary, readOne } from "./index-file";
import type { RunArgs } from "./index-run";
import type { ProjectEntityIndex } from "./code-entities/project";
import type { Project } from "ts-morph";

/** The line a long walk prints: this run's own words for where it is. */
const progressLine = (read: number, total: number): string => `index: ${read} / ${total} files read\n`;

type ZoneArgs = {
	run: RunArgs;
	index: Index;
	light: Map<string, Light>;
	// Whether the registry needs the pieces of other files (`bySlug`, the `entity`
	// scope). False for a config that never names a code entity — then the pieces
	// are only ever read back one file at a time, by the check of that file.
	pieces: boolean;
	// The slugs the config reads the `entity` scope for — the only pieces the
	// registry keeps (see `addPieces`).
	named: ReadonlySet<string>;
	// Records of a run that may not write (a damaged index): kept only so the
	// checks of this run can run at all.
	kept: Map<string, FileRecord>;
	registry: ProjectEntityIndex;
	absOf: ReadonlyMap<string, string>;
	progress: ZoneProgress;
	// The usage stat, counted here: the record was just built and is about to be
	// stored, so a name is counted exactly where an answer was actually written.
	usage: { files: number; answered: number };
	// The heap, looked at once per chunk: near the budget the chunk's write is taken
	// before the next one is read, and the run says so.
	watch: MemoryWatch;
};

type ZoneProgress = { read: number; total: number };

// One record's contribution to the usage stat: the files the index holds an answer
// for, and how many names those answers cover.
const countUsage = (usage: { files: number; answered: number }, record: FileRecord): void => {
	const asked = record.candidates.filter((candidate) => candidate.references != null).length;
	if (asked === 0) return;
	usage.files += 1;
	usage.answered += asked;
};

// A long read says it is moving. One plain line per chunk on stderr — no spinner,
// nothing to parse: a run that takes minutes must not look like a run that hung.
const reportProgress = (progress: ZoneProgress): void => {
	process.stderr.write(progressLine(progress.read, progress.total));
};

// Read the zone again, store it and hand it to the registry. Both sections are
// written as each chunk fills up: the loop below never holds more than one chunk
// of records, whichever way the zone grew.
const readZone = (args: ZoneArgs, zone: ReadonlySet<string>): number => {
	const { run, index, light, kept, registry, pieces, watch } = args;
	const absOf = args.absOf;
	const root = run.arch.repoRoot ?? ".";
	const outside = [...zone].map((rel) => absOf.get(rel)).filter((abs): abs is string => abs !== undefined);
	// The zone grows while the run walks it (`extendZone`): the total is what is
	// known to be owed, so the last line always says "n / n".
	args.progress.total = Math.max(args.progress.total, args.progress.read + outside.length);
	let extracted = 0;
	const read = (abs: string, project: Project): void => {
		const record = slimmable(readOne(abs, run, project));
		extracted += 1;
		const summary = summaryOf(record);
		addSummary(registry, abs, record.rel, summary);
		if (pieces) addPieces(registry, record.candidates, args.named);
		const fresh: Light = { findings: null, notices: [...record.notices], summary };
		// The lookalike answer of a fresh file is asked live in the scan pass; the
		// verdicts are written there, once they exist.
		if (!keepFacts(index, abs, record, fresh)) kept.set(abs, record);
		else countUsage(args.usage, record);
		light.set(abs, fresh);
	};
	// One project per chunk, and it is gone when `readChunk` returns: the chunk's
	// parse does not outlive its chunk.
	const readChunk = (chunk: readonly string[]): void => {
		const project = openChunkProject(root, chunk, run.arch, run.repoFiles);
		for (const abs of chunk) read(abs, project);
		// The depth cache answers a question about a file's TEXT; every answer of
		// this chunk is already in its record, and the chunk's syntax is gone.
		delete run.arch.depthCache;
	};
	const size = run.chunk ?? DEFAULT_CHUNK;
	// The chunks are cut along the islands of the shared import graph: a file and
	// the file it imports directly are read on one project when the scan order keeps
	// them together. The list keeps its own order — every file once, in the order
	// the scan has always used.
	const graph = ensureGraph({
		file: nodePath.join(nodePath.resolve(root, "node_modules"), ".cache", "md-code", "shared", "imports.sqlite"),
		root: nodePath.resolve(root),
		files: outside,
	});
	const chunks = planCuts(graph, outside, size, nodePath.resolve(root));
	graph.close();
	// A read that fits in one chunk says nothing: a line "3 / 3 files read" on every
	// small run would be noise, and there is nothing to wait for.
	const announced = outside.length > size;
	for (const chunk of chunks) {
		readChunk(chunk);
		// On disk before the next chunk is read: this is what a crash keeps.
		settle(index);
		args.progress.read += chunk.length;
		if (announced) reportProgress(args.progress);
		// The heap, after the write that hands the chunk back: near the budget the
		// line says where the run was, and the next chunk is still read.
		watch.at("index", chunk[chunk.length - 1] ?? null, { read: args.progress.read, total: args.progress.total });
	}

	return extracted;
};

export { readZone };
export type { ZoneArgs };
