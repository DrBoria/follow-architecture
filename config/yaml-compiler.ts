// packages/follow-architecture/config/yaml-compiler.ts — the single query compiler
// of architecture.yaml (§4). It walks the four query places (entities[].infer,
// rules[].where, rules[].infer, actions[].where), derives the capabilities the
// normalizer tap needs, the gates, the limits, the aliases and the actions
// policy, and produces the compiled key list hashed into L2. The full rule
// evaluator, matches(), the nodes trie and the actions bit matrix are the next
// slices (§4, §4.3).

import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import { blake2b64 } from "@md-code/utils/hash";
import { pathGlobMatches } from "@md-code/utils/normalize/glob-match";
import { load } from "js-yaml";

import { KEY_PREFIX } from "../index/spec.js";
import { FA_DEFAULT_POLICY } from "./schema.js";
import type { FaActionCell, FaActions, FaLimits, FaPredicate, FaScopeAccess } from "./schema.js";

// §4.2 — the verbatim compiler of one infer branch.
export type CapabilityId =
  | "ts.astDeclarations"
  | "ts.moduleGraph"
  | "framework.componentGraph"
  | "css.templates"
  | "css.literals"
  | "css.themeResolution"
  | "css.grammarValidation"
  | "css.tailwind"
  | "test.runner";

export interface DynamicIndexKeySpec {
  readonly keyString: string;
  readonly keyHash: bigint;
  readonly mode: "EXACT" | "UNION" | "NONEMPTY";
  readonly path: readonly string[];
  readonly expectedValue: unknown;
}

/** One residual predicate leaf the index cannot answer (§4.1 ResidualClosure). */
export interface FaResidualLeaf {
  readonly path: string;
  readonly op: string;
  readonly arg: unknown;
}

/** A residual leaf tagged with the rule and branch it came from. */
export interface FaResidualSpec extends FaResidualLeaf {
  readonly ruleId: string;
  readonly branch: string;
}

/** One destination entry a report states (`fix.location`: `{ node }`, `{ path }`, …). */
export interface FaReportPlace {
  readonly node?: string;
  readonly path?: string;
}

/** The report block of a rule branch (or of an entity): code, text, repair. */
export interface FaReportSpec {
  readonly code: string;
  readonly description: string;
  readonly fix: string | null;
  readonly severity: string | null;
  /** The `fix.location` entries: where the repair moves the code (empty when unnamed). */
  readonly fixLocation: readonly FaReportPlace[];
}

/** One compiled `infer` branch of a rule. */
export interface FaInferBranch {
  readonly index: number;
  readonly label: string;
  readonly predicate: FaPredicate;
  readonly report: FaReportSpec | null;
}

/** One compiled rule of the YAML `rules` section. */
export interface FaRuleSpec {
  readonly id: string;
  readonly ignore: readonly string[];
  readonly where: readonly FaPredicate[];
  readonly when: FaPredicate | null;
  readonly infer: readonly FaInferBranch[];
  readonly dedupeBy: readonly FaPredicate[];
  readonly report: FaReportSpec | null;
}

/** One compiled entity of the YAML `entities` section, in YAML order. */
export interface FaCompiledEntity {
  readonly slug: string;
  readonly name: string | null;
  readonly predicate: FaPredicate | null;
  readonly actions: Readonly<Record<string, FaActionCell>>;
  readonly report: FaReportSpec | null;
}

/** One entity home declared by the node tree: a path template and its node. */
export interface FaEntityHome {
  readonly template: string;
  readonly node: string | null;
}

/** One node of the closed path trie. */
export interface FaNodeTreeNode {
  readonly slug: string | null;
  readonly name: string;
  readonly entities: readonly string[];
  readonly children: readonly FaNodeTreeNode[];
  /** The resolved repo-relative path (aliases expanded; "." for the root). */
  readonly path: string;
  /** Whether the node declares its `children` list. */
  readonly closed: boolean;
}

/** The compiled `nodes` tree: closed path resolution for canonical file keys. */
export interface FaNodeTree {
  readonly root: FaNodeTreeNode;
  readonly resolveNode: (canonicalPath: string) => string | null;
  readonly isUnderNode: (canonicalPath: string, slug: string) => boolean;
  /** The deepest declared node owning the path (its nearest matched ancestor). */
  readonly ownerNodeOf: (canonicalPath: string) => string | null;
  /** Entity homes: entity slug → path templates and the node that owns them. */
  readonly entityHomes: Readonly<Record<string, readonly FaEntityHome[]>>;
}

/** One compiled predicate: index keys, boolean algebra, residual leaves, node paths. */
export type FaGatePlan =
  | { readonly kind: "all" }
  | {
      readonly kind: "key";
      readonly keyString: string;
      readonly mode: DynamicIndexKeySpec["mode"];
      readonly path: readonly string[];
      readonly expectedValue: unknown;
    }
  | { readonly kind: "node"; readonly slug: string; readonly residual: FaResidualLeaf }
  | { readonly kind: "residual"; readonly residual: FaResidualLeaf }
  | { readonly kind: "and"; readonly children: readonly FaGatePlan[] }
  | { readonly kind: "or"; readonly children: readonly FaGatePlan[] }
  | { readonly kind: "not"; readonly child: FaGatePlan };

/** The compiled architecture.yaml plan: the single artifact every FA stage reads. */
export interface CompiledFaPlan {
  readonly aliases: readonly Record<string, string | readonly string[]>[];
  readonly capabilities: readonly CapabilityId[];
  readonly indexKeys: readonly DynamicIndexKeySpec[];
  readonly residuals: readonly FaResidualSpec[];
  readonly entities: readonly FaCompiledEntity[];
  /** The entity slugs a rule's `when: { entity: … }` names as a provider (e.g. the theme). */
  readonly providerEntities: readonly string[];
  readonly nodes: FaNodeTree;
  readonly actionsMatrix: FaActions;
  readonly rules: readonly FaRuleSpec[];
  readonly gates: readonly string[];
  readonly limits: FaLimits;
  readonly keySpec: readonly string[];
}

const LEAF_OPS = new Set([
  "equals", "in", "notIn", "matches", "startsWith", "endsWith",
  "contains", "gt", "gte", "isSet", "isNull", "not",
]);

