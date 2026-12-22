// The Summary tab model: the counters the page shows for the FA run.

import type { ReportRobot } from "@md-code/utils/testing";

/** The counters of the Summary tab by key. */
export interface SummaryReading {
	readonly counters: Readonly<Record<string, number>>;
}

/** Open the Summary tab and read its counters. */
export const readSummary = async (robot: ReportRobot): Promise<SummaryReading> => {
	await robot.openTab("summary");
	return { counters: await robot.counters() };
};
