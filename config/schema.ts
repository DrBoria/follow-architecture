"use strict";

// packages/follow-architecture/config/schema.ts — the product's own identity, its
// option surface and the JSON Schema that ESLint validates (meta.schema, §1.4).
//
// FA is the follow-architecture product: it executes the predicates and rules of
// `architecture.yaml` against the project's entities. Its surface is the YAML
// policy itself — the limits a run is measured against, the actions it may
// trigger and the gates (`ignore` / `where`) the predicates answer through —
// per §3.3 the base row: "FA (base): architecture.yaml v1 … limits, actions".
// No node-kind list and no path/glob/extension list live here (§1.3): every
// name comes from the parser's vocabulary, every path from architecture.yaml.

import type { Rule } from "eslint";
import type { NormalizedPieceSourceKind } from "@md-code/eslint-plugin/rule/types";
import type { CompiledFaPlan } from "./yaml-compiler.js";

/** The namespace of the product under which records, postings and hashes live. */
export const FA_NAMESPACE = "fa";

/** The id of the product's rule inside the plugin. */
export const FA_RULE_ID = "follow-architecture";

/**
 * One predicate of the query language (§4.1): a comparison at a path, a
 * quantifier, or a boolean connective. Keyed by the operator name
 * (`and`/`or`/`not`, `any`/`none`/`where`/`at`, `equals`/`in`/`matches`/…,
 * plus `scopeAccess` and `$var` references), the value carries that operator's
 * operands — nested predicates, lists of them, or literals.
 *
 * Deliberately domain-blind (§1.3 "no lists in the code"): no entity,
 * property or action name appears here — the vocabulary is the project's and
 * arrives from architecture.yaml; each operator's concrete shape is refined
 * by the YAML compiler (§4), which consumes this type instead of routing
 * around it.
 */
export type FaPredicate = {
	readonly [operator: string]: FaPredicate | readonly (FaPredicate | string | number | boolean | null)[] | string | number | boolean | null;
};

/**
 * One scope access check of a matrix cell (§4.0 `scopeAccess`): the
 * contextual access the cross-file inspection answers. The fields follow the
 * shapes architecture.yaml itself uses — `{ scope: function, type:
 * styled-components.DefaultTheme }`, `{ scope: object, segments: [theme,
 * zIndex] }`. The values stay strings: the scope names, the entity names and
 * the path segments belong to the project and come from the YAML (§1.3 "no
 * lists in the code"), so nothing is enumerated here.
 */
export interface FaScopeAccess {
	readonly scope: string;
	readonly type?: string;
	readonly entity?: readonly string[] | string;
	readonly segments: readonly string[];
}

/** The limits of a run, hashed by L4 (§3.1, §3.3 "FA (base): limits"). */
export interface FaLimits {
	/**
	 * The maximum file size, in lines, a YAML rule asks for. It is the
	 * document's own named limit: §3.3 "Case 2. FA 4a: limits, exceptions,
	 * `actions`" — `maxFileLines: 200 → 250` is the edit that moves only L4
	 * ("only L4: re-evaluation over PostingCSR + EdgeCSR"). No other limit is
	 * named in the document, so none is declared here.
	 */
	readonly maxFileLines: number;
}

/**
 * One matrix cell of the YAML `actions` (§4.3; §4.0 "`actions[].where`"): the
 * gate the action is allowed through — a list of predicates of the query
 * language (§4.1, `FaPredicate`), one language with every other `where` — plus
 * the scope access checks the cross-file inspection reads (§4.3 "a single
 * linear pass over EdgeCSR, checking `scopeAccess`", `FaScopeAccess`). The
 * cell is typed, not opaque: the YAML compiler of §4 refines each operator's
 * shape against `FaPredicate` instead of bypassing it.
 */
export interface FaActionCell {
	readonly where: readonly FaPredicate[];
	readonly scopeAccess?: readonly FaScopeAccess[];
}

/**
 * The YAML `actions` matrix itself (§4.3 "Actions matrix: full form"),
 * mirrored as the YAML writes it: row = entity slug (`entities[].slug`),
 * column = relation name (`entities[].<slug>.actions`), cell = `FaActionCell`.
 * Per §1.3 this file lists no name table: rows, columns and cells all come
 * from the YAML itself.
 */
export type FaActions = Readonly<Record<string, Readonly<Record<string, FaActionCell>>>>;

/** The policy of a run: the limits and the actions of architecture.yaml (§3.1, §3.3). */
export interface FaPolicy {
	readonly limits: FaLimits;
	readonly actions: FaActions;
}

/**
 * The default policy. The document names exactly one limit — `maxFileLines`
 * (§3.3 Example 2: `maxFileLines: 200 → 250`) — so the default carries only
 * it. The actions default is the empty matrix: the real matrix comes from
 * architecture.yaml through the compiler (§4), read from the YAML rather than
 * hardcoded here.
 */
export const FA_DEFAULT_POLICY: FaPolicy = {
	limits: { maxFileLines: 200 },
	actions: {},
};

