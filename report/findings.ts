"use strict";

// Enriched findings: one verdict row resolved to its owner node, plan, story,
// boundary and repair, in the shapes the restored FA view renders.

import type { FaCompiledEntity, CompiledFaPlan } from "../config/yaml-compiler.js";
import { ACTIONS_MATRIX_RULE } from "../matcher/run.js";
import type { FaClassification } from "../filter/classify.js";
import type {
	Boundary,
	EnrichedFinding,
	FileContentsStory,
	FindingViolation,
	Plan,
	Repair,
	Story,
	WrongActionStory,
} from "./user-report/shared/types.js";
import type { Place } from "./user-report/shared/types.js";
import { FILE_CONTENTS, WRONG_ACTION } from "./errorTypes/vocabulary/ids.js";
import { allowedActorsOf } from "./explain.js";
import {
	foundValueText,
	predicateGlobOf,
	predicateNodeOf,
} from "./predicates.js";
import type { NodeIndex } from "./nodes.js";
import type { OverviewRow } from "./types.js";

interface ReportPlace extends Place {
	readonly node: string | null;
	readonly paths: string[];
}

const wordsOfName = (name: string): string[] =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.split(/[^A-Za-z0-9]+/)
		.filter((word) => word.length > 0);

const placeOf = (path: string, node: string | null): ReportPlace => {
	const segments = path.split("/").filter((segment) => segment.length > 0);
	const fileName = segments[segments.length - 1] ?? path;
	const dot = fileName.lastIndexOf(".");
	const exts = dot > 0 ? [fileName.slice(dot + 1)] : [];
	return { node, paths: [path], path, segments, exts, fileName, words: wordsOfName(fileName) };
};

const firstSentence = (text: string, max = 72): string => {
	const trimmed = text.trim();
	if (trimmed.length === 0) return "";
	const cut = /^(.+?[.!?])(\s|$)/.exec(trimmed)?.[1] ?? trimmed;
	return cut.length > max ? `${cut.slice(0, max - 1).trim()}…` : cut;
};

const humanize = (id: string): string =>
	id
		.replace(/[-_]+/g, " ")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/^./, (character) => character.toUpperCase());

const titleFor = (args: {
	readonly ruleId: string | null;
	readonly entity: string | null;
	readonly node: string | null;
	readonly rule: string;
	readonly message: string;
}): string => firstSentence(args.message) || humanize(args.ruleId ?? args.entity ?? args.node ?? args.rule);

/** Old finding categories: rule checks are `rule`, relation violations are
 * `structure`, and the entity report family is `entity`. */
const categoryOf = (rule: string): string => {
	if (rule === ACTIONS_MATRIX_RULE) return "structure";
	return rule === "entities" ? "entity" : "rule";
};

const rankOf = (category: string): number => {
	if (category === "rule") return 0;
	return category === "entity" ? 1 : 2;
};

const importersOf = (entity: FaCompiledEntity | undefined): { nodeSlugs: string[]; globs: string[] } => {
	const nodeSlugs: string[] = [];
	const globs: string[] = [];
	const cell = entity?.actions["import"];
	for (const predicate of cell?.where ?? []) {
		const node = predicateNodeOf(predicate);
		if (node !== null && !nodeSlugs.includes(node)) nodeSlugs.push(node);
		const glob = predicateGlobOf(predicate);
		if (glob !== null && !globs.includes(glob)) globs.push(glob);
	}
	return { nodeSlugs, globs };
};

const boundaryOf = (args: {
	readonly targetNodeSlug: string;
	readonly ownerNodeSlug: string | null;
	readonly ownerPaths: readonly string[];
	readonly actors: readonly string[];
	readonly nodeIndex: NodeIndex;
}): Boundary | null => {
	const target = args.nodeIndex.summaryBySlug.get(args.targetNodeSlug);
	if (target === undefined) return null;
	const where = target.paths.join(" | ");
	const list = args.actors.filter((slug) => slug.length > 0);
	const ownerPath = args.ownerNodeSlug === null ? "" : (args.ownerPaths[0] ?? "");
	const ownerText = args.ownerNodeSlug === null ? "no declared node" : `\`${args.ownerNodeSlug}\` (${ownerPath})`;
	return {
		targetNode: target.slug,
		targetPaths: [...target.paths],
		ownerNode: args.ownerNodeSlug,
		ownerPaths: [...args.ownerPaths],
		summary: `\`${target.slug}\` (${where}) may be reached only from: ${list.length > 0 ? list.join(", ") : "—"}. This file belongs to ${ownerText}, which is not on that list.`,
		allowed: list,
	};
};

interface FindingInput {
	readonly plan: CompiledFaPlan;
	readonly rows: readonly OverviewRow[];
	readonly classification: FaClassification;
	readonly nodeIndex: NodeIndex;
}

