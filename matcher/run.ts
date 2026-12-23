"use strict";

// packages/follow-architecture/matcher/run.ts — the FA matcher stage (§1.4 step
// 5, fa-workflow 4): rule scopes through gate masks, infer branches through
// index pushdown + `matches()` on stream 1, and one linear pass over EdgeCSR
// for the `actions` matrix.

import { and, andNot, countBits, edgesFrom, forEachSetBit } from "@md-code/utils/csr";
import type { ForwardEdge } from "@md-code/utils/csr";
import { relationKindOf } from "@md-code/eslint-plugin/rule/relation-codes";
import type { SagaStreamContext } from "@md-code/eslint-plugin/rule/types";

import type { FaConfig, FaActionCell, FaPredicate } from "../config/schema.js";
import type {
  CompiledFaPlan,
  FaCompiledEntity,
  FaNodeTree,
  FaReportSpec,
} from "../config/yaml-compiler.js";
import {
  buildFaView,
  providersOfClassification,
  usedInByFileOf,
} from "../filter/classify.js";
import type { FaClassification, FaViewContext, FaViewNeeds } from "../filter/classify.js";
import { gateMask, ignoreMask, postingsRecordIds, universeMask } from "../filter/gates.js";
import { FILE_PIECE_SET_FIELD } from "../normalize/tap.js";
import type { FaRecordForm } from "../normalize/tap.js";
import { matches, matchesWithRoot, readField } from "./queries.js";

/** One value a match found: a scalar or a list of display strings. */
export type FaFoundValue = string | number | readonly string[];

/** One match of a rule (or of the actions matrix) at a place. */
export interface FaMatch {
  readonly rule: string;
  readonly branch: string;
  readonly what: string;
  readonly found: Readonly<Record<string, FaFoundValue>>;
  readonly recordId: number;
  readonly report: FaReportSpec | null;
  readonly dedupeBy: readonly FaPredicate[];
}

/** The gate state carried from the filter stage to the matcher stage. */
export interface FaGateState {
  readonly classification: FaClassification;
}

export const ACTIONS_MATRIX_RULE = "actions";

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const QUERY_KEYWORDS = new Set([
  "and",
  "or",
  "not",
  "any",
  "none",
  "where",
  "at",
  "length",
  "equals",
  "in",
  "notIn",
  "matches",
  "startsWith",
  "endsWith",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "isSet",
  "isNull",
  "scopeAccess",
]);

const predicateHasKey = (value: unknown, key: string): boolean => {
  if (Array.isArray(value)) return value.some((item) => predicateHasKey(item, key));
  if (!isRecord(value)) return false;
  if (key in value) return true;
  return Object.values(value).some((item) => predicateHasKey(item, key));
};

const basenameOf = (fileKey: string): string => {
  const segments = fileKey.split("/");
  return segments[segments.length - 1] ?? fileKey;
};

const wherePredicateOf = (where: readonly FaPredicate[]): FaPredicate | null => {
  const first = where[0];
  if (first === undefined) return null;
  if (where.length === 1) return first;
  return { or: where } as unknown as FaPredicate;
};

const displayOfElement = (element: unknown): string | null => {
  if (typeof element === "string") return element;
  if (typeof element === "number") return String(element);
  if (!isRecord(element)) return null;
  if (typeof element.text === "string") return element.text;
  if (typeof element.raw === "string") return element.raw;
  if (typeof element.value === "string") return element.value;
  if (typeof element.value === "number") return String(element.value);
  return null;
};

interface FoundCollector {
  readonly found: Record<string, FaFoundValue>;
  prop: string | null;
  provider: string | null;
  readonly props: string[];
}

const pushUnique = (target: string[], value: string): void => {
  if (!target.includes(value)) target.push(value);
};