export const compileInferBranch = (
  inferAst: Record<string, unknown>,
  capabilities: Set<CapabilityId>,
): {
  readonly indexKeys: DynamicIndexKeySpec[];
  readonly residuals: Array<{ readonly path: string; readonly op: string; readonly arg: unknown }>;
} => {
  const indexKeys: DynamicIndexKeySpec[] = [];
  const seenKeys = new Set<string>();
  const residuals: Array<{ path: string; op: string; arg: unknown }> = [];

  const detectCapabilities = (path: readonly string[]) => {
    const joined = path.join(".");
    if (joined.includes("framework.css.templates")) capabilities.add("css.templates");
    if (path.includes("resolution")) {
      capabilities.add("css.themeResolution");
      capabilities.add("css.grammarValidation");
    }
    if (path.includes("literals")) capabilities.add("css.literals");
    if (joined.includes("framework.tailwind")) capabilities.add("css.tailwind");
    if (joined.includes("framework.test")) capabilities.add("test.runner");
    if (["framework.component", "framework.jsx", "framework.links", "framework.props", "framework.forwarded"].some((p) => joined.includes(p))) {
      capabilities.add("framework.componentGraph");
    }
    if (path.includes("imports") || path.includes("exports")) capabilities.add("ts.moduleGraph");
    if (path.some((p) => p === "kind" || p === "calls" || p === "mutable")) capabilities.add("ts.astDeclarations");
  };

  const pushKey = (keyString: string, mode: DynamicIndexKeySpec["mode"], path: readonly string[], expectedValue: unknown) => {
    if (seenKeys.has(keyString)) return;
    seenKeys.add(keyString);
    indexKeys.push({ keyString, keyHash: blake2b64(keyString), mode, path: [...path], expectedValue });
  };

  const walk = (node: unknown, path: readonly string[]) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    for (const [rawK, v] of Object.entries(node as Record<string, unknown>)) {
      if (rawK === "and" || rawK === "or" || rawK === "not") {
        if (Array.isArray(v)) v.forEach((sub) => walk(sub, path));
        else walk(v, path);
        continue;
      }
      if (rawK === "any" || rawK === "none") {
        walk(v, [...path, rawK]);
        continue;
      }
      if (rawK === "where" && v && typeof v === "object") {
        const w = v as Record<string, unknown>;
        if (w.filter) walk(w.filter, [...path, "where"]);
        if (w.by) walk(w.by, [...path, "by"]);
        continue;
      }
      const full = [...path, rawK];
      detectCapabilities(full);
      const dot = full.join(".");

      if (v && typeof v === "object" && !Array.isArray(v)) {
        const obj = v as Record<string, unknown>;
        if (Object.keys(obj).some((o) => LEAF_OPS.has(o))) {
          if ("equals" in obj && !(typeof obj.equals === "string" && obj.equals.startsWith("$"))) {
            pushKey(`fa:infer:${dot}=${String(obj.equals).toLowerCase()}`, "EXACT", full, obj.equals);
          } else if ("in" in obj && Array.isArray(obj.in)) {
            for (const val of obj.in) pushKey(`fa:infer:${dot}=${String(val)}`, "UNION", full, val);
          } else if ("gt" in obj && obj.gt === 0 && rawK === "length") {
            pushKey(`fa:infer:${dot}>0`, "NONEMPTY", full, 0);
          } else if ("isNull" in obj) {
            pushKey(`fa:infer:${dot}=${obj.isNull ? "null" : "nonnull"}`, "EXACT", full, obj.isNull);
          } else if ("isSet" in obj) {
            pushKey(`fa:infer:${dot}=${obj.isSet ? "set" : "unset"}`, "EXACT", full, obj.isSet);
          }
          for (const rop of ["notIn", "matches", "startsWith", "endsWith", "contains", "not", "gt", "gte"]) {
            if (rop in obj && !(rop === "gt" && obj[rop] === 0 && rawK === "length")) {
              residuals.push({ path: dot, op: rop, arg: obj[rop] });
            }
          }
          if ("equals" in obj && typeof obj.equals === "string" && obj.equals.startsWith("$")) {
            residuals.push({ path: dot, op: "equals", arg: obj.equals });
          }
          continue;
        }
      }
      walk(v, full);
    }
  };

  walk(inferAst, []);
  return { indexKeys, residuals };
};

type YamlRecord = Record<string, unknown>;

const asRecord = (value: unknown): YamlRecord | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as YamlRecord) : null;

const asArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

// --- the gate compiler: one predicate walker that produces index keys and BitSet algebra ---

const GATE_OPERATORS = new Set([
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

const gateKeyExact = (path: readonly string[], value: unknown): string =>
  `${KEY_PREFIX.infer}:${path.join(".")}=${String(value).toLowerCase()}`;

const gateKeyIn = (path: readonly string[], value: unknown): string =>
  `${KEY_PREFIX.infer}:${path.join(".")}=${String(value)}`;

const gateKeySuffix = (path: readonly string[], suffix: string): string =>
  `${KEY_PREFIX.infer}:${path.join(".")}${suffix}`;

const gateKeyPlan = (
  keyString: string,
  mode: DynamicIndexKeySpec["mode"],
  path: readonly string[],
  expectedValue: unknown,
): FaGatePlan => ({ kind: "key", keyString, mode, path: [...path], expectedValue });

const gateResidualPlan = (path: string, op: string, arg: unknown): FaGatePlan => ({
  kind: "residual",
  residual: { path, op, arg },
});

const gateAllPlan = (): FaGatePlan => ({ kind: "all" });

const combineAnd = (children: readonly FaGatePlan[]): FaGatePlan => {
  const kept = children.filter((child) => child.kind !== "all");
  const first = kept[0];
  if (first === undefined) return gateAllPlan();
  if (kept.length === 1) return first;
  return { kind: "and", children: kept };
};

const combineOr = (children: readonly FaGatePlan[]): FaGatePlan => {
  if (children.some((child) => child.kind === "all")) return gateAllPlan();
  const kept = children.filter((child) => child.kind !== "all");
  const first = kept[0];
  if (first === undefined) return gateAllPlan();
  if (kept.length === 1) return first;
  return { kind: "or", children: kept };
};

const predicateHasDirectNot = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(predicateHasDirectNot);
  if (!isYamlObject(value)) return false;
  for (const [key, operand] of Object.entries(value)) {
    if (key === "not") return true;
    if (key === "and" || key === "or") {
      if (predicateHasDirectNot(operand)) return true;
      continue;
    }
    if (key === "any" || key === "none" || key === "where" || key === "at" || key === "length") continue;
    if (isYamlObject(operand) && Object.keys(operand).includes("not")) return true;
  }
  return false;
};

const entityGateKey = (slug: string): FaGatePlan =>
  gateKeyPlan(`${KEY_PREFIX.entity}:${slug}`, "EXACT", ["entity"], slug);

const compileNodeGate = (value: unknown, path: readonly string[]): FaGatePlan => {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return {
      kind: "node",
      slug: String(value),
      residual: { path: path.join("."), op: "equals", arg: value },
    };
  }
  const record = asRecord(value);
  if (record !== null) {
    const target = record.equals;
    if (typeof target === "string" || typeof target === "number") {
      return {
        kind: "node",
        slug: String(target),
        residual: { path: path.join("."), op: "equals", arg: target },
      };
    }
  }
  return gateResidualPlan(path.join("."), "node", value);
};

