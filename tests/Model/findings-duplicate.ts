// The duplicate kind model: FA verdicts are rules, so no row carries the pair
// kind badge `duplicate`; this model answers how many such rows the page shows.

import type { ReportRobot, RobotFindingRow } from "@md-code/utils/testing";

import { readFindings } from "./findings";

/** The rows of a Findings reading whose kind badge is duplicate. */
export const duplicateRows = (rows: readonly RobotFindingRow[]): readonly RobotFindingRow[] =>
	rows.filter((row) => row.kind === "duplicate");

/** Read the duplicate rows of the Findings tab. */
export const readDuplicateRows = async (robot: ReportRobot): Promise<readonly RobotFindingRow[]> =>
	duplicateRows(await readFindings(robot));