const collectFromArray = (
  array: readonly unknown[],
  label: string,
  operand: UnknownRecord,
  root: unknown,
  collector: FoundCollector,
  parentValue: unknown,
): void => {
  let inner: unknown = undefined;
  let matched: readonly unknown[] = [];
  if ("any" in operand) {
    inner = operand.any;
    matched = array.filter((element) => matchesWithRoot(element, inner, root));
  } else if ("where" in operand && isRecord(operand.where)) {
    const where = operand.where;
    const filter = where.filter;
    const filtered = array.filter((element) => filter === undefined || matchesWithRoot(element, filter, root));
    let byMatched = true;
    if (where.by !== undefined) {
      byMatched = matchesWithRoot(filtered, where.by, root);
      if (byMatched && isRecord(where.by) && isRecord(where.by.any)) {
        const byInner = where.by.any;
        const narrowed = filtered.filter((element) => matchesWithRoot(element, byInner, root));
        if (narrowed.length > 0) matched = narrowed;
        else matched = filtered;
      } else if (byMatched) {
        matched = filtered;
      }
    } else {
      matched = filtered;
    }
    if (!byMatched) matched = [];
    inner = filter;
  } else {
    return;
  }

  const displayValues: string[] = [];
  for (const element of matched) {
    const display = displayOfElement(element);
    if (display !== null) pushUnique(displayValues, display);
    if (isRecord(element)) {
      if (typeof element.prop === "string" && typeof element.text !== "string" && typeof element.raw !== "string") {
        pushUnique(collector.props, element.prop);
        collector.prop = element.prop;
      }
      if (typeof element.object === "string") {
        collector.provider = element.object;
        if (isRecord(parentValue) && typeof parentValue.prop === "string") collector.prop = parentValue.prop;
      }
    }
    if (inner !== undefined && isRecord(element)) {
      collectFromPredicate(element, inner, root, collector);
    }
  }
  const showsValues = "any" in operand;
  if (showsValues && displayValues.length > 0 && !(label in collector.found)) collector.found[label] = displayValues;
};

const isLeafOperatorObject = (value: UnknownRecord): boolean =>
  Object.keys(value).some((key) => QUERY_KEYWORDS.has(key) && key !== "and" && key !== "or" && key !== "not");

const collectFromPredicate = (
  value: unknown,
  predicate: unknown,
  root: unknown,
  collector: FoundCollector,
): void => {
  if (!isRecord(predicate)) return;
  for (const [key, operand] of Object.entries(predicate)) {
    if (key === "report") continue;
    if (key === "and" || key === "or") {
      const subs = Array.isArray(operand) ? operand : [operand];
      for (const sub of subs) {
        if (isRecord(sub) && matchesWithRoot(value, sub, root)) {
          collectFromPredicate(value, sub, root, collector);
        }
      }
      continue;
    }
    if (QUERY_KEYWORDS.has(key)) continue;
    const next = readField(value, key);
    if (isRecord(operand)) {
      if (Array.isArray(next)) {
        collectFromArray(next, key, operand, root, collector, value);
      } else if (!isLeafOperatorObject(operand)) {
        collectFromPredicate(next, operand, root, collector);
      }
    }
  }
  if (isRecord(value) && typeof value.prop === "string" && typeof value.text !== "string" && typeof value.raw !== "string") {
    collector.prop = value.prop;
  }
};

const contextsOfMatch = (
  record: unknown,
  predicate: FaPredicate,
  fileKey: string,
): readonly { readonly what: string; readonly found: Record<string, FaFoundValue> }[] => {
  const recordName = isRecord(record) && typeof record.name === "string" && record.name.length > 0
    ? record.name
    : basenameOf(fileKey);
  const fileLevel = predicateHasKey(predicate, FILE_PIECE_SET_FIELD);
  const what = fileLevel ? basenameOf(fileKey) : recordName;
  const collector: FoundCollector = { found: {}, prop: null, provider: null, props: [] };
  collectFromPredicate(record, predicate as unknown as UnknownRecord, record, collector);
  const found: Record<string, FaFoundValue> = { ...collector.found };
  if (fileLevel && isRecord(record) && Array.isArray(record.entities)) {
    const entities = record.entities.filter((item): item is string => typeof item === "string");
    if (entities.length > 0) found.entities = entities;
  }
  if (collector.provider !== null) found.provider = collector.provider;
  const hasWhere = predicateHasKey(predicate, "where");
  if (collector.props.length > 1 && hasWhere) {
    return collector.props.map((prop) => ({ what, found: { ...found, prop } }));
  }
  if (collector.prop !== null) found.prop = collector.prop;
  return [{ what, found }];
};

const entitySlugsOf = (value: unknown): readonly string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (isRecord(value)) {
    if (typeof value.equals === "string") return [value.equals];
    if (Array.isArray(value.in)) return value.in.filter((item): item is string => typeof item === "string");
  }
  return [];
};