const compileEntityGate = (value: unknown, path: readonly string[]): FaGatePlan => {
  if (isEntityPrimitive(value)) return entityGateKey(String(value));
  const record = asRecord(value);
  if (record === null) return gateResidualPlan(path.join("."), "entity", value);
  const keys = Object.keys(record);
  const operatorKeys = keys.filter((key) => key === "not" || GATE_OPERATORS.has(key) || key === "notIn");
  if (operatorKeys.length > 0) {
    const parts: FaGatePlan[] = [];
    for (const key of operatorKeys) {
      const arg = record[key];
      if (key === "equals" && !(typeof arg === "string" && arg.startsWith("$"))) {
        parts.push(entityGateKey(String(arg)));
      } else if (key === "in" && Array.isArray(arg)) {
        parts.push(combineOr(arg.map((item) => entityGateKey(String(item)))));
      } else if (key === "notIn" && Array.isArray(arg)) {
        parts.push({ kind: "not", child: combineOr(arg.map((item) => entityGateKey(String(item)))) });
      } else if (key === "not" && isYamlObject(arg)) {
        parts.push({ kind: "not", child: compileEntityGate(arg, path) });
      } else {
        parts.push(gateResidualPlan(path.join("."), key, arg));
      }
    }
    return combineAnd(parts);
  }
  const parts: FaGatePlan[] = [];
  for (const [slug, sub] of Object.entries(record)) {
    const key = entityGateKey(slug);
    const subRecord = asRecord(sub);
    if (subRecord === null) {
      parts.push(key);
      continue;
    }
    const lengthRule = asRecord(subRecord.length);
    if (lengthRule !== null && lengthRule.gt === 0) parts.push(key);
    else if (lengthRule !== null && lengthRule.equals === 0) parts.push({ kind: "not", child: key });
    else parts.push(combineAnd([key, gateResidualPlan(`${path.join(".")}.${slug}`, "entity", sub)]));
  }
  return combineOr(parts);
};

const isEntityPrimitive = (value: unknown): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

const isYamlObject = (value: unknown): value is Record<string, unknown> => asRecord(value) !== null;

const compileGateOperator = (path: readonly string[], op: string, arg: unknown): FaGatePlan => {
  switch (op) {
    case "equals":
      if (typeof arg === "string" && arg.startsWith("$")) return gateResidualPlan(path.join("."), op, arg);
      return gateKeyPlan(gateKeyExact(path, arg), "EXACT", path, arg);
    case "in":
      if (Array.isArray(arg)) {
        return combineOr(arg.map((item) => gateKeyPlan(gateKeyIn(path, item), "UNION", path, item)));
      }
      return gateResidualPlan(path.join("."), op, arg);
    case "notIn":
    case "matches":
    case "startsWith":
    case "endsWith":
    case "contains":
    case "gte":
    case "lt":
    case "lte":
    case "scopeAccess":
      return gateResidualPlan(path.join("."), op, arg);
    case "gt":
      if (path[path.length - 1] === "length" && arg === 0) {
        return gateKeyPlan(gateKeySuffix(path, ">0"), "NONEMPTY", path, 0);
      }
      return gateResidualPlan(path.join("."), op, arg);
    case "isNull":
      return gateKeyPlan(gateKeySuffix(path, `=${arg ? "null" : "nonnull"}`), "EXACT", path, arg);
    case "isSet":
      return gateKeyPlan(gateKeySuffix(path, `=${arg ? "set" : "unset"}`), "EXACT", path, arg);
    case "not": {
      const inner = isYamlObject(arg) ? compileGateNode(arg, path) : gateAllPlan();
      const residual = gateResidualPlan(path.join("."), "not", arg);
      return combineAnd([{ kind: "not", child: inner }, residual]);
    }
    default:
      return gateResidualPlan(path.join("."), op, arg);
  }
};

