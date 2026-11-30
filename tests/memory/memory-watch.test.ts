import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_MEMORY_BUDGET, budgetOf, memoryWatch } from "../../memory-watch";
import { heapLimitMb, memorySink } from "@md-code/utils/node/memory";

// THE RUN'S OWN SAY IN HOW MUCH HEAP IT MAY SPEND. A budget small enough that every
// look at the heap is "near it" is what makes this testable: what is being checked is
// that the run notices, says where it was, and does not say it twice.

const lines: string[] = [];
const watch = (budget?: number): ReturnType<typeof memoryWatch> => memoryWatch(budget, memorySink((text) => lines.push(text)));

afterEach(() => {
	lines.length = 0;
});

describe("the budget a run measures against", () => {
	it("defaults to 512 MB, and never more than the heap Node was given", () => {
		expect(DEFAULT_MEMORY_BUDGET).toBe(512);
		// Under a heap smaller than the default, the process's own number wins.
		expect(budgetOf()).toBe(Math.min(512, heapLimitMb()));
		expect(budgetOf(64)).toBe(64);
	});
});

describe("a run near its budget", () => {
	// One MB: the process has always spent more than 80 % of that, so every look is
	// a flush — the arithmetic is `nearLimit`'s, this is the wiring.
	it("says where it was, in one line", () => {
		const budget = watch(1);

		expect(budget.at("index", "src/a.ts", { read: 120, total: 9400 })).toBe(true);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(/^index: flushed at \d+ MB of 1 \(index, src\/a\.ts\) read=120 total=9400\n$/);
	});

	it("says one (phase, file) once, and counts every look that fired", () => {
		const budget = watch(1);

		budget.at("index", "src/a.ts");
		budget.at("index", "src/a.ts");
		budget.at("scan", "src/b.ts");
		expect(lines).toHaveLength(2);
		expect(budget.flushes).toBe(3);
	});

	it("says nothing when the budget is generous", () => {
		const budget = watch(1024 * 64);

		expect(budget.at("index", "src/a.ts")).toBe(false);
		expect(lines).toEqual([]);
		expect(budget.flushes).toBe(0);
	});
});
