"use strict";

// The ESLint rule itself: anchor the run on the file being linted, load the
// repo's state once, check the file, and report. The scan scope, the report
// accumulation and the option schema live in their own modules; this module
// only wires them to ESLint's contract.

import * as fs from "node:fs";
import * as path from "node:path";
import { minimatch } from "minimatch";
import { checkIndexed, runIndexed } from "../index-run";
import { needsUsage } from "../pipeline-facts";
import { primeUsageIndex } from "../usage-index";
import { DEFAULT_IGNORE_DIRS } from "../utils/pattern";
import { findRepoRoot, getRuleState, indexVerdict, indexPathFor, scanScopeOf, type RuleState } from "./state";
import { requestWarm } from "../file-index/index-warm";
import { openRun } from "../scan-run";
import { reportFor, recordFindings } from "./report";
import { DEFAULTS, SCHEMA, withDefaults, type RuleOptions } from "./defaults";
import { fieldOf } from "../utils/field";
import { canonicalRoot } from "@md-code/utils/fs";
import { lintedFilesSync } from "@md-code/eslint-plugin/scope";
import { installFailureHandler } from "@md-code/utils/errors";
import type { Finding } from "../entities/findings";
import type { Arch } from "../entities/architecture";

// The one global failure handler of this workspace is installed as soon as the
// plugin loads: anything that escapes this rule ends in one announced line.
installFailureHandler();

// The slice of ESLint's rule context this rule reads.
type RuleContext = {
	options: RuleOptions[];
	cwd?: string;
	filename?: string;
	getFilename: () => string;
	// ESLint hands the rule the TEXT it was asked to lint — the editor's buffer on
	// an unsaved change, not necessarily the file on disk. `sourceCode` is the
	// current spelling, `getSourceCode` the older one; both are optional here so the
	// rule keeps working with a context that carries neither.
	sourceCode?: { text?: string };
	getSourceCode?: () => { text?: string } | undefined;
	report: (descriptor: {
		node?: FieldValueNode;
		message: string;
		loc?: { start: { line: number; column: number }; end: { line: number; column: number } };
	}) => void;
};
type FieldValueNode = Record<string, never>;

// Is this file outside the scan scope? Scan scope (exts, ignore dirs, ignore
// globs) comes ONLY from the tool: its defaults + the ESLint rule options. The
// architecture yaml must not carry it — it describes the code, not how to scan it.
const skipped = (rel: string, opts: RuleOptions): boolean => {
	const ignoreDirs = [...new Set([...DEFAULT_IGNORE_DIRS, ...(opts.ignoreDirs ?? [])])];
	if (ignoreDirs.some((d) => rel === d || rel.startsWith(`${d}/`))) return true;
	// `dot: true` — the same resolution `collectFiles` uses for the walk: the scope
	// globs name dot folders and dot files too (`apps/**`, `**/*.js`), and a rule
	// that skipped a different half of the tree than the scan would be a second scope.
	if ((opts.ignores ?? []).some((g) => minimatch(rel, g, { dot: true }))) return true;

	return Boolean(opts.include?.length) && !opts.include.some((g) => minimatch(rel, g));
};

// THE SCOPE IS ESLINT'S ANSWER: the files the config lets this rule lint — its
// `files` and its `ignores` — handed to the state, which narrows them by the
// rule's own scope. A folder ESLint has no flat config for (an eslintrc project,
// a `Linter` driven by a tool) answers with no list: there the tree is walked, as
// it always was. A broken ARCHITECTURE config stays a thrown config error.
const listedByEslint = (repoRoot: string): readonly string[] | undefined => {
	try {
		return lintedFilesSync({ cwd: repoRoot });
	} catch {
		return undefined;
	}
};
// The state of the repo, or a THROWN config error: a broken config is not a
// verdict about the code, so nothing here swallows it — the process-level failure
// handler (installed when the plugin loads) is the only place a failure is printed.
const stateOrReport = (repoRoot: string, opts: RuleOptions): RuleState => getRuleState(repoRoot, opts, listedByEslint(repoRoot));

