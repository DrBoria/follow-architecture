"use strict";

// THE ARCHITECTURE FILE, LOADED. `architecture.yaml` (or JSON — JSON is valid
// YAML, so one parser reads both) is read, its `aliases` section normalised,
// its vocabulary checked, and every section handed to its normalizer; the
// result is the ONE typed model (`entities/architecture.ts`) the tree, the
// entities, the rules, the report and the CLI share.
//
// This file owns the sequence: parse → vocabulary → alias map → normalize →
// check. It owns no normalizer: the entity walk is `code-entities/entities`,
// the tree is `entities/tree`, a rule is `rules/normalize` — each is the owner
// of its own section, and the vocabulary check reads the key dictionary from
// `entities/schema.ts`. A file that cannot be read or parsed says which file
// in the sentence: only the path says which architecture to open.

import * as fs from "node:fs";
import * as path from "node:path";
import { pipe, map } from "remeda";
import { normalizeAliases } from "./aliases";
import { buildTree } from "@md-code/follow-architecture/entities/tree/index";
import { normalizeEntities } from "@md-code/follow-architecture/code-entities/entities";
import { normalizeRule } from "@md-code/follow-architecture/rules/normalize";
import { keyedDefs } from "@md-code/follow-architecture/utils/keyed";
import { isObj } from "@md-code/follow-architecture/utils/field";
import { SCHEMA as KEY_SCHEMA } from "@md-code/follow-architecture/entities/schema";
import * as configError from "@md-code/follow-architecture/report/configErrors";
import * as yaml from "js-yaml";
import type { Arch, RawArch, RawNode } from "@md-code/follow-architecture/entities/architecture";

// The architecture sections a config may carry, all optional. The sections view
// is taken at the boundary: the record's keys are the data the normalizers
// validate.
type ArchSections = Pick<RawArch, "nodes" | "entities" | "rules" | "aliases">;

// The nodes section as a list — the shared list-or-map walk, the same one the
// tree builder reads.
const nodesOf = (raw: RawArch): RawNode[] => keyedDefs(raw.nodes).filter((n): n is RawNode => n != null);

// Every rule id must be unique, and every entity a node names must exist — a
// typo would otherwise give a home to an entity nothing ever infers.
const checkBuilt = (arch: Pick<Arch, "rules" | "entities" | "nodes">): void => {
	const ids = arch.rules.map((i) => i.id);
	if (new Set(ids).size !== ids.length) throw configError.duplicateRuleIds(ids);
	const known = new Set(Object.keys(arch.entities));
	for (const entity of Object.keys(arch.nodes.entityHomes)) {
		if (!known.has(entity)) throw configError.nodeEntityUnknown(entity);
	}
};

// The tool's own option keys travel in the same bag as the architecture
// sections (the ESLint rule hands both). They are not sections, and are not
// shown in the section dictionary.
// The top-level keys of `architecture.yaml` that are the tool's own (not the
// architecture's own section vocabulary in `entities/schema`). Any other top
// level key not in `SCHEMA.top` or this set is an unknown top key, refused
// with `unknownTopKey`. The gone option names — `exts`, `ignoreDirs`,
// `ignoreGlobs`, `chunk`, `memoryBudget`, `exportPath` — are not here: they
// are gone from the whole package, and a YAML that carries them is caught by
// the assert below (it will not silently fall through).
const TOOL_KEYS = new Set<string>([
	"config",
	"configs",
	"similarity",
	"barrelDepth",
	"file",
	"report",
	// The architecture's own vocabulary, kept from the original:
	"include",
	"ignores",
]);

// Old vocabulary is rejected BY NAME — the reader is shown the sections and
// their meanings, never a guess at what an old key used to mean. `role` on a
// node or in a `where` entry, `codeRole` as a filter key, and `$codeRole` as a
// reference are all caught here, before any normalizer can silently ignore them.
const walkVocabulary = (value: unknown): void => {
	if (typeof value === "string") {
		if (value.includes("$codeRole")) throw configError.legacyReference({ ref: "$codeRole" });
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) walkVocabulary(item);
		return;
	}
	if (!isObj(value)) return;
	for (const [key, item] of Object.entries(value)) {
		if (key === "role") throw configError.legacyRoleKey();
		if (key === "codeRole") throw configError.legacyFilterKey();
		walkVocabulary(item);
	}
};