/**
 * The key families of the index specification (§3.1, §3.3 "FA (base):
 * architecture.yaml v1; predicate keys"): the two dynamic families the compiler
 * of §4 produces — entity keys (`fa:entity:*`, §2.4) and inferred predicate
 * keys (`fa:infer:*`, §4.0/§4.2). No node kind is listed: the `<path>=<value>`
 * part of a key comes from the parser's vocabulary through the compiler itself
 * (§1.3).
 */
export const FA_CONFIG_KEYS: readonly string[] = ["fa:entity", "fa:infer"];

/** The source kinds the FA tap reads (§2.6 "What the products read"): FA judges the whole original. */
export const FA_READS: readonly NormalizedPieceSourceKind[] = ["function", "entity", "styled", "value"];

/**
 * The config a product run carries (`NormalizerTap` / `SagaRulePlugin` generic
 * `TConfig`): the policy plus the run constants the layer hashes are computed
 * over (layers.ts, §3.1). FA reads its policy from `architecture.yaml` compiled
 * at the run (§4); the constants here are the versions, the framework, the
 * capabilities, the gates and the df epoch the hashes are taken over.
 */
export interface FaConfig extends FaPolicy {
	readonly normalizeVersion: number;
	readonly framework: string;
	readonly capabilities: readonly string[];
	readonly indexSpecVersion: number;
	readonly dfEpoch: number;
	readonly evaluatorVersion: number;
	readonly gates: readonly string[];
	readonly policyVersion: number;
	/** The architecture.yaml path the run read, relative to the root (report metadata). */
	readonly architecturePath?: string;
	/** The compiled architecture.yaml plan the run's stages read. */
	readonly plan: CompiledFaPlan;
}

/**
 * The default run constants (§3.3 "FA (base): architecture.yaml v1"). The
 * framework is the single project framework (§1.6); the evaluator version is
 * the §4 compiled-predicate evaluator; the gates default to empty — the YAML
 * `ignore` / `where` gates come from architecture.yaml at the run.
 */
export const FA_DEFAULT_CONFIG: Omit<FaConfig, keyof FaPolicy | "plan"> = {
	// 3: §5.0 — every match/mismatch observation carries the place of its side;
	// the L1 element list the tap projects feeds the pair filter, so the layer hash changed.
	normalizeVersion: 3,
	framework: "react",
	capabilities: [],
	indexSpecVersion: 1,
	dfEpoch: 1,
	evaluatorVersion: 1,
	gates: [],
	policyVersion: 1,
};

/** The rule's option surface (meta.schema): the run constants a run may override. */
export interface FaOptions {
	/** Path of architecture.yaml; relative paths resolve against `rootDir`. */
	readonly architecturePath?: string;
	readonly normalizeVersion?: number;
	readonly framework?: string;
	readonly capabilities?: readonly string[];
	readonly indexSpecVersion?: number;
	readonly dfEpoch?: number;
	readonly evaluatorVersion?: number;
	readonly gates?: readonly string[];
	readonly maxFileLines?: number;
	readonly actions?: FaActions;
	/** Explicit tsconfig(s) for this consumer: a path, a list of paths, or `null` (the nearest `tsconfig.json` upward is used). */
	readonly tsconfig?: string | readonly string[] | null;
	/** Output path of the atomic HTML report (default `<cacheDir>/report.html`); `false` disables the HTML report. */
	readonly reportHtmlPath?: string | false;
}

/** One match the Evaluator produces (§4, §2.3): the Evaluator returns a match of a predicate. */
export interface FaMatch {
	readonly rule: string;
	readonly state: string;
	readonly x?: number;
	readonly correlationKey?: string;
}

/** The rule meta: the JSON Schema of the option surface and the message definitions. */
export const FA_META: Rule.RuleMetaData = {
	type: "problem",
	docs: {
		description: "Execute the declarative rules of architecture.yaml and report each violation with its code.",
	},
	messages: {
		violation:
			"Architecture violation {{rule}}/{{branch}} ({{severity}}) — {{what}}: {{message}}",
	},
	schema: [
		{
			type: "object",
			properties: {
				architecturePath: { type: "string" },
				reportHtmlPath: {
					anyOf: [{ type: "string" }, { type: "boolean", enum: [false] }],
				},
				tsconfig: {
					anyOf: [{ type: "string" }, { type: "null" }, { type: "array", items: { type: "string" } }],
				},
				normalizeVersion: { type: "number" },
				framework: { type: "string" },
				capabilities: { type: "array", items: { type: "string" } },
				indexSpecVersion: { type: "number" },
				dfEpoch: { type: "number" },
				evaluatorVersion: { type: "number" },
				gates: { type: "array", items: { type: "string" } },
				maxFileLines: { type: "number" },
				actions: {
					type: "object",
					additionalProperties: {
						type: "object",
						additionalProperties: {
							type: "object",
							properties: {
								where: { type: "array", items: { type: "object" } },
								scopeAccess: {
									type: "array",
									items: {
										type: "object",
										properties: {
											scope: { type: "string" },
											type: { type: "string" },
											entity: {
												anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
											},
											segments: { type: "array", items: { type: "string" } },
										},
										required: ["scope", "segments"],
									},
								},
							},
							required: ["where"],
							additionalProperties: false,
						},
					},
				},
			},
			additionalProperties: false,
		},
	],
};
