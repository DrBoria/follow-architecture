"use strict";

// THE SCAN SCOPE OF THE TOOL, for directories. One list, two callers: the CLI
// (`--ignore-dir` ADDS to it) and the ESLint rule (`ignoreDirs` ADDS to it), so
// a lint run and a scan run look at the same files — they used to disagree, and
// the rule's extra entries existed only because its scan was repo-wide.
//
// Every entry is a directory NAME, matched at any depth (see `walk`): generated
// output, installed dependencies and tooling/config folders, none of which is
// under the architecture contract. `utils/node/files` keeps dot-entries out by
// default; the dot folders that ARE scanned here (`.github`, `.changeset`, …)
// are listed precisely because the walk visits dot-entries for this tool.
const IGNORE_DIRS: readonly string[] = [
	"node_modules",
	".git",
	".vscode-test",
	"out",
	"dist",
	"build",
	"coverage",
	".next",
	".keystone",
	"reports",
	".turbo",
	".artifacts",
	"screenshots",
	".agent",
	".changeset",
	".github",
];

// THE SCAN SCOPE OF THE REPOSITORY. `IGNORE_DIRS` above matches a NAME at any
// depth; this list names the repo-relative places that are not under the
// architecture contract yet: the deployable apps, the platform packages only
// those apps consume, the tooling scripts and the root config files. Paths and
// globs, not names, on purpose — a folder name cannot tell `packages/native` (out
// of scope) from `packages/follow-architecture/tests/cli/` (in it).
//
// EMPTY ON PURPOSE: this is a repository's scope, not the tool's. A published
// tool that ships the scope of its own repository hides an app, a script or a JS
// file in every consumer that happens to use those names. A repo states its own
// scope in its ESLint config (the rule's `ignores`) and in its CLI run
// (`--ignore`), one list with two callers; both ADD to the defaults here.
// What stays the tool's own are the universals in `IGNORE_DIRS` above — installed
// dependencies and generated output — which mean the same everywhere.
const IGNORE_PATHS: readonly string[] = [];

export { IGNORE_DIRS, IGNORE_PATHS };
