// The CLI side of the FA page model: it runs the reference sheet through the
// real ESLint CLI (the same path the terminal uses), copies out the HTML the run
// wrote and parses the verdicts the rule printed, so the page is held against
// the run and never against its own embedded data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runReferenceSheet, writeReferenceConfig } from "@md-code/utils/testing/references";
import type { SheetMessage, SheetRun } from "@md-code/utils/testing/references";

const PACKAGE_DIR = fileURLToPath(new URL("../..", import.meta.url));
const REFERENCES_DIR = path.join(PACKAGE_DIR, "tests");
const ESLINT_DIR = path.dirname(createRequire(import.meta.url).resolve("eslint/package.json"));

const TEMP_DIRS: string[] = [];

/** Create a fresh `mkdtempSync` folder under `os.tmpdir()`, tracked for the final cleanup. */
const makeTempDir = (prefix: string): string => {
	const dir = mkdtempSync(path.join(tmpdir(), prefix));
	TEMP_DIRS.push(dir);
	return dir;
};

const RULE_ID = "md/follow-architecture";
const RULE_NAME = "follow-architecture";
const PLUGIN_MODULE = "@md-code/follow-architecture";
const PLUGIN_EXPORT = "faPlugin";
const FILES = ["**/*.ts", "**/*.tsx"];
const SETTINGS = {
	memory: { budgetMb: 1024, batchSize: 200 },
	concurrency: { normalizeWorkers: 1, matchWorkers: 1, rescheduleEvery: 20 },
};

const DEFAULT_CONFIG = writeReferenceConfig({
	fileName: "page-eslint-default.cjs",
	pluginModule: PLUGIN_MODULE,
	pluginExport: PLUGIN_EXPORT,
	ruleId: RULE_ID,
	ruleName: RULE_NAME,
	ruleOptions: [{ architecturePath: "architecture.yaml", reportHtmlPath: "report.html" }],
	files: FILES,
	settings: SETTINGS,
});

/** Remove the generated page config and every page temp folder. */
export const cleanupPageRuns = (): void => {
	rmSync(path.dirname(DEFAULT_CONFIG), { recursive: true, force: true });
	for (const dir of TEMP_DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
};

/** One verdict as the CLI message states it. */
export interface CliFinding {
	readonly rule: string;
	readonly branch: string;
	readonly what: string;
	readonly path: string;
	readonly line: number;
	readonly severity: "error" | "warning";
	readonly text: string;
}

/** One finding as the sheet's expected.json states it. */
export interface FaExpectation {
	readonly path: string;
	readonly line: number;
	readonly rule: string;
	readonly branch: string;
	readonly what: string;
	readonly severity: string;
}

/** One page run: the CLI run, the temp folder, the HTML copied out and the parsed CLI verdicts. */
export interface PageRun {
	readonly run: SheetRun;
	readonly workDir: string;
	readonly htmlPath: string;
	readonly messages: readonly SheetMessage[];
	readonly findings: readonly CliFinding[];
}

const FA_MESSAGE = /^Architecture violation (.+?)\/(.+?) \((.+?)\) — (.+?): ([\s\S]*)$/;

const parseMessage = (message: SheetMessage): CliFinding => {
	const match = FA_MESSAGE.exec(message.message);
	if (match === null) throw new Error(`unexpected FA message: ${message.message}`);
	const severityText = match[3] ?? "";

	return {
		rule: match[1] ?? "",
		branch: match[2] ?? "",
		what: match[4] ?? "",
		path: message.path,
		line: message.line ?? 0,
		severity: severityText === "warning" || severityText === "warn" ? "warning" : "error",
		text: message.message,
	};
};

const ensureRun = (run: SheetRun, htmlPath: string): void => {
	if (run.timedOut) throw new Error(`the linter timed out on ${htmlPath}`);
	if (run.stderr !== "") throw new Error(`the rule printed a failure on stderr: ${run.stderr.slice(0, 400)}`);
	if (run.otherRuleMessages !== 0) throw new Error(`${String(run.otherRuleMessages)} messages of other rules were printed`);
	if (run.copiedOut["report.html"] !== htmlPath) throw new Error(`the run wrote no report at ${htmlPath}`);
};

/** The title the old report gives a finding: the first sentence of its message, capped at 72 characters. */
export const expectedTitleOf = (finding: CliFinding): string => {
     const marker = ` — ${finding.what}: `;
     const cut = finding.text.indexOf(marker);
     const message = cut >= 0 ? finding.text.slice(cut + marker.length) : "";
     const trimmed = message.trim();
     if (trimmed.length === 0) return finding.rule;
     const sentence = /^(.+?[.!?])(\s|$)/.exec(trimmed)?.[1] ?? trimmed;
     return sentence.length > 72 ? `${sentence.slice(0, 71).trim()}…` : sentence;
};

/** Run one sheet through the CLI into a fresh temp folder, copy its HTML out and parse the messages. */
export const runPageSheet = async (sheetId: string, options: { readonly htmlName: string }): Promise<PageRun> => {
	const workDir = makeTempDir("md-code-page-");
	try {
		const htmlPath = path.join(workDir, options.htmlName);
		const run = await runReferenceSheet({
			sheetDir: path.join(REFERENCES_DIR, sheetId),
			eslintDir: ESLINT_DIR,
			configFile: DEFAULT_CONFIG,
			patterns: ["."],
			ruleId: RULE_ID,
			timeoutMs: 120_000,
			copyOut: [{ from: "report.html", to: htmlPath }],
		});
		ensureRun(run, htmlPath);
		return {
			run,
			workDir,
			htmlPath,
			messages: run.messages,
			findings: run.messages.map(parseMessage),
		};
	} catch (error) {
		rmSync(workDir, { recursive: true, force: true });
		throw error;
	}
};

const recordOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

/** Read the FA sheet's expected.json: path, line, rule, branch, what and severity. */
export const readExpected = (sheetId: string): readonly FaExpectation[] => {
	const file = path.join(REFERENCES_DIR, sheetId, "expected.json");
	const raw: unknown = createRequire(file)(file);
	const findings = recordOf(raw)["findings"];
	if (!Array.isArray(findings)) throw new Error(`${file}: expected.json must hold a "findings" array`);
	return findings.map((item) => {
		const row = recordOf(item);
		const pathValue = row["path"];
		const line = row["line"];
		const rule = row["rule"];
		const branch = row["branch"];
		const what = row["what"];
		if (typeof pathValue !== "string" || typeof line !== "number") throw new Error(`${file}: finding needs path and line`);
		if (typeof rule !== "string" || typeof branch !== "string" || typeof what !== "string") {
			throw new Error(`${file}: finding needs rule, branch and what`);
		}
		return {
			path: pathValue,
			line,
			rule,
			branch,
			what,
			severity: typeof row["severity"] === "string" ? row["severity"] : "error",
		};
	});
};
