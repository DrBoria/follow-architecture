// The FA report page as a black box: the worked-example sheet is run through
// the real ESLint CLI, the HTML the run wrote is opened in Chromium and every
// verdict row, counter, tree node and finding detail is held against the CLI
// messages and the sheet's expectation.

import { rmSync } from "node:fs";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { readSource } from "@md-code/utils/fs";
import type { RobotFindingRow } from "@md-code/utils/testing";

import {
	cleanupPageRuns,
	expectedTitleOf,
	readExpected,
	runPageSheet,
} from "@md-code/follow-architecture/tests/Model/cli";
import type { CliFinding } from "@md-code/follow-architecture/tests/Model/cli";
import { readFindings, readPlace } from "@md-code/follow-architecture/tests/Model/findings";
import { readDuplicateRows } from "@md-code/follow-architecture/tests/Model/findings-duplicate";
import { readGroupRows } from "@md-code/follow-architecture/tests/Model/findings-group";
import { readPartRows } from "@md-code/follow-architecture/tests/Model/findings-part";
import { readFolders } from "@md-code/follow-architecture/tests/Model/folders";
import { openReportPage } from "@md-code/follow-architecture/tests/Model/page";
import { readFindingDetail } from "@md-code/follow-architecture/tests/Model/pair-panel";
import { readSummary } from "@md-code/follow-architecture/tests/Model/summary";

afterAll(cleanupPageRuns);

const SHEET_ID = "Duplicates/worked-example-promo";
const HTML_NAME = "fa-worked-example-promo.html";

const rowOfCli = (rows: readonly RobotFindingRow[], cli: CliFinding): RobotFindingRow | undefined =>
	rows.find(
		(row) =>
			row.kind === cli.rule &&
			row.kindCode === `${cli.rule}/${cli.branch}` &&
			row.a === `${cli.path}#${cli.what}`,
	);

interface ReportPayload {
	readonly meta: { readonly filesScanned: number; readonly orphans: readonly string[] };
	readonly stats: {
		readonly nodes: number;
		readonly entities: number;
		readonly rules: number;
		readonly findings: number;
		readonly filesWithFindings: number;
		readonly edges: number;
	};
	readonly nodes: readonly {
		readonly slug: string;
		readonly paths: readonly string[];
		readonly files: readonly string[];
		readonly fileCount: number;
		readonly lineCount: number;
		readonly sample: { readonly file: string; readonly lines: readonly string[] } | null;
		readonly entities: readonly string[];
		readonly closed?: boolean;
	}[];
	readonly access: {
		readonly kinds: readonly string[];
		readonly entities: readonly string[];
		readonly edges: readonly unknown[];
		readonly violations: readonly unknown[];
		readonly unplaceable: readonly unknown[];
		readonly mentions: Readonly<Record<string, readonly unknown[]>>;
		readonly byNode: Readonly<Record<string, unknown>>;
		readonly entityNodes: readonly {
			readonly slug: string;
			readonly paths: readonly string[];
			readonly places: readonly string[];
		}[];
		readonly entityEdges: readonly unknown[];
		readonly observed: readonly unknown[];
	};
	readonly entities: readonly {
		readonly slug: string;
		readonly actions: readonly { readonly kind: string; readonly from: readonly string[] }[];
		readonly homes: readonly { readonly slug: string; readonly paths: readonly string[] }[];
		readonly examples: readonly {
			readonly file: string;
			readonly line?: number;
			readonly name?: string | null;
			readonly code: { readonly startLine: number; readonly lines: readonly string[] } | null;
			readonly matched: readonly unknown[];
		}[];
		readonly exampleCount: number;
	}[];
	readonly rules: readonly {
		readonly id: string;
		readonly where: readonly string[];
		readonly ignore: readonly string[];
		readonly when: readonly string[];
		readonly report: string | null;
		readonly infer: readonly {
			readonly conditions: readonly string[];
			readonly message: string | null;
			readonly fix: string | null;
		}[];
		readonly findingCount: number;
	}[];
	readonly findings: readonly {
		readonly file: string;
		readonly line: number;
		readonly what: string | null;
		readonly rule: string;
		readonly ruleId: string | null;
		readonly category: string;
		readonly title: string;
		readonly message: string;
		readonly engineMessage: string;
		readonly fixOptions: readonly { readonly code: string; readonly text: string }[];
		readonly errorType: string;
		readonly ownerNode: string | null;
		readonly nodeEntities: readonly string[];
		readonly ownerPaths: readonly string[];
		readonly violation: unknown;
		readonly story: { readonly type: string; readonly to: readonly string[] };
		readonly plan: {
			readonly before: { readonly node?: string | null; readonly paths?: readonly string[] } | null;
			readonly repair?: unknown;
		};
		readonly fix?: string | null;
		readonly highlight?: { readonly text: string; readonly start: number; readonly end: number; readonly kind: string } | null;
		readonly boundary?: unknown | null;
	}[];
	readonly fileTree: {
		readonly files: number;
		readonly children: readonly { readonly name: string; readonly type: string }[];
	};
	readonly groups: {
		readonly byCategory: readonly { readonly key: string; readonly count: number }[];
		readonly byRule: readonly { readonly key: string; readonly count: number }[];
		readonly byNode: readonly { readonly key: string; readonly count: number }[];
	};
}

