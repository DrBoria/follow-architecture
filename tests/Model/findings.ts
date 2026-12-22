// The Findings tab model: every verdict row the page draws for the FA run.

import type { ReportRobot, RobotFindingRow } from "@md-code/utils/testing";

/** One place as the page prints it: a name at a file line. */
export interface FindingPlace {
	readonly name: string;
	readonly path: string;
	readonly line: number;
}

/** Parse one page place cell (`name · path:line`), or `null` when it is not one. */
export const readPlace = (text: string): FindingPlace | null => {
	const match = /^(.+?) · (.+):(\d+)$/.exec(text.trim());
	if (match === null) return null;

	return { name: match[1] ?? "", path: match[2] ?? "", line: Number(match[3]) };
};

/** Open the Findings tab and read every verdict row. */
export const readFindings = async (robot: ReportRobot): Promise<readonly RobotFindingRow[]> => {
	await robot.openTab("findings");
	return robot.findings.rows();
};


