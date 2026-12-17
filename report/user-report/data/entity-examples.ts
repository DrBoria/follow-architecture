"use strict";

// The REAL EXAMPLES on an entity card: the classified pieces the run left on each
// stored record (`record.candidates` carry the entity each piece belongs to),
// drawn with a code snippet read back from disk. No walking, no syntax — the
// cards show the classification the RUN made, not a second opinion.

import * as path from "node:path";
import { groupBy } from "@md-code/follow-architecture/utils/group";
import { snippet } from "./scan";
import { matchedRanges } from "./entity-marks";
import type { Arch } from "@md-code/follow-architecture/entities/architecture";
import type { Candidate } from "@md-code/follow-architecture/entities/facts";
import type { EntityExample } from "@md-code/follow-architecture/entities/overview/summaries";

const MAX_EXAMPLES_PER_ENTITY = 8;

// A NAMED piece beats an anonymous one as the face of an entity: anonymous
// matches are kept (they are real matches) but sorted after the named ones.
const exampleRank = (c: Candidate): number => (c.name ? 0 : 1);

// One example row from one stored, classified piece: the piece, its window, and
// the marks of its own infer. A candidate without an entity is not this card's
// to show.
const exampleOf = (c: Candidate, rel: string, ask: { repoRoot: string; arch: Arch }): EntityExample | null => {
	const entity = c.entity;
	if (!entity) return null;
	const line = c.lines?.[0] ?? 1;
	return {
		file: rel,
		line,
		name: c.name ?? "(anonymous)",
		rank: exampleRank(c),
		code: snippet(path.join(ask.repoRoot, rel), line),
		matched: matchedRanges(c, ask.arch.entities?.[entity]?.infer),
	};
};

// Named first, document order within each group; then cap. The overflow count
// stays honest: every match beyond the cap is counted, not dropped. The count
// travels BESIDE the list (the payload is JSON — a property on an array would
// serialize to nothing).
type ExampleBucket = { list: EntityExample[]; overflow: number };
const capped = (list: EntityExample[]): ExampleBucket => {
	list.sort((a, b) => a.rank - b.rank);
	if (list.length <= MAX_EXAMPLES_PER_ENTITY) return { list, overflow: 0 };
	return { list: list.slice(0, MAX_EXAMPLES_PER_ENTITY), overflow: list.length - MAX_EXAMPLES_PER_ENTITY };
};

const collectExamples = (ask: {
	arch: Arch;
	repoRoot: string;
	records: Iterable<{ rel: string; candidates: Candidate[] }>;
}): Map<string, ExampleBucket> => {
	const rows: { entity: string; example: EntityExample }[] = [];
	// One row per (entity, file, line, name): the same declaration is collected
	// twice (the `const Box = …` and the arrow it holds) and a card counts what
	// the code SHOWS, not how many node shapes the record kept.
	const seen = new Set<string>();
	const push = (entity: string, example: EntityExample): void => {
		const key = `${entity}|${example.file}|${example.line}|${example.name}`;
		if (seen.has(key)) return;
		seen.add(key);
		rows.push({ entity, example });
	};
	for (const record of ask.records) {
		for (const c of record.candidates) {
			const example = exampleOf(c, record.rel, ask);
			if (example === null) continue;
			push(c.entity ?? "", example);
		}
	}
	const buckets = groupBy(rows, (r) => r.entity);
	return new Map(buckets.map(([entity, items]) => [entity, capped(items.map((r) => r.example))]));
};

export { collectExamples };
export type { ExampleBucket };
