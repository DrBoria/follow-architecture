"use strict";

// THE RUN'S SECOND LIMIT, AIRLOCKED TO ITS FIRST.
//
// A chunked run has two numbers that decide how long it lives: the chunk — how many
// files one project holds — and the heap Node gave it. The chunk is a promise about
// the project, not about the process: a chunk of very large files, a folder whose
// `location` fact names ten thousand siblings, a type checker that keeps a program
// per chunk — any of them can push a run past the budget while it is between chunks.
//
// So the run looks at the heap where it already stops to work: after every chunk it
// settled. Near the budget it settles once more (which is what actually hands the
// memory back — the queued records are encoded and the objects dropped) and says so
// on stderr, in one line, then carries on. Nothing is dropped that was not stored:
// a flush is the same write the run does anyway, taken early.
//
// WHY THE LINE MATTERS: `index: flushed at 412 MB of 512 (index, src/a.ts)` is the
// only explanation a reader gets for a run that got slower instead of dying. The
// dedupe is per (phase, file): a run that reads a chunk per file would otherwise
// print the same sentence at every chunk.

import { heapBudget, heapLimitMb, heapUsedMb, nearLimit } from "@md-code/utils/process";
import { DEFAULTS } from "./config/defaults";

/** Where a line goes, and which (phase, file) pairs have already been said. */
type MemorySink = { write(text: string): void; seen: Set<string> };

/** One flush, as the caller knows it: where the run was and what it had done. */
type MemoryReport = { usedMb: number; limitMb: number; phase: string; file?: string | null; counts?: Readonly<Record<string, number>> | null };

/** The sentence a flush leaves: one line, no file, the counts at the end. */
const memoryLine = (report: MemoryReport): string => {
	const where = report.file ? `(${report.phase}, ${report.file})` : `(${report.phase})`;
	const counts = Object.entries(report.counts ?? {}).map(([key, value]) => `${key}=${value}`);
	const tail = counts.length ? ` ${counts.join(" ")}` : "";

	return `index: flushed at ${report.usedMb} MB of ${report.limitMb} ${where}${tail}\n`;
};

/** A sink over `write`, with the pairs it has already reported. */
const memorySink = (
	write: (text: string) => void = (text): void => void process.stderr.write(text),
): MemorySink => ({
	write,
	seen: new Set<string>(),
});

// The process's own sink: one per module instance, so the dedupe holds across the
// calls of a run that never passes one in.
const STDERR = memorySink();

/** Report one flush on stderr, once per (phase, file); null when already said. */
const reportMemory = (report: MemoryReport, sink: MemorySink = STDERR): string | null => {
	const key = `${report.phase}\u0000${report.file ?? ""}`;
	if (sink.seen.has(key)) return null;
	sink.seen.add(key);
	const line = memoryLine(report);
	sink.write(line);

	return line;
};

// HOW MUCH HEAP A RUN MAY SPEND BY DEFAULT, in MB. The number the brief of this run
// was given: a run that stays under it survives `--max-old-space-size=1024` with
// room for the parser's own peaks. A repository may raise or lower it (`memoryBudget`
// in the ESLint config, `--memory-budget` on the command line).
const DEFAULT_MEMORY_BUDGET = DEFAULTS.memoryBudget;

// Where the run settles what it holds: 80 % of its budget. This run's own policy;
// the shared heap arithmetic takes it as an argument.
const NEAR_LIMIT = 0.8;

// The budget a run really measures against: the configured one, never more than the
// heap Node was given (a process started with a smaller heap is the smaller budget).
const budgetOf = (optionMb?: number | null): number => Math.min(heapBudget(optionMb ?? DEFAULT_MEMORY_BUDGET), heapLimitMb());

type MemoryWatch = {
	// Look at the heap. True means the run is near its budget: settle what you hold.
	// `counts` are the numbers the line carries (`read`, `total`, …).
	at(phase: string, file: string | null, counts?: Readonly<Record<string, number>> | null): boolean;
	// How many times the watch said so: the run's own count, for its stats.
	readonly flushes: number;
};

// One per run: the sink carries the pairs already said, so a fresh run is allowed to
// report a file its predecessor flushed on.
const memoryWatch = (budgetMb: number | undefined, sink: MemorySink = memorySink()): MemoryWatch => {
	let flushes = 0;

	return {
		at(phase, file, counts) {
			const usedMb = heapUsedMb();
			const limitMb = budgetOf(budgetMb);
			if (!nearLimit({ usedMb, limitMb }, NEAR_LIMIT)) return false;
			flushes += 1;
			reportMemory({ phase, file, usedMb, limitMb, counts }, sink);

			return true;
		},
		get flushes() {
			return flushes;
		},
	};
};

export { DEFAULT_MEMORY_BUDGET, budgetOf, memorySink, memoryWatch };
export type { MemoryWatch };