const actionTargetAllowed = (
  cell: FaActionCell,
  targetEntities: ReadonlySet<string>,
  targetFileKey: string | null,
  nodes: FaNodeTree,
): boolean => {
  if (cell.where.length === 0) return true;
  return cell.where.some((predicate) => {
    const record = predicate as unknown as UnknownRecord;
    for (const [key, operand] of Object.entries(record)) {
      if (key === "entity") {
        const slugs = entitySlugsOf(operand);
        if (!slugs.some((slug) => targetEntities.has(slug))) return false;
      } else if (key === "node") {
        const slugs = entitySlugsOf(operand);
        if (targetFileKey === null) return false;
        if (!slugs.some((slug) => nodes.isUnderNode(targetFileKey, slug))) return false;
      } else {
        return false;
      }
    }
    return true;
  });
};

const accessSegmentsOf = (target: string): readonly string[] => {
  let text = target;
  if (text.startsWith("global#")) text = text.slice("global#".length);
  else {
    const hash = text.indexOf("#");
    if (hash !== -1) text = text.slice(hash + 1);
  }
  return text.split(/[.#]/).filter((segment) => segment.length > 0);
};

const scopeAccessAllowed = (cell: FaActionCell, target: string): boolean => {
  const descriptors = cell.scopeAccess;
  if (descriptors === undefined || descriptors.length === 0) return true;
  const segments = accessSegmentsOf(target);
  return descriptors.some((descriptor) => {
    const wanted = descriptor.segments ?? [];
    if (wanted.length > segments.length) return false;
    for (let index = 0; index < wanted.length; index += 1) {
      if (wanted[index] !== segments[index]) return false;
    }
    return true;
  });
};

interface RecordIndex {
  readonly recordIds: readonly number[];
  readonly recordsByFile: ReadonlyMap<number, readonly number[]>;
  readonly fileKeyByFile: ReadonlyMap<number, string>;
}

const buildRecordIndex = (
  stream: SagaStreamContext<FaConfig>,
): RecordIndex => {
  const recordIds = postingsRecordIds(stream.postings);
  const recordsByFile = new Map<number, number[]>();
  const fileKeyByFile = new Map<number, string>();
  for (const recordId of recordIds) {
    const meta = stream.recordMeta(recordId);
    if (meta === null) continue;
    const list = recordsByFile.get(meta.fileId) ?? [];
    list.push(recordId);
    recordsByFile.set(meta.fileId, list);
    if (!fileKeyByFile.has(meta.fileId)) fileKeyByFile.set(meta.fileId, meta.fileKey);
  }
  return { recordIds, recordsByFile, fileKeyByFile };
};

const actionsMatches = (
  stream: SagaStreamContext<FaConfig>,
  gates: FaGateState,
  entities: readonly FaCompiledEntity[],
  plan: CompiledFaPlan,
  recordIndex: RecordIndex,
): FaMatch[] => {
  const matchesOut: FaMatch[] = [];
  const classification = gates.classification;
  const entityBySlug = new Map(entities.map((entity) => [entity.slug, entity]));
  // The target entities of one file, derived once per file and shared by every
  // source record: building the Set per edge was O(edges × records of target).
  const targetEntitiesByFile = new Map<number, ReadonlySet<string>>();
  const targetEntitiesOf = (fileId: number): ReadonlySet<string> => {
    const cached = targetEntitiesByFile.get(fileId);
    if (cached !== undefined) return cached;
    const slugs = new Set<string>();
    for (const targetId of recordIndex.recordsByFile.get(fileId) ?? []) {
      const slug = classification.recordEntity.get(targetId);
      if (slug !== undefined) slugs.add(slug);
    }
    targetEntitiesByFile.set(fileId, slugs);

    return slugs;
  };
  const view = stream.edges;
  for (let nodeId = 0; nodeId < view.nodeCount; nodeId += 1) {
    const edges: readonly ForwardEdge[] = edgesFrom(view, nodeId);
    if (edges.length === 0) continue;
    const sourceRecords = recordIndex.recordsByFile.get(nodeId) ?? [];
    if (sourceRecords.length === 0) continue;
    for (const edge of edges) {
      if (edge.dstNodeId === 0) continue;
      const relationName = relationKindOf(edge.edgeKind);
      const targetFileKey = recordIndex.fileKeyByFile.get(edge.dstNodeId) ?? null;
      const targetEntities = targetEntitiesOf(edge.dstNodeId);
      for (const recordId of sourceRecords) {
        const actorSlug = classification.recordEntity.get(recordId);
        if (actorSlug === undefined) continue;
        const actorEntity = entityBySlug.get(actorSlug);
        const row = actorEntity?.actions ?? plan.actionsMatrix[actorSlug];
        const meta = stream.recordMeta(recordId);
        if (row === undefined || meta === null) continue;
        const cell = row[relationName];
        let allowed = false;
        if (cell !== undefined) {
          allowed =
            actionTargetAllowed(cell, targetEntities, targetFileKey, plan.nodes) &&
            scopeAccessAllowed(cell, edge.target);
        }
        if (allowed) continue;
        matchesOut.push({
          rule: ACTIONS_MATRIX_RULE,
          branch: ACTIONS_MATRIX_RULE,
          what: meta.name.length > 0 ? meta.name : basenameOf(meta.fileKey),
          found: { relation: relationName, target: edge.target },
          recordId,
          report: null,
          dedupeBy: [],
        });
      }
    }
  }
  return matchesOut;
};

/**
 * Execute the rules and the actions matrix over the stream. Rule scopes are the
 * intersection of where / not-ignore / when gates; each infer branch narrows
 * further by its index keys and verifies only the records the mask named.
 */
export const runFaMatcherStage = (
  stream: SagaStreamContext<FaConfig>,
  gates: FaGateState,
  entities: readonly FaCompiledEntity[],
  plan: CompiledFaPlan,
): readonly FaMatch[] => {
  const initialUniverse = universeMask(stream.postings);
  const recordIndex = buildRecordIndex(stream);
  // The consuming pass builds the small derived maps once: `usedIn` in one
  // linear pass over EdgeCSR and the provider trees from the provider records.
  const viewContext: FaViewContext = {
    stream,
    plan,
    classification: gates.classification,
    usedInByFile: usedInByFileOf(stream, gates.classification.fileKeyByFileId),
    providers: providersOfClassification(stream, plan, gates.classification),
  };

  const allMatches: FaMatch[] = [];
  for (const rule of plan.rules) {
    let scope: Uint32Array = initialUniverse;
    const wherePredicate = wherePredicateOf(rule.where);
    let checkWhereOnRecord = false;
    if (wherePredicate !== null) {
      const whereGate = gateMask(stream, wherePredicate, { nodes: plan.nodes });
      scope = and(scope, whereGate.mask);
      checkWhereOnRecord = !whereGate.exact && !predicateHasKey(wherePredicate, "node");
    }
    if (rule.when !== null) {
      const whenGate = gateMask(stream, rule.when, { nodes: plan.nodes });
      if (countBits(whenGate.mask) === 0) continue;
    }
    if (rule.ignore.length > 0) {
      const ignoreGate = ignoreMask(stream, rule.ignore, { nodes: plan.nodes, aliases: flattenAliases(plan.aliases) });
      scope = andNot(scope, ignoreGate.mask);
    }
    if (countBits(scope) === 0) continue;

    for (const branch of rule.infer) {
      const branchGate = gateMask(stream, branch.predicate, { nodes: plan.nodes });
      const scopedMask = and(scope, branchGate.mask);
      const needs: FaViewNeeds = {
        resolution:
          predicateHasKey(branch.predicate, "resolution") ||
          (wherePredicate !== null && predicateHasKey(wherePredicate, "resolution")),
        filePieces:
          predicateHasKey(branch.predicate, FILE_PIECE_SET_FIELD) ||
          (wherePredicate !== null && predicateHasKey(wherePredicate, FILE_PIECE_SET_FIELD)),
      };
      forEachSetBit(scopedMask, (recordId) => {
        const meta = stream.recordMeta(recordId);
        if (meta === null) return;
        const form = stream.readBlob<FaRecordForm>(recordId);
        if (form === null || form === undefined) return;
        const view = buildFaView(viewContext, recordId, meta, form, needs);
        if (checkWhereOnRecord && wherePredicate !== null && !matches(view, wherePredicate)) return;
        if (!matches(view, branch.predicate)) return;
        const fileKey = meta.fileKey;
        for (const context of contextsOfMatch(view, branch.predicate, fileKey)) {
          allMatches.push({
            rule: rule.id,
            branch: branch.label,
            what: context.what,
            found: context.found,
            recordId,
            report: branch.report ?? rule.report,
            dedupeBy: rule.dedupeBy,
          });
        }
      });
    }
  }

  allMatches.push(...actionsMatches(stream, gates, entities, plan, recordIndex));
  return allMatches;
};

const flattenAliases = (
  aliasMaps: readonly Record<string, string | readonly string[]>[],
): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const map of aliasMaps) {
    for (const [key, rawValue] of Object.entries(map)) {
      if (typeof rawValue === "string") out[key] = rawValue;
      else if (rawValue.length > 0 && rawValue[0] !== undefined) out[key] = rawValue[0];
    }
  }
  return out;
};
