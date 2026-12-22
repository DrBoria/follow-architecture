// The FA severity test: FA verdicts carry no confidence score and no threshold —
// their severity comes from the rule report of architecture.yaml. The page must
// show the same severity and rule the CLI message prints for every verdict.

import { rmSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import {
	cleanupPageRuns,
	expectedTitleOf,
	runPageSheet,
} from "@md-code/follow-architecture/tests/Model/cli";
import { readFindings, readPlace } from "@md-code/follow-architecture/tests/Model/findings";
import { openReportPage } from "@md-code/follow-architecture/tests/Model/page";
import { readSummary } from "@md-code/follow-architecture/tests/Model/summary";

afterAll(cleanupPageRuns);

const SHEET_ID = "Duplicates/worked-example-promo";

describe("follow-architecture report severity", () => {
	it("shows the severity and rule the CLI prints for every verdict", async () => {
		const run = await runPageSheet(SHEET_ID, { htmlName: "fa-severity.html" });
		const page = await openReportPage(run.htmlPath, run.workDir);
		try {
			const summary = await readSummary(page.robot);
			const rows = await readFindings(page.robot);
			expect(run.findings.length).toBeGreaterThan(0);
			expect(rows.length).toBe(run.findings.length);

			for (const cli of run.findings) {
				expect(cli.text).toContain(`(${cli.severity})`);
				const row = rows.find(
					(item) => item.kind === cli.rule && item.kindCode === `${cli.rule}/${cli.branch}` && item.a === `${cli.path}#${cli.what}`,
				);
				expect(row, `row for ${cli.rule}/${cli.branch} at ${cli.path}:${String(cli.line)}`).toBeDefined();
				if (row === undefined) continue;
				expect(row.cellKind).toBe(cli.rule);
				expect(row.rule).toBe(cli.rule);
				expect(row.cellSeverity).toBe(cli.severity);
				expect(row.cellConfidence).toBe("—");
				expect(row.cellConfidence).not.toMatch(/undefined|NaN/);
				expect(readPlace(row.cellA)).toEqual({ name: expectedTitleOf(cli), path: cli.path, line: cli.line });
			}

			expect(summary.counters["findings"]).toBe(rows.length);
			expect(rows.filter((row) => row.cellSeverity === "error").length).toBe(
				run.findings.filter((item) => item.severity === "error").length,
			);
			expect(rows.filter((row) => row.cellSeverity === "warning").length).toBe(
				run.findings.filter((item) => item.severity === "warning").length,
			);
		} finally {
			await page.close();
			rmSync(run.workDir, { recursive: true, force: true });
		}
	});
});
