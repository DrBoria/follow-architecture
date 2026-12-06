"use strict";

// ── THE RULE'S DEFAULTS ────────────────────────────────────────────────────
//
// ONE home for every option of `follow-architecture`, the same contract the
// sibling rules keep (utils-, component-, entities-uniqueness): a single
// `DEFAULTS` object, its JSON schema written beside it, and one `withDefaults`
// that puts the defaults under what the config says. An option cannot be
// documented in a comment and then rejected by the schema — the schema and the
// object are two views of the same list.
//
// The architecture file itself is NOT an option tree here: `config` names the
// file, and the schema keeps the option object CLOSED so a misspelled option is
// refused instead of silently ignored.

/** The architecture file, repo-relative. */
const DEFAULT_CONFIG_FILE = "architecture.yaml";

/** Directories that never contain source code (the tool's own list; a repo may
 *  add more through `ignoreDirs`). */
const DEFAULT_IGNORE_DIRS: readonly string[] = Object.freeze([]);

/** Repo-relative paths outside the contract — the repository's own scope. */
const DEFAULT_IGNORE_PATHS: readonly string[] = Object.freeze([]);

/** How much a folder has to look like a declared entity before a rule may offer
 *  it as a destination. */
const DEFAULT_SIMILARITY = 0.6;

/** Source extensions the tool scans by default; `exts` adds to this list. */
const DEFAULT_EXTS: readonly string[] = Object.freeze([
	".ts",
	".tsx",
	".js",
	".jsx",
	".mts",
	".cts",
	".vue",
	".svelte",
]);

/** The default depth of a barrel chain: a name that travels through more
 *  re-exports than this is not followed. */
const DEFAULT_BARREL_DEPTH = 8;

/** How many files a chunk project holds. */
const DEFAULT_CHUNK = 50;

/** How much heap a run may spend, in MB. */
const DEFAULT_MEMORY_BUDGET = 512;

/** The shape of the defaults: widened on purpose, so a caller may override any
 *  field with another string or number and the intersection still holds. */
type DefaultsShape = {
	config: string;
	include: readonly string[];
	exts: readonly string[];
	ignoreDirs: readonly string[];
	ignores: readonly string[];
	configs: Readonly<Record<string, string>>;
	similarity: number;
	barrelDepth: number;
	chunk: number;
	memoryBudget: number;
	exportPath: string | false;
	indexPath: string | false | null;
	warmIndex: boolean;
};

/** Every option of the rule, with the value it takes when the config is silent. */
const DEFAULTS: Readonly<DefaultsShape> = Object.freeze({
	// The architecture file, repo-relative.
	config: DEFAULT_CONFIG_FILE,
	// The scope the rule scans. Empty = everything ESLint hands it.
	include: Object.freeze([]) as readonly string[],
	// Extensions the walk keeps; `exts` REPLACES the list when given.
	exts: DEFAULT_EXTS,
	// Extra folders to skip, and repo-relative globs outside the contract.
	ignoreDirs: DEFAULT_IGNORE_DIRS,
	ignores: DEFAULT_IGNORE_PATHS,
	// The TOOL's own inputs (tailwind.config.js, an SCSS entry): key → path.
	configs: Object.freeze({}) as Readonly<Record<string, string>>,
	similarity: DEFAULT_SIMILARITY,
	barrelDepth: DEFAULT_BARREL_DEPTH,
	chunk: DEFAULT_CHUNK,
	memoryBudget: DEFAULT_MEMORY_BUDGET,
	// The page. OFF by default; a path in the config turns it on.
	exportPath: false as string | false,
	// Where the shared repo index lives, or `false` for none. `null` = default.
	indexPath: null as string | null,
	// May a cold workspace start its one background warm?
	warmIndex: true,
});

/** The tool's own options, as the rule reads them. */
type ToolOptions = Partial<{
	config: string;
	configs: Record<string, string>;
	include: readonly string[];
	exts: readonly string[];
	similarity: number;
	barrelDepth: number;
	chunk: number;
	memoryBudget: number;
	ignoreDirs: readonly string[];
	ignores: readonly string[];
	exportPath: string | false;
	indexPath: string | false | null;
	warmIndex: boolean;
}>;

/** What the rule accepts: the tool's options and nothing else — the architecture
 *  itself is the FILE `config` names, as it is for the sibling rules. */
type RuleOptions = ToolOptions;

// ── THE SCHEMA ─────────────────────────────────────────────────────────────
//
// The schema is the CONTRACT, written next to the defaults it describes: an
// option's unit (`integer`, `minimum`) and its sentence cannot be derived from
// a sample value, so they live here, in the same module, one line per option.
// `additionalProperties: false` is what keeps a typo in a config from becoming
// a silently ignored option.
const PROPERTIES = Object.freeze({
	config: { type: "string" },
	configs: { type: "object" },
	include: { type: "array" },
	exts: { type: "array" },
	similarity: { type: "number" },
	barrelDepth: {
		type: "integer",
		minimum: 1,
		description:
			"How many barrels a name may pass through while the rule looks for the file that declares it. Default 8; a deeper chain stops at the module, as before this walk existed.",
	},
	chunk: {
		type: "integer",
		minimum: 1,
		description:
			"How many files the index run reads at a time, and how much of the repository it holds at once. Default 50; a bigger chunk reads faster and holds more.",
	},
	memoryBudget: {
		type: "integer",
		minimum: 1,
		description:
			"How much heap an index run may spend, in MB. Default 512 (`--max-old-space-size` decides it when the process was given a smaller one). Near the budget the run settles what it has read and carries on with less.",
	},
	ignoreDirs: { type: "array" },
	ignores: { type: "array" },
	exportPath: {
		anyOf: [{ type: "string" }, { type: "boolean" }],
		description:
			"Where the HTML overview is written, relative to the repo root. Off by default; name a path to write it, `false` leaves it off.",
	},
	indexPath: {
		anyOf: [{ type: "string" }, { type: "boolean" }],
		description:
			"Where the shared repo index lives, relative to the repo root. Default `.turbo/md-code/file-index.jsonl`. `false` turns the index off.",
	},
	warmIndex: {
		type: "boolean",
		description:
			"Whether a cold index may start the one background warm of this workspace (`pnpm index:warm`). Default `true`; `false` never spawns a run.",
	},
});

/** The object form of the options. */
const SCHEMA = Object.freeze({ type: "object", properties: PROPERTIES, additionalProperties: false });

/** The options with the defaults under them, so a reader never sees `undefined`
 *  where a number or a path has a documented value. */
const withDefaults = (raw: RuleOptions | undefined): RuleOptions & DefaultsShape => ({
	...DEFAULTS,
	...(raw ?? {}),
});

export {
	DEFAULT_BARREL_DEPTH,
	DEFAULT_CHUNK,
	DEFAULT_CONFIG_FILE,
	DEFAULT_EXTS,
	DEFAULT_IGNORE_DIRS,
	DEFAULT_IGNORE_PATHS,
	DEFAULT_MEMORY_BUDGET,
	DEFAULT_SIMILARITY,
	DEFAULTS,
	SCHEMA,
	withDefaults,
};
export type { DefaultsShape, RuleOptions, ToolOptions };
