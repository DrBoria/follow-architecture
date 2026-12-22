"use strict";

// packages/follow-architecture/report/format.ts — the FA report seam
// (fa-workflow 6; §1.2 level 3: "decision-maker/decide.ts,
// report/{format.ts,page.tsx}"): every verdict becomes one CLI diagnostic
// (`DiagnosticReportItem`, messageId `violation`) and one row of the overview
// document the restored FA view renders (`report/overview.ts`).

import type { DiagnosticReportItem } from "@md-code/eslint-plugin/rule/types";

import type { FaVerdict } from "../decision-maker/decide.js";
import type { FaFoundValue } from "../matcher/run.js";
import { createExplainContext, explainVerdict } from "./explain.js";
import { buildOverviewDocument } from "./overview.js";
import type { FaReportContext, OverviewRow, ReportStream } from "./types.js";
import type { OverviewData } from "./user-report/shared/types.js";

/** The FA message template, worded exactly as the restored FA vocabulary. */
const VIOLATION_TEMPLATE = "Architecture violation {{rule}}/{{branch}} ({{severity}}) — {{what}}: {{message}}";

/** The result of formatting the FA verdicts: CLI diagnostics and the page document. */
interface FormatFaResult {
	readonly diagnostics: readonly DiagnosticReportItem[];
	readonly htmlPayload: OverviewData;
}

const basenameOf = (fileKey: string): string => {
	const segments = fileKey.split("/");
	return segments[segments.length - 1] ?? fileKey;
};

const dirnameOf = (fileKey: string): string => {
	const cut = fileKey.lastIndexOf("/");
	return cut <= 0 ? "." : fileKey.slice(0, cut);
};

const foundText = (value: FaFoundValue): string => (Array.isArray(value) ? value.join(", ") : String(value));

/** The message text ESLint prints: the FA template with the placeholders filled. */
const messageOf = (data: Readonly<Record<string, string | number>>): string =>
	VIOLATION_TEMPLATE.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key: string) => {
		const value = data[key];
		return value === undefined ? match : String(value);
	});

/** The page severity of a verdict severity. */
const severityOf = (severity: string): "error" | "warning" =>
	severity === "warning" || severity === "warn" ? "warning" : "error";

/**
 * Format the FA verdicts into the CLI diagnostic items and the overview
 * document: location from the record metadata, `messageId = "violation"`, the
 * data payload = the branch's found values plus the record placeholders.
 */
export const formatFaReport = (
	stream: ReportStream,
	verdicts: readonly FaVerdict[],
	context: FaReportContext,
): FormatFaResult => {
	const diagnostics: DiagnosticReportItem[] = [];
	const rows: OverviewRow[] = [];
	const explainContext = createExplainContext(stream, context.classification);
	for (const verdict of verdicts) {
		const meta = stream.recordMeta(verdict.recordId);
		const fileKey = meta?.fileKey ?? verdict.fileKey;
		const line = meta?.lineStart ?? 1;
		const lineEnd = meta?.lineEnd ?? line;
		const lineCount = Math.max(1, lineEnd - line + 1);
		const basename = basenameOf(fileKey);
		const dir = dirnameOf(fileKey);
		const explained = explainVerdict(verdict, explainContext);
		const description = explained.message;
		const data: Record<string, string | number> = {
			what: verdict.what,
			file: fileKey,
			basename,
			lines: lineCount,
			dir,
			message: description,
			code: verdict.code ?? "",
		};
		for (const [key, value] of Object.entries(verdict.found)) {
			data[key] = foundText(value);
		}
		data["rule"] = verdict.rule;
		data["branch"] = verdict.branch;
		data["severity"] = verdict.severity;
		diagnostics.push({
			fileKey,
			line,
			column: 1,
			endLine: lineEnd,
			endColumn: 1,
			messageId: "violation",
			data,
		});
		rows.push({
			verdict,
			recordId: verdict.recordId,
			file: fileKey,
			line,
			lineEnd,
			what: verdict.what,
			rule: verdict.rule,
			branch: verdict.branch,
			description,
			cli: messageOf(data),
			severity: severityOf(verdict.severity),
			fix: explained.fix,
			code: verdict.code,
			highlight: explained.highlight,
			destination: explained.destination,
		});
	}

	return { diagnostics, htmlPayload: buildOverviewDocument(stream, rows, context) };
};

export { VIOLATION_TEMPLATE };
export type { FormatFaResult, ReportStream };
