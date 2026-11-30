"use strict";

// The ESLint plugin: the rule, its options schema, and the project loader the
// CLI shares. The halves live in their own modules — the rule's wiring
// (`config-rule`), the per-repo state (`config-state`), the report accumulation
// (`config-report`), the option contract (`config-options`), the project loader
// (`config-project`) — re-exported here so every consumer keeps importing
// `config`.

import { createRequire } from "node:module";
import { rule } from "./config-rule";
import { RULE_SCHEMA, type RuleOptions } from "./config-options";

// This package's own manifest, from either layout: the compiled tree lives in
// `dist/`, so the manifest is one level up; in the source tree it sits next to
// this file. The require is taken at run time (the same way the sibling
// packages read it), so the resolution follows the compiled layout.
const requireModule = createRequire(__filename);
const readOwnManifest = (): { name?: string; version?: string } => {
	try {
		const manifest: { name?: string; version?: string } = requireModule("../package.json");

		return manifest;
	} catch {
		const manifest: { name?: string; version?: string } = requireModule("./package.json");

		return manifest;
	}
};
const pkg = readOwnManifest();

// ── THE PLUGIN'S OWN CONFIGS ────────────────────────────────────────────────
//
// The shape every ESLint plugin has: `configs.recommended` is the block a plain
// flat config spreads when it has nothing to say, and `configs.with({...})` is the
// same block with the options a repository DOES have to say — where its
// architecture file is, which paths it does not put under the contract, where its
// index lives, and which page (if any) the run writes. The scope is a PARAMETER,
// never a default: a published tool that ships one repository's `apps/**` hides an
// `apps/` folder in every consumer that happens to use that name.
const DEFAULT_CONFIG_FILE = "architecture.yaml";

type FlatConfigBlock = {
	ignores?: readonly string[];
	plugins?: Record<string, { meta?: { name?: string; version?: string }; rules: Record<string, object>; configs: object }>;
	rules?: Record<string, readonly [string, RuleOptions]>;
};

type WithOptions = {
	// How many files a run reads at a time above the whole-repo limit; the rule
	// option of the same name, default 50.
	chunk?: number;
	// The heap a run may spend, in MB; the rule option of the same name, default 512.
	memoryBudget?: number;
	/** Repo-relative globs this repository does not put under the contract. */
	ignores?: readonly string[];
	/** The shared repo index the rule reads, or `false` to run without one. */
	indexPath?: string | false;
	/** The HTML overview to write, or `false` (the default) for none. Canonical
	 * spelling; `overview` below is the same option under its old name. */
	exportPath?: string | false;
	/** The rule option's old name for `exportPath`: both are valid, `exportPath` wins. */
	overview?: string | false;
	/** The architecture file, repo-relative. Default `architecture.yaml`. */
	config?: string;
};

const ruleBlock = (options: RuleOptions): FlatConfigBlock => ({
	plugins: { "md-code": plugin },
	rules: { "md-code/follow-architecture": ["error", options] },
});

// `ignores` reaches ESLint twice on purpose: the rule's `ignores` option (what the
// rule skips while it scans) and a flat `{ ignores }` block in front of the rule
// block (what ESLint skips before a file is even parsed). One list, one returned
// config array.
const withOptions = (options: WithOptions = {}): FlatConfigBlock[] => {
	const { ignores = [], indexPath, exportPath, overview = false, config = DEFAULT_CONFIG_FILE, chunk, memoryBudget } = options;
	// `exportPath` is the rule option's name; `overview` is the spelling this seam
	// shipped with, kept so both are valid. When both are given the canonical one wins.
	const page = exportPath !== undefined ? exportPath : overview;
	const ruleOptions: RuleOptions = { config, ignores: [...ignores] };

	if (indexPath !== undefined) ruleOptions.indexPath = indexPath;
	// Left out when unset: the rule's default is the number, and a config that never
	// mentions the chunk should not look like one that chose 50.
	if (chunk !== undefined) ruleOptions.chunk = chunk;
	// Same reason: unset means the default, not a chosen 512.
	if (memoryBudget !== undefined) ruleOptions.memoryBudget = memoryBudget;
	ruleOptions.exportPath = page;

	return [ ...(ignores.length ? [{ ignores: [...ignores] }] : []), ruleBlock(ruleOptions) ];
};

const plugin = {
	meta: { name: pkg.name, version: pkg.version },
	rules: { "follow-architecture": rule },
	configs: {
		// Nothing to say: the architecture file at its default name, no scope of its
		// own, no report written.
		get recommended(): FlatConfigBlock {
			return ruleBlock({ config: DEFAULT_CONFIG_FILE });
		},
		with: withOptions,
	},
};

// What the rule ACCEPTS is part of its contract, not an implementation detail.
const ruleOptions = (): typeof RULE_SCHEMA => RULE_SCHEMA;

export { plugin, ruleOptions };
export { openProject } from "./config-project";
