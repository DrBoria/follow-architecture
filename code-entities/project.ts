"use strict";

// THE PROJECT-WIDE CLASSIFY PASS. A query scope may name any code entity
// (`entity.<slug>`) and read the pieces that carry it ACROSS the repo — a
// entity's object literals, for instance, live in files other than the one the
// rule is judging.
//
// Nothing here knows an entity name: the index is `slug → candidates`, and the
// literals are the object-literal places a record kept.
//
// WHERE THE ANSWERS COME FROM IS THE STORED ROWS: a build whose index holds
// the corpus already (`fa_peers`: the classified pieces per entity, `fa_facts`:
// each record's `objects` places) folds those rows into the same shape as DATA —
// rows folded by `indexFromRows` below — and the check phase never parses another
// file to read it. Nothing in this file scans the repo: no whole-repo walk, no
// parse of a folder, no reading of a file outside the question asked.

import { Node, type ObjectLiteralExpression, type SourceFile } from "ts-morph";
import { pushGroup } from "@md-code/follow-architecture/utils/group";
import type { ObjectLiteral } from "@md-code/follow-architecture/css/value/scope";
import type { Candidate, RecordObject } from "@md-code/follow-architecture/entities/facts";

// A stored row of the pieces pass, folded into the registry: the piece one file's
// classify pass left, WITH the file it was read from (`blob` is the JSON of a
// `Candidate`; `rel` names the file it lives in). The fold reads these one row at
// a time (`addPeer`), never as a list — `blob` is the biggest field of the corpus.
type PeerBlob = { entity: string; path: string; rel: string; blob: string };

// A file's stored record as the fold reads it — one record per file: the file it
// is about (`path`), the places its object literals keep (`objects`), and the
// entities the file's own reading left (`entities`), which is that file's entity
// set as the record holds it.
type StoredRecord = { path: string; objects: readonly RecordObject[]; entities: readonly string[] };

// An object literal as the index keeps it: WHERE it is, not the node itself. The
// index outlives the shard project whose syntax produced it, so it holds places
// and the literals are materialised from the asked-files project when a rule asks.
type EntityObject = { name: string; path: string; start: number };

// What the pass produces: the classified candidates per entity, and — for each
// entity — the object literals its candidates are initialised with. An object
// literal is one of those; an entity may have none (a component entity, a helper
// entity).
type ProjectEntityIndex = {
	bySlug: Map<string, Candidate[]>;
	objectsBySlug: Map<string, EntityObject[]>;
	// The entities each file's code IS — the same answer the per-file walk gives
	// (`present`), kept as data so a folder question ("what does this folder look
	// like?") is answered without parsing the folder a second time.
	entitiesByFile: Map<string, Set<string>>;
};

const emptyIndex = (): ProjectEntityIndex => ({
	bySlug: new Map(),
	objectsBySlug: new Map(),
	entitiesByFile: new Map(),
});

// Strip the wrappers that do not change a value: `(x)`, `x as T`, `x satisfies T`,
// `x!`. A literal written as `{…} satisfies SomeInterface` carries its members on
// the wrapped literal, so this is where the object node is found.
const unwrapToLiteral = (node: Node): ObjectLiteralExpression | null => {
	let current = node;
	for (;;) {
		if (
			Node.isParenthesizedExpression(current) ||
			Node.isAsExpression(current) ||
			Node.isSatisfiesExpression(current) ||
			Node.isNonNullExpression(current) ||
			Node.isTypeAssertion(current)
		) {
			current = current.getExpression();
			continue;
		}

		return Node.isObjectLiteralExpression(current) ? current : null;
	}
};

// The classified candidate a declaration's initializer belongs to: the same name
// and start line. A variable holding an object literal has one candidate whose
// `kind.initializer` is that literal, so name+line is unambiguous here.
const candidateAt = (classified: readonly Candidate[], name: string, line: number): Candidate | null =>
	classified.find((c) => c.name === name && c.lines?.[0] === line) ?? null;

// One object literal a file offers: the entity its declaration classifies as, and
// the literal's place. The node itself is not part of it — a rule that resolves CSS
// against the literal asks `materialise` for the node at that place.
type ObjectEntry = RecordObject & { path: string };

