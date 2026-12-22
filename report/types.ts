"use strict";

// The report document's input contracts: the stream facts the builder reads,
// one formatted verdict row, and the run context (classification + matches)
// the overview document needs beyond the verdicts themselves.

import type { SagaStreamContext } from "@md-code/eslint-plugin/rule/types";

import type { FaConfig } from "../config/schema.js";
import type { FaVerdict } from "../decision-maker/decide.js";
import type { FaClassification } from "../filter/classify.js";
import type { FaMatch } from "../matcher/run.js";
import type { FindingHighlight } from "./user-report/shared/types.js";

/** The destination a repair names, resolved from a report `fix.location` entry. */
export interface OverviewDestination {
	readonly node: string;
	readonly path: string;
}

/** The stream facts the document reads: run facts, records, edges and policy. */
export type ReportStream = Pick<
	SagaStreamContext<FaConfig>,
	"rootDir" | "indexedFileCount" | "recordMeta" | "readBlob" | "edges" | "config"
>;

/** One formatted verdict row: the CLI diagnostics plus the fields the document reads. */
export interface OverviewRow {
	readonly verdict: FaVerdict;
	readonly recordId: number;
	readonly file: string;
	readonly line: number;
	readonly lineEnd: number;
	readonly what: string;
	readonly rule: string;
	readonly branch: string;
	readonly description: string;
	readonly cli: string;
	readonly severity: "error" | "warning";
	readonly fix: string | null;
	readonly code: string | null;
	readonly highlight: FindingHighlight | null;
	readonly destination: OverviewDestination | null;
}

/** The run context the overview reads besides the formatted rows. */
export interface FaReportContext {
	readonly classification: FaClassification;
	readonly matches: readonly FaMatch[];
}
