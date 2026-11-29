import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { IGNORE_DIRS, IGNORE_PATHS } from "../../ignore";
import { collectFiles } from "../../utils/files";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PATHS } from "../../utils/pattern";
import { getRuleState } from "../../config-state";

// THE SCAN SCOPE IS TWO THINGS, and only one of them is the tool's.
//
// `IGNORE_DIRS` is universal and minimal: installed dependencies and version
// control. Generated output (`dist`, `coverage`, …) is a repository's own scope
// (see `IGNORE_PATHS` below) — a tool that hides every `build/` would never see
// a repository whose sources live in one.
// same in every repository, so the tool ships that list. `IGNORE_PATHS` is the
// repository's: "the apps", "the scripts", "every JS file" is a fact about one
// monorepo, and a published list of them hid a consumer's `apps/`, `scripts/` and
// `.js` files behind the same names — code nobody asked the tool to skip. It ships
// EMPTY, and a repository states its own scope once: the CLI's `--ignore` flags
// and the rule's `ignores` option both ADD it to the defaults.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const rel = (abs: string): string => path.relative(repoRoot, abs).split(path.sep).join("/");

const walk = (ignoreGlobs: readonly string[]): string[] =>
	collectFiles(repoRoot, {
		exts: [...DEFAULT_EXTS],
		ignoreDirs: [...DEFAULT_IGNORE_DIRS],
		ignoreGlobs,
	}).map(rel);

// md-starter's own scope, the entries `md-starter-scope.mjs` states once for its
// ESLint pass and its CLI run.
const REPO_SCOPE = ["apps/**", "scripts/**", "**/*.js"];

describe("IGNORE_PATHS: the tool ships no repository scope", () => {
	it("is empty: the apps, the scripts and the JS files are a repository's decision", () => {
		expect(IGNORE_PATHS).toEqual([]);
	});

	it("is the constant the scan defaults read", () => {
		// One constant, not a copy: `utils/pattern` only renames it for the readers
		// that never import from the package root.
		expect(DEFAULT_IGNORE_PATHS).toBe(IGNORE_PATHS);
	});
});

describe("IGNORE_DIRS: the three names every repository has", () => {
	it("keeps the dependencies, the generated output and the tool folders", () => {
		for (const name of ["node_modules", ".git", ".github"]) {
			expect([name, IGNORE_DIRS.includes(name)]).toEqual([name, true]);
		}
	});

	it("is applied by the walk with no globs at all", () => {
		const scanned = walk(DEFAULT_IGNORE_PATHS);
		expect(scanned).toContain("packages/utils/index.ts");
		expect(scanned.filter((file) => file.split("/").some((part) => part === "node_modules"))).toEqual([]);
		expect(scanned.filter((file) => file.startsWith("reports/"))).toEqual([]);
	});
});

// The published defect: the CLI skipped `apps/**`, `**/*.js` and the rest of this
// monorepo's scope in every consumer. Now the defaults skip none of it, and the
// scope arrives from the caller — which is the only way a lint run and a scan run
// can agree on files the tool knows nothing about.
describe("a repository states its own scope, both callers add it", () => {
	it("the defaults keep a file the repository has NOT excluded", () => {
		const scanned = walk(DEFAULT_IGNORE_PATHS);
		expect(scanned).toContain("apps/_template-landing/pages/index.tsx");
		expect(scanned).toContain("packages/config/eslint/base.js");
	});

	it("the CLI's --ignore adds the scope and keeps the universal dirs", () => {
		const scanned = walk([...DEFAULT_IGNORE_PATHS, ...REPO_SCOPE]);
		expect(scanned).toContain("packages/utils/index.ts");
		expect(scanned).toContain("packages/follow-architecture/ignore.ts");
		expect(scanned.filter((file) => file.startsWith("apps/"))).toEqual([]);
		expect(scanned).not.toContain("packages/config/eslint/base.js");
		// `--ignore` extended the scope; it did not turn `IGNORE_DIRS` off.
		expect(scanned.filter((file) => file.startsWith("reports/"))).toEqual([]);
	});

	it("the rule's `ignores` reads the same globs as the CLI", () => {
		const state = getRuleState(repoRoot, {
			config: "architecture.yaml",
			ignores: [...REPO_SCOPE],
			indexPath: false,
		});
		expect(state.repoFiles).toContain("packages/utils/index.ts");
		expect(state.repoFiles.filter((file) => file.startsWith("apps/"))).toEqual([]);
		expect(state.repoFiles).not.toContain("packages/config/eslint/base.js");
	});
});
