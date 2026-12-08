"use strict";

// The rule's per-repo state: the architecture and the repo file list, cached per
// repo root. The rule's create() runs once per file, so the walking of the tree
// happens once — but the ts-morph project does NOT: a file the index answers from
// its own record needs no syntax at all, and the project is opened by the first
// question that really needs it (`scan-run`'s `wholeRepoProject`).

import * as fs from "node:fs";
import * as path from "node:path";
import { canonicalRoot, loadArchitecture } from "../main";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PATHS, DEFAULT_SIMILARITY } from "../utils/pattern";
import { DEFAULT_BARREL_DEPTH } from "../entities/ast/export-chain";
import { limitNotPositiveInteger } from "../report/configErrors";
import { toRel } from "../utils/imports";
import { collectFiles, narrowFiles } from "../utils/files";
import { registryFromIndex } from "../index-file";
import { openRun, useRegistrySource } from "../scan-run";
import { DEFAULT_CHUNK } from "./project";
import { DEFAULT_MEMORY_BUDGET } from "../memory-watch";
import { handleOf, openFactsIndex, OUT_NAME, OUT_VERSION, PEERS_NAME, PEERS_VERSION, SECTION_NAME, SECTION_VERSION, type Index, type ScanScope } from "../fa-open";
import { indexPathOf, resolveIndexFile, sectionGate } from "../file-index/index-cache";
import { isConfigError } from "../report/config-error-guard";
import type { Arch } from "../entities/architecture";
import type { SeenStore } from "../utils/seen";
import type { RuleOptions } from "./defaults";

// The config is DATA. `.js` is not here on purpose: a config that has to be
// evaluated is a second format, and this engine reads one (YAML/JSON).
const CONFIG_NAMES = ["architecture.yaml", "architecture.yml", "architecture.json"];

// Where the repo starts: the folder that holds the architecture file. The file
// the RULE was given is the strongest anchor — a project may call it anything,
// and walking up until some DEFAULT name appears would anchor the run on a
// different file (or, with none in sight, on whatever the editor's cwd happens
// to be). The defaults are only for the case where nobody named one.
// The root is canonicalised before it is used as a key: the editor names the file
// it linted (`/home/...`) and the CLI names its config (`/var/home/...`), and the
// index stores one root — see `canonicalRoot` in `main`.
const findRepoRoot = (from: string, configName: string | null = null): string => {
	const names = configName ? [configName, ...CONFIG_NAMES] : CONFIG_NAMES;
	let dir = from;
	for (;;) {
		for (const name of names) {
			if (fs.existsSync(path.join(dir, name))) return canonicalRoot(dir);
		}
		const parent = path.dirname(dir);
		if (parent === dir) return canonicalRoot(process.cwd());
		dir = parent;
	}
};

// The heavy per-run state, one bucket per repo root. `scanned` is the absolute
// file list the project holds: the pipeline reads it to shard its per-file work,
// and it is the run's identity in `scan-run`.
type RuleState = {
	arch: Arch;
	scanned: readonly string[];
	repoFiles: string[];
	dedupe: SeenStore;
	// The shared index this rule reads and writes, or null when the option turned
	// it off (or the file cannot be used). Per FILE access only: the rule asks
	// about the file it was handed, never about the whole repo, so a lint run does
	// not parse a section per file it already answered.
	index: Index | null;
	// How many files a run above the whole-repo limit reads at a time (`chunk`, or
	// 50). Validated when the state is built.
	chunk: number;
	// The heap a run may spend, in MB (`memoryBudget`, or 512). Validated here for
	// the same reason: a config object handed straight to the rule skips the schema.
	memoryBudget: number;
};

// WHERE THIS RUN'S INDEX IS. `indexPath` as the config wrote it, or — when the
// config names only the reports folder (`exportPath`) — the index that folder
// implies, through the one helper the CLI, the warm script and every rule share
// (`indexPathOf`: explicit path → `<exportPath>/index/file-index.jsonl`). The helper
// resolves against a root, and a flat-config block is built before any file is known,
// so a path it derives is asked for here, where `repoRoot` exists. Neither named: the
// tool's own default file, named for the cold message too.
const indexPathFor = (repoRoot: string, opts: RuleOptions): string | false => {
	if (opts.indexPath === false) return false;
	const dir = typeof opts.exportPath === "string" ? opts.exportPath.trim() : "";
	const named = opts.indexPath !== undefined || dir.length > 0;

	return (named ? indexPathOf({ root: repoRoot, indexPath: opts.indexPath, exportDir: dir }) : resolveIndexFile({ root: repoRoot, option: undefined })) ?? false;
};

