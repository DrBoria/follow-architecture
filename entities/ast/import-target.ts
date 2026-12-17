"use strict";

// THE ONE PLACE AN IMPORT IS ANSWERED — and it is not TypeScript's resolver.
// Every caller that needs to know where a `from` points (`entities/ast/`'s
// collector, `entities/ast/resolve`'s name walk) asks the shared import graph.
// The graph is opened by the run (the worker's `ensureGraph`) and each file is
// resolved under the tsconfig that DESCRIBES it, plus the aliases the graph was
// opened with — the rule's options and the architecture's `aliases`, merged by
// the worker; a stored edge is the only answer here, and nothing in fa
// re-resolves a specifier. This is NOT the old resolver's description: the old
// one never read a tsconfig and followed a package subpath through the
// package's `exports` manifest, so imports it lost are edges the graph holds.
// When the graph answers nothing — a package, a Node builtin, a specifier that
// names no file — the caller falls back to the specifier AS WRITTEN, which is
// what every collector did before.
//
// The scanned-set gate is the old one: a resolution only counts when it lands
// in the file list the rule scanned (`repoFiles`); without a scanned set — a
// test project — the graph's answer stands as-is.

import type { SourceFile } from "ts-morph";
import { canonicalPath } from "@md-code/utils/fs";
import type { LandingGraph } from "@md-code/eslint-plugin/index/worker";
import { usageGraphOf } from "@md-code/follow-architecture/entities/graph-context";

// What one file's ask needs: the repo the specifier is spelled against and the
// file list a resolution is checked against — the same shape the fact collectors
// (`file-imports`, `file-exports`, `resolve`) hand the reader.
type ResolveContext = {
	repoRoot: string;
	repoFiles?: readonly string[];
};

type Answered = { readonly graph: LandingGraph; readonly key: string; readonly root: string };
// The graph handle and the file's key, resolved once per SourceFile: the same
// project hands back the same object for the same file, so this is a lookup,
// not a parse. Re-checked against the graph identity the handle carries — a
// rebuild swaps it, and the old key dies with it.
const answers = new WeakMap<SourceFile, Answered>();
const answerOf = (sf: SourceFile): Answered | null => {
	const opened = answers.get(sf);
	const context = usageGraphOf();
	if (context === null) return null;
	if (opened !== undefined && opened.graph === context.graph) return opened;
	const answer: Answered = {
		graph: context.graph,
		key: canonicalPath(context.root, sf.getFilePath()),
		root: context.root,
	};
	answers.set(sf, answer);

	return answer;
};

// Where a module specifier points, through the graph's stored edge. The graph's
// answer IS the relation: `null` when the graph holds no edge, the resolution is
// not a file of the project (a package, a builtin), or the file it names is not
// in the scanned set — the same gate the old resolver applied. A specifier that
// names no file at all is the CALLER's to keep as written.
const importFileOf = (sf: SourceFile, source: string, ctx: ResolveContext): string | null => {
	const answered = answerOf(sf);
	if (answered === null) return null;
	const edge = answered.graph.edgeOf(answered.key, source);
	if (edge === null || edge.outcome !== "project" || edge.target === null) return null;
	if (ctx.repoFiles === undefined || ctx.repoFiles.includes(edge.target)) return edge.target;

	return null;
};

export { importFileOf };
