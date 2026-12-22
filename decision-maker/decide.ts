"use strict";

// packages/follow-architecture/decision-maker/decide.ts — the FA decision-maker
// (fa-workflow 5): group matches by rule, branch and place, apply `dedupeBy`,
// set the severity and produce the verdicts. No evidence, no threshold, no
// Union-Find and no pairs.

import type { SagaStreamContext } from "@md-code/eslint-plugin/rule/types";

import type { FaConfig } from "../config/schema.js";
import type { CompiledFaPlan, FaReportPlace, FaReportSpec } from "../config/yaml-compiler.js";
import type { FaFoundValue, FaMatch } from "../matcher/run.js";

/** One verdict of the FA run: what matched, where, how severe, what to say. */
export interface FaVerdict {
  readonly rule: string;
  readonly branch: string;
  readonly what: string;
  readonly found: Readonly<Record<string, FaFoundValue>>;
  readonly severity: string;
  readonly recordId: number;
  readonly fileKey: string;
  readonly messageId: string;
  readonly description: string;
  readonly fix: string | null;
  readonly code: string | null;
  /** The report's `fix.location` entries (destination of the repair, when stated). */
  readonly fixLocation: readonly FaReportPlace[];
}

const DEFAULT_SEVERITY = "error";

const dirnameOf = (fileKey: string): string => {
  const segments = fileKey.split("/");
  segments.pop();
  return segments.length === 0 ? "." : segments.join("/");
};

const mergeFound = (
  left: Readonly<Record<string, FaFoundValue>>,
  right: Readonly<Record<string, FaFoundValue>>,
): Record<string, FaFoundValue> => {
  const out: Record<string, FaFoundValue> = { ...left };
  for (const [key, value] of Object.entries(right)) {
    const existing = out[key];
    if (Array.isArray(existing) && Array.isArray(value)) {
      const merged = [...existing];
      for (const item of value) if (!merged.includes(item)) merged.push(item);
      out[key] = merged;
    } else if (existing === undefined) {
      out[key] = value;
    }
  }
  return out;
};

interface Group {
  readonly rule: string;
  readonly branch: string;
  readonly what: string;
  found: Record<string, FaFoundValue>;
  readonly recordId: number;
  readonly report: FaReportSpec | null;
}

/**
 * Group the matcher's matches and turn them into verdicts: one verdict per
 * rule/branch/place, with `dedupeBy` collapsing matches to the dedupe place.
 */
export const decideFa = (
  stream: SagaStreamContext<FaConfig>,
  matches: readonly FaMatch[],
  plan: CompiledFaPlan,
): readonly FaVerdict[] => {
  const rulesById = new Map(plan.rules.map((rule) => [rule.id, rule]));
  const groups = new Map<string, Group>();
  for (const match of matches) {
    const meta = stream.recordMeta(match.recordId);
    const ruleSpec = rulesById.get(match.rule);
    const place =
      ruleSpec !== undefined && ruleSpec.dedupeBy.length > 0 && meta !== null
        ? dirnameOf(meta.fileKey)
        : match.what;
    const key = `${match.rule}\u0000${match.branch}\u0000${place}\u0000${meta?.fileKey ?? ""}`;
    const existing = groups.get(key);
    if (existing !== undefined) {
      existing.found = mergeFound(existing.found, match.found);
      continue;
    }
    groups.set(key, {
      rule: match.rule,
      branch: match.branch,
      what: match.what,
      found: { ...match.found },
      recordId: match.recordId,
      report: match.report,
    });
  }

  const verdicts: FaVerdict[] = [];
  for (const group of groups.values()) {
    const meta = stream.recordMeta(group.recordId);
    const report = group.report;
    verdicts.push({
      rule: group.rule,
      branch: group.branch,
      what: group.what,
      found: group.found,
      severity: report?.severity ?? DEFAULT_SEVERITY,
      recordId: group.recordId,
      fileKey: meta?.fileKey ?? "",
      messageId: `${group.rule}:${group.branch}`,
      description: report?.description ?? "",
      fix: report?.fix ?? null,
      code: report?.code ?? null,
      fixLocation: report?.fixLocation ?? [],
    });
  }
  return verdicts;
};