// One state per repo root AND index setting: the same repo scanned with a
// different index (or none) keeps different records.
const indexKey = (opts: RuleOptions): string => {
	const value = opts.indexPath;
	if (typeof value === "string") return value;
	if (value === false) return "off";

	return "-";
};

const stateKey = (repoRoot: string, opts: RuleOptions): string => `${repoRoot}\u0000${indexKey(opts)}`;

// The architecture the rule option names: a config path (string or {config}),
// or the architecture object itself. A bare object option is the raw config
// (the rule's own schema accepts it); `loadArchitecture` reads its `file` key
// or builds from it.
// ONE ARCHITECTURE per config file and per rule option that is not in the file.
// `create()` runs once per linted FILE and the gate asks for the architecture before
// anything else, so loading it fresh per file meant re-reading the YAML and rebuilding
// every section, shape, alias map and derived table thousands of times in one run
// (measured: `archOf` 5.0 s of a 6:44 products pass). The key holds what changes what
// the architecture MEANS: two config blocks that differ in `similarity` or
// `barrelDepth` get two objects, so neither can read the other's numbers back.
const archCache = new Map<string, Arch>();

const cachedArch = (repoRoot: string, config: string, opts: RuleOptions): Arch => {
	const file = canonicalRoot(path.isAbsolute(config) ? config : path.resolve(repoRoot, config));
	const similarity = typeof opts.similarity === "number" ? opts.similarity : DEFAULT_SIMILARITY;
	const key = `${file}\u0000${similarity}\u0000${barrelDepthOf(opts)}`;
	const known = archCache.get(key);
	if (known !== undefined) return known;
	const arch = loadArchitecture(file);
	archCache.set(key, arch);

	return arch;
};

const archOf = (repoRoot: string, opts: RuleOptions): Arch => cachedArch(repoRoot, opts.config, opts);

// The TOOL's scan scope: its defaults, extended by the rule's options — never the
// architecture, which describes code, not how to find it. Used twice, and by the
// same expression both times: the gate's fingerprint must be the one the state (and
// the CLI) computes, or the gate would call a warm index cold.
const scanScopeOf = (opts: RuleOptions): ScanScope => ({
	exts: [...new Set([...DEFAULT_EXTS, ...(opts.exts ?? [])])],
	ignoreDirs: [...new Set([...DEFAULT_IGNORE_DIRS, ...(opts.ignoreDirs ?? [])])],
	ignoreGlobs: [...new Set([...DEFAULT_IGNORE_PATHS, ...(opts.ignores ?? [])])],
});

const stateCache = new Map<string, RuleState>();

// The barrel budget, when the rule states one. A depth of 0 (or a fraction) is a
// mistake the schema already refuses; a config object handed straight to the rule
// does not pass through the schema, so it is checked here too.
const barrelDepthOf = (opts: RuleOptions): number => {
	const depth = opts.barrelDepth;
	if (depth === undefined) return DEFAULT_BARREL_DEPTH;
	if (typeof depth !== "number" || !Number.isInteger(depth) || depth < 1)
		throw limitNotPositiveInteger({ key: "barrelDepth", value: depth });

	return depth;
};

// How many files a run reads at a time above the whole-repo limit. The schema
// refuses 0 and a fraction too, but a config object handed straight to the rule
// never passes through it — the same reason `barrelDepth` is checked here.
const chunkOf = (opts: RuleOptions): number => {
	const chunk = opts.chunk;
	if (chunk === undefined) return DEFAULT_CHUNK;
	if (typeof chunk !== "number" || !Number.isInteger(chunk) || chunk < 1)
		throw limitNotPositiveInteger({ key: "chunk", value: chunk });

	return chunk;
};

// The heap a run may spend, in MB, as the rule option states it. A budget the schema
// would refuse is refused here too — a config object handed straight to the rule
// never passes through the schema.
const memoryBudgetOf = (opts: RuleOptions): number => {
	const budget = opts.memoryBudget;
	if (budget === undefined) return DEFAULT_MEMORY_BUDGET;
	if (typeof budget !== "number" || !Number.isInteger(budget) || budget < 1)
		throw limitNotPositiveInteger({ key: "memoryBudget", value: budget });

	return budget;
};

