"use strict";

// packages/follow-architecture/filter/gates.ts — BitSet masks and gate
// evaluation for the FA pipeline (§4.1). Every mask is a dense BitSet indexed
// by record id; the index pushdown takes keys through `lowerBound` +
// `postingsOf` in the shared `@md-code/utils/csr` layer.

import { and, andNot, countBits, createBitSet, lowerBound, or, postingRecordIds, postingsOf, setBit } from "@md-code/utils/csr";
import type { PostingCsrView } from "@md-code/utils/csr";
import { blake2b64 } from "@md-code/utils/hash/layer-hash";
import { pathGlobMatches } from "@md-code/utils/normalize/glob-match";
import type { SagaStreamContext } from "@md-code/eslint-plugin/rule/types";

import type { FaConfig, FaPredicate } from "../config/schema.js";
import { compileGatePredicate } from "../config/yaml-compiler.js";
import type { FaGatePlan, FaNodeTree, FaResidualLeaf } from "../config/yaml-compiler.js";
import { KEY_PREFIX } from "../index/spec.js";

/** The complete set of record ids the posting view names, ascending. */
export const postingsRecordIds = (view: PostingCsrView): number[] => postingRecordIds(view);

const maxRecordIdOf = (view: PostingCsrView): number => {
  let max = -1;
  for (let row = 0; row < view.postingCount; row += 1) {
    const id = view.recordIds[row];
    if (id !== undefined && id > max) max = id;
  }
  return max;
};

const emptyBuffer = (view: PostingCsrView): Uint32Array => createBitSet(maxRecordIdOf(view) + 1);

const universeCache = new WeakMap<PostingCsrView, Uint32Array>();

/** A BitSet with every record id of the view set. */
export const universeMask = (view: PostingCsrView): Uint32Array => {
  const cached = universeCache.get(view);
  if (cached !== undefined) return cached;
  const mask = emptyBuffer(view);
  for (const recordId of postingsRecordIds(view)) setBit(mask, recordId);
  universeCache.set(view, mask);
  return mask;
};

/** The BitSet of the records whose posting slice carries `keyString` — EXACT lookup. */
export const maskOfKey = (postings: PostingCsrView, keyString: string): Uint32Array => {
  const mask = emptyBuffer(postings);
  const keyHash = blake2b64(keyString);
  const featureIndex = lowerBound(postings.keyHashes, keyHash);
  if (featureIndex >= postings.featureCount) return mask;
  if (postings.keyHashes[featureIndex] !== keyHash) return mask;
  const slice = postingsOf(postings, featureIndex);
  for (let index = 0; index < slice.recordIds.length; index += 1) {
    const recordId = slice.recordIds[index];
    if (recordId !== undefined) setBit(mask, recordId);
  }
  return mask;
};

/** The UNION of the masks of several keys. */
export const maskOfKeys = (postings: PostingCsrView, keyStrings: readonly string[]): Uint32Array => {
  let mask = emptyBuffer(postings);
  for (const keyString of keyStrings) mask = or(mask, maskOfKey(postings, keyString));
  return mask;
};

/** The mask of records whose list at `path` is non-empty: key `<path>.length>0`. */
export const nonEmptyMask = (postings: PostingCsrView, path: string): Uint32Array =>
  maskOfKey(postings, `${KEY_PREFIX.infer}:${path}.length>0`);

/** The mask of records whose `path` is null (`true`) or non-null (`false`). */
export const nullMask = (postings: PostingCsrView, path: string, isNull: boolean): Uint32Array =>
  maskOfKey(postings, `${KEY_PREFIX.infer}:${path}=${isNull ? "null" : "nonnull"}`);

/** The mask of records whose `path` is set (`true`) or unset (`false`). */
export const setMask = (postings: PostingCsrView, path: string, isSet: boolean): Uint32Array =>
  maskOfKey(postings, `${KEY_PREFIX.infer}:${path}=${isSet ? "set" : "unset"}`);

/** The result of compiling one gate predicate against the posting index. */
export interface GateMaskResult {
  readonly mask: Uint32Array;
  readonly residual: readonly FaResidualLeaf[];
  readonly keyStrings: readonly string[];
  readonly exact: boolean;
}

/** Extra context a gate may use: the compiled node tree and alias map. */
export interface GateMaskContext {
  readonly nodes?: FaNodeTree;
  readonly aliases?: Readonly<Record<string, string>>;
}

interface GateExecResult {
  readonly mask: Uint32Array | null;
  readonly residual: readonly FaResidualLeaf[];
  readonly keyStrings: readonly string[];
  readonly exact: boolean;
}

