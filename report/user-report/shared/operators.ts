"use strict";

// The operator vocabulary as the report reads it: which keys walk into a list,
// which say "one of them", and how a scalar operator is spelled for a reader.

const CONTAINERS = new Set(["some", "every", "none", "length", "where", "filter", "by"]);

const QUANTIFIERS = new Set(["some", "every", "none", "any"]);

const SCALAR_OPS = {
	gt: ">",
	gte: "≥",
	lt: "<",
	lte: "≤",
	equals: "=",
	in: "in",
	not: "≠",
	isSet: "is set",
	matches: "matches",
};

export { CONTAINERS, QUANTIFIERS, SCALAR_OPS };