// Build the state for one repo root: the architecture, the scan scope and the
// file list. The project over those files is opened on demand, by whichever
// question needs syntax.
const buildState = (repoRoot: string, opts: RuleOptions, listed?: readonly string[]): RuleState => {
	const arch = archOf(repoRoot, opts);
	// The CLI sets this in main; the rule path must set it too — the pipeline
	// resolves imports and file facts against arch.repoRoot.
	arch.repoRoot = repoRoot;
	// Scan scope is the TOOL's: its defaults, extended by the rule's options —
	// never the architecture, which describes code, not how to find it.
	const scope = scanScopeOf(opts);
	const exts = [...scope.exts];
	const ignoreDirs = [...scope.ignoreDirs];
	const ignoreGlobs = [...scope.ignoreGlobs];
	// How alike a folder must be to a declared entity before a "no entity" finding
	// may offer it as a destination. A RULE option, not a fact of the
	// architecture: the default is 60%.
	arch.similarity = typeof opts.similarity === "number" ? opts.similarity : DEFAULT_SIMILARITY;
	// How far a name may travel through barrels: the rule option, or the default.
	arch.barrelDepth = barrelDepthOf(opts);
	// How many files this repository's run reads at a time. Read here, where the
	// rule's other numbers are read: a `chunk` that is not a positive integer is a
	// config error, not a run that quietly reads the wrong amount.
	const chunk = chunkOf(opts);
	const memoryBudget = memoryBudgetOf(opts);
	// ONE walk feeds the project, the file list and the facts: `references` asks
	// who uses a name ACROSS files, so the project has to hold the repo.
	// THE FILES ESLINT LINTS, when the rule hands them over: the config's `files`
	// and `ignores` then decide what is scanned, narrowed by the rule's own
	// scope. Without a handed list (the CLI, a direct call) the tree is walked.
	const scanned = listed === undefined ? collectFiles(repoRoot, { exts, ignoreDirs, ignoreGlobs }) : narrowFiles(repoRoot, listed, { exts, ignoreDirs, ignoreGlobs });
	// The run is opened WITHOUT a project: the pipeline asks `scan-run` for the
	// repo's project when a question needs it, and that one copy serves the whole
	// lint session.
	openRun({ repoRoot, arch, absFiles: scanned });
	const repoFiles = scanned.map((abs) => toRel(repoRoot, abs));
	const state: RuleState = {
		arch,
		scanned,
		repoFiles,
		dedupe: new Map(),
		chunk,
		memoryBudget,
		index: openFactsIndex({
			root: repoRoot,
			option: indexPathFor(repoRoot, opts),
			arch,
			scope,
			// One file per pull, for the life of the session: the handle stays open
			// rather than being walked open again at every keystroke.
			hold: true,
		}),
	};
	// The `entity` scope and the objects a rule resolves against come from the index
	// itself: built once for this state, read from the repo only when the index
	// cannot answer for it (or is turned off).
	useRegistrySource(() => (state.index === null ? null : registryFromIndex(state.index, arch, scanned, repoFiles)));
	stateCache.set(stateKey(repoRoot, opts), state);
	return state;
};

/**
 * The state of the repo, built once per root and index setting. `listed` is the
 * answer of the ESLint config (`files` / `ignores`) as absolute paths; a caller
 * that has it hands it over and the rule scans exactly those files; a caller
 * that has none gets the disk walk.
 */
const getRuleState = (repoRoot: string, opts: RuleOptions, listed?: readonly string[]): RuleState =>
	stateCache.get(stateKey(repoRoot, opts)) ?? buildState(repoRoot, opts, listed);

// THE SECTIONS A CHECK READS, AND THE VERSIONS IT READS THEM AS. A check reads the
// file's record (`fa`), the pieces of OTHER files a code entity names (`fa-peers`) and
// the verdicts of every file it did not read again (`fa-out`); a section recorded
// under another schema version or another tool fingerprint is not the same answer.
const GATE_SECTIONS: readonly { name: string; v: number }[] = [
	{ name: SECTION_NAME, v: SECTION_VERSION },
	{ name: PEERS_NAME, v: PEERS_VERSION },
	{ name: OUT_NAME, v: OUT_VERSION },
];