const assertCurrentVocabulary = (raw: RawArch): void => {
	for (const key of Object.keys(raw)) {
		if (KEY_SCHEMA.top.includes(key) || TOOL_KEYS.has(key)) continue;
		throw configError.unknownTopKey({ key });
	}
	walkVocabulary(raw);
};

// The typed model `buildArchitecture` hands back, built from the sections: the
// alias map is read ONCE, before anything that can name a place (node names,
// rule globs, `location` filters and the import resolver all ask the same
// reader, so a specifier means the same everywhere).
const buildArchitecture = (raw: ArchSections | null | undefined): Arch => {
	if (!isObj(raw)) throw configError.notAnObject();
	const config: RawArch = raw;
	assertCurrentVocabulary(config);
	if (!nodesOf(config).length) throw configError.withoutNodes();
	const aliases = normalizeAliases(config.aliases ?? {});
	const entities = config.entities ? normalizeEntities(config.entities, aliases) : {};
	const tree = buildTree(config.nodes, aliases);
	const rules = pipe(
		config.rules ?? [],
		map((i) => normalizeRule(i, new Set(Object.keys(entities)), aliases)),
	);
	const arch: Arch = {
		nodes: tree,
		entities,
		rules,
		aliases,
		// The config as written, for consumers that show it back (the overview).
		raw: config,
	};
	checkBuilt(arch);

	return arch;
};

// An architecture file is DATA — YAML or JSON. The parser's answer is plain
// data; `buildArchitecture` validates it — a non-object is not a config, and
// says so. Where the file itself is wrong — a missing comma, a tab used as
// indentation. The parser knows the position; the reader needs it, so it
// travels in the sentence.
const describeParse = (error: {
	reason?: string;
	message?: string;
	mark?: { line: number; column: number };
}): string => {
	const reason = String(error.reason ?? error.message ?? error).split("\n")[0];
	const at = error.mark ? ` (line ${error.mark.line + 1}, column ${error.mark.column + 1})` : "";

	return `${reason}${at}`;
};

const parseArchitecture = (text: string, file: string): RawArch => {
	try {
		const loaded: RawArch = yaml.load(text, { filename: file });

		return loaded;
	} catch (error) {
		const e: { reason?: string; message?: string; mark?: { line: number; column: number } } = error;
		throw configError.unparseable({ reason: describeParse(e) });
	}
};

const readConfigText = (file: string): string => {
	try {
		return fs.readFileSync(file, "utf8");
	} catch (error) {
		const e: { code?: string } = error;
		throw configError.unreadable({ code: e.code });
	}
};

// Every failure between "here is a path" and "here is a usable architecture"
// happens inside ONE call, so the file is named in ONE place: the sentence
// says what the key claims, but only the path says which architecture to open.
// A config error stays a sentence; a bug keeps its stack and never pretends to
// be about the config.
const naming = (file: string, run: () => Arch): Arch => {
	try {
		return run();
	} catch (error) {
		const e: { isConfigError?: boolean; message?: string } = error;
		if (e.isConfigError) e.message = `${e.message}\n  in ${file}`;
		throw error;
	}
};

// A config may arrive as a path or as the raw object (a config handed straight
// to a CLI call): a `file` key names a path to load; anything else is built
// from the sections it carries.
const loadArchitecture = (config: string | RawArch | null | undefined): Arch => {
	if (isObj(config) && typeof (config as RawArch).file === "string") return loadArchitecture((config as RawArch).file);
	if (typeof config !== "string") {
		const sections: ArchSections = config ?? {};

		return buildArchitecture(sections);
	}
	const file = path.resolve(process.cwd(), config);

	return naming(file, () => buildArchitecture(parseArchitecture(readConfigText(file), file)));
};

export {
	buildArchitecture,
	loadArchitecture,
	parseArchitecture,
	readConfigText,
};

export type { ArchSections };
