"use strict";

// The tool's identity and the words of its own artifacts. Every word the tool
// says that is not a verdict of the architecture file — the rule's published
// name, the state names the shared index writes, the record shape it stores —
// is stated here once and read by whoever needs it, the way the sibling rules
// keep theirs. The architecture file (`architecture.yaml`) keeps its own
// vocabulary (`entities/schema.ts`); this file is the tool's own words.

// The tool's own name. It IS the rule's name under the plugin namespace, and
// every index section and artifact carries the prefix.
const TOOL = "follow-architecture";

// The ESLint plugin namespace: the part of a published rule id before the
// slash. The rule is `md-code-arch/follow-architecture` — the key the published
// config registers this plugin under, and every README snippet uses. Naming the
// published key here is what makes the worker's scope lookup (`scopeOf`, which
// asks ESLint for THIS rule id) find the files the rule is on for; under any
// other key the lookup comes back with nothing.
const PLUGIN = "md-code-arch";

// The rule's published name: the plugin namespace and the rule name.
const RULE_ID = `${PLUGIN}/${TOOL}`;

// The pure §5.4 normalizer this product declares: the small-int id and version
// that key a form in `normalized_forms`. The normalizer is a function of
// (SourceFile, TypeChecker); these two numbers say which function answered it.
const NORMALIZER_ID = 1;
// Version 2: the stored record no longer carries `hash` or `deps` — neither had
// a reader, and the form says WHAT a file is, never a digest of its text or a
// dependency list (the workflow owns the dependency closure).
const NORMALIZER_VERSION = 2;

// The entity id and rule mask one FA record row carries: one file is ONE entity
// of the rule, and this product owns the whole §5.3 mask. The numbers belong to
// the product's vocabulary — not to the record's own code.
const FA_RULE_MASK = 8;
const FA_KIND = 1;

// The ONE warning prefix, so every line on stderr is attributable.
const WARN_PREFIX = `[${TOOL}] `;

// ═══ 1. The index ════════════════════════════════════════════════════════════
// What the build writes into `meta.state`, what `ensure` answers the rule, and
// the word for "there is no row at all". Store keeps the string; every reader
// and writer names it through this table.
const INDEX_STATES = ["building", "ready", "failed"] as const;
type IndexState = (typeof INDEX_STATES)[number];
type EnsureState = IndexState;
const STATE_COLD = "cold";
const STATE_BUILDING = "building";
const STATE_READY = "ready";
const STATE_FAILED = "failed";
const STATE = Object.freeze({
	Building: STATE_BUILDING,
	Ready: STATE_READY,
	Failed: STATE_FAILED,
	Cold: STATE_COLD,
} as const);
const isIndexState = (value: string): value is IndexState => INDEX_STATES.includes(value as IndexState);

// ═══ 2. The stored record ════════════════════════════════════════════════════
/** The shape of what the index stores. Bump it whenever a stored record gains or loses a field.
 *  2: a record now carries the entities its file has, so pre-2 rows must be extracted again. */
const RECORD_VERSION = 2;

// The file hash: every stored fingerprint carries it, the width is the one
// every hash of the tool's artifacts keeps.
const HASH_CHARS = 16;

// The suffixes the tool's OWN build output is hashed by: a statement about
// what `tsc` and the report bundler emit into `dist`, never about the linted
// project's files.
const DIST_EXTENSIONS: readonly string[] = Object.freeze([".js", ".json"]);

// One SQL round trip carries at most this many paths/keys (SQLite's cap is
// 999): the one chunk size every query in `index/store.ts` uses.
const QUERY_LIMITS = Object.freeze({ PARAM_BATCH: 400 });

// ═══ 3. fa's own words ═══════════════════════════════════════════════════════
// The sections the index stores and the shape version each carries (bumped
// when a section's shape changes meaning — every record then reads as stale).
// Bump when the stored shape changes meaning: fa-out records carry the notices
// their reading produced, fa-peers carry the files that DECLARE each name an
// import fact carries.
const SECTION_NAME = "fa";
const PEERS_NAME = "fa-peers";
const OUT_NAME = "fa-out";
const USAGE_NAME = "fa-usage";
const SECTION_VERSION = 7;
const OUT_VERSION = 1;
const PEERS_VERSION = 1;
const USAGE_VERSION = 1;

export {
	DIST_EXTENSIONS,
	HASH_CHARS,
	INDEX_STATES,
	OUT_NAME,
	OUT_VERSION,
	PEERS_NAME,
	PEERS_VERSION,
	PLUGIN,
	FA_RULE_MASK,
	FA_KIND,
	NORMALIZER_ID,
	NORMALIZER_VERSION,
	QUERY_LIMITS,
	RECORD_VERSION,
	RULE_ID,
	SECTION_NAME,
	SECTION_VERSION,
	STATE,
	STATE_BUILDING,
	STATE_COLD,
	STATE_FAILED,
	STATE_READY,
	TOOL,
	USAGE_NAME,
	USAGE_VERSION,
	WARN_PREFIX,
	isIndexState,
};

export type { EnsureState, IndexState };
