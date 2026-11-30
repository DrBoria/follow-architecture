"use strict";

// THE PROJECT-WIDE ANSWERS: the index a check consults about files it is not
// reading. Built from the summaries alone — `fa-out` of every file — so a config
// that names no code entity never decodes a file it does not check.

import { addPieces, addSummary, emptyRegistry } from "./index-file";
import { namedEntitySlugs } from "./rules";
import { namesCodeEntity, type FileRecord } from "./facts-record";
import { pieceFiles, readPeers, type Index, type Light } from "./fa-index";
import type { Arch } from "./entities/architecture";
import type { ProjectEntityIndex } from "./code-entities/project";

// The project-wide index, from the summaries: the answers a check gives about
// OTHER files. The `entity` scope is the one question about other files' PIECES:
// asked for by the same predicate that makes the checks read them, so a config
// that never names a code entity never decodes a file it does not check — and a
// config that names one decodes only the files that have it.
export const lightIndex = (args: {
	index: Index;
	light: ReadonlyMap<string, Light>;
	absFiles: readonly string[];
	repoFiles: readonly string[];
	arch: Arch;
}): {
	registry: ProjectEntityIndex;
	pieces: boolean;
	named: ReadonlySet<string>;
	kept: Map<string, FileRecord>;
	known: Set<string>;
	depsOf: (abs: string) => readonly string[];
} => {
	const { index, light, absFiles, repoFiles, arch } = args;
	const registry = emptyRegistry();
	for (let at = 0; at < absFiles.length; at += 1) {
		const entry = light.get(absFiles[at]);
		if (entry !== undefined) addSummary(registry, absFiles[at], repoFiles[at], entry.summary);
	}
	const pieces = namesCodeEntity(arch.rules);
	const named = pieces ? namedEntitySlugs(arch.rules) : new Set<string>();
	if (pieces) {
		for (const list of readPeers(index, pieceFiles(light, named)).values()) addPieces(registry, list, named);
	}

	return { registry, pieces, named, kept: new Map(), known: new Set(light.keys()), depsOf: (abs) => light.get(abs)?.summary.deps ?? [] };
};
