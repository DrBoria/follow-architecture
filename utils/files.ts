"use strict";

// The ONE directory walk: which files of a repo the tool looks at. Scan scope is
// the tool's (extensions, skipped folders, skipped globs), never the
// architecture's — so there is one walker and two callers. The recursion itself
// is the shared one (`@md-code/utils/fs/node`): this file only states FA's
// scan scope on top of it.

import * as fs from "node:fs";
import * as path from "node:path";
import { minimatch } from "minimatch";
import { walk } from "@md-code/utils/fs";
import { toRel } from "./imports";
import { notice } from "@md-code/follow-architecture/report/notices";

// The scan scope a caller declares: which extensions to keep, which folders to
// skip, and any file globs to drop.
interface ScanOptions {
	exts: string[];
	ignoreDirs: string[];
	ignoreGlobs?: string[];
	// Where the walk starts, when the caller did not ask for the whole repo: the
	// `--files` entries (a file, or a folder) resolved against `repoRoot`. Naming a
	// folder must not walk the repository it sits in — the run that only reads
	// `packages/api` must not stat `apps/`.
	roots?: readonly string[];
}

// Absolute paths of every scanned file under `repoRoot` — or under the `roots` the
// caller named, in which case the rest of the repository is never walked.
const collectFiles = (repoRoot: string, { exts, ignoreDirs, ignoreGlobs = [], roots }: ScanOptions): string[] => {
	const extSet = new Set(exts);
	// `dot: true` because the walk below visits dot folders and dot files
	// (`.prettierrc.js`, `apps/.tmp-ssr/…`): an ignore glob that cannot name them is
	// not a scope, and `apps/**` would silently keep the dotted half of the tree.
	const ignored = (rel: string): boolean => ignoreGlobs.some((g) => minimatch(rel, g, { dot: true }));
	// An unreadable folder is not a scan error: the file list just does not include
	// it (folder facts degrade, the rule still runs). The reason is reported, so a
	// short list never looks like a complete one.
	const unreadable = (dir: string, error: Error): void => {
		notice(`the folder ${dir} could not be read`, error.message);
	};
	// ONE WALK PER ROOT: `--files` names files and folders, and each folder is walked
	// with the scope the whole repository would get. An entry that does not exist
	// contributes nothing (a typo must not fail the run), and a named FILE is kept
	// even though no walk reached it — the scope below decides what the scan reads.
	const start = roots?.length ? roots.map((entry) => path.resolve(repoRoot, entry)) : [repoRoot];
	// The shared walk tests extensions by suffix, FA by the extension itself: the
	// suffix pre-filter may keep a `x.mts` for `.ts`, the filter below drops it
	// again, so the file list is exactly the one FA always had.
	const files = start.flatMap((dir): string[] => {
		try {
			if (fs.statSync(dir).isFile()) return [dir];
		} catch {
			return [];
		}

		return walk(dir, { exts, ignoreDirs, dot: true, onUnreadable: unreadable });
	});
	const out = files.filter((abs) => extSet.has(path.extname(abs)) && !ignored(toRel(repoRoot, abs)));

	// SORTED, always: `readdirSync` returns whatever order the filesystem
	// happens to keep (hashed on btrfs, insertion on ext4), so without this the
	// same tree produced a different report from one machine — or one run — to
	// the next. The order is not cosmetic: a `dedupeBy` finding is reported for
	// the FIRST file that reaches a place, so an unstable list moves the
	// finding between files.
	return [...new Set(out)].sort();
};

/**
 * A GIVEN file list narrowed to the scan scope — the same three tests the walk
 * applies: no path segment named in `ignoreDirs`, an extension of `exts`, and
 * not matched by an `ignoreGlobs` pattern. ESLint's own answer about a folder
 * arrives here so the rule scans exactly the files the config lets it lint.
 * Sorted, like the walk's answer.
 */
const narrowFiles = (repoRoot: string, files: readonly string[], { exts, ignoreDirs, ignoreGlobs = [] }: Omit<ScanOptions, "roots">): string[] => {
	const extSet = new Set(exts);
	const dirSet = new Set(ignoreDirs);
	const ignored = (rel: string): boolean => ignoreGlobs.some((g) => minimatch(rel, g, { dot: true }));
	const inIgnoredDir = (rel: string): boolean => rel.split(/[\\/]/).slice(0, -1).some((segment) => dirSet.has(segment));

	return [...new Set(files)].filter((abs) => extSet.has(path.extname(abs)) && !inIgnoredDir(toRel(repoRoot, abs)) && !ignored(toRel(repoRoot, abs))).sort();
};

export { collectFiles, narrowFiles };
