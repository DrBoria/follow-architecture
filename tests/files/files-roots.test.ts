import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { collectFiles } from "../../utils/files";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS } from "../../utils/pattern";

// `--files` USED TO NARROW THE REPORT, NOT THE WALK: a run that asked about one
// folder stat-ed and parsed the whole repository first. These are the files the walk
// may return when the caller names its roots.

const SCOPE = { exts: DEFAULT_EXTS, ignoreDirs: DEFAULT_IGNORE_DIRS, ignoreGlobs: [] };

let made: string[] = [];

const make = (files: readonly string[]): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fa-roots-"));
	made.push(root);
	for (const rel of files) {
		const abs = path.join(root, rel);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, "export const value = 1;\n");
	}

	return root;
};

afterEach(() => {
	for (const root of made) fs.rmSync(root, { recursive: true, force: true });
	made = [];
});

const rel = (root: string): string[] => collectFiles(root, SCOPE).map((abs) => path.relative(root, abs).split(path.sep).join("/"));

const TREE = ["apps/web/src/a.ts", "apps/web/src/b.ts", "packages/api/src/c.ts", "packages/api/node_modules/d.ts", "packages/api/readme.md"];

describe("a walk with named roots", () => {
	it("walks only the folder it was given", () => {
		const root = make(TREE);

		expect(rel(root)).toEqual(["apps/web/src/a.ts", "apps/web/src/b.ts", "packages/api/src/c.ts"]);
		expect(
			collectFiles(root, { ...SCOPE, roots: ["packages/api/src"] }).map((abs) => path.relative(root, abs)),
		).toEqual([path.join("packages/api/src/c.ts")]);
	});

	it("keeps the scope inside the named folder too", () => {
		const root = make(TREE);

		// The named folder is walked with the repository's own skip list: installed
		// dependencies stay out, exactly as in a repo-wide walk.
		expect(collectFiles(root, { ...SCOPE, roots: ["packages/api"] }).map((abs) => path.relative(root, abs))).toEqual([
			path.join("packages/api/src/c.ts"),
		]);
		// An ignore glob is repo-relative, so it still names the folder it was written for.
		expect(
			collectFiles(root, { ...SCOPE, ignoreGlobs: ["packages/**"], roots: ["packages/api"] }).map((abs) => path.relative(root, abs)),
		).toEqual([]);
	});

	it("keeps a file named directly, and drops one the scope does not read", () => {
		const root = make(TREE);

		expect(collectFiles(root, { ...SCOPE, roots: ["packages/api/src/c.ts"] })).toEqual([path.join(root, "packages/api/src/c.ts")]);
		// A `.md` is not in the scan scope, whichever way it is named.
		expect(collectFiles(root, { ...SCOPE, roots: ["packages/api/readme.md"] })).toEqual([]);
	});

	it("says nothing about an entry that does not exist", () => {
		const root = make(TREE);

		expect(collectFiles(root, { ...SCOPE, roots: ["packages/api/src/c.ts", "nope/missing.ts"] })).toEqual([
			path.join(root, "packages/api/src/c.ts"),
		]);
	});

	it("returns one file once when two roots overlap", () => {
		const root = make(TREE);

		expect(
			collectFiles(root, { ...SCOPE, roots: ["packages/api", "packages/api/src/c.ts"] }).map((abs) => path.relative(root, abs)),
		).toEqual([path.join("packages/api/src/c.ts")]);
	});

	it("still walks the whole repository with no roots", () => {
		const root = make(TREE);

		expect(rel(root)).toHaveLength(3);
	});
});
