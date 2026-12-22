// The group kind model: FA verdicts are rules, so no row carries the pair kind
// badge `group`; this model answers how many such rows the page shows.

import type { ReportRobot, RobotFindingRow } from "@md-code/utils/testing";

import { readFindings } from "./findings";

/** The rows of a Findings reading whose kind badge is group. */
export const groupRows = (rows: readonly RobotFindingRow[]): readonly RobotFindingRow[] =>
	rows.filter((row) => row.kind === "group");

/** Read the group rows of the Findings tab. */
export const readGroupRows = async (robot: ReportRobot): Promise<readonly RobotFindingRow[]> =>
	groupRows(await readFindings(robot));
