"use strict";

// A FILE'S FACTS AS A RECORD — the extraction side. `extractFileFacts` is the only
// producer: it reads one file through the AST and returns DATA — numbers,
// strings, `{rel,start,end,line}` positions — plus the file's dependency list.
// Nothing in the record points back at a ts-morph node, a SourceFile, a Project or
// a closure, so the record survives a JSON round-trip and a run can hold one
// file's facts without holding its syntax.
//
// The CHECKS live beside this in `checks/` (`checkRecord` runs on the record,
// never on the AST); what the record keeps for them is named where it is written:
// `at` finds the declaration again, `objects` are the literals a rule resolves
// against, `notices` are the sentences a read could not answer.

import * as path from "node:path";
import type { SourceFile, TypeChecker } from "ts-morph";
import { collectFacts } from "./facts";
import { fileObjects } from "../code-entities/project";
import { FA_RULE_MASK, FA_KIND } from "../constants";
import { beginNotices } from "../report/notices";
import { releaseFile } from "../entities/ast/index";
import type { NormalizedEntityOutput } from "@md-code/eslint-plugin/rule/types";
import type { Arch, Entities } from "../entities/architecture";
import type { Candidate, FileFacts, RecordObject } from "../entities/facts";

// What one file's facts keep, as data. `facts` is the file-level fact set;
// `candidates` are the pieces, kept beside it so the record serialises without
// every candidate embedding a copy of the whole file.
export type FileRecord = {
	rel: string;
	facts: FileFacts;
	candidates: Candidate[];
	// The object literals this file offers, as places (`objectsFor` turns one back
	// into a node): the project-wide object index is rebuilt from records, so it
	// must not need the syntax that produced them.
	objects: RecordObject[];
	// What could not be READ while this file was read or checked («the selector …
	// could not be read: …»). A notice is born while the file is read and the run
	// that answers from the record never reads it again, so the lines travel with
	// the record and are repeated when it is used.
	notices: string[];
};

// A record is DATA: it may carry the file's facts, never a candidate's shortcut back
// to them. The check path puts `c.file` back from `record.facts` when it runs.
const withoutFile = (candidates: readonly Candidate[]): Candidate[] =>
	candidates.map((c) => {
		const { file: _file, ...rest } = c;

		return rest;
	});

// ── THE PURE PER-FILE ENTRY ──────────────────────────────────────────────────
//
// §5.4: `normalize` is a pure function of `(SourceFile, TypeChecker)`. It
// creates no Project, reads no settings and holds no state — the worker owns the
// Project that holds the `SourceFile` and the `TypeChecker`, and asks the walk
// for that Project through `sourceFile.getProject()`. The entity classification
// (`entities:`) and the `references` facts are WORKFLOW inputs: the architecture
// and the scanned file list belong to the workflow, not to one file's syntax.

// The entity id and rule mask a FA record row carries come from the product's
// vocabulary (`../constants`), not from a literal in this file.

// An empty architecture for the WALK ONLY. The normalizer does not classify: the
// architecture's `entities:` belong to the workflow. The walk still needs an
// `Arch`-shaped object to read `repoRoot`/`aliases`/`depthCache`/`barrelDepth`, so
// this stub answers the file's own facts and pieces, and nothing more — an empty
// `entities:` makes `classifyEntities` leave every piece unmarked.
const emptyArch = (): Arch => ({
	nodes: { all: [], bySlug: {}, roots: [], entityHomes: {} },
	entities: {} as Entities,
	rules: [],
	aliases: {},
	raw: {} as never,
});

/** Whether a cached value is this normalizer's answer. */
export const isFileRecord = (value: unknown): value is FileRecord =>
	typeof value === "object" && value !== null && typeof (value as { rel?: unknown }).rel === "string" && Array.isArray((value as { candidates?: unknown }).candidates);

// One file → its record. The AST is read once from the `SourceFile` the worker
// holds; the same collection the checks used to do inline reads it. The walk asks
// the worker's own Project for barrel chains, depth and the checker facts, so
// this normalizer creates no Project of its own.
export const extractFileFacts = (sourceFile: SourceFile): FileRecord => {
	const abs = sourceFile.getFilePath();
	const capture = beginNotices();
	// The walk reads the file's facts and pieces from the worker's syntax; the
	// entity classification is the workflow's, so the walk classifies NOTHING here.
	const { ctx, candidates, fileFacts } = collectFacts(abs, emptyArch(), sourceFile, [], true, true, sourceFile.getFullText());
	// The object literals a rule resolves against, as PLACES (`{entity, name, start}`)
	// while the file's syntax is open. The registry folds these rows back for OTHER
	// files' checks, so they must be data — the node is materialised from the place
	// when a rule asks (`objectsFor`), never read from the syntax that made it. A
	// record read back from the index carries the places, not the nodes.
	const objects = fileObjects(sourceFile, candidates);

	return {
		rel: ctx.rel,
		notices: capture.end(),
		facts: fileFacts,
		candidates: withoutFile(candidates),
		objects,
	};
};

/**
 * The pure §5.4 normalizer of this product: one file's syntax in, the file's
 * facts record out. `normalize` creates no Project, reads no settings and holds no
 * state — the worker owns the Project that holds the `SourceFile` and the
 * `TypeChecker`. The record carries the file's facts, candidates and object places;
 * the entity classification and the `references` facts belong to the workflow.
 */
export const normalize = (sourceFile: SourceFile, _checker: TypeChecker): NormalizedEntityOutput[] => {
	const record = extractFileFacts(sourceFile);
	try {
		return [
			{
				entity: {
					entity_id: 0,
					file_id: 0,
					parent_entity_id: null,
					rule_mask: FA_RULE_MASK,
					kind: FA_KIND,
					name: path.basename(record.rel),
					line_start: 1,
					line_end: sourceFile.getEndLineNumber(),
					member_count: record.candidates.length,
					symbol_uid: null,
				},
				form: record,
			},
		];
	} finally {
		// Hand back this file's memoised candidate/fact lists: the worker removes the
		// SourceFile from its Project at the end of the batch, and these are the
		// product's own memos under it.
		releaseFile(sourceFile);
	}
};

export type { Candidate, FileFacts, RecordObject };

