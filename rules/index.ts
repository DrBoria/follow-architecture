"use strict";

// THE RULE DECLARATION — how this product plugs into the shared controller.
//
// The controller (`@md-code/eslint-plugin/rule`) owns the run: ESLint's file
// list, the scope, the index, the normalizer call, and the save. This file
// owns WHAT the run is — the product's identity, its option surface, the
// hooks (`files` / `normalizer`) no batch has cut into the plugin yet — and
// hands them to `createSharedRule`. The evaluation engine lives in
// `rules/runtime.ts`, the workflow in `rules/workflow.ts`.
//
// The workflow is the one order THE LAW states: normalize → filter (ALL
// rejection happens here) → match → decision-maker → report.

import { createSharedRule, type Uncut } from "@md-code/eslint-plugin/rule";
import type { ProductRulePlugin } from "@md-code/eslint-plugin/rule/types";
import { configSchema } from "@md-code/eslint-plugin/config";
import type { RuleReport } from "@md-code/eslint-plugin/report/cli";

import { DEFAULTS, OPTIONS } from "@md-code/follow-architecture/config/defaults";
import { NORMALIZER_ID, NORMALIZER_VERSION, PLUGIN, RULE_ID, TOOL } from "@md-code/follow-architecture/constants";
import { normalize } from "@md-code/follow-architecture/normalize/record";
import { workflow } from "./workflow";

/** What the product declares to the shared rule: the schema ESLint validates and the pure §5.4 normalizer. */
const descriptor: ProductRulePlugin = {
	config: { schema: configSchema(DEFAULTS, OPTIONS) },
	normalizers: [{ id: NORMALIZER_ID, version: NORMALIZER_VERSION, normalize }],
};

/** What ESLint reads from the rule: its id, its sentence, its message texts. */
const META = {
	id: RULE_ID,
	description: "Follow-architecture: code that does not follow the architecture declared in architecture.yaml.",
	messages: { violation: "{{reason}}" },
};

/** The hooks of the product no batch has cut into the plugin yet. */
const uncut: Uncut<typeof DEFAULTS, RuleReport> = {
	defaults: DEFAULTS,

	workflow,
};

/** The one rule of this product. */
const rule = createSharedRule(descriptor, META, uncut);

/** The rule map: the shape an ESLint plugin exports. */
const rules = { [TOOL]: rule };

/** The ESLint plugin object: what a config spreads into `plugins`. */
const plugin = { rules };

export { PLUGIN, plugin, rule, rules };
