"use strict";

// The document shapes the FA report's view reads: the overview payload
// (meta, stats, nodes, access graph, entities, rules, findings, file tree,
// groups) and the finding shapes it carries (plan, boundary, story, repair).

import type { FieldValue } from "./field";

type CountGroup = { key: string; count: number };

type OverviewMeta = {
	repoRoot: string;
	repoName: string;
	architecturePath: string;
	generatedAt: string;
	filesScanned: number;
	orphans: string[];
};

type OverviewStats = {
	nodes: number;
	folders: number;
	fileNodes: number;
	entities: number;
	rules: number;
	findings: number;
	filesWithFindings: number;
	edges: number;
	orphans: number;
};

type Snippet = { startLine: number; lines: string[]; truncated: boolean };

type MatchedRange = { from: number; to: number; why: string };

type EntityExample = {
	name?: string | null;
	line?: number;
	file: string;
	rank: number;
	code: Snippet | null;
	matched: MatchedRange[];
};

type EntityHome = { slug: string; paths: string[]; label?: string; labels: string[] };

type ScopeAccessor = { scope: string; segments: string[]; type?: string; entity?: string[] };

type EntityAction = {
	kind: string;
	of?: string | null;
	from: string[];
	scopeAccess: ScopeAccessor[];
};

type EntitySummary = {
	slug: string;
	name: string;
	infer: FieldValue;
	report: { message: string | null; fix: string | null };
	actions: EntityAction[];
	homes: EntityHome[];
	examples: EntityExample[];
	exampleCount: number;
};

type NodeSummary = {
	slug: string;
	name: string;
	paths: string[];
	isFile: boolean;
	parents: string[];
	children: string[];
	report: string | null;
	files: string[];
	fileCount: number;
	lineCount: number;
	exampleFile: string | null;
	sample: ({ file: string } & Snippet) | null;
	entities: string[];
	closed?: boolean;
};

type RuleCondition = { conditions: string[]; message: string | null; fix: FieldValue };

type RuleSummary = {
	id: string;
	where: string[];
	ignore: string[];
	when: string[];
	dedupeBy: string[];
	report: string | null;
	infer: RuleCondition[];
	findingCount: number;
};

type FileTreeEntry = {
	name: string;
	path: string;
	type: "dir" | "file";
	nodeSlug: string | null;
	children: FileTreeEntry[];
	files: number;
	findings: number;
};

type ObservedPlace = { file: string; line: number; sentence: string };

type AccessEdge = {
	kind: string;
	kinds: string[];
	scope: string[];
	from: string;
	to: string;
	fromPath: string;
	toPath: string;
	actor: string;
	actorPath?: string;
	actorEntities?: string[];
	actorEntity: string | null;
	subject: string;
	subjectPath?: string;
	fromEntities?: string[];
	same: boolean;
	via: string;
	target: string;
	broken?: boolean;
	brokenCount?: number;
	option?: boolean;
	count?: number;
	sample?: ObservedPlace;
	declared?: boolean;
};

type ObservedEdge = {
	kind: string;
	from: string;
	to: string;
	count: number;
	broken: number;
	sample: ObservedPlace;
};

type Unplaceable = { kind: string; targetEntity: string; who: string };

type Mention = { kind: string; targetEntity: string; targetPaths: string[] };

type GraphViolation = {
	kind: string;
	from: string;
	to: string;
	entity: string;
	file: string;
	line: number;
	title: string;
};

type EntityNode = {
	slug: string;
	name: string;
	paths: string[];
	places: string[];
	note: string | null;
	fileCount: number;
};

type Adjacency = { in: AccessEdge[]; out: AccessEdge[] };

type AccessGraph = {
	kinds: string[];
	entities: string[];
	edges: AccessEdge[];
	violations: GraphViolation[];
	unplaceable: Unplaceable[];
	mentions: Record<string, Mention[]>;
	byNode: Record<string, Adjacency>;
	entityNodes: EntityNode[];
	entityEdges: AccessEdge[];
	observed: ObservedEdge[];
};

type Place = { path: string; segments: string[]; exts: string[]; fileName: string; words: string[] };

