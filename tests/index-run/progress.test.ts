import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildArchitecture } from "../../main";
import { collectFiles } from "../../utils/files";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PATHS } from "../../utils/pattern";
import { WHOLE_PROJECT_LIMIT } from "../../config-project";
import { endRun, openRun } from "../../scan-run";
import { runIndexed } from "../../index-run";

// A LONG READ MUST SAY IT IS MOVING. Fifteen minutes of silence is what the
// owner's run looked like before the heap limit killed it; a line per chunk is
// cheap and it is the only sign of life a run on a slow repository gives.

const SCOPE = { exts: DEFAULT_EXTS, ignoreDirs: DEFAULT_IGNORE_DIRS, ignoreGlobs: DEFAULT_IGNORE_PATHS };

// A repo-relative path for a big fixture: a hundred files per folder.
const spreadRel = (at: number): string => `src/m${String(Math.floor(at / 100)).padStart(2, "0")}/f${String(at).padStart(4, "0")}.ts`;

let made: string[] = [];

const makeFixture = (count: number): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fa-progress-"));
	made.push(root);
	for (let at = 0; at < count; at += 1) {
		// Folders of a hundred: a file's `location` fact names its folder's files, so
		// one folder holding the whole fixture would be quadratic.
		const file = path.join(root, spreadRel(at));
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `export const value${at} = ${at};\n`);
	}

	return root;
};

afterEach(() => {
	for (const root of made) fs.rmSync(root, { recursive: true, force: true });
	made = [];
	vi.restoreAllMocks();
});

const runOnce = (root: string, chunk: number): void => {
	const arch = buildArchitecture({ nodes: { root: { slug: "root", name: ".", children: ["**"] } }, entities: [], rules: [] });
	arch.repoRoot = root;
	const absFiles = collectFiles(root, SCOPE);
	const repoFiles = absFiles.map((abs) => path.relative(root, abs).split(path.sep).join("/"));
	openRun({ repoRoot: root, arch, absFiles });
	try {
		runIndexed({ arch, repoFiles, absFiles, scope: SCOPE, option: true, chunk, dedupe: new Map() });
	} finally {
		endRun();
	}
};

const progressLines = (): string[] => {
	const writes = vi.mocked(process.stderr.write).mock.calls.map((call) => String(call[0]));

	return writes.filter((line) => line.startsWith("index: ")).map((line) => line.trimEnd());
};

describe("progress on stderr", () => {
	it(
		"says how many files are read after every chunk",
		() => {
			const root = makeFixture(WHOLE_PROJECT_LIMIT + 1);
			vi.spyOn(process.stderr, "write").mockImplementation(() => true);

			runOnce(root, 2000);

			expect(progressLines()).toEqual([
				`index: 2000 / ${WHOLE_PROJECT_LIMIT + 1} files read`,
				`index: ${WHOLE_PROJECT_LIMIT + 1} / ${WHOLE_PROJECT_LIMIT + 1} files read`,
			]);
		},
		240_000,
	);

	it("says nothing when the zone fits in one chunk", () => {
		const root = makeFixture(7);
		vi.spyOn(process.stderr, "write").mockImplementation(() => true);

		// One chunk: there is nothing to wait for, and a line that said "7 / 7"
		// would be noise on every small run.
		runOnce(root, 10);

		expect(progressLines()).toEqual([]);
	});
});