const compileGateNode = (node: Readonly<Record<string, unknown>>, path: readonly string[]): FaGatePlan => {
  const plans: FaGatePlan[] = [];
  for (const [rawKey, rawValue] of Object.entries(node)) {
    if (rawKey === "report") continue;
    if (rawKey === "and" || rawKey === "or") {
      const entries = Array.isArray(rawValue) ? rawValue : [rawValue];
      const children = entries.map((entry) => (isYamlObject(entry) ? compileGateNode(entry, path) : gateAllPlan()));
      plans.push(rawKey === "and" ? combineAnd(children) : combineOr(children));
      continue;
    }
    if (rawKey === "not") {
      const child = isYamlObject(rawValue) ? compileGateNode(rawValue, path) : gateAllPlan();
      plans.push({ kind: "not", child });
      continue;
    }
    if (rawKey === "any" || rawKey === "none") {
      const innerPath = [...path, "any"];
      const inner = isYamlObject(rawValue)
        ? compileGateNode(rawValue, innerPath)
        : gateResidualPlan(path.join("."), rawKey, rawValue);
      if (rawKey === "any") {
        const parts: FaGatePlan[] = [];
        if (path.length > 0 && predicateHasDirectNot(rawValue)) {
          parts.push(gateKeyPlan(gateKeySuffix(path, ".length>0"), "NONEMPTY", [...path, "length"], 0));
        }
        parts.push(inner);
        plans.push(combineAnd(parts));
      } else {
        plans.push({ kind: "not", child: inner });
      }
      continue;
    }
    if (rawKey === "where") {
      const whereValue = asRecord(rawValue);
      if (whereValue === null) {
        plans.push(gateResidualPlan(path.join("."), "where", rawValue));
        continue;
      }
      const parts: FaGatePlan[] = [];
      if (isYamlObject(whereValue.filter)) parts.push(compileGateNode(whereValue.filter, [...path, "where"]));
      if (isYamlObject(whereValue.by)) parts.push(compileGateNode(whereValue.by, [...path, "by"]));
      if (parts.length === 0) parts.push(gateResidualPlan(path.join("."), "where", rawValue));
      plans.push(combineAnd(parts));
      continue;
    }
    if (rawKey === "at") {
      const atPath = [...path, "at"];
      const atValue = asRecord(rawValue);
      if (atValue === null) {
        plans.push(gateResidualPlan(atPath.join("."), "at", rawValue));
        continue;
      }
      const rest: Record<string, unknown> = {};
      for (const [entryKey, entryValue] of Object.entries(atValue)) {
        if (entryKey !== "index") rest[entryKey] = entryValue;
      }
      if (Object.keys(rest).length === 0) {
        plans.push(gateResidualPlan(atPath.join("."), "at", rawValue));
      } else {
        plans.push(compileGateNode(rest, atPath));
      }
      continue;
    }
    if (rawKey === "length") {
      const lengthPath = [...path, "length"];
      if (isYamlObject(rawValue)) plans.push(compileGateNode(rawValue, lengthPath));
      else plans.push(gateResidualPlan(lengthPath.join("."), "length", rawValue));
      continue;
    }
    if (rawKey === "entity") {
      plans.push(compileEntityGate(rawValue, [...path, "entity"]));
      continue;
    }
    if (rawKey === "node") {
      plans.push(compileNodeGate(rawValue, [...path, "node"]));
      continue;
    }
    if (GATE_OPERATORS.has(rawKey)) {
      plans.push(compileGateOperator(path, rawKey, rawValue));
      continue;
    }
    const nextPath = [...path, rawKey];
    if (isYamlObject(rawValue)) {
      plans.push(compileGateNode(rawValue, nextPath));
    } else if (Array.isArray(rawValue)) {
      plans.push(gateResidualPlan(nextPath.join("."), "equals", rawValue));
    } else {
      plans.push(gateResidualPlan(nextPath.join("."), "equals", rawValue));
    }
  }
  return combineAnd(plans);
};

/** Compile one YAML predicate into its index keys, boolean algebra and residual leaves. */
export const compileGatePredicate = (predicate: FaPredicate): FaGatePlan =>
  compileGateNode(predicate as Readonly<Record<string, unknown>>, []);

/** Every index key a compiled gate plan needs, in traversal order. */
export const gatePlanKeyStrings = (plan: FaGatePlan): string[] => {
  const out: string[] = [];
  const visit = (node: FaGatePlan): void => {
    switch (node.kind) {
      case "key":
        out.push(node.keyString);
        break;
      case "and":
      case "or":
        for (const child of node.children) visit(child);
        break;
      case "not":
        visit(node.child);
        break;
      default:
        break;
    }
  };
  visit(plan);
  return out;
};

/** Every dynamic index key spec a compiled gate plan needs. */
export const gatePlanKeySpecs = (plan: FaGatePlan): DynamicIndexKeySpec[] => {
  const out: DynamicIndexKeySpec[] = [];
  const visit = (node: FaGatePlan): void => {
    switch (node.kind) {
      case "key":
        out.push({
          keyString: node.keyString,
          keyHash: blake2b64(node.keyString),
          mode: node.mode,
          path: [...node.path],
          expectedValue: node.expectedValue,
        });
        break;
      case "and":
      case "or":
        for (const child of node.children) visit(child);
        break;
      case "not":
        visit(node.child);
        break;
      default:
        break;
    }
  };
  visit(plan);
  return out;
};

/** Every residual leaf a compiled gate plan carries. */
export const gatePlanResiduals = (plan: FaGatePlan): FaResidualLeaf[] => {
  const out: FaResidualLeaf[] = [];
  const visit = (node: FaGatePlan): void => {
    switch (node.kind) {
      case "residual":
        out.push(node.residual);
        break;
      case "and":
      case "or":
        for (const child of node.children) visit(child);
        break;
      case "not":
        visit(node.child);
        break;
      default:
        break;
    }
  };
  visit(plan);
  return out;
};

const branchRecordsOf = (value: unknown): readonly YamlRecord[] => {
  if (Array.isArray(value)) {
    const branches: YamlRecord[] = [];
    for (const item of value) {
      const record = asRecord(item);
      if (record !== null) branches.push(record);
    }
    return branches;
  }
  const single = asRecord(value);
  return single === null ? [] : [single];
};

interface QueryPlace {
  readonly ruleId: string;
  readonly branch: string;
}

