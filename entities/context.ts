"use strict";

// THE run context — what every check layer is handed about the file being
// checked. The pipeline builds it once; the node checks, the rule runtime
// and the report read it through this ONE shape. `facts` and `entities` are filled
// as the pipeline progresses, so they are optional here — a layer runs only
// after the phase that fills what it reads.

import type { Project, SourceFile } from "ts-morph";
import type { Arch } from "./architecture";
import type { FileFacts } from "./facts";
import type { Facts } from "./kinds";
import type { ObjectLiteral } from "@md-code/follow-architecture/css/value/scope";

type FileContext = {
	abs?: string;
	rel: string;
	dir?: string;
	basename?: string;
	sf?: SourceFile;
	repoRoot?: string;
	aliases?: Record<string, string>;
	// The built architecture — present in a full run; the rule runtime
	// also serves plain fact sets (a test, a facet probe) without one.
	arch?: Arch;
	entities?: string[];
	entityCtx?: { present: string[]; candidates: FileFacts["candidates"] } | null;
	facts?: Facts | null;
	repoFiles?: string[];
	// Shared across the run: lets node-level checks report once per folder
	// instead of once per file inside it.
	dedupe?: Map<string, Set<string>>;
	// The object literals a set of code-entity slugs offers ACROSS the project —
	// the lazy resolution's source (only filled when a run has a project).
	objectsFor?: (slugs: readonly string[]) => ObjectLiteral[];
};

// What a per-file scan needs from the run: the repo view — the root and the
// file list of ONE description, the SAME fields `entities/ast/resolve.ts` and
// `entities/ast/file-facts.ts` take — plus the parsed project. An alias is not
// part of this view: the graph resolves every import under the aliases it was
// opened with, so a scan carries no map of its own. Depth and similarity walks
// take this view.
type ScanContext = { project: Project } & { repoRoot: string; repoFiles?: readonly string[] };

export type { FileContext, ScanContext };

