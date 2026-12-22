"use strict";

// packages/follow-architecture/report/page.tsx — the FA report's own view
// (§1.2 level 3: "decision-maker/decide.ts, report/{format.ts,page.tsx}"): the
// old FA SPA shell. It writes the root mount point, the overview document as
// the `#arch-data` JSON script and the inlined React bundle built at package
// build time by `scripts/build-report-bundle.mjs`. The core's one report writer
// (`@md-code/eslint-plugin/report/html`) wraps this markup into the page.

import { getBundle } from "./user-report/build/bundle.js";

/** The test ids the restored FA view writes: the vocabulary of its DOM. */
export const REPORT_TEST_IDS = {
	page: "report-page",
	tab: (key: string): string => `tab-${key}`,
	panel: (key: string): string => `${key}-panel`,
	counter: (key: string): string => `counter-${key}`,
	thresholds: "legend",
	tableFindings: "findings-list",
	tableFolders: "folder-tree",
	folderNode: "folder-node",
	rowFinding: "finding-row",
	cellKind: "cell-kind",
	cellSeverity: "cell-severity",
	cellA: "cell-a",
	cellB: "cell-b",
	cellConfidence: "cell-confidence",
	pairPanel: "finding-detail",
	pairTitle: "finding-detail-title",
	pairLocA: "finding-detail-place",
	pairLocB: "finding-detail-rule",
	memberSwitcher: "member-switcher",
	memberOption: "member-tab",
	memberPrev: "member-prev",
	memberNext: "member-next",
	memberLabel: "member-label",
	pairConnections: "finding-connections",
	pairConnection: "finding-connection",
	pairCli: "finding-detail-message",
	pairHighlight: "finding-highlight",
	pairDetails: "finding-details",
} as const;

/** The data attributes the restored FA view writes on the nodes a reader reads. */
export const REPORT_ATTRS = {
	id: "data-finding-id",
	findingId: "data-finding-id",
	kind: "data-kind",
	kindCode: "data-kind-code",
	category: "data-category",
	rule: "data-rule",
	severity: "data-severity",
	confidence: "data-confidence",
	a: "data-a",
	b: "data-b",
	members: "data-members",
	value: "data-value",
	path: "data-path",
	count: "data-count",
	member: "data-member",
	place: "data-path",
} as const;

/** The tabs of the restored FA report, in reading order. */
export const REPORT_TABS: readonly { readonly key: string; readonly label: string }[] = [
	{ key: "summary", label: "Overview" },
	{ key: "tree", label: "Nodes" },
	{ key: "graph", label: "Entities" },
	{ key: "rules", label: "Rules" },
	{ key: "findings", label: "Findings" },
];

/** The Summary counters of the restored FA report. */
export const REPORT_COUNTER_KEYS: readonly string[] = ["nodes", "entities", "rules", "findings"];

/** The JSON payload id the FA view's own script reads. */
const PAYLOAD_ID = "arch-data";

/** Text safe inside a `<script>` element: it can never close the tag early. */
const escapeForScript = (text: string): string => text.replace(/<\/script/gi, "<\\/script");

/** JSON safe to place inside a `<script type="application/json">` element. */
const scriptJson = (value: unknown): string => escapeForScript(JSON.stringify(value ?? null));

/**
 * Render the FA overview document to the old SPA shell: the root mount point,
 * the payload JSON script and the inlined bundle. The payload is the
 * `OverviewData` document `formatFaReport` builds; an unknown payload is
 * written as `null` and the view opens on an empty run.
 */
export const renderReportHtml = (payload: unknown): string => {
	const bundle = escapeForScript(getBundle());

	return (
		`<div id="root"></div>` +
		`<script type="application/json" id="${PAYLOAD_ID}">${scriptJson(payload)}</script>` +
		`<script>${bundle}</script>`
	);
};

export default renderReportHtml;