// The one message a cold workspace gets, on the file in front of the reader: line 1, no
// range, so it can never be read as a finding about a declaration. The words are the
// sibling rules' words on purpose — one cause, one sentence, whichever rule says it.
// The sentence names the file the warm run has to fill in: "not built" with no path
// leaves the reader guessing which of a repo's several index files is missing.
const coldMessage = (indexPath: string | false): string =>
	`the architecture index is not built or is out of date for this workspace (${indexPath === false ? "no index path" : indexPath}); run \`pnpm index:warm\` — this file is not checked until then`;

// The cold answer: report the file as unchecked and ask for the one background warm of
// this workspace. `warmIndex: false` is the documented way out; `requestWarm` is itself
// the guard (one spawn per process, one run per workspace, a lock file), so a rule may
// ask on every cold file.
const coldAnswer = (repoRoot: string, opts: RuleOptions, context: RuleContext): Record<string, (node: FieldValueNode) => void> => {
	if (opts.warmIndex !== false)
		requestWarm({ root: repoRoot, script: path.join(repoRoot, "scripts", "index-warm.mjs"), label: "workspace" });

	return {
		Program: (node) =>
			context.report({
				node,
				message: coldMessage(indexPathFor(repoRoot, opts)),
				loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } },
			}),
	};
};

// One finding → one ESLint report. `fix` is human-readable instruction text
// (how to resolve the finding), not an ESLint auto-fix patch — so it is
// appended to the message, which is what surfaces in lint output and drives
// agent-driven fixes.
const reportFinding = (f: Finding, context: RuleContext): void => {
	const message = fieldOf(f, "message");
	const fix = fieldOf(f, "fix");
	const line = Number(fieldOf(f, "pos.line") ?? 1);
	const column = Number(fieldOf(f, "pos.column") ?? 1);
	context.report({
		message: fix ? `${message}\n\nHow to fix: ${fix}` : String(message),
		loc: { start: { line, column: column - 1 }, end: { line, column } },
	});
};

// The text ESLint is linting, or null when the context cannot say. A buffer and a
// file that agree are the file: only a real difference is worth a second reading.
const bufferText = (context: RuleContext): string | null => {
	const text = context.sourceCode?.text ?? context.getSourceCode?.()?.text;

	return typeof text === "string" && text.length > 0 ? text : null;
};

// The buffer, when it says something the file on disk does not. The index keeps
// what the disk said, so a buffer is checked but never written back: the record of
// an unsaved file would answer for a version nobody can see.
const bufferOf = (filePath: string, text: string | null): string | null => {
	if (text === null) return null;
	try {
		return fs.readFileSync(filePath, "utf8") === text ? null : text;
	} catch {
		return text;
	}
};

// Who answers `references` for this validation — the occurrence index, which needs
// the repo's name counts before the file is read (and never opens a project).
const startUsage = (arch: Arch, repoRoot: string, repoFiles: string[]): void => {
	if (needsUsage(arch)) primeUsageIndex(repoRoot, repoFiles);
};

// THE INDEX IS BUILT IN THIS RUN, ONCE: the first file that finds the index cold
// builds it here and now — the same `runIndexed` the CLI runs — and every file,
// this one included, is then checked against it. The sibling rules work this way.
const builtHere = new Set<string>();
const warmNow = (repoRoot: string, opts: RuleOptions): boolean => {
	const option = indexPathFor(repoRoot, opts);
	if (option === false) return false;
	const key = `${repoRoot}\u0000${option}`;
	if (builtHere.has(key)) return false;
	builtHere.add(key);
	try {
		const state = getRuleState(repoRoot, opts, listedByEslint(repoRoot));
		runIndexed({
			arch: state.arch,
			repoFiles: state.repoFiles,
			absFiles: state.scanned,
			scope: scanScopeOf(opts),
			option,
			dedupe: state.dedupe,
			chunk: state.chunk,
			memoryBudget: state.memoryBudget,
		});
	} catch {
		// A build that failed leaves the index cold: the file is reported as unchecked, as before.
		return false;
	}

	return true;
};

