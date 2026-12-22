// The finding-detail model of the FA report: what the detail panel shows for
// the finding a row opened on the old FA view (the single-site verdict view).

import { REPORT_TEST_IDS } from "@md-code/follow-architecture/report/page";
import type { PageModel } from "@md-code/utils/testing";

/** One open finding detail as a reader sees it and as its data states. */
export interface FindingDetail {
	readonly findingId: string;
	readonly kind: string;
	readonly severity: string;
	readonly engineMessage: string;
	readonly title: string;
	readonly rule: string;
	readonly place: string;
	readonly placePath: string;
	readonly message: string;
}

/** Read the open finding detail panel through the page model. */
export const readFindingDetail = async (model: PageModel): Promise<FindingDetail> => {
	const panel = REPORT_TEST_IDS.pairPanel;

	return {
		findingId: (await model.attribute(panel, "data-finding-id")) ?? "",
		kind: (await model.attribute(panel, "data-kind")) ?? "",
		severity: (await model.attribute(panel, "data-severity")) ?? "",
		engineMessage: (await model.attribute(panel, "data-engine-message")) ?? "",
		title: (await model.text(REPORT_TEST_IDS.pairTitle)).trim(),
		rule: (await model.text(REPORT_TEST_IDS.pairLocB)).trim(),
		place: (await model.text(REPORT_TEST_IDS.pairLocA)).trim(),
		placePath: (await model.attribute(REPORT_TEST_IDS.pairLocA, "data-path")) ?? "",
		message: (await model.text(REPORT_TEST_IDS.pairCli)).trim(),
	};
};
