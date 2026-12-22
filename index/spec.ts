"use strict";

// packages/follow-architecture/index/spec.ts — the key declaration of the PostingCSR
// and EdgeCSR of the FA namespace (§1.2, `index/spec.ts`; fa-workflow.md §2).
//
// The keys are declared here as the contract of what the matcher reads and what
// the postings contain. FA reads every kind of piece the file has (functions,
// entities, styles, markup); the entity keys (`fa:entity:*`) are added by the
// runSaga after the YAML classification (fa-workflow.md §1.3), not by the tap.
// The tap emits the observable predicate keys (`fa:infer:*`): the shape of each
// piece that the YAML predicates read.

/** The category a key answers to (§4.1–4.4). */
export type FaSpecCategory = "entity" | "infer";

/** One declared key shape: the category and the field name of the matcher. */
export interface FaKeySpec {
	readonly category: FaSpecCategory;
	readonly field: string;
}

/**
 * The key specs of the FA namespace.
 */
export const FA_KEY_SPEC: Readonly<Record<FaSpecCategory, readonly FaKeySpec[]>> = {
	entity: [{ category: "entity", field: "slug" }],
	infer: [
		{ category: "infer", field: "path" },
	],
};

/** The key prefixes in their document form (§5). */
export const KEY_PREFIX: Readonly<Record<FaSpecCategory, string>> = {
	entity: "fa:entity",
	infer: "fa:infer",
};