// Push an entity's object literal when the declaration's initializer is one.
// Exported default (`export default {…}`) is a declaration with the name
// `default`, so both spellings read the same way.
const addObject = (entry: {
	out: ObjectEntry[];
	classified: readonly Candidate[];
	name: string;
	line: number;
	node: ObjectLiteralExpression;
}): void => {
	const entity = candidateAt(entry.classified, entry.name, entry.line)?.entity;
	if (!entity) return;
	const node = entry.node;
	entry.out.push({ entity, name: entry.name, path: node.getSourceFile().getFilePath(), start: node.getStart() });
};

// The object-literal initializers of one file's classified candidates — the ONE
// walk both the project index and a file's record read.
const objectEntries = (sf: SourceFile, classified: readonly Candidate[]): ObjectEntry[] => {
	const out: ObjectEntry[] = [];
	for (const declaration of sf.getVariableDeclarations()) {
		const initializer = declaration.getInitializer();
		const nameNode = declaration.getNameNode();
		if (!initializer || !Node.isIdentifier(nameNode)) continue;
		const literal = unwrapToLiteral(initializer);
		if (literal)
			addObject({ out, classified, name: nameNode.getText(), line: declaration.getStartLineNumber(), node: literal });
	}
	for (const assignment of sf.getExportAssignments()) {
		const literal = unwrapToLiteral(assignment.getExpression());
		if (literal) addObject({ out, classified, name: "default", line: assignment.getStartLineNumber(), node: literal });
	}

	return out;
};

// One file's literals as its RECORD keeps them: entity, name, position. A record
// must be data only, so the path (the same for every entry) is not repeated.
const fileObjects = (sf: SourceFile | null, classified: readonly Candidate[]): RecordObject[] =>
	sf === null ? [] : objectEntries(sf, classified).map(({ entity, name, start }) => ({ entity, name, start }));

// One file's entities, as its STORED RECORD holds them: the classified names its
// own reading left (`FileRecord.facts.entities`). A record is data, so the folder
// question ("what does this folder look like?") is answered from rows without
// parsing the folder at all.
const fileEntities = (record: { facts?: { entities?: readonly string[] } | null }): string[] =>
	[...new Set(record.facts?.entities ?? [])];

// The project index, built once per run. The cache is keyed by the scanned file
// list itself, so its entry dies with the run that produced it — an index that
// outlived its run would hold the run's syntax alive (the candidates carry the
// literals they were read from).
const PROJECT_INDEX = new WeakMap<readonly string[], ProjectEntityIndex>();

// ONE piece of `fa_peers` folded into the index: decode the row, bucket it by
// its entity. `blob` is the corpus's biggest field, so the fold reads ONE row,
// decodes it, pushes the candidate, and lets it go — a list of pieces is never
// held, and the index keeps candidates only under the slug the filter asks them
// for (`entityScope` answers the filter engine).
const addPeer = (index: ProjectEntityIndex, row: PeerBlob): void => {
	const candidate = JSON.parse(row.blob) as Candidate;
	if (!candidate.entity) return;
	pushGroup(index.bySlug, candidate.entity, candidate);
};

// ONE file's stored record folded into the index: its entities seed the per-file
// set and its object literals go into `objectsBySlug`. Nothing of the record's
// candidates is read here — the record is read one file at a time and released.
const foldRecord = (index: ProjectEntityIndex, record: StoredRecord): void => {
	index.entitiesByFile.set(record.path, new Set(record.entities));
	// The record's own literals (`rel`'s `record.objects`), keyed by entity:
	// `path` names the file the literal is in, so `objectsFor` can ask for its
	// node by walking that file alone.
	for (const object of record.objects)
		pushGroup(index.objectsBySlug, object.entity, { name: object.name, path: record.path, start: object.start });
};

