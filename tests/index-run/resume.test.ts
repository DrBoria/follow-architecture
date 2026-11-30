import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildArchitecture } from "../../main";
import { collectFiles } from "../../utils/files";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PATHS } from "../../utils/pattern";
import { endRun, openRun } from "../../scan-run";
import { WHOLE_PROJECT_LIMIT } from "../../config-project";
import { runIndexed, type RunOut } from "../../index-run";

// A CHUNK IS A PROMISE THAT THE WORK SO FAR SURVIVES. A run that died at file
// 9 000 of 12 000 must not throw 9 000 records away: what a chunk read is settled
// to the index before the next chunk opens, and the next run's plan already finds
// those files fresh. The test kills the first run in the middle — the chunk
// project of chunk 2 throws, exactly as an out-of-memory death does — and then
// asks the second run to read only the rest.

const hook = vi.hoisted(() => ({ crashOnChunk: 0, opened: 0, read: [] as string[] }));

vi.mock("../../config-project", async (importOriginal) => {
	const actual = (await importOriginal()) as typeof import("../../config-project");

	return {
		...actual,
		openChunkProject: (...args: Parameters<typeof actual.openChunkProject>) => {
			hook.opened += 1;
			if (hook.opened === hook.crashOnChunk) throw new Error("out of memory");

			return actual.openChunkProject(...args);
		},
	};
});

vi.mock("../../index-file", async (importOriginal) => {
	const actual = (await importOriginal()) as typeof import("../../index-file");

	return {
		...actual,
		readOne: (...args: Parameters<typeof actual.readOne>) => {
			hook.read.push(args[0]);

			return actual.readOne(...args);
		},
	};
});

// A repository just over the whole-repo limit, so the run really is a chunked one:
// the limit is what decides that, and a fixture below it would test the path that
// already worked. The chunk is the rest of the limit, so the fixture reads in two
// chunks — the first one big enough to be worth keeping, the second the file the
// crash leaves behind.
const FILES = WHOLE_PROJECT_LIMIT + 1;
const CHUNK = WHOLE_PROJECT_LIMIT;
// A hundred files per folder: a file's `location` fact names its folder's files, so
// one folder holding the whole fixture would be quadratic for no reason here.
const relOf = (at: number): string => `src/m${String(Math.floor(at / 100)).padStart(2, "0")}/f${String(at).padStart(4, "0")}.ts`;

const SCOPE = { exts: DEFAULT_EXTS, ignoreDirs: DEFAULT_IGNORE_DIRS, ignoreGlobs: DEFAULT_IGNORE_PATHS };

let made: string[] = [];

const makeFixture = (): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fa-resume-"));
	made.push(root);
	for (let at = 0; at < FILES; at += 1) {
		const file = path.join(root, relOf(at));
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `export const value${at} = ${at};\n`);
	}

	return root;
};

afterEach(() => {
	for (const root of made) fs.rmSync(root, { recursive: true, force: true });
	made = [];
	hook.crashOnChunk = 0;
	hook.opened = 0;
	hook.read = [];
});

const archOf = (root: string) => {
	const arch = buildArchitecture({ nodes: { root: { slug: "root", name: ".", children: ["**"] } }, entities: [], rules: [] });
	arch.repoRoot = root;

	return arch;
};

const runOnce = (root: string): RunOut | null => {
	const index = path.join(root, ".turbo/md-code/file-index.jsonl");
	const arch = archOf(root);
	const absFiles = collectFiles(root, SCOPE);
	const repoFiles = absFiles.map((abs) => path.relative(root, abs).split(path.sep).join("/"));
	openRun({ repoRoot: root, arch, absFiles });
	try {
		return runIndexed({ arch, repoFiles, absFiles, scope: SCOPE, option: true, chunk: CHUNK, dedupe: new Map() });
	} finally {
		endRun();
	}
};

// The paths the index has a record for: the `p` of a stored record line.
const stored = (root: string): string[] => {
	const file = path.join(root, ".turbo/md-code/file-index.jsonl");
	if (!fs.existsSync(file)) return [];

	return fs
		.readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line.trim().length > 0)
		.map((line) => JSON.parse(line))
		.filter((line) => typeof line.p === "string")
		.map((line) => line.p)
		.sort();
};

describe("a run that dies in the middle keeps the work", () => {
	it(
		"the first chunk is on disk when the second chunk's project throws",
		() => {
			const root = makeFixture();
			hook.crashOnChunk = 2;

			expect(() => runOnce(root)).toThrow(/out of memory/);
			// The chunk that finished is on disk; the one that died left nothing.
			expect(stored(root)).toHaveLength(CHUNK);
			expect(stored(root)).toContain(relOf(0));
			expect(stored(root)).not.toContain(relOf(FILES - 1));
		},
		240_000,
	);

	it(
		"the next run reads only what is left",
		() => {
			const root = makeFixture();
			hook.crashOnChunk = 2;
			expect(() => runOnce(root)).toThrow();
			const kept = stored(root);
			hook.opened = 0;
			hook.read = [];
			// The second run is not the one that dies.
			hook.crashOnChunk = 0;

			const out = runOnce(root) as RunOut;

			// 2 501 files, 2 500 per chunk: 2 500 survived, the second run reads the one
			// that did not — the plan already finds the settled files fresh.
			expect(out.stats.extracted).toBe(FILES - CHUNK);
			const read = [...new Set(hook.read.map((abs) => path.relative(root, abs).split(path.sep).join("/")))];
			expect(read).toEqual([relOf(FILES - 1)]);
			expect(kept).not.toContain(relOf(FILES - 1));
			expect(stored(root)).toHaveLength(FILES);
		},
		240_000,
	);
});