const branchLabelOf = (index: number): string => {
  let value = index;
  let label = "";
  while (value >= 0) {
    label = String.fromCharCode(97 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  }
  return label;
};

/** Walk the four query places of the YAML document (§4 step 1). */
const visitQueryBranches = (
  yaml: unknown,
  visit: (branch: YamlRecord, place: QueryPlace) => void,
): void => {
  const document = asRecord(yaml);
  if (document === null) return;
  for (const rawEntity of asArray(document.entities)) {
    const entity = asRecord(rawEntity);
    if (entity === null) continue;
    const slug = typeof entity.slug === "string" ? entity.slug : "";
    branchRecordsOf(entity.infer).forEach((branch, index) => {
      visit(branch, { ruleId: `entity:${slug}`, branch: branchLabelOf(index) });
    });
    const actions = asRecord(entity.actions);
    if (actions === null) continue;
    for (const [relation, rawCell] of Object.entries(actions)) {
      const cell = asRecord(rawCell);
      if (cell === null) continue;
      branchRecordsOf(cell.where).forEach((branch, index) => {
        visit(branch, { ruleId: `actions:${slug}:${relation}`, branch: branchLabelOf(index) });
      });
    }
  }
  for (const rawRule of asArray(document.rules)) {
    const rule = asRecord(rawRule);
    if (rule === null) continue;
    const id = typeof rule.id === "string" ? rule.id : "";
    branchRecordsOf(rule.where).forEach((branch, index) => {
      visit(branch, { ruleId: id, branch: `where:${branchLabelOf(index)}` });
    });
    branchRecordsOf(rule.infer).forEach((branch, index) => {
      visit(branch, { ruleId: id, branch: branchLabelOf(index) });
    });
  }
};

/** The capabilities the normalizer tap needs, derived through the same walk (§4 step 1). */
export const collectCapabilities = (yaml: unknown): readonly CapabilityId[] => {
  const capabilities = new Set<CapabilityId>();
  visitQueryBranches(yaml, (branch) => {
    compileInferBranch(branch, capabilities);
  });
  return [...capabilities].sort();
};

const collectIndexKeys = (yaml: unknown): readonly DynamicIndexKeySpec[] => {
  const byKeyString = new Map<string, DynamicIndexKeySpec>();
  visitQueryBranches(yaml, (branch) => {
    const plan = compileGatePredicate(branch as unknown as FaPredicate);
    for (const key of gatePlanKeySpecs(plan)) {
      if (!key.keyString.startsWith(`${KEY_PREFIX.infer}:`)) continue;
      if (!byKeyString.has(key.keyString)) byKeyString.set(key.keyString, key);
    }
  });
  return [...byKeyString.values()];
};

const collectResiduals = (yaml: unknown): readonly FaResidualSpec[] => {
  const residuals: FaResidualSpec[] = [];
  visitQueryBranches(yaml, (branch, place) => {
    const plan = compileGatePredicate(branch as unknown as FaPredicate);
    for (const residual of gatePlanResiduals(plan)) {
      residuals.push({ ruleId: place.ruleId, branch: place.branch, ...residual });
    }
  });
  return residuals;
};

const collectAliasMaps = (yaml: unknown): readonly Record<string, string | readonly string[]>[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const aliases = asRecord(document.aliases);
  if (aliases === null) return [];
  const map: Record<string, string | readonly string[]> = {};
  for (const [name, rawTarget] of Object.entries(aliases)) {
    if (typeof rawTarget === "string") map[name] = rawTarget;
    else if (Array.isArray(rawTarget)) {
      map[name] = rawTarget.filter((target): target is string => typeof target === "string");
    }
  }
  return Object.keys(map).length === 0 ? [] : [map];
};

/** The rule ids that declare an `ignore` / `where` / `when` gate (§4.3). */
export const collectGates = (yaml: unknown): readonly string[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const gates: string[] = [];
  for (const rawRule of asArray(document.rules)) {
    const rule = asRecord(rawRule);
    if (rule === null) continue;
    if (!("ignore" in rule) && !("where" in rule) && !("when" in rule)) continue;
    if (typeof rule.id === "string") gates.push(rule.id);
  }
  return gates;
};

const parseReportPlace = (value: unknown): FaReportPlace | null => {
  if (typeof value === "string") return { path: value };
  const record = asRecord(value);
  if (record === null) return null;
  const place: FaReportPlace = {
    ...(typeof record.node === "string" ? { node: record.node } : {}),
    ...(typeof record.path === "string" ? { path: record.path } : {}),
  };
  return place.node !== undefined || place.path !== undefined ? place : null;
};

const parseReportSpec = (value: unknown): FaReportSpec | null => {
  if (typeof value === "string") {
    return { code: "", description: value, fix: null, severity: null, fixLocation: [] };
  }
  const record = asRecord(value);
  if (record === null) return null;
  const code = typeof record.code === "string" ? record.code : "";
  const description = typeof record.description === "string" ? record.description : "";
  const fixRecord = asRecord(record.fix);
  const fix =
    typeof record.fix === "string"
      ? record.fix
      : fixRecord !== null && typeof fixRecord.message === "string"
        ? fixRecord.message
        : null;
  const severity = typeof record.severity === "string" ? record.severity : null;
  const rawLocation = fixRecord === null ? undefined : fixRecord.location;
  const places = (Array.isArray(rawLocation) ? rawLocation : rawLocation === undefined ? [] : [rawLocation])
    .map(parseReportPlace)
    .filter((place): place is FaReportPlace => place !== null);
  return { code, description, fix, severity, fixLocation: places };
};

const collectEntities = (yaml: unknown, actionsMatrix: FaActions): readonly FaCompiledEntity[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const entities: FaCompiledEntity[] = [];
  for (const rawEntity of asArray(document.entities)) {
    const entity = asRecord(rawEntity);
    if (entity === null || typeof entity.slug !== "string") continue;
    const inferPredicates = branchRecordsOf(entity.infer).map(
      (branch) => branch as unknown as FaPredicate,
    );
    const predicate =
      inferPredicates.length === 0
        ? null
        : inferPredicates.length === 1
          ? (inferPredicates[0] ?? null)
          : ({ and: inferPredicates } as unknown as FaPredicate);
    entities.push({
      slug: entity.slug,
      name: typeof entity.name === "string" ? entity.name : null,
      predicate,
      actions: actionsMatrix[entity.slug] ?? {},
      report: parseReportSpec(entity.report),
    });
  }
  return entities;
};

const collectRules = (yaml: unknown): readonly FaRuleSpec[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const rules: FaRuleSpec[] = [];
  for (const rawRule of asArray(document.rules)) {
    const rule = asRecord(rawRule);
    if (rule === null || typeof rule.id !== "string") continue;
    const where = branchRecordsOf(rule.where).map((branch) => branch as unknown as FaPredicate);
    const ignore = asArray(rule.ignore).filter((item): item is string => typeof item === "string");
    const whenRecord = asRecord(rule.when);
    const when = whenRecord === null ? null : (whenRecord as unknown as FaPredicate);
    const infer: FaInferBranch[] = branchRecordsOf(rule.infer).map((branch, index) => {
      const report = parseReportSpec(branch.report);
      const predicateRecord: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(branch)) {
        if (key !== "report") predicateRecord[key] = value;
      }
      return {
        index,
        label: branchLabelOf(index),
        predicate: predicateRecord as unknown as FaPredicate,
        report,
      };
    });
    const dedupeBy = branchRecordsOf(rule.dedupeBy).map((branch) => branch as unknown as FaPredicate);
    rules.push({
      id: rule.id,
      ignore,
      where,
      when,
      infer,
      dedupeBy,
      report: parseReportSpec(rule.report),
    });
  }
  return rules;
};