// What the rule answers before it builds any state, or `null` when the check goes on.
// THE COLD CHECK lives here because it must come before anything walks or parses: an
// index that cannot answer must never be built inside the editor's ESLint server (see
// `indexVerdict`). Reporting the file as unchecked and asking for a background warm is
// the whole answer — no scan, no project, and nothing written. An `indexPath: false`
// run is `off` there and takes the in-process path it always took.
const earlyAnswer = (
	repoRoot: string,
	opts: RuleOptions,
	rel: string,
	context: RuleContext,
): Record<string, (node: FieldValueNode) => void> | null => {
	if (skipped(rel, opts)) return {};
	// `config-error` falls through on purpose: `stateOrReport` throws it, and the
	// process-level failure handler is the only place it is printed.
	if (indexVerdict(repoRoot, opts, rel).state === "cold" && !warmNow(repoRoot, opts)) return coldAnswer(repoRoot, opts, context);

	return null;
};

// THE ROOT IS WHAT ESLINT WAS POINTED AT — its cwd — exactly as the sibling rules
// read it. Nothing is searched for: the architecture file is a PARAMETER and may
// live in another repository; holding it never moves the analysis.
const create = (context: RuleContext): Record<string, (node: FieldValueNode) => void> => {
	const opts = withDefaults(context.options[0]);
	const repoRoot = canonicalRoot(String(context.cwd ?? process.cwd()));
	const filePath = context.filename ?? context.getFilename();
	const rel = path.relative(repoRoot, filePath).split(path.sep).join("/");

	// The rule never catches a failure: a broken config or a crash is THROWN, and the
	// process-level handler installed above turns it into one human-readable line.
	return createChecked(context, opts, filePath, repoRoot, rel);
};

const createChecked = (
	context: RuleContext,
	opts: RuleOptions,
	filePath: string,
	repoRoot: string,
	rel: string,
): Record<string, (node: FieldValueNode) => void> => {
	const early = earlyAnswer(repoRoot, opts, rel, context);
	if (early !== null) return early;
	const state = stateOrReport(repoRoot, opts);
	const { arch, scanned, repoFiles, dedupe, index } = state;
	// Make this repo the current run: the pipeline asks `scan-run` for the shards
	// its per-file work reads, and lint sessions interleave repos.
	openRun({ repoRoot, arch, absFiles: scanned });
	// The index answers for this file when it has a fresh record; otherwise the file
	// is read in a project of its own closure. Nothing here writes the index: the
	// answer was derived in a project this run built, and the CLI's runs must be the
	// only writers (see `checkIndexed`).
	// `dedupe` exists to keep ONE validation from reporting the same thing twice; a
	// session that keeps it across validations would swallow the second report of an
	// unchanged file, so it starts empty here — per validation, not per process.
	dedupe.clear();
	startUsage(arch, repoRoot, repoFiles);
	const findings = checkIndexed(filePath, { arch, repoFiles, dedupe, index }, bufferOf(filePath, bufferText(context)));
	// The report is the run's, not the file's: accumulate, write on the way out,
	// into `exportPath`. `false` disables the file and leaves the findings to
	// ESLint only.
	const exportPath = opts.exportPath === false ? null : opts.exportPath;
	if (exportPath) {
		const architecturePath = typeof opts.config === "string" ? path.resolve(repoRoot, opts.config) : null;
		recordFindings(reportFor(repoRoot, exportPath, state, architecturePath), rel, findings);
	}
	for (const f of findings) reportFinding(f, context);

	return {};
};

const rule = {
	meta: {
		type: "problem",
		docs: { description: "Enforces the architecture defined in architecture.yaml (or architecture.json)" },
		schema: [SCHEMA],
	},
	defaultOptions: [DEFAULTS],
	create,
};

export { rule };
