import { describe, expect, it } from "vitest";

import { plugin } from "../../config";
import { SCHEMA } from "../../config/defaults";
import { chunkOf } from "../../config/state";

// THE CHUNK IS A RULE OPTION, like `barrelDepth`: how much a run holds at one
// time is a fact about how big this repository is, not about the code it holds —
// so it is written in the ESLint config, in one place, next to the ignores.
// The default is the same for every repo that never thinks about it.

describe("rule option — chunk", () => {
	it("is part of the rule schema: an integer of at least one file", () => {
		const found = [];
		const walk = (value) => {
			if (!value || typeof value !== "object") return;
			if (value.properties?.chunk) found.push(value.properties.chunk);
			for (const child of Object.values(value)) walk(child);
		};
		walk(SCHEMA);

		expect(found, "the rule must accept `chunk`").toHaveLength(1);
		expect(found[0]).toMatchObject({ type: "integer", minimum: 1 });
	});

	it("defaults to 50 files", () => {
		expect(chunkOf({})).toBe(50);
	});

	it("refuses a chunk that is not a positive integer, and names the option", () => {
		// The schema refuses these too, but a config object handed straight to the
		// rule never passes through it — the same reason `barrelDepth` is checked.
		for (const chunk of [0, -3, 1.5, Number.NaN, "50"]) {
			expect(() => chunkOf({ chunk })).toThrow(/positive integer/);
		}
		expect(() => chunkOf({ chunk: 0 })).toThrow(/chunk/);
	});

	it("configs.with passes it to the rule, and leaves it out when unset", () => {
		const [block] = plugin.configs.with({ chunk: 7 });
		const [, options] = block.rules["md-code/follow-architecture"];

		expect(options).toMatchObject({ chunk: 7 });
		expect(plugin.configs.with({})[0].rules["md-code/follow-architecture"][1]).not.toHaveProperty("chunk");
	});
});
