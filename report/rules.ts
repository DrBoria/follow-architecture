"use strict";

// Rule summaries: the declared rules with their labelled scopes, readable
// infer conditions and the number of verdicts each rule produced in this run.

import type { CompiledFaPlan, FaInferBranch } from "../config/yaml-compiler.js";
import type { FaVerdict } from "../decision-maker/decide.js";
import type { RuleCondition, RuleSummary } from "./user-report/shared/types.js";
import { predicateConditionsOf, predicateLabelOf } from "./predicates.js";

const summarizeBranch = (branch: FaInferBranch): RuleCondition => ({
	conditions: predicateConditionsOf(branch.predicate),
	message: branch.report?.description ?? null,
	fix: branch.report?.fix ?? null,
});

/** Build the rule summaries from the compiled plan and the run's verdicts. */
export const buildRules = (plan: CompiledFaPlan, verdicts: readonly FaVerdict[]): RuleSummary[] => {
	const counts = new Map<string, number>();
	for (const verdict of verdicts) counts.set(verdict.rule, (counts.get(verdict.rule) ?? 0) + 1);
	return plan.rules.map((rule) => ({
		id: rule.id,
		where: rule.where.map(predicateLabelOf),
		ignore: [...rule.ignore],
		when: predicateConditionsOf(rule.when),
		dedupeBy: rule.dedupeBy.map(predicateLabelOf),
		report: rule.report?.description ?? null,
		infer: rule.infer.map(summarizeBranch),
		findingCount: counts.get(rule.id) ?? 0,
	}));
};