// The project index the INDEX holds, folded from stored rows — the DATA source of
// the check phase, folded ONE ROW AT A TIME so a corpus of pieces is never in
// memory together. `peers` are the pieces pass wrote (`fa_peers`: the classified
// pieces each entity owns, per file; `blob` is the JSON of a candidate, `rel`
// names the file the piece was read from); each row is decoded, pushed by its
// entity, and dropped. `records` are the stored records, one per file
// (`fa_facts`): each is read one at a time — its `entities` seed the per-file
// sets and its `RecordObject[]` places go into `objectsBySlug`; nothing of a
// record's own candidates is ever read here. `files` seeds the per-file entity
// sets for every file the scan owns — the records fill them in, and a file the
// records never named is a file with no classified pieces, the set left empty.
// Nothing is parsed: a piece and a place are read back as data, and the
// whole-repo syntax the scan would read is what this replaces.
const indexFromRows = (
	peers: Iterable<PeerBlob>,
	records?: Iterable<StoredRecord>,
	files?: readonly string[],
): ProjectEntityIndex => {
	const index = emptyIndex();
	for (const rel of files ?? []) index.entitiesByFile.set(rel, new Set());
	// A file's entity set is the record's own entities, whole: the peers are written
	// after this fold and carry only candidate-level entities, so they add nothing
	// here — they stay the source of `bySlug` alone.
	for (const record of records ?? []) foldRecord(index, record);
	for (const row of peers) addPeer(index, row);

	return index;
};

// The registry every whole-repo question of this process reads: the index the
// caller stored (`adoptIndex`), rebuilt when the stored rows arrive. There is no
// unindexed fallback: the whole-repo scan this replaced parsed every file before
// the first check, and the index is the only source the check answers from now.
// One answer per (root, file list) — the cache the run shares, not per file.
let registry: ProjectEntityIndex | null = null;
let registryFiles: readonly string[] | null = null;

const adoptIndex = (index: ProjectEntityIndex, files: readonly string[]): void => {
	registry = index;
	registryFiles = files;
	PROJECT_INDEX.set(files, index);
};

const projectEntityIndex = (repoFiles: string[]): ProjectEntityIndex => {
	// The registry this run adopted (stored rows folded) is the answer: the pass
	// must not run a second time. Before the adoption nothing answers: an empty
	// index, never a parse of the repo.
	if (registry && registryFiles === repoFiles) return registry;

	return emptyIndex();
};

// The `entity` scope object: entity slug → the project-wide pieces carrying it.
// A plain record so the filter engine can navigate it (`entity.<slug>`).
const entityScope = (index: ProjectEntityIndex): Record<string, Candidate[]> => Object.fromEntries(index.bySlug);

// The node behind an indexed place. NO Project is ever created here: §1.3 keeps
// the ts-morph Project solely in the worker, so a literal is materialised only
// when the run already holds the file's `SourceFile` — and that is the record
// path's own question, answered by its caller (`restoreTemplates`), not by a project
// this file builds from disk. With no project to hand over the walk, a place keeps
// its name and position only.
const materialise = (_object: EntityObject): ObjectLiteral | null => null;

// The object literals a set of entity slugs offers, de-duplicated by literal.
// The index keeps places and the node behind a place is only answerable when the
// caller hands over the file's syntax; without it the set is empty, and every rule
// that reads `resolution` names the question it cannot answer.
const objectsFor = (index: ProjectEntityIndex, slugs: readonly string[]): ObjectLiteral[] => {
	const seen = new Set<EntityObject>();
	const out: ObjectLiteral[] = [];
	for (const slug of slugs) {
		for (const object of index.objectsBySlug.get(slug) ?? []) {
			if (seen.has(object)) continue;
			seen.add(object);
			const literal = materialise(object);
			if (literal) out.push(literal);
		}
	}

	return out;
};

// The per-file entity sets of a run whose index is ALREADY built, or null before
// that: a question about a folder asks here first and parses the folder itself
// only when the index does not exist yet (a config that never needs the index
// must not be made to pay for it).
const projectEntitiesByFile = (): Map<string, Set<string>> | null =>
	registry?.entitiesByFile ?? PROJECT_INDEX.get(registryFiles ?? [])?.entitiesByFile ?? null;

export {
	projectEntityIndex,
	projectEntitiesByFile,
	entityScope,
	objectsFor,
	fileObjects,
	fileEntities,
	indexFromRows,
	adoptIndex,
};
export type { ProjectEntityIndex, EntityObject, StoredRecord };
