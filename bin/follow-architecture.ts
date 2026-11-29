#!/usr/bin/env node
"use strict";

import { main } from "@md-code/follow-architecture/main";
import { renderConfigError } from "@md-code/follow-architecture/report/cli-report";
import { isConfigError } from "@md-code/follow-architecture/report/config-error-guard";
import { debugBlock, toolVersion } from "@md-code/follow-architecture/report/debug";

// `--version`: what an issue template asks for.
const versionAsked = (argv: readonly string[]): boolean => argv.includes("--version") || argv.includes("-v");

// The config file as the command line named it, for the debug report's header.
const configOf = (argv: readonly string[]): string | null => {
	const at = argv.indexOf("--config");

	if (at !== -1 && argv[at + 1] !== undefined) return String(argv[at + 1]);
	const inline = argv.find((arg) => arg.startsWith("--config="));

	return inline === undefined ? null : inline.slice("--config=".length);
};

// What the reader sees when the run cannot even start: one sentence naming what
// the config claims and what it may claim instead, plus the file to open. The
// same sentence reaches an editor through the ESLint rule, so the two agree.
const run = (): number => {
	const argv = process.argv.slice(2);

	if (versionAsked(argv)) {
		console.log(`@md-code/follow-architecture ${toolVersion()}`);

		return 0;
	}

	try {
		return main(argv);
	} catch (error) {
		// Both endings are output of the same tool, so both are shaped by the report
		// module: a config mistake is one sentence, a bug is the DEBUG REPORT — phase,
		// message, stack, version, runtime — printed for an issue. The marker is read by
		// the ONE guard the config-error builders export.
		const e = error instanceof Error ? error : new Error(String(error));
		if (isConfigError(e)) console.error(renderConfigError(e));
		else console.error(`\n${debugBlock({ phase: "run", message: e.message, error: e }, { mode: "cli", config: configOf(argv) })}\n`);
		return 1;
	}
};

process.exitCode = run();