// --- nodes: closed prefix path tree ---

interface RawNodeDef {
  readonly slug: string;
  readonly name: string;
  readonly parent: string | null;
  readonly entities: readonly string[];
  readonly children: readonly unknown[];
  readonly hasChildren: boolean;
}

const entityListOf = (value: unknown): readonly string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
};

const aliasTargetsOf = (yaml: unknown): Record<string, string> => {
  const document = asRecord(yaml);
  const aliases = document === null ? null : asRecord(document.aliases);
  const map: Record<string, string> = {};
  if (aliases === null) return map;
  for (const [key, rawTarget] of Object.entries(aliases)) {
    if (typeof rawTarget === "string") map[key] = rawTarget;
    else if (Array.isArray(rawTarget)) {
      const first = rawTarget.find((item): item is string => typeof item === "string");
      if (first !== undefined) map[key] = first;
    }
  }
  return map;
};

const resolveAliasTarget = (name: string, aliases: Readonly<Record<string, string>>): string | null => {
  const exact = aliases[name];
  if (exact !== undefined) return exact;
  for (const [key, target] of Object.entries(aliases)) {
    if (key.endsWith("/*") && name.startsWith(key.slice(0, -1))) {
      const tail = name.slice(key.length - 1);
      return target.endsWith("/*") ? `${target.slice(0, -1)}${tail}` : `${target.replace(/\/?$/, "")}/${tail}`;
    }
    if (key.endsWith("*") && name.startsWith(key.slice(0, -1))) {
      return target.includes("*") ? target.replace("*", name.slice(key.length - 1)) : target;
    }
  }
  return null;
};

const splitPosix = (value: string): string[] =>
  value
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");

const isSegmentPrefix = (prefix: readonly string[], full: readonly string[]): boolean => {
  if (prefix.length > full.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (prefix[index] !== full[index]) return false;
  }
  return true;
};

const collectRawNodeDefs = (yaml: unknown): readonly RawNodeDef[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const defs: RawNodeDef[] = [];
  for (const rawNode of asArray(document.nodes)) {
    const node = asRecord(rawNode);
    if (node === null || typeof node.slug !== "string") continue;
    let parent: string | null = null;
    if (typeof node.parent === "string") parent = node.parent;
    else if (Array.isArray(node.parent)) {
      const first = node.parent.find((item): item is string => typeof item === "string");
      if (first !== undefined) parent = first;
    }
    defs.push({
      slug: node.slug,
      name: typeof node.name === "string" ? node.name : "",
      parent,
      entities: entityListOf(node.entity),
      children: asArray(node.children),
      hasChildren: Array.isArray(node.children),
    });
  }
  return defs;
};

const placeholderRegexOf = (name: string): string => {
  const hasDash = name.includes("-");
  const hasUnderscore = name.includes("_");
  const lower = name === name.toLowerCase();
  const upper = name === name.toUpperCase();
  if (hasDash && upper) return "[A-Z0-9]+(?:-[A-Z0-9]+)*";
  if (hasUnderscore && upper) return "[A-Z0-9]+(?:_[A-Z0-9]+)*";
  if (hasDash && lower) return "[a-z0-9]+(?:-[a-z0-9]+)*";
  if (hasUnderscore && lower) return "[a-z0-9]+(?:_[a-z0-9]+)*";
  const startsUpper = /^[A-Z]/.test(name);
  if (startsUpper) return "[A-Z][A-Za-z0-9]*";
  if (/[A-Z]/.test(name)) return "[a-z][A-Za-z0-9]*";
  return "[^/]+";
};

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface CompiledSegment {
  readonly match: (value: string) => boolean;
  readonly rank: number;
}

const compileSegment = (pattern: string): CompiledSegment => {
  if (pattern === "*") return { match: (value) => value.length > 0, rank: 0 };
  if (pattern.includes("{")) {
    let source = "^";
    let index = 0;
    while (index < pattern.length) {
      const open = pattern.indexOf("{", index);
      if (open === -1) {
        source += escapeRegex(pattern.slice(index));
        break;
      }
      source += escapeRegex(pattern.slice(index, open));
      const close = pattern.indexOf("}", open + 1);
      if (close === -1) {
        source += escapeRegex(pattern.slice(open));
        break;
      }
      const placeholder = pattern.slice(open + 1, close);
      source += `(?:${placeholderRegexOf(placeholder)})`;
      index = close + 1;
    }
    source += "$";
    const regex = new RegExp(source);
    return { match: (value) => regex.test(value), rank: 2 };
  }
  if (pattern.includes("*") || pattern.includes("?")) {
    return { match: (value) => pathGlobMatches(pattern, value), rank: 1 };
  }
  return { match: (value) => value === pattern, rank: 3 };
};

interface InternalNode {
  readonly slug: string | null;
  readonly name: string;
  readonly entities: readonly string[];
  readonly pattern: readonly CompiledSegment[];
  readonly children: InternalNode[];
  readonly closed: boolean;
  readonly path: string;
}

