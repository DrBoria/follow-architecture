// The partial kind model: FA verdicts are rules, so no row carries the pair kind
// badge `partial`; this model answers how many such rows the page shows.

import type { ReportRobot, RobotFindingRow } from "@md-code/utils/testing";

import { readFindings } from "./findings";

/** The rows of a Findings reading whose kind badge is partial. */
export const partRows = (rows: readonly RobotFindingRow[]): readonly RobotFindingRow[] =>
	rows.filter((row) => row.kind === "partial");

/** Read the partial rows of the Findings tab. */
export const readPartRows = async (robot: ReportRobot): Promise<readonly RobotFindingRow[]> =>
	partRows(await readFindings(robot));