// What the gate asks the index about: a handful of the records it already holds, never
// a walk of the workspace. The heavy section is ~130 kB per file, so a "every record"
// question would hold the corpus in heap to decide whether to read it.
const GATE_SAMPLE = 3;

type IndexVerdict =
	// No index for this run (`indexPath: false`): check in a project, as before.
	| { state: "off" }
	// The index cannot answer: say so once, do no work at all.
	| { state: "cold" }
	// The architecture itself cannot be read. The gate reads it (its fingerprint
	// covers it), so it must not be the one to fail first: a broken config is
	// REPORTED in the CLI's words by the caller, and a stack trace here would bury
	// the sentence that tells the reader what to fix.
	| { state: "config-error" }
	| { state: "ready" };

// All of `GATE_SECTIONS`, or the index cannot answer. `sectionGate` memoises its plan
// per index seal, so asking is a stat of the index file plus a map lookup after the
// first time, not a scan of the corpus.
const sectionsReady = (args: {
	root: string;
	option: string | false | undefined;
	tool: string;
	files: () => readonly string[];
	scope: string;
}): boolean =>
	GATE_SECTIONS.every(
		(section) => sectionGate({ ...args, name: section.name, v: section.v }).state === "ready",
	);

const sampleOf = (paths: readonly string[], rel: string): string[] => {
	const others = paths.filter((entry) => entry !== rel);
	// A workspace of one file has no OTHER record to ask about: its own record is the
	// workspace, and a stale one is a cold one.
	if (others.length === 0) return paths.includes(rel) ? [rel] : [];
	const at = [0, Math.floor(others.length / 2), others.length - 1].slice(0, GATE_SAMPLE);

	return [...new Set(at.map((i) => others[i]))];
};

// The index and the records the gate asks about, or `null` when there is no handle to
// ask (no file for this root, a foreign header) or nothing in it to sample: both are a
// workspace the index cannot describe.
const askIndex = (args: {
	root: string;
	option: string | false | undefined;
	arch: Arch;
	scope: ScanScope;
	rel: string;
}): { tool: string; sample: string[] } | null => {
	const index = openFactsIndex({ ...args, hold: true });
	const opened = index === null ? null : handleOf(index);
	if (index === null || opened === null) return null;
	const sample = sampleOf(opened.handle.paths(), args.rel);

	return sample.length === 0 ? null : { tool: index.tool, sample };
};

// CAN THIS WORKSPACE ANSWER FROM ITS INDEX RIGHT NOW? Asked before the state is built,
// because building it walks the tree — the work a cold workspace must not do inside the
// editor's ESLint server. `off` is the caller asking for no index; `cold` means the
// sections are absent, stale, foreign or recorded by another build of this tool, and the
// run must report the file as unchecked instead of scanning it.
const indexVerdict = (repoRoot: string, opts: RuleOptions, rel: string): IndexVerdict => {
	if (opts.indexPath === false) return { state: "off" };
	// The architecture the fingerprint is computed over: loaded, not walked, and cheap
	// enough to read on every cold file.
	let arch: Arch;
	try {
		arch = archOf(repoRoot, opts);
	} catch (error) {
		if (error instanceof Error && isConfigError(error)) return { state: "config-error" };
		throw error;
	}
	arch.repoRoot = repoRoot;
	arch.similarity = typeof opts.similarity === "number" ? opts.similarity : DEFAULT_SIMILARITY;
	// How far a name may travel through barrels: the rule option, or the default.
	arch.barrelDepth = barrelDepthOf(opts);
	const scope = scanScopeOf(opts);
	const asked = askIndex({ root: repoRoot, option: indexPathFor(repoRoot, opts), arch, scope, rel });
	if (asked === null) return { state: "cold" };
	const ready = sectionsReady({
		root: repoRoot,
		option: indexPathFor(repoRoot, opts),
		tool: asked.tool,
		files: () => asked.sample,
		scope: JSON.stringify(scope),
	});

	return ready ? { state: "ready" } : { state: "cold" };
};

export { findRepoRoot, getRuleState, indexVerdict, indexPathFor, chunkOf, memoryBudgetOf, scanScopeOf };
export type { RuleState };
