"use strict";

// The report's plain-data value model and its guards: the view reads facts and
// payload records through these helpers, so no consumer writes its own
// `typeof x === "object"` spelling.

type FieldValue = string | number | boolean | null | undefined | readonly FieldValue[] | Record<string, unknown>;

const isList = <V>(v: V): v is V & readonly FieldValue[] => Array.isArray(v);

const isObj = <V>(v: V): v is V & Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

const isRecordValue = (v: FieldValue): v is Record<string, unknown> => isObj(v);

const toList = (v: FieldValue): FieldValue[] => {
	if (v == null) return [];
	if (isList(v)) return [...v];
	return [v];
};

const ARRAY_INDEX = /^\d+$/;

const readOne = (acc: FieldValue, k: string): FieldValue => {
	if (isList(acc)) {
		if (k === "length") return acc.length;
		return ARRAY_INDEX.test(k) && Number(k) < acc.length ? acc[Number(k)] : undefined;
	}

	return isRecordValue(acc) ? (acc[k] as FieldValue) : undefined;
};

const acrossList = (acc: readonly FieldValue[], k: string): FieldValue =>
	acc.flatMap((entry) => toList(fieldOf(entry, k)));

const fieldOf = (item: FieldValue, key: string): FieldValue => {
	if (item == null) return undefined;
	if (!String(key).includes(".")) return readOne(item, key);

	return String(key)
		.split(".")
		.reduce<FieldValue>((acc, k) => {
			if (acc == null) return undefined;
			if (isList(acc) && (k === "length" || (ARRAY_INDEX.test(k) && Number(k) < acc.length))) {
				return readOne(acc, k);
			}
			if (isList(acc)) return acrossList(acc, k);

			return readOne(acc, k);
		}, item);
};

export { fieldOf, isObj, isRecordValue, isList, toList };
export type { FieldValue };
