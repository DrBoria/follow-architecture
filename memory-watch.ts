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

import { heapBudget, heapLimitMb, heapUsedMb, memorySink, nearLimit, reportMemory, type MemorySink } from "@md-code/utils/node/memory";

// HOW MUCH HEAP A RUN MAY SPEND BY DEFAULT, in MB. The number the brief of this run
// was given: a run that stays under it survives `--max-old-space-size=1024` with
// room for the parser's own peaks. A repository may raise or lower it (`memoryBudget`
// in the ESLint config, `--memory-budget` on the command line).
const DEFAULT_MEMORY_BUDGET = 512;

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
			if (!nearLimit({ usedMb, limitMb })) return false;
			flushes += 1;
			reportMemory({ tool: "index", phase, file, usedMb, limitMb, counts }, sink);

			return true;
		},
		get flushes() {
			return flushes;
		},
	};
};

export { DEFAULT_MEMORY_BUDGET, budgetOf, memoryWatch };
export type { MemoryWatch };
