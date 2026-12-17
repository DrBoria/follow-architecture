"use strict";

// fa's OWN ALIASES: the flat `aliases` section of `architecture.yaml` — an alias
// name and the path it stands for — normalised to the ONE spelling the
// architecture model reads. Paths are forward-slash and carry no trailing slash;
// a value that is not an object is no alias section at all.
//
// This is NOT a second copy of `@md-code/eslint-plugin/config/aliases`: the
// shared module owns the option value object and the alias-prefixed path lookup;
// this file owns only fa's YAML section, which the shared resolver never sees.

import type { FieldValue } from "@md-code/follow-architecture/utils/field";

/** A YAML alias section as the architecture model wants it: alias name → folder path. */
export const normalizeAliases = (raw: Record<string, FieldValue> | null | undefined): Record<string, string> => {
	const source = raw && typeof raw === "object" ? raw : {};

	return Object.fromEntries(Object.entries(source).map(([name, value]) => [name, String(value).replace(/\\/g, "/").replace(/\/+$/, "")]));
};
