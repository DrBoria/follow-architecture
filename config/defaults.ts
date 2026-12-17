"use strict";

// ── follow-architecture's OPTIONS ──────────────────────────────────────────
//
// ONE home for every option of `follow-architecture`: the base keys every
// md-code rule extends (from `@md-code/eslint-plugin/config`) and this rule's
// own keys, the shape flags the shared schema builder needs, one sentence per
// own key, and `DEFAULTS` — the data the shared Value Object merges a caller's
// options over. Nothing here validates, merges or freezes an option.
//
// The architecture file itself is NOT an option tree here: `config` names the
// file, and the schema keeps the option object CLOSED so a misspelled option is
// refused instead of silently ignored.
//
// WHICH files are walked is NOT an option here: the rule answers exactly the
// files ESLint lints for it (`@md-code/eslint-plugin/scope`); the tool's own
// disk scans take their scope from the walk's own code, not from an option.

import type { ImportAlias } from "@md-code/utils/fs/aliases";

import { baseConfig, type MemoryBudget, type OptionExtras, type WorkerCounts } from "@md-code/eslint-plugin/config";

/** The architecture file, repo-relative. */
const DEFAULT_CONFIG_FILE = "architecture.yaml";

/** How much a folder has to look like a declared entity before a rule may offer
 *  it as a destination. */
const DEFAULT_SIMILARITY = 0.6;

/** The default depth of a barrel chain: a name that travels through more
 *  re-exports than this is not followed. */
const DEFAULT_BARREL_DEPTH = 8;

/** The default memory budget: the heap a run may spend in MB. The base key owns
 *  the value; this names it for the reader of this package. */
const DEFAULT_MEMORY = baseConfig.memory;

/** The shape of the defaults: widened on purpose, so a caller may override any
 *  field with another string, number or list and the intersection still holds. */
type DefaultsShape = {
	config: string;
	configs: Readonly<Record<string, string>>;
	similarity: number;
	barrelDepth: number;
	overviewPath: string | false | null;
	progress: boolean;
	memory: MemoryBudget;
	index: { readonly hashChars: number };
	tsconfig: string | null | readonly string[];
	aliases: readonly ImportAlias[];
	concurrency: WorkerCounts;
	files: readonly string[];
};

/** Every option of the rule, with the value it takes when the config is silent. */
const DEFAULTS: Readonly<DefaultsShape> = {
	// The base keys every md-code rule has.
	...baseConfig,
	// The architecture file, repo-relative.
	config: DEFAULT_CONFIG_FILE,
	// The TOOL's own inputs (tailwind.config.js, an SCSS entry): key → path.
	configs: {},
	similarity: DEFAULT_SIMILARITY,
	barrelDepth: DEFAULT_BARREL_DEPTH,
	// Report build progress in stderr.
	progress: true,
};

/** The tool's own options, as the rule reads them. */
type ToolOptions = Partial<{
	config: string;
	configs: Record<string, string>;
	similarity: number;
	barrelDepth: number;
	overviewPath: string | false | null;
	progress: boolean;
	tsconfig: string | null | readonly string[];
	aliases: readonly ImportAlias[];
	concurrency: Partial<WorkerCounts>;
	memory: Partial<MemoryBudget>;
}>;

/** What the rule accepts: the tool's options and nothing else — the architecture
 *  itself is the FILE `config` names, as it is for the sibling rules. */
type FollowArchitectureOptions = ToolOptions;

// ── WHAT THE SHARED SCHEMA BUILDER NEEDS FROM FA ──────────────────────────
// `configs` is an open map of strings; `barrelDepth` is a positive integer. The
// base shapes already cover `tsconfig`, `aliases`, `overviewPath`, `memory` and
// `concurrency`. Every own key has a sentence, which is what an unknown key's
// error dictionary prints.
const OPTIONS: OptionExtras = {
	shapes: {
		configs: { type: "object", additionalProperties: { type: "string" } },
		barrelDepth: {
			type: "integer",
			minimum: 1,
		},
	},
	descriptions: {
		config: "The architecture file, repo-relative.",
		configs: "The tool's own inputs (a tailwind config, an SCSS entry), key → path.",
		similarity: "How much a folder has to look like a declared entity before a rule may offer it as a destination.",
		barrelDepth: "How many barrels a name may pass through while the rule looks for the file that declares it.",
		overviewPath: "Where the HTML overview page goes, or `false` for no page.",
		progress: "Whether a cold run writes its progress line.",
	},
};

export {
	DEFAULT_BARREL_DEPTH,
	DEFAULT_CONFIG_FILE,
	DEFAULT_MEMORY,
	DEFAULT_SIMILARITY,
	DEFAULTS,
	OPTIONS,
};
export type { DefaultsShape, FollowArchitectureOptions, ToolOptions };
