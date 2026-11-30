"use strict";

// The ts-morph project a run works on, and how much of the repo that is. Below the
// limit it is the WHOLE repo, loaded once, with the YAML aliases handed to the
// compiler. `references` asks who uses a name, and that question is about every
// file — a project holding one file answers "nobody" for a helper the rest of the
// repo calls, and the answer changes depending on which file linted first. Above
// the limit that project is the run's memory, so the run reads chunk by chunk.
//
// A file that cannot be read is NOT skipped silently: a missing file is missing
// from every answer the tool gives, so the run says which ones, the same way it
// says why it could not write its report.

import * as fs from "node:fs";
import * as path from "node:path";
import { createTsProject, loadSourceFile } from "./entities/ast";
import { sourcesOf } from "./closure-project";
import { resolveImport, toRel } from "./utils/imports";
import { notice } from "./report/notices";
import { reasonOf } from "./utils/reason";
import type { Project, SourceFile } from "ts-morph";
import type { Arch } from "./entities/architecture";

const REPORTED_LOAD_FAILURES = 10;

// THE CHUNK AND THE LIMIT — the two numbers that decide how much of the repo a run
// holds at one time. The chunk is also a rule option (`chunk` in the ESLint config)
// and a flag (`--chunk`), because how big a chunk should be is a fact about this
// repository; the limit is the tool's own, because below it the whole-repo project
// is what every answer has always been computed on.
const DEFAULT_CHUNK = 50;
const WHOLE_PROJECT_LIMIT = 2500;

// Above the limit a run reads the zone in chunks: a project over every file of a
// large repository is what the owner's run died of (12 GB of heap, nothing saved).
const boundedRun = (fileCount: number): boolean => fileCount > WHOLE_PROJECT_LIMIT;

// How many chunk projects this run built. The tests read it: the difference between
// one project over the repo and one per chunk is the whole point of the limit, and
// it should not have to be measured in megabytes.
let chunkProjects = 0;
const chunkProjectsOpened = (): number => chunkProjects;
const resetChunkProjects = (): void => {
	chunkProjects = 0;
};

// The load failures a run states: the first few by name, the rest as a count.
// A run with no failures states nothing — the notice is the failures' own.
const failureText = (failed: readonly string[]): string => {
	const shown = failed
		.slice(0, REPORTED_LOAD_FAILURES)
		.map((f) => `\n  ${f}`)
		.join("");
	const rest = failed.length - REPORTED_LOAD_FAILURES;

	return `${shown}${rest > 0 ? `\n  … and ${rest} more` : ""}`;
};

const failureNotice = (failed: readonly string[]): { subject: string; reason: string } | null =>
	failed.length
		? {
				subject: `${failed.length} file(s) are not part of the project, so no repo-wide answer (who calls a name, what a type is) includes them`,
				reason: failureText(failed),
			}
		: null;

const reportLoadFailures = (failed: readonly string[]): void => {
	const stated = failureNotice(failed);
	if (stated) notice(stated.subject, stated.reason);
};

// One file's load: the parsed file, or the reason it could not be read. A
// missing file is missing from every answer the tool gives, so the reason is
// stated, never silent.
const loadOne = (project: Project, repoRoot: string, abs: string): string | null => {
	try {
		loadSourceFile(project, abs, fs.readFileSync(abs, "utf8"));

		return null;
	} catch (error) {
		const e: { message?: string } = error;

		return `${toRel(repoRoot, abs)} — ${reasonOf(e)}`;
	}
};

const openProject = (repoRoot: string, absFiles: readonly string[], arch: Pick<Arch, "aliases">): Project => {
	const project = createTsProject({ repoRoot, aliases: arch.aliases });
	const failed = absFiles.map((abs) => loadOne(project, repoRoot, abs)).filter((f): f is string => f != null);
	reportLoadFailures(failed);

	return project;
};

// THE PROJECT OF ONE CHUNK: the chunk's own files, plus every repo file those files
// import DIRECTLY — one hop, never the closure. A direct import is what a file needs
// to know the type, the css value or the module it names; the second hop would walk
// the repository back in one file at a time, which is the memory this exists to
// spare. The answer is the same as the whole-repo project's for every fact that is
// decided inside the chunk or by something the chunk imports.
type ChunkLoad = {
	repoFiles?: readonly string[];
	// Whether the one-hop imports are loaded too. The extraction reads facts that a
	// type decides, so it needs them; the scan reads syntax (a lookalike's shape) of
	// the files it checks, and loading the imports of 50 files per chunk re-reads the
	// same declarations two hundred times over a large repository.
	hop?: boolean;
};

// The files whose imports are walked: the chunk's own, unless this project does not
// need the hop at all.
const hopFrom = (load: ChunkLoad | undefined, loaded: ReadonlySet<string>): readonly string[] => {
	if (load?.hop === false) return [];

	return [...loaded];
};

const chunkProjectOf = (repoRoot: string, files: readonly string[], arch: Pick<Arch, "aliases">, load?: ChunkLoad): Project => {
	chunkProjects += 1;
	const project = createTsProject({ repoRoot, aliases: arch.aliases });
	const failed: string[] = [];
	const loaded = new Set<string>();
	const add = (abs: string): void => {
		const reason = loadOne(project, repoRoot, abs);
		if (reason !== null) failed.push(reason);
	};
	for (const abs of files) {
		loaded.add(abs);
		add(abs);
	}
	for (const abs of hopFrom(load, loaded)) {
		const sf: SourceFile | undefined = project.getSourceFile(abs);
		if (sf === undefined) continue;
		for (const source of sourcesOf(sf)) {
			const rel = resolveImport(sf, source, { repoRoot, aliases: arch.aliases, repoFiles: load?.repoFiles ?? [] });
			if (rel === null) continue;
			const dependency = path.join(repoRoot, rel);
			// One hop: what the chunk's own files import, not what those import.
			if (loaded.has(dependency)) continue;
			loaded.add(dependency);
			add(dependency);
		}
	}
	reportLoadFailures(failed);

	return project;
};

const openChunkProject = (repoRoot: string, files: readonly string[], arch: Pick<Arch, "aliases">, repoFiles: readonly string[]): Project =>
	chunkProjectOf(repoRoot, files, arch, { repoFiles });

// The chunk of the SCAN: the files checked, no imports. A check that needs another
// file's fact asks the index, which is where that fact was written; what still needs
// syntax — a lookalike's shape — is answered by the file's own declarations.
const openSyntaxProject = (repoRoot: string, files: readonly string[], arch: Pick<Arch, "aliases">): Project =>
	chunkProjectOf(repoRoot, files, arch, { hop: false });

export {
	openProject,
	openChunkProject,
	openSyntaxProject,
	chunkProjectsOpened,
	resetChunkProjects,
	boundedRun,
	DEFAULT_CHUNK,
	WHOLE_PROJECT_LIMIT,
};