type RepairCode =
	| "move"
	| "remove"
	| "entity"
	| "add"
	| "split"
	| "rewrite"
	| "merge"
	| "delete"
	| "declare"
	| "create"
	| "rules";

type Repair = {
	code: RepairCode | string;
	to: string[];
	from: string | null;
	path: string | null;
	text: string;
};

type StatedRepair = Partial<Repair> & { ask?: string | null; fix?: string | null };

type PlanPlace = Place;

type PlanRelation = Place & { kind: string; line: number | null };

type Plan = {
	entity: string | null;
	before: PlanPlace | null;
	after: PlanPlace | null;
	target: PlanPlace | null;
	allowedImporters: string[];
	allowedGlobs: string[];
	relation?: PlanRelation;
	repair?: Repair;
	remove?: boolean;
};

type Boundary = {
	targetNode: string;
	targetPaths: string[];
	ownerNode: string | null;
	ownerPaths: string[];
	summary: string;
	allowed: string[];
};

type RelationToken = { kind?: string; line?: number | null } & Record<string, FieldValue>;

type FindingViolation = {
	kind: string;
	targetNode: string;
	targetPath: string;
	line: number;
	destination: string | null;
	token?: RelationToken | null;
};

type FindingHighlight = { start: number; end: number; text: string; kind: string };

type StoryTarget = Place & { exact: boolean };

type Destination = {
	entity: string;
	node: string;
	path: string;
	confidence: number;
	tier: string;
	reason: string;
	signals: Record<string, number>;
	contributions: Record<string, number>;
	evidence: string[];
	thresholds: Record<string, number>;
	weights: Record<string, number>;
};

type StoryBase = { type: string; from: string | null; to: string[]; destinations?: Destination[] };

type WrongActionStory = StoryBase & {
	kind: string;
	line: number | null;
	target: StoryTarget;
	actors: string[];
	token: RelationToken | null;
};

type WrongPlacementStory = StoryBase & { shape: "move" | "split"; rule: string | null };

type UnknownEntityStory = StoryBase;

type FileContentsStory = StoryBase;

type Story = WrongActionStory | WrongPlacementStory | UnknownEntityStory | FileContentsStory;

type Described = { type: string; label: string; story: Story; message: string | null; options: Repair[] };

type EnrichedFinding = {
	file: string;
	line: number;
	what: string | null;
	rule: string;
	ruleId: string | null;
	key: string;
	dedupeKey: string;
	category: string;
	title: string;
	message: string;
	engineMessage: string;
	fixOptions: Repair[];
	errorType: string;
	ownerNode: string | null;
	nodeEntities: string[];
	ownerPaths: string[];
	entity: string | null;
	violation: FindingViolation | null;
	boundary: Boundary | null;
	plan: Plan;
	story: Story;
	highlight: FindingHighlight | null;
	severity?: string;
	branch?: string;
	fix?: string | null;
};

type OverviewData = {
	meta: OverviewMeta;
	stats: OverviewStats;
	nodes: NodeSummary[];
	access: AccessGraph;
	entities: EntitySummary[];
	rules: RuleSummary[];
	findings: EnrichedFinding[];
	fileTree: FileTreeEntry;
	groups: { byCategory: CountGroup[]; byRule: CountGroup[]; byNode: CountGroup[] };
};

export type {
	CountGroup,
	OverviewMeta,
	OverviewStats,
	OverviewData,
	Snippet,
	MatchedRange,
	EntityExample,
	EntityHome,
	EntityAction,
	EntitySummary,
	NodeSummary,
	RuleCondition,
	RuleSummary,
	FileTreeEntry,
	AccessEdge,
	ObservedEdge,
	ObservedPlace,
	Unplaceable,
	Mention,
	GraphViolation,
	EntityNode,
	Adjacency,
	AccessGraph,
	Place,
	PlanPlace,
	PlanRelation,
	Plan,
	Boundary,
	RelationToken,
	FindingViolation,
	FindingHighlight,
	StoryTarget,
	Destination,
	StoryBase,
	WrongActionStory,
	WrongPlacementStory,
	UnknownEntityStory,
	FileContentsStory,
	Story,
	Described,
	Repair,
	RepairCode,
	StatedRepair,
	ScopeAccessor,
	EnrichedFinding,
};
