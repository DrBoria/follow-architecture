"use strict";

// packages/follow-architecture/matcher/queries.ts — the single predicate
// evaluator of architecture.yaml (§4.0): `where`, `infer`, `when`, `kind` and
// `actions` predicates all pass through `matches()`. Paths read the record
// directly; `$var` operands read the same record's own path.

import { pathGlobMatches } from "@md-code/utils/normalize/glob-match";

import type { FaPredicate, FaScopeAccess } from "../config/schema.js";

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Read one segment of a record path. `length` reads the array/string length (or
 * an object's numeric `length` field); numeric segments index arrays with
 * negative indices from the end.
 */
export const readField = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    if (key === "length") return value.length;
    const index = Number(key);
    if (Number.isInteger(index)) {
      const resolved = index < 0 ? value.length + index : index;
      return value[resolved];
    }
    return undefined;
  }
  if (typeof value === "string" && key === "length") return value.length;
  if (isRecord(value)) {
    if (key in value) return value[key];
    return undefined;
  }
  return undefined;
};

/** Read a dotted path against a record. */
export const readRecordPath = (record: unknown, path: string): unknown => {
  const segments = path.split(".").filter((segment) => segment.length > 0);
  let current: unknown = record;
  for (const segment of segments) {
    current = readField(current, segment);
    if (current === undefined) return undefined;
  }
  return current;
};

const resolveOperand = (operand: unknown, root: unknown): unknown => {
  if (typeof operand === "string" && operand.startsWith("$")) {
    return readRecordPath(root, operand.slice(1));
  }
  return operand;
};

const sameValue = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (typeof left === "number" && typeof right === "number") return Object.is(left, right) || left === right;
  return false;
};

const lengthOf = (value: unknown): number | undefined => {
  if (Array.isArray(value) || typeof value === "string") return value.length;
  if (isRecord(value) && typeof value.length === "number") return value.length;
  return undefined;
};

const matchIn = (current: unknown, operand: unknown, root: unknown): boolean => {
  const resolved = resolveOperand(operand, root);
  if (Array.isArray(resolved)) {
    return resolved.some((item) => sameValue(current, resolveOperand(item, root)));
  }
  if (typeof resolved === "string") return sameValue(current, resolved);
  return false;
};

const matchString = (
  current: unknown,
  operand: unknown,
  root: unknown,
  test: (value: string, arg: string) => boolean,
): boolean => {
  if (typeof current !== "string") return false;
  const resolved = resolveOperand(operand, root);
  return typeof resolved === "string" ? test(current, resolved) : false;
};

const matchNumber = (
  current: unknown,
  operand: unknown,
  root: unknown,
  test: (value: number, arg: number) => boolean,
): boolean => {
  const resolved = resolveOperand(operand, root);
  return typeof current === "number" && typeof resolved === "number" ? test(current, resolved) : false;
};

const accessMatches = (access: UnknownRecord, descriptor: FaScopeAccess): boolean => {
  if (typeof descriptor.scope === "string" && access.scope !== descriptor.scope) return false;
  if (typeof descriptor.type === "string" && access.type !== descriptor.type) return false;
  if (descriptor.entity !== undefined) {
    const allowed = Array.isArray(descriptor.entity) ? descriptor.entity : [descriptor.entity];
    if (typeof access.entity !== "string" || !allowed.includes(access.entity)) return false;
  }
  const wanted = descriptor.segments ?? [];
  const have = Array.isArray(access.segments)
    ? access.segments.filter((segment): segment is string => typeof segment === "string")
    : [];
  if (wanted.length > have.length) return false;
  for (let index = 0; index < wanted.length; index += 1) {
    if (wanted[index] !== have[index]) return false;
  }
  return true;
};

/** Does an access descriptor satisfy one of the YAML scopeAccess descriptors? */
export const scopeAccessSatisfied = (
  access: unknown,
  descriptors: readonly FaScopeAccess[],
): boolean => {
  if (descriptors.length === 0) return true;
  const entries: UnknownRecord[] = [];
  if (Array.isArray(access)) {
    for (const item of access) if (isRecord(item)) entries.push(item);
  } else if (isRecord(access)) {
    entries.push(access);
  }
  return descriptors.some((descriptor) => entries.some((entry) => accessMatches(entry, descriptor)));
};

const evaluate = (current: unknown, predicate: unknown, root: unknown): boolean => {
  if (!isRecord(predicate)) {
    if (Array.isArray(predicate)) return predicate.every((item) => evaluate(current, item, root));
    return sameValue(current, resolveOperand(predicate, root));
  }
  for (const [key, operand] of Object.entries(predicate)) {
    if (!evaluateKey(current, key, operand, root)) return false;
  }
  return true;
};