const readPayload = (htmlPath: string): ReportPayload => {
	const html = readSource(htmlPath)?.text ?? "";
	const marker = '<script type="application/json" id="arch-data">';
	const start = html.indexOf(marker);
	expect(start, "the page carries the arch-data payload").toBeGreaterThan(-1);
	const jsonStart = html.indexOf(">", start) + 1;
	const end = html.indexOf("</script>", jsonStart);
	const raw: unknown = JSON.parse(html.slice(jsonStart, end));
	return raw as ReportPayload;
};

describe("follow-architecture report page", () => {
	it(`shows the verdicts of ${SHEET_ID} the CLI printed`, async () => {
		const run = await runPageSheet(SHEET_ID, { htmlName: HTML_NAME });
		const expected = readExpected(SHEET_ID);
		const page = await openReportPage(run.htmlPath, run.workDir);
		try {
			expect(await page.robot.tabs()).toEqual(["summary", "tree", "graph", "rules", "findings"]);
			expect(await page.robot.activeTab()).toBe("summary");

			const summary = await readSummary(page.robot);
			expect(summary.counters["findings"]).toBe(run.findings.length);
			expect(summary.counters["nodes"]).toBeGreaterThan(0);
			expect(summary.counters["entities"]).toBeGreaterThan(0);
			expect(summary.counters["rules"]).toBeGreaterThan(0);

			const folders = await readFolders(page.robot, page.model);
			expect(folders.length).toBeGreaterThan(0);
			expect(folders.some((folder) => folder.count > 0)).toBe(true);

			const rows = await readFindings(page.robot);
			expect(rows.length).toBe(run.findings.length);
			expect(rows.length).toBe(expected.length);
			expect(rows.filter((row) => row.cellSeverity === "error").length).toBe(
				run.findings.filter((item) => item.severity === "error").length,
			);
			expect(rows.filter((row) => row.cellSeverity === "warning").length).toBe(
				run.findings.filter((item) => item.severity === "warning").length,
			);

			for (const cli of run.findings) {
				const row = rowOfCli(rows, cli);
				expect(row, `row for ${cli.rule}/${cli.branch} at ${cli.path}:${String(cli.line)}`).toBeDefined();
				if (row === undefined) continue;
				expect(row.cellKind).toBe(cli.rule);
				expect(row.rule, "the row states the rule id").toBe(cli.rule);
				expect(row.cellSeverity).toBe(cli.severity);
				expect(row.cellConfidence).toBe("—");
				expect(row.cellConfidence).not.toMatch(/undefined|NaN/);
				expect(readPlace(row.cellA)).toEqual({ name: expectedTitleOf(cli), path: cli.path, line: cli.line });
			}

			for (const entry of expected) {
				const row = rows.find(
					(item) =>
						item.kind === entry.rule &&
						item.kindCode === `${entry.rule}/${entry.branch}` &&
						item.a === `${entry.path}#${entry.what}` &&
						(readPlace(item.cellA)?.line ?? 0) === entry.line,
				);
				expect(row, `expected ${entry.rule}/${entry.branch} at ${entry.path}:${String(entry.line)}`).toBeDefined();
				if (row === undefined) continue;
				expect(row.cellSeverity).toBe(entry.severity === "warning" || entry.severity === "warn" ? "warning" : "error");
			}

			expect(await readDuplicateRows(page.robot)).toEqual([]);
			expect(await readGroupRows(page.robot)).toEqual([]);
			expect(await readPartRows(page.robot)).toEqual([]);

			const rowKeys = rows.map((row) => `${row.kindCode}|${row.a}|${readPlace(row.cellA)?.line ?? 0}`.toLowerCase());
			expect(new Set(rowKeys).size).toBe(rowKeys.length);

			const first = rows[0];
			const firstPlace = first === undefined ? null : readPlace(first.cellA);
			const firstBranch = first === undefined ? "" : first.kindCode.slice(first.kind.length + 1);
			const firstCli =
				first === undefined || firstPlace === null
					? undefined
					: run.findings.find(
							(item) =>
								item.rule === first.kind &&
								item.branch === firstBranch &&
								item.path === firstPlace.path &&
								item.line === firstPlace.line &&
								item.what === firstPlace.name,
						);
			if (first !== undefined) {
				await first.open();
				const detail = await readFindingDetail(page.model);
				expect(detail.findingId).toBe(first.a);
				expect(detail.kind).toBe(first.kind);
				expect(detail.severity).toBe(first.cellSeverity);
				expect(detail.title).toBe(firstCli === undefined ? (firstPlace?.name ?? "") : expectedTitleOf(firstCli));
				expect(detail.rule).toBe(first.kind);
				expect(detail.place).toBe(`${firstPlace?.path ?? ""}:${firstPlace?.line ?? 0}`);
				expect(detail.placePath).toBe(firstPlace?.path ?? "");
				expect(detail.message.length).toBeGreaterThan(0);
				if (firstCli !== undefined) expect(detail.engineMessage).toBe(firstCli.text);
			}

			await page.robot.openTab("summary");
			await page.robot.screenshot("fa-summary");
			await page.robot.openTab("tree");
			await page.robot.screenshot("fa-tree");
			await page.robot.openTab("findings");
			if (first !== undefined) await first.open();
			await page.robot.screenshot("fa-findings");
			for (const name of ["fa-summary", "fa-tree", "fa-findings"]) {
				const file = path.join(run.workDir, `${name}.png`);
				const shot = readSource(file);
				expect(shot, `${name}.png exists`).not.toBeNull();
				expect(shot?.size ?? 0, `${name}.png has bytes`).toBeGreaterThan(0);
			}
			const html = readSource(run.htmlPath)?.text ?? "";
			expect(html).toContain('id="arch-data"');
			expect(html).toContain('data-report-namespace="fa"');
		} finally {
			await page.close();
			rmSync(run.workDir, { recursive: true, force: true });
		}
	});

        it(`builds the full overview document and draws it for ${SHEET_ID}`, async () => {
                const run = await runPageSheet(SHEET_ID, { htmlName: "fa-document.html" });
                const payload = readPayload(run.htmlPath);
                try {
                        expect(payload.stats.findings).toBe(run.findings.length);
                        expect(payload.stats.edges).toBe(payload.access.edges.length);
                        expect(payload.access.edges.length).toBeGreaterThan(0);
                        expect(payload.access.entityEdges.length).toBeGreaterThan(0);
                        expect(payload.stats.filesWithFindings).toBe(
                                new Set(payload.findings.map((finding) => finding.file)).size,
                        );
                        expect(payload.access.kinds.length).toBeGreaterThan(0);
                        expect(payload.access.entityNodes.length).toBe(payload.entities.length);
                        expect(payload.access.entityNodes.some((node) => node.places.length > 0)).toBe(true);

                        const nodeSlugs = new Set(payload.nodes.map((node) => node.slug));
                        expect(nodeSlugs.size).toBe(payload.nodes.length);
                        expect(payload.nodes.every((node) => node.paths.length > 0)).toBe(true);
                        expect(payload.nodes.some((node) => node.paths[0]?.includes("@md-code/") ?? false)).toBe(
                                false,
                        );
                        expect(
                                payload.nodes.some(
                                        (node) =>
                                                node.fileCount > 0 &&
                                                node.files.length > 0 &&
                                                node.lineCount > 0 &&
                                                node.sample !== null &&
                                                node.sample.lines.length > 0,
                                ),
                        ).toBe(true);
                        const molecules = payload.nodes.find((node) => node.slug === "components-molecule");
                        expect(molecules?.fileCount ?? 0).toBeGreaterThanOrEqual(3);
                        expect(molecules?.sample?.lines.join("\n") ?? "").toContain("styled.section");

                        expect(
                                payload.findings.every(
                                        (finding) => finding.ownerNode !== null && nodeSlugs.has(finding.ownerNode),
                                ),
                        ).toBe(true);
                        expect(payload.groups.byNode.length).toBeGreaterThan(0);
                        expect(payload.groups.byNode.every((group) => nodeSlugs.has(group.key))).toBe(true);
                        expect(payload.groups.byNode.some((group) => group.key === "—")).toBe(false);
                        expect(payload.groups.byCategory.length).toBeGreaterThan(0);
                        expect(payload.groups.byCategory.every((group) => ["rule", "entity", "structure"].includes(group.key))).toBe(true);
                        expect(payload.groups.byCategory.some((group) => group.key === "rule" && group.count > 0)).toBe(true);
                        expect(
                                payload.groups.byCategory.reduce((sum, group) => sum + group.count, 0),
                        ).toBe(payload.findings.length);
                        expect(
                                payload.findings.every(
                                        (finding) =>
                                                finding.ruleId !== null &&
                                                finding.message.length > 0 &&
                                                finding.title.length > 0 &&
                                                finding.nodeEntities.length > 0 &&
                                                finding.ownerPaths.length > 0 &&
                                                finding.fixOptions.length > 0 &&
                                                finding.plan.before !== null &&
                                                finding.story.type.length > 0 &&
                                                (finding.category === "rule" &&
                                                        finding.violation === null) ||
                                                (finding.category === "structure" &&
                                                        finding.violation !== null),
                                ),
                        ).toBe(true);

                        expect(
                                payload.findings.every(
                                        (finding) =>
                                                !/\{[A-Za-z0-9_]+\}/.test(finding.message) &&
                                                (finding.fix === null || finding.fix === undefined || !/\{[A-Za-z0-9_]+\}/.test(finding.fix)),
                                ),
                                "every finding placeholder is filled",
                        ).toBe(true);
                        expect(
                                payload.findings.some((finding) => finding.highlight !== null && finding.highlight !== undefined),
                                "a CSS finding carries a real highlight range",
                        ).toBe(true);
                        expect(payload.entities.every((entity) => entity.actions.length > 0)).toBe(true);
                        expect(payload.entities.some((entity) => entity.homes.length > 0)).toBe(true);
                        const withExamples = payload.entities.filter(
                                (entity) => entity.examples.length > 0 && entity.exampleCount > 0,
                        );
                        expect(withExamples.length).toBeGreaterThan(0);
                        for (const entity of withExamples) {
                                expect(entity.exampleCount).toBeGreaterThanOrEqual(entity.examples.length);
                                const example = entity.examples[0];
                                expect(example?.code?.lines.length ?? 0).toBeGreaterThan(0);
                                expect(example?.matched.length ?? 0).toBeGreaterThan(0);
                        }
                        const styleBlock = payload.entities.find((entity) => entity.slug === "styleBlock");
                        expect(styleBlock?.exampleCount ?? 0).toBeGreaterThan(0);

                        const properValues = payload.rules.find((rule) => rule.id === "proper-values");
                        expect(properValues?.findingCount ?? 0).toBeGreaterThan(0);
                        expect(properValues?.infer.every((branch) => branch.conditions.length > 0) ?? false).toBe(true);
                        expect(properValues?.where).toContain("entity atom");
                        expect(payload.fileTree.files).toBe(payload.meta.filesScanned);
                        expect(payload.fileTree.children.length).toBeGreaterThan(0);
                        expect(Object.keys(payload.access.byNode).length).toBe(payload.nodes.length);

                        const page = await openReportPage(run.htmlPath, run.workDir);
                        try {
                                await page.robot.openTab("graph");
                                const graphPanel = page.model.find("graph-panel");
                                expect(await graphPanel.locator("[data-node]").count()).toBeGreaterThan(0);
                                expect(await graphPanel.locator("[data-edge]").count()).toBeGreaterThan(0);
                                await page.robot.openTab("summary");
                                const summary = page.model.find("summary-panel");
                                const categoriesPanel = summary
                                        .locator("section")
                                        .filter({ hasText: "Findings by category" });
                                const categoryCounts = await categoriesPanel.locator("strong").allInnerTexts();
                                expect(categoryCounts.length).toBe(payload.groups.byCategory.length);
                                const summaryText = await summary.innerText();
                                for (const group of payload.groups.byCategory) {
                                        expect(summaryText).toContain(group.key);
                                        expect(categoryCounts).toContain(String(group.count));
                                }
                        } finally {
                                await page.close();
                        }
                } finally {
                        rmSync(run.workDir, { recursive: true, force: true });
                }
        });
});
