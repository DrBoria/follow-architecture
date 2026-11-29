import { describe, expect, it } from "vitest";

import { DEBUG_POINTER, ISSUES_URL, debugBlock, reportDebug } from "../../report/debug";

// The debug report is the terminal's answer to a failure of the tool: what, where,
// why, under a header an issue needs — and never a line of the user's source.

describe("the debug report", () => {
	it("names the phase, the file, the key and the message under a header an issue needs", () => {
		const error = new Error("Converting circular structure to JSON");

		const block = debugBlock(
			{ phase: "index.write", file: "packages/x/y.ts", key: "facts.css.templates[0].node", message: "record holds a SourceFile at facts.css.templates[0].node", error },
			{ mode: "eslint", config: "architecture.yaml" },
		);

		expect(block).toContain("follow-architecture ");
		expect(block).toContain(ISSUES_URL);
		expect(block).toContain("mode: eslint (the rule md-code/follow-architecture)");
		expect(block).toContain("config: architecture.yaml");
		expect(block).toContain("node v");
		expect(block).toContain("phase: index.write");
		expect(block).toContain("file: packages/x/y.ts");
		expect(block).toContain("key: facts.css.templates[0].node");
		expect(block).toContain("message: record holds a SourceFile");
		expect(block).toContain("stack:");
		expect(block).toContain("Converting circular structure to JSON");
	});

	it("keeps home directories out of the stack", () => {
		const error = new Error("boom");
		error.stack = "Error: boom\n    at jsonOf (/home/someone/work/x/fa-values.js:25:10)\n    at keepFacts (/var/home/someone/y.js:1:1)";

		const block = debugBlock({ phase: "run", message: "boom", error }, { mode: "cli" });

		expect(block).toContain("~/work/x/fa-values.js");
		expect(block).toContain("~/y.js");
		expect(block).not.toContain("/home/someone");
	});

	it("has no lines for what it does not know, and lists the files before the failure", () => {
		const block = debugBlock(
			{ phase: "check", message: "boom", before: ["a.ts", "b.ts", "c.ts"] },
			{ mode: "cli", config: null },
		);

		expect(block).not.toContain("file:");
		expect(block).not.toContain("key:");
		expect(block).not.toContain("config:");
		expect(block).not.toContain("stack:");
		expect(block).toContain("files before: a.ts, b.ts, c.ts");
	});

	it("prints one block per kind of failure and counts the repeats", () => {
		const lines: string[] = [];
		const write = (text: string) => lines.push(text);
		const failure = { phase: "check", file: "a.ts", message: "boom" };

		reportDebug(failure, { mode: "eslint" }, write);
		reportDebug(failure, { mode: "eslint" }, write);
		reportDebug({ ...failure, file: "b.ts" }, { mode: "eslint" }, write);

		expect(lines.filter((text) => text.includes("debug report"))).toHaveLength(2);
		expect(lines[0]).toContain("file: a.ts");
		expect(lines[1]).toContain("file: b.ts");
	});

	it("points the ESLint finding at the terminal", () => {
		expect(DEBUG_POINTER).toContain("debug report is printed in the terminal");
		expect(DEBUG_POINTER).toContain(ISSUES_URL);
	});
});