const enrichOne = (
	row: OverviewRow,
	input: FindingInput,
	entitiesBySlug: ReadonlyMap<string, FaCompiledEntity>,
): EnrichedFinding => {
	const ownerNodeSlug = input.plan.nodes.ownerNodeOf(row.file);
	const ownerFlat = ownerNodeSlug === null ? undefined : input.nodeIndex.bySlug.get(ownerNodeSlug);
	const ownerPaths = ownerFlat === undefined ? [] : [ownerFlat.path];
	const isActions = row.rule === ACTIONS_MATRIX_RULE;
	const actorEntity = input.classification.recordEntity.get(row.recordId) ?? null;
	const relation = isActions ? foundValueText(row.verdict.found["relation"]) : "";
	const targetSymbol = isActions ? foundValueText(row.verdict.found["target"]) : "";
	const externalTarget = targetSymbol.startsWith("node_modules/") || targetSymbol.startsWith("global#");
	const targetPath = externalTarget ? targetSymbol : (targetSymbol.split("#")[0] ?? targetSymbol);
	const targetNode =
		targetSymbol.length === 0 || externalTarget ? null : input.plan.nodes.ownerNodeOf(targetPath);
	const violation: FindingViolation | null =
		isActions && relation.length > 0
			? {
					kind: relation,
					targetNode: targetNode ?? "",
					targetPath,
					line: row.line,
					destination: null,
					token: null,
				}
			: null;
	const actorSpec = actorEntity === null ? undefined : entitiesBySlug.get(actorEntity);
	const cell = isActions && actorSpec !== undefined ? actorSpec.actions[relation] : undefined;
	const actors = allowedActorsOf(cell);
	const destination = row.destination;
	const repair: Repair | null =
		row.fix !== null && row.fix.length > 0
			? {
					code: row.code !== null && row.code.length > 0 ? row.code : "rules",
					to: destination === null ? [] : [destination.node],
					from: null,
					path: destination === null ? null : destination.path,
					text: row.fix,
				}
			: null;
	const fixOptions = repair === null ? [] : [repair];
	const importers = importersOf(isActions ? actorSpec : undefined);
	const baseBefore =
		ownerNodeSlug === null ? null : placeOf(ownerPaths[0] ?? "", ownerNodeSlug);
	const before =
		baseBefore !== null && row.what.length > 0 ? placeOf(row.file, ownerNodeSlug) : baseBefore;
	const relationPlace =
		violation !== null && targetNode !== null
			? { ...placeOf(targetPath, targetNode), kind: relation, line: row.line }
			: undefined;
	const after = destination === null ? null : placeOf(destination.path, destination.node);
	const plan: Plan = {
		entity: isActions ? actorEntity : null,
		before,
		after,
		target: null,
		allowedImporters: importers.nodeSlugs,
		allowedGlobs: importers.globs,
		...(relationPlace === undefined ? {} : { relation: relationPlace }),
		...(repair === null ? {} : { repair }),
		...(repair !== null && repair.code === "remove" ? { remove: true } : {}),
	};
	let story: Story;
	if (
		isActions &&
		violation !== null &&
		ownerNodeSlug !== null &&
		targetNode !== null &&
		ownerNodeSlug !== targetNode
	) {
		const target: ReportPlace & { readonly exact: boolean } = {
			...placeOf(targetPath, targetNode),
			exact: !externalTarget,
		};
		const wrongAction: WrongActionStory = {
			type: WRONG_ACTION,
			kind: relation,
			from: ownerNodeSlug,
			to: [targetNode],
			destinations: [],
			line: row.line,
			target,
			actors: [...actors],
			token: null,
		};
		story = wrongAction;
	} else {
		const fileContents: FileContentsStory = {
			type: FILE_CONTENTS,
			from: ownerNodeSlug,
			to: [],
		};
		story = fileContents;
	}
	const boundary =
		violation !== null && targetNode !== null
			? boundaryOf({
					targetNodeSlug: targetNode,
					ownerNodeSlug,
					ownerPaths,
					actors,
					nodeIndex: input.nodeIndex,
				})
			: null;
	const key = `violation:${row.rule}:${row.branch}:${row.file}:${String(row.line)}:${row.what}`;
	return {
		file: row.file,
		line: row.line,
		what: row.what,
		rule: row.rule,
		ruleId: row.rule,
		key,
		dedupeKey: key,
		category: categoryOf(row.rule),
		title: titleFor({
			ruleId: row.rule,
			entity: isActions ? actorEntity : null,
			node: ownerNodeSlug,
			rule: row.rule,
			message: row.description,
		}),
		message: row.description,
		engineMessage: row.cli,
		fixOptions,
		errorType: isActions ? WRONG_ACTION : FILE_CONTENTS,
		ownerNode: ownerNodeSlug,
		nodeEntities: ownerFlat === undefined ? [] : [...ownerFlat.entities],
		ownerPaths: [...ownerPaths],
		entity: isActions ? actorEntity : null,
		violation,
		boundary,
		plan,
		story,
		highlight: row.highlight,
		severity: row.severity,
		branch: row.branch,
		fix: row.fix,
	};
};

/** Build the enriched findings of the run and sort them the old way. */
export const buildFindings = (input: FindingInput): EnrichedFinding[] => {
	const entitiesBySlug = new Map(input.plan.entities.map((entity) => [entity.slug, entity] as const));
	const findings = input.rows.map((row) => enrichOne(row, input, entitiesBySlug));
	return findings.sort(
		(left, right) =>
			rankOf(left.category) - rankOf(right.category) ||
			left.file.localeCompare(right.file) ||
			left.line - right.line,
	);
};