const executePlan = (
  plan: FaGatePlan,
  stream: SagaStreamContext<FaConfig>,
  context: GateMaskContext,
): GateExecResult => {
  switch (plan.kind) {
    case "all":
      return { mask: null, residual: [], keyStrings: [], exact: true };
    case "key":
      return {
        mask: maskOfKey(stream.postings, plan.keyString),
        residual: [],
        keyStrings: [plan.keyString],
        exact: true,
      };
    case "residual":
      return { mask: null, residual: [plan.residual], keyStrings: [], exact: false };
    case "node": {
      if (context.nodes === undefined) {
        return { mask: null, residual: [plan.residual], keyStrings: [], exact: false };
      }
      const mask = emptyBuffer(stream.postings);
      for (const recordId of postingsRecordIds(stream.postings)) {
        const meta = stream.recordMeta(recordId);
        if (meta !== null && context.nodes.isUnderNode(meta.fileKey, plan.slug)) {
          setBit(mask, recordId);
        }
      }
      return { mask, residual: [], keyStrings: [], exact: true };
    }
    case "and": {
      const children = plan.children.map((child) => executePlan(child, stream, context));
      let mask: Uint32Array | null = null;
      for (const child of children) {
        if (child.mask === null) continue;
        mask = mask === null ? child.mask : and(mask, child.mask);
      }
      return {
        mask,
        residual: children.flatMap((child) => child.residual),
        keyStrings: children.flatMap((child) => child.keyStrings),
        exact: children.every((child) => child.exact),
      };
    }
    case "or": {
      const children = plan.children.map((child) => executePlan(child, stream, context));
      if (children.some((child) => child.mask === null)) {
        return {
          mask: null,
          residual: children.flatMap((child) => child.residual),
          keyStrings: children.flatMap((child) => child.keyStrings),
          exact: children.every((child) => child.exact),
        };
      }
      let mask: Uint32Array | null = null;
      for (const child of children) {
        if (child.mask === null) continue;
        mask = mask === null ? child.mask : or(mask, child.mask);
      }
      return {
        mask,
        residual: children.flatMap((child) => child.residual),
        keyStrings: children.flatMap((child) => child.keyStrings),
        exact: children.every((child) => child.exact),
      };
    }
    case "not": {
      const child = executePlan(plan.child, stream, context);
      if (!child.exact) {
        return {
          mask: null,
          residual: child.residual,
          keyStrings: child.keyStrings,
          exact: false,
        };
      }
      const universe = universeMask(stream.postings);
      const base = child.mask ?? universe;
      return {
        mask: andNot(universe, base),
        residual: child.residual,
        keyStrings: child.keyStrings,
        exact: true,
      };
    }
  }
};

/**
 * Compile one predicate to a mask: index keys become BitSet algebra and
 * non-indexable parts stay residual. `where` / `when` masks are ANDed, `ignore`
 * masks are ANDNOTed by the caller.
 */
export const gateMask = (
  stream: SagaStreamContext<FaConfig>,
  predicate: FaPredicate,
  context: GateMaskContext = {},
): GateMaskResult => {
  const plan = compileGatePredicate(predicate);
  const result = executePlan(plan, stream, context);
  return {
    mask: result.mask ?? universeMask(stream.postings),
    residual: result.residual,
    keyStrings: result.keyStrings,
    exact: result.exact,
  };
};

const resolveIgnorePattern = (
  pattern: string,
  aliases: Readonly<Record<string, string>> | undefined,
): string => {
  if (aliases === undefined || !pattern.startsWith("@")) return pattern;
  for (const [key, target] of Object.entries(aliases)) {
    if (key.endsWith("/*")) continue;
    if (pattern === key) return target;
    if (!pattern.startsWith(`${key}/`)) continue;
    let base = target;
    const segments = target.split("/");
    const last = segments[segments.length - 1] ?? "";
    if (last.includes(".")) base = segments.slice(0, -1).join("/");
    return `${base}${pattern.slice(key.length)}`;
  }
  return pattern;
};

/** The mask of records whose file key matches any `ignore` glob. */
export const ignoreMask = (
  stream: SagaStreamContext<FaConfig>,
  patterns: readonly string[],
  context: GateMaskContext = {},
): GateMaskResult => {
  const mask = emptyBuffer(stream.postings);
  const resolvedPatterns = patterns.map((pattern) => resolveIgnorePattern(pattern, context.aliases));
  for (const recordId of postingsRecordIds(stream.postings)) {
    const meta = stream.recordMeta(recordId);
    if (meta === null) continue;
    if (resolvedPatterns.some((pattern) => pathGlobMatches(pattern, meta.fileKey))) {
      setBit(mask, recordId);
    }
  }
  return { mask, residual: [], keyStrings: [], exact: true };
};

/** Count helper re-exported for probes and stage checks. */
export const maskSize = (mask: Uint32Array): number => countBits(mask);
