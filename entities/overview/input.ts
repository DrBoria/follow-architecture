"use strict";

// THE overview payload contract — the ONE description of what the Node-side
// builders produce and the browser app renders. The payload is plain JSON
// inlined into the HTML, so every shape here is plain data (no Map, no RegExp).
//
// Two layers:
//   • the BUILD inputs (`OverviewInput`) — what a run hands the collector;
//   • the PAYLOAD (`OverviewData` and its sections) — DERIVED from the one
//     producer (`collectOverviewData`), so the browser and the builder can
//     never disagree about a field. The browser imports these types only
//     (`import type`), which esbuild erases — no Node code enters the bundle.

import type { Arch } from "@md-code/follow-architecture/entities/architecture";
import type { Finding } from "@md-code/follow-architecture/entities/findings";
import type { Candidate, FileFacts } from "@md-code/follow-architecture/entities/facts";

// Everything the overview is built from — DATA, never a live project: the
// examples come from the stored records, not from syntax another run still
// holds. `architecturePath` may be absent (the config that was loaded is then
// its own label).
type OverviewInput = {
	arch: Arch;
	findings: Finding[];
	orphans: string[];
	files: string[];
	repoFiles: string[];
	repoRoot: string;
	architecturePath: string | null;
	// The stored records the examples read: one per file the run holds, with the
	// file's facts beside the classified pieces (the record's `candidates` carry
	// the entity each piece belongs to). A card shows what the RUN classified, the
	// same classification the report's verdicts are made of. The records are an
	// ITERABLE, not an array: a build streams the corpus one record at a time and
	// never holds it all, and the collector asks for each record only once.
	records: Iterable<{ rel: string; facts: FileFacts | null; candidates: Candidate[] }>;
	generatedAt?: string;
};

export type { OverviewInput };
