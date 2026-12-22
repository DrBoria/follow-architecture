// Reference sheets of the FA product: every sheet folder with an `expected.json`
// is one black-box case — the real rule runs over a copy of the folder through
// the ESLint CLI (the sheet carries its own `architecture.yaml`) and the printed
// messages are held against the rows the sheet states.

import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import {
	listReferenceSheets,
	readSheetRerun,
	runReferenceSheet,
	writeReferenceConfig,
} from "@md-code/utils/testing/references";
import type { SheetMessage } from "@md-code/utils/testing/references";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const REFERENCES_DIR = path.join(PACKAGE_DIR, "tests");
const ESLINT_DIR = path.dirname(createRequire(import.meta.url).resolve("eslint/package.json"));

const RULE_ID = "md/follow-architecture";

const CONFIG = writeReferenceConfig({
	fileName: "reference-eslint-default.cjs",
	pluginModule: "@md-code/follow-architecture",
	pluginExport: "faPlugin",
	ruleId: RULE_ID,
	ruleName: "follow-architecture",
	ruleOptions: [{ reportHtmlPath: "report.html" }],
	files: ["**/*.ts", "**/*.tsx"],
	settings: {
		memory: { budgetMb: 1024, batchSize: 200 },
		concurrency: { normalizeWorkers: 1, matchWorkers: 1, rescheduleEvery: 20 },
	},
});

afterAll(() => {
	rmSync(path.dirname(CONFIG), { recursive: true, force: true });
});

/**
 * The row shape proposed for FA (`tests/Fixtures/README.md`: the skill does
 * not define one for FA yet — the shape awaits the owner's approval).
 */
interface FaExpectedRow {
	readonly path: string;
	readonly line: number;
	readonly rule: string;
	readonly branch: string;
	readonly what: string;
	readonly severity?: string;
}

const expectedRowsOf = (sheetDir: string): readonly FaExpectedRow[] => {
	const file = path.join(sheetDir, "expected.json");
	const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new Error(`${file}: expected.json must be an object like { "findings": [] }`);
	}
	const findings = (raw as Record<string, unknown>)["findings"];
	if (!Array.isArray(findings)) {
		throw new Error(`${file}: expected.json must hold a "findings" array`);
	}
	return findings.map((item) => {
		const row = item as Record<string, unknown>;
		for (const key of ["path", "rule", "branch", "what"] as const) {
			if (typeof row[key] !== "string") throw new Error(`${file}: every finding needs a string "${key}"`);
		}
		if (typeof row["line"] !== "number") throw new Error(`${file}: every finding needs a numeric "line"`);
		return {
			path: row["path"] as string,
			line: row["line"] as number,
			rule: row["rule"] as string,
			branch: row["branch"] as string,
			what: row["what"] as string,
			...(typeof row["severity"] === "string" ? { severity: row["severity"] as string } : {}),
		};
	});
};

/** One printed FA message read back into the row shape (the canonical text carries all fields). */
const rowOfMessage = (message: SheetMessage): string => {
	const severity = message.severity === 2 ? "error" : "warn";
	const text = message.message;
	const match = /^Architecture violation (.+?)\/(.+?) \((.+?)\) — (.+?): /.exec(text);
	if (match === null) return `${message.path}:${String(message.line)}:<unparsed> ${text}`;
	const [, rule, branch, statedSeverity, what] = match;
	return `${message.path}:${String(message.line)}:${rule}/${branch}:${what}:${severity === statedSeverity ? severity : statedSeverity}`;
};

const keyOfRow = (row: FaExpectedRow): string =>
	`${row.path}:${String(row.line)}:${row.rule}/${row.branch}:${row.what}:${row.severity ?? "error"}`;

const SHEETS = listReferenceSheets(REFERENCES_DIR);

/** Hold one pass against the rows the sheet states: every row once, nothing extra. */
const expectPass = (messages: readonly SheetMessage[], expected: readonly string[], id: string): void => {
	const remaining = messages.map(rowOfMessage);
	const missing: string[] = [];
	for (const key of expected) {
		const at = remaining.indexOf(key);
		if (at === -1) missing.push(key);
		else remaining.splice(at, 1);
	}
	expect(missing, `missing at ${id}`).toEqual([]);
	expect(remaining, `unexpected at ${id}`).toEqual([]);
};

describe("follow-architecture references", () => {
	for (const sheet of SHEETS) {
		it(sheet.id, async () => {
			const expected = expectedRowsOf(sheet.dir).map(keyOfRow);
			const rerun = readSheetRerun(sheet.dir);
			const run = await runReferenceSheet({
				sheetDir: sheet.dir,
				eslintDir: ESLINT_DIR,
				configFile: CONFIG,
				patterns: ["."],
				ruleId: RULE_ID,
				timeoutMs: 120_000,
				...(rerun === null ? {} : { rerun }),
			});

			expect(run.timedOut, "the linter timed out").toBe(false);
			expect(run.stderr, "the rule printed a failure on stderr").toBe("");
			expect(run.otherRuleMessages, "messages of other rules were printed").toBe(0);
			expectPass(run.messages, expected, sheet.id);
			if (run.rerun !== null) {
				expect(run.rerun.timedOut, "the second pass timed out").toBe(false);
				expect(run.rerun.stderr, "the second pass printed a failure on stderr").toBe("");
				expect(run.rerun.otherRuleMessages, "the second pass printed other rules").toBe(0);
				expect(run.rerun.messages, `the second pass reports the same findings at ${sheet.id}`).toEqual(run.messages);
				expectPass(run.rerun.messages, expected, `${sheet.id} (second pass)`);
			}
		}, 120_000);
	}
});
