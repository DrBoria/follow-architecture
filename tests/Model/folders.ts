// The Nodes tab model: the declared tree the page shows for the FA run.
//
// The tree starts folded (only the roots are open), and the files of the run
// sit in the deepest declared nodes — so the reader expands the tree first and
// then reads every rendered node row with its path and file count.

import type { PageModel, ReportRobot, RobotFolder } from "@md-code/utils/testing";

/** The row's chevron: present on a parent, rotated 90deg while the node is open. */
const rowState = (
        row: { evaluate: (fn: (el: Element) => unknown) => Promise<unknown> },
): Promise<{ parent: boolean; open: boolean }> =>
        row.evaluate((el) => {
                const chevron = el.firstElementChild;
                const parent = Boolean(chevron?.textContent?.includes("▶"));
                const transform = chevron
                        ? getComputedStyle(chevron).transform
                        : "none";

                return {
                        parent,
                        open: parent && transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)",
                };
        }) as Promise<{ parent: boolean; open: boolean }>;

/** Open the Nodes tab, unfold the tree and read every node row. */
export const readFolders = async (
        robot: ReportRobot,
        model: PageModel,
): Promise<readonly RobotFolder[]> => {
        await robot.openTab("tree");
        const clicked = new Set<string>();
        for (let round = 0; round < 200; round += 1) {
                const rows = await model.findAll("folder-node");
                let expanded = false;
                for (const row of rows) {
                        const state = await rowState(row);
                        if (!state.parent || state.open) continue;
                        const path = (await row.getAttribute("data-path")) ?? "";
                        if (clicked.has(path)) continue;
                        clicked.add(path);
                        await row.click();
                        expanded = true;
                        break;
                }
                if (!expanded) break;
        }
        return robot.folders();
};
