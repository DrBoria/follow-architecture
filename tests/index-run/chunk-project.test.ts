import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildArchitecture } from "../../main";
import { collectFiles } from "../../utils/files";
import { DEFAULT_EXTS, DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PATHS } from "../../utils/pattern";
import { WHOLE_PROJECT_LIMIT, boundedRun, chunkProjectsOpened, openChunkProject } from "../../config-project";
import { endRun, openRun, projectsOpened } from "../../scan-run";
import { runIndexed, type RunOut } from "../../index-run";
import type { Arch } from "../../entities/architecture";

// A PROJECT OVER THE WHOLE REPO IS THE RUN'S MEMORY. Every file of it holds its
// syntax tree and its parsed objects, so above a few thousand files the project is
// what a scan dies of — the owner's run reached a 12 GB heap and saved nothing.
// Above the limit a run therefore reads the zone in chunks: a project of the
// chunk, plus the repo files the chunk imports DIRECTLY. One hop is what a file
// needs to know the type or the css value it names from a neighbour; the second hop
// is the whole repo again, by another name.
//
// The tests below pin the two halves down: what a chunk project CONTAINS, and that
// the limit is what decides whether a run uses one at all.

const SCOPE = { exts: DEFAULT_EXTS, ignoreDirs: DEFAULT_IGNORE_DIRS, ignoreGlobs: DEFAULT_IGNORE_PATHS };

const FILES: Record<string, string> = {
	"src/a.ts": 'import { b } from "./b";\nimport { c } from "./c";\n\nexport const a = b + c;\n',
	// The second hop: `d` is imported by a file the chunk imports, not by the chunk.
	"src/b.ts": 'import { d } from "./d";\n\nexport const b = d + 1;\n',
	"src/c.ts": "export const c = 2;\n",
	"src/d.ts": "export const d = 3;\n",
	"src/other/e.ts": "export const e = 4;\n",
};

let made: string[] = [];

const makeFixture = (files: Record<string, string>): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fa-chunk-project-"));
	made.push(root);
	for (const [rel, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
		fs.writeFileSync(path.join(root, rel), text);
	}

	return root;
};

afterEach(() => {
	for (const root of made) fs.rmSync(root, { recursive: true, force: true });
	made = [];
	vi.restoreAllMocks();
});

const archOf = (root: string): Arch => {
	const arch = buildArchitecture({ nodes: { root: { slug: "root", name: ".", children: ["**"] } }, entities: [], rules: [] });
	arch.repoRoot = root;

	return arch;
};

const rel = (root: string, abs: string): string => path.relative(root, abs).split(path.sep).join("/");

// A repo-relative path for a big fixture: a hundred files per folder.
const spreadRel = (at: number): string => `src/m${String(Math.floor(at / 100)).padStart(2, "0")}/f${String(at).padStart(4, "0")}.ts`;

describe("the chunk project", () => {
	it("holds the chunk's own files and the files they import — nothing else", () => {
		const root = makeFixture(FILES);
		const arch = archOf(root);
		const repoFiles = Object.keys(FILES);
		const chunk = [path.join(root, "src/a.ts"), path.join(root, "src/c.ts")];

		const project = openChunkProject(root, chunk, arch, repoFiles);
		const held = project.getSourceFiles().map((sf) => rel(root, sf.getFilePath())).sort();

		// `src/d.ts` is one hop further: it must NOT come along.
		expect(held).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
	});

	it("a file the chunk does not import does not sneak in through the scan", () => {
		const root = makeFixture(FILES);
		const arch = archOf(root);

		const project = openChunkProject(root, [path.join(root, "src/other/e.ts")], arch, Object.keys(FILES));

		expect(project.getSourceFiles().map((sf) => rel(root, sf.getFilePath()))).toEqual(["src/other/e.ts"]);
	});
});

describe("the limit decides the mode", () => {
	it("the limit itself is the last whole-repo size", () => {
		expect(boundedRun(WHOLE_PROJECT_LIMIT)).toBe(false);
		expect(boundedRun(WHOLE_PROJECT_LIMIT + 1)).toBe(true);
	});

	it("below it the whole repo is never built either: the extraction is a chunk at a time", () => {
		const root = makeFixture(FILES);
		const arch = archOf(root);
		const absFiles = collectFiles(root, SCOPE);
		const repoFiles = absFiles.map((abs) => rel(root, abs));

		openRun({ repoRoot: root, arch, absFiles });
		try {
			const out = runIndexed({ arch, repoFiles, absFiles, scope: SCOPE, option: true, dedupe: new Map() }) as RunOut;
			expect(out.stats.extracted).toBe(Object.keys(FILES).length);
		} finally {
			endRun();
		}

		// A small repo reads in one chunk project and builds no whole-repo project:
		// the limit decides only whether `references` can be asked (see `chunked` in
		// `index-run`), never how much of the repo a pass holds.
		expect(chunkProjectsOpened()).toBeGreaterThan(0);
		expect(projectsOpened()).toBe(0);
	});

	it(
		"above it a run opens chunk projects and never the whole repo",
		() => {
			// The progress lines are this case's own (they are `progress.test.ts`'s
			// subject): kept out of the output here.
			vi.spyOn(process.stderr, "write").mockImplementation(() => true);
			const files: Record<string, string> = {};
			const count = WHOLE_PROJECT_LIMIT + 1;
			// Folders of a hundred: a file's `location` fact names its folder's files,
			// so one folder holding all of them would make the fixture quadratic for
			// no reason this test cares about.
			for (let at = 0; at < count; at += 1) files[spreadRel(at)] = `export const value${at} = ${at};\n`;
			const root = makeFixture(files);
			const arch = archOf(root);
			const absFiles = collectFiles(root, SCOPE);
			const repoFiles = absFiles.map((abs) => rel(root, abs));

			openRun({ repoRoot: root, arch, absFiles });
			try {
				const out = runIndexed({
					arch,
					repoFiles,
					absFiles,
					scope: SCOPE,
					option: true,
					chunk: 50,
					dedupe: new Map(),
				}) as RunOut;
				expect(out.stats.extracted).toBe(count);
			} finally {
				endRun();
			}

			expect(chunkProjectsOpened()).toBeGreaterThan(1);
			expect(projectsOpened()).toBe(0);
		},
		240_000,
	);
});