const evaluateKey = (current: unknown, key: string, operand: unknown, root: unknown): boolean => {
  if (key === "and") {
    const items = Array.isArray(operand) ? operand : [operand];
    return items.every((item) => evaluate(current, item, root));
  }
  if (key === "or") {
    const items = Array.isArray(operand) ? operand : [operand];
    return items.some((item) => evaluate(current, item, root));
  }
  if (key === "not") return !evaluate(current, operand, root);
  if (key === "any") {
    if (!Array.isArray(current)) return false;
    return current.some((item) => evaluate(item, operand, root));
  }
  if (key === "none") {
    if (current === null || current === undefined) return true;
    if (!Array.isArray(current)) return false;
    return current.every((item) => !evaluate(item, operand, root));
  }
  if (key === "where") {
    if (!Array.isArray(current)) return false;
    const where = isRecord(operand) ? operand : {};
    const filter = where.filter;
    const filtered =
      filter === undefined ? current : current.filter((item) => evaluate(item, filter, root));
    if (where.by !== undefined) return evaluate(filtered, where.by, root);
    return filtered.length > 0;
  }
  if (key === "at") {
    if (!Array.isArray(current)) return false;
    const at = isRecord(operand) ? operand : {};
    const rawIndex = resolveOperand(at.index, root);
    const index = typeof rawIndex === "number" ? rawIndex : Number(rawIndex);
    if (!Number.isInteger(index)) return false;
    const resolvedIndex = index < 0 ? current.length + index : index;
    const item = current[resolvedIndex];
    if (item === undefined) return false;
    const rest: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(at)) {
      if (entryKey !== "index") rest[entryKey] = entryValue;
    }
    return Object.keys(rest).length === 0 ? true : evaluate(item, rest, root);
  }
  if (key === "length") {
    const length = lengthOf(current);
    if (length === undefined) return false;
    return evaluate(length, operand, root);
  }
  if (key === "equals") {
    const target = resolveOperand(operand, root);
    if (target === undefined) return false;
    return current === target || sameValue(current, target);
  }
  if (key === "in") return matchIn(current, operand, root);
  if (key === "notIn") return !matchIn(current, operand, root);
  if (key === "matches") {
    return matchString(current, operand, root, (value, pattern) => pathGlobMatches(pattern, value));
  }
  if (key === "startsWith") {
    return matchString(current, operand, root, (value, prefix) => value.startsWith(prefix));
  }
  if (key === "endsWith") {
    return matchString(current, operand, root, (value, suffix) => value.endsWith(suffix));
  }
  if (key === "contains") {
    if (Array.isArray(current)) {
      const target = resolveOperand(operand, root);
      return current.some((item) => sameValue(item, target));
    }
    return matchString(current, operand, root, (value, needle) => value.includes(needle));
  }
  if (key === "gt") return matchNumber(current, operand, root, (value, target) => value > target);
  if (key === "gte") return matchNumber(current, operand, root, (value, target) => value >= target);
  if (key === "lt") return matchNumber(current, operand, root, (value, target) => value < target);
  if (key === "lte") return matchNumber(current, operand, root, (value, target) => value <= target);
  if (key === "isSet") {
    const isSet = current !== null && current !== undefined;
    return Boolean(operand) ? isSet : !isSet;
  }
  if (key === "isNull") {
    const isNull = current === null || current === undefined;
    return Boolean(operand) ? isNull : !isNull;
  }
  if (key === "scopeAccess") {
    const descriptors = Array.isArray(operand)
      ? operand.filter(isRecord).map((entry) => entry as unknown as FaScopeAccess)
      : [];
    return scopeAccessSatisfied(current, descriptors);
  }
  const next = readField(current, key);
  if (isRecord(operand) || Array.isArray(operand)) return evaluate(next, operand, root);
  return sameValue(next, resolveOperand(operand, root));
};

/**
 * The single predicate evaluator (§4.0): the record is the subject and the
 * root of `$var` lookups. Every YAML operator is read here, including `kind`,
 * which is read as an ordinary record field.
 */
export const matches = (record: unknown, predicate: FaPredicate): boolean =>
  evaluate(record, predicate as unknown as UnknownRecord, record);

/** Evaluate a sub-predicate against an element while `$var` resolves against the record. */
export const matchesWithRoot = (value: unknown, predicate: unknown, root: unknown): boolean =>
  evaluate(value, predicate, root);