const compileNodes = (yaml: unknown): FaNodeTree => {
  const aliases = aliasTargetsOf(yaml);
  const defs = collectRawNodeDefs(yaml);
  const defBySlug = new Map<string, RawNodeDef>();
  for (const def of defs) defBySlug.set(def.slug, def);

  const absBySlug = new Map<string, string[]>();
  const absOf = (slug: string, visiting: Set<string>): string[] => {
    const cached = absBySlug.get(slug);
    if (cached !== undefined) return cached;
    const def = defBySlug.get(slug);
    if (def === undefined || visiting.has(slug)) return [];
    visiting.add(slug);
    const parentAbs = def.parent === null ? [] : absOf(def.parent, visiting);
    let result: string[];
    if (def.name === ".") {
      result = [...parentAbs];
    } else if (def.name.startsWith("@")) {
      const target = resolveAliasTarget(def.name, aliases);
      if (target !== null) {
        let targetSegments = splitPosix(target);
        const last = targetSegments[targetSegments.length - 1] ?? "";
        if (def.hasChildren && last.includes(".")) targetSegments = targetSegments.slice(0, -1);
        result = [...targetSegments];
      } else {
        result = [...parentAbs, ...splitPosix(def.name)];
      }
    } else {
      result = [...parentAbs, ...splitPosix(def.name)];
    }
    absBySlug.set(slug, result);
    visiting.delete(slug);
    return result;
  };

  const buildNode = (def: RawNodeDef): InternalNode => {
    const abs = absOf(def.slug, new Set<string>());
    const parentAbs = def.parent === null ? [] : absOf(def.parent, new Set<string>());
    const relativeSegments = isSegmentPrefix(parentAbs, abs) ? abs.slice(parentAbs.length) : abs;
    const childDefs = defs.filter((entry) => entry.parent === def.slug);
    const childByRelative = new Map<string, RawNodeDef>();
    for (const childDef of childDefs) {
      const childAbs = absOf(childDef.slug, new Set<string>());
      const childRelative = isSegmentPrefix(abs, childAbs) ? childAbs.slice(abs.length) : childAbs;
      childByRelative.set(childRelative.join("/"), childDef);
    }
    const children: InternalNode[] = [];
    const used = new Set<string>();
    for (const rawChild of def.children) {
      let name: string | null = null;
      let entryEntities: readonly string[] = [];
      if (typeof rawChild === "string") {
        name = rawChild;
      } else {
        const record = asRecord(rawChild);
        if (record === null) continue;
        if (typeof record.node === "string") name = record.node;
        else if (typeof record.name === "string") name = record.name;
        entryEntities = entityListOf(record.entity);
      }
      if (name === null) continue;
      let targetDef: RawNodeDef | null = null;
      const bySlug = defBySlug.get(name);
      if (bySlug !== undefined && bySlug.parent === def.slug) targetDef = bySlug;
      if (targetDef === null) targetDef = childByRelative.get(name) ?? null;
      if (targetDef !== null) {
        if (used.has(targetDef.slug)) continue;
        used.add(targetDef.slug);
        children.push(buildNode(targetDef));
        continue;
      }
      const inlineSegments = splitPosix(name);
      const inlineAbs = [...abs, ...inlineSegments];
      children.push({
        slug: null,
        name,
        entities: entryEntities,
        pattern: inlineSegments.map(compileSegment),
        children: [],
        closed: false,
        path: inlineAbs.length === 0 ? "." : inlineAbs.join("/"),
      });
    }
    for (const childDef of childDefs) {
      if (used.has(childDef.slug)) continue;
      used.add(childDef.slug);
      children.push(buildNode(childDef));
    }
    return {
      slug: def.slug,
      name: def.name,
      entities: def.entities,
      pattern: relativeSegments.map(compileSegment),
      children,
      closed: def.hasChildren,
      path: abs.length === 0 ? "." : abs.join("/"),
    };
  };

  const rootDef = defs.find((def) => def.parent === null) ?? null;
  const rootInternal: InternalNode =
    rootDef !== null
      ? buildNode(rootDef)
      : {
          slug: null,
          name: ".",
          entities: [],
          pattern: [],
          children: [],
          closed: false,
          path: ".",
        };

  const normalizeSegments = (canonicalPath: string): string[] =>
    canonicalPath
      .replace(/\\/g, "/")
      .split("/")
      .filter((segment) => segment.length > 0 && segment !== ".");

  const matchChild = (
    children: readonly InternalNode[],
    segments: readonly string[],
    start: number,
  ): InternalNode | null => {
    let best: InternalNode | null = null;
    let bestScore = -1;
    for (const child of children) {
      if (child.pattern.length === 0 || start + child.pattern.length > segments.length) continue;
      let score = 0;
      let matched = true;
      for (let index = 0; index < child.pattern.length; index += 1) {
        const matcher = child.pattern[index];
        const value = segments[start + index];
        if (matcher === undefined || value === undefined || !matcher.match(value)) {
          matched = false;
          break;
        }
        score += matcher.rank;
      }
      if (matched && score > bestScore) {
        best = child;
        bestScore = score;
      }
    }
    return best;
  };

  const resolveNode = (canonicalPath: string): string | null => {
    const segments = normalizeSegments(canonicalPath);
    if (segments.length === 0) return rootInternal.slug;
    let page = rootInternal;
    let index = 0;
    let lastSlug = rootInternal.slug;
    while (index < segments.length) {
      const child = matchChild(page.children, segments, index);
      if (child === null) {
        if (!page.closed) return page.slug ?? lastSlug;
        return null;
      }
      index += child.pattern.length;
      if (child.slug !== null) lastSlug = child.slug;
      page = child;
    }
    return page.slug ?? lastSlug;
  };

  const chainOf = (canonicalPath: string): string[] => {
    const segments = normalizeSegments(canonicalPath);
    const chain: string[] = [];
    if (rootInternal.slug !== null) chain.push(rootInternal.slug);
    let page = rootInternal;
    let index = 0;
    while (index < segments.length) {
      const child = matchChild(page.children, segments, index);
      if (child === null) break;
      index += child.pattern.length;
      if (child.slug !== null && !chain.includes(child.slug)) chain.push(child.slug);
      page = child;
      if (!page.closed && page.slug === null) break;
    }
    return chain;
  };

  const isUnderNode = (canonicalPath: string, slug: string): boolean => {
    if (slug === rootInternal.slug) return true;
    return chainOf(canonicalPath).includes(slug);
  };

  /** The nearest declared node matched along the path; a closed node keeps ownership. */
  const ownerNodeOf = (canonicalPath: string): string | null => {
    const chain = chainOf(canonicalPath);
    return chain.length === 0 ? null : chain[chain.length - 1] ?? null;
  };

  const entityHomes: Record<string, FaEntityHome[]> = {};
  const addHome = (entity: string, template: string, node: string | null): void => {
    const list = (entityHomes[entity] ??= []);
    if (list.some((home) => home.template === template)) return;
    list.push({ template, node });
  };
  const homeTemplateOf = (path: string): string => {
    const last = path.split("/").pop() ?? "";
    if (/\.[A-Za-z0-9]+$/.test(last)) return path;
    return path === "." ? "**" : `${path}/**`;
  };
  const walkNodes = (node: InternalNode, visit: (node: InternalNode) => void): void => {
    visit(node);
    for (const child of node.children) walkNodes(child, visit);
  };
  walkNodes(rootInternal, (node) => {
    if (node.slug === null) return;
    for (const entity of node.entities) addHome(entity, homeTemplateOf(node.path), node.slug);
  });
  walkNodes(rootInternal, (node) => {
    for (const child of node.children) {
      if (child.entities.length === 0) continue;
      for (const entity of child.entities) {
        addHome(entity, homeTemplateOf(child.path), child.slug ?? node.slug);
      }
    }
  });

  const exportNode = (node: InternalNode): FaNodeTreeNode => ({
    slug: node.slug,
    name: node.name,
    entities: node.entities,
    children: node.children.map(exportNode),
    path: node.path,
    closed: node.closed,
  });

  return { root: exportNode(rootInternal), resolveNode, isUnderNode, ownerNodeOf, entityHomes };
};

