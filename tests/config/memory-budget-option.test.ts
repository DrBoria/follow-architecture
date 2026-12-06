import { describe, expect, it } from "vitest";

import { plugin } from "../../config";
import { SCHEMA } from "../../config/defaults";
import { memoryBudgetOf } from "../../config/state";

// THE BUDGET IS A RULE OPTION, next to `chunk`: how much heap a scan of THIS
// repository may spend is a fact about the repository, not about the code it holds.
// The default is the same for every repo that never thinks about it.

describe("rule option — memoryBudget", () => {
	it("is part of the rule schema: an integer of at least one MB", () => {
		const found = [];
		const walk = (value) => {
			if (!value || typeof value !== "object") return;
			if (value.properties?.memoryBudget) found.push(value.properties.memoryBudget);
			for (const child of Object.values(value)) walk(child);
		};
		walk(SCHEMA);

		expect(found, "the rule must accept `memoryBudget`").toHaveLength(1);
		expect(found[0]).toMatchObject({ type: "integer", minimum: 1 });
	});

	it("defaults to 512 MB", () => {
		expect(memoryBudgetOf({})).toBe(512);
		expect(memoryBudgetOf({ memoryBudget: 256 })).toBe(256);
	});

	it("refuses a budget that is not a positive integer, and names the option", () => {
		for (const memoryBudget of [0, -1, 2.5, Number.NaN, "512"]) {
			expect(() => memoryBudgetOf({ memoryBudget })).toThrow(/positive integer/);
		}
		expect(() => memoryBudgetOf({ memoryBudget: 0 })).toThrow(/memoryBudget/);
	});

	it("configs.with passes it to the rule, and leaves it out when unset", () => {
		const [block] = plugin.configs.with({ memoryBudget: 256 });
		const [, options] = block.rules["md-code/follow-architecture"];

		expect(options).toMatchObject({ memoryBudget: 256 });
		expect(plugin.configs.with({})[0].rules["md-code/follow-architecture"][1]).not.toHaveProperty("memoryBudget");
	});
});