const collectLimits = (yaml: unknown): FaLimits => {
  let maxFileLines = FA_DEFAULT_POLICY.limits.maxFileLines;
  const scan = (node: unknown): void => {
    const record = asRecord(node);
    if (record === null) return;
    const lines = asRecord(record.lines);
    const length = lines === null ? null : asRecord(lines.length);
    if (length !== null && typeof length.gt === "number" && Number.isFinite(length.gt)) {
      maxFileLines = length.gt;
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) {
        for (const item of value) scan(item);
      } else if (typeof value === "object" && value !== null) {
        scan(value);
      }
    }
  };
  visitQueryBranches(yaml, (branch) => scan(branch));
  return { maxFileLines };
};

const collectActions = (yaml: unknown): FaActions => {
  const document = asRecord(yaml);
  if (document === null) return {};
  const actions: Record<string, Readonly<Record<string, FaActionCell>>> = {};
  for (const rawEntity of asArray(document.entities)) {
    const entity = asRecord(rawEntity);
    if (entity === null) continue;
    const slug = typeof entity.slug === "string" ? entity.slug : null;
    const rawActions = asRecord(entity.actions);
    if (slug === null || rawActions === null) continue;
    const row: Record<string, FaActionCell> = {};
    for (const [relation, rawCell] of Object.entries(rawActions)) {
      const cell = asRecord(rawCell);
      if (cell === null) continue;
      const where: FaPredicate[] = [];
      for (const rawPredicate of asArray(cell.where)) {
        const predicate = asRecord(rawPredicate);
        if (predicate !== null) where.push(predicate as unknown as FaPredicate);
      }
      const scopeAccess: FaScopeAccess[] = [];
      for (const rawScope of asArray(cell.scopeAccess)) {
        const scope = asRecord(rawScope);
        if (scope === null || typeof scope.scope !== "string") continue;
        const entry: {
          scope: string;
          segments: readonly string[];
          type?: string;
          entity?: readonly string[] | string;
        } = {
          scope: scope.scope,
          segments: asArray(scope.segments).filter((segment): segment is string => typeof segment === "string"),
        };
        if (typeof scope.type === "string") entry.type = scope.type;
        if (typeof scope.entity === "string") entry.entity = scope.entity;
        else if (Array.isArray(scope.entity)) {
          entry.entity = scope.entity.filter((segment): segment is string => typeof segment === "string");
        }
        scopeAccess.push(entry);
      }
      row[relation] = scopeAccess.length > 0 ? { where, scopeAccess } : { where };
    }
    actions[slug] = row;
  }
  return actions;
};

const collectProviderEntities = (yaml: unknown): readonly string[] => {
  const document = asRecord(yaml);
  if (document === null) return [];
  const slugs = new Set<string>();
  for (const rawRule of asArray(document.rules)) {
    const rule = asRecord(rawRule);
    if (rule === null) continue;
    const when = asRecord(rule.when);
    if (when === null) continue;
    const entity = asRecord(when.entity);
    if (entity === null) continue;
    for (const key of Object.keys(entity)) {
      if (key === "and" || key === "or" || key === "not" || GATE_OPERATORS.has(key)) continue;
      slugs.add(key);
    }
  }
  return [...slugs];
};

const collectKeySpec = (yaml: unknown, indexKeys: readonly DynamicIndexKeySpec[]): readonly string[] => {
  const keys = new Set<string>();
  const document = asRecord(yaml);
  if (document !== null) {
    for (const rawEntity of asArray(document.entities)) {
      const entity = asRecord(rawEntity);
      if (entity !== null && typeof entity.slug === "string") {
        keys.add(`${KEY_PREFIX.entity}:${entity.slug}`);
      }
    }
  }
  for (const key of indexKeys) keys.add(key.keyString);
  return [...keys].sort();
};

export const compileFaYaml = (yaml: unknown): CompiledFaPlan => {
  if (asRecord(yaml) === null) {
    throw new Error("architecture.yaml: the parsed document is not an object");
  }
  const actionsMatrix = collectActions(yaml);
  const indexKeys = collectIndexKeys(yaml);
  return {
    aliases: collectAliasMaps(yaml),
    capabilities: collectCapabilities(yaml),
    indexKeys,
    residuals: collectResiduals(yaml),
    entities: collectEntities(yaml, actionsMatrix),
    providerEntities: collectProviderEntities(yaml),
    nodes: compileNodes(yaml),
    actionsMatrix,
    rules: collectRules(yaml),
    gates: collectGates(yaml),
    limits: collectLimits(yaml),
    keySpec: collectKeySpec(yaml, indexKeys),
  };
};

const DEFAULT_ARCHITECTURE_PATH = "architecture.yaml";

/** Resolve `architecturePath` (option) against `rootDir`; the default is architecture.yaml. */
export const resolveArchitecturePath = (rootDir: string, architecturePath: string | undefined): string => {
  const requested = architecturePath ?? DEFAULT_ARCHITECTURE_PATH;
  return isAbsolute(requested) ? requested : resolve(rootDir, requested);
};

/** Read and compile architecture.yaml (§4 step 1). */
export const loadFaYaml = (filePath: string): CompiledFaPlan => {
  const source = readFileSync(filePath, "utf8");
  const document: unknown = load(source);
  return compileFaYaml(document);
};
