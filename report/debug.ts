"use strict";

// THE DEBUG REPORT — what the terminal gets when the run could not do its job.
//
// A failure of the tool is not a stack trace to be guessed from: the terminal
// shows WHAT failed (the phase), WHERE (the file, relative to the repository
// root; the key of the fact when one is known) and WHY (the message, the first
// lines of the stack), under a header that names the tool version, the mode
// (command line or the ESLint rule), the config file and the runtime — the four
// things an issue needs. Nothing else is printed: never a line of the user's
// source, never the content of the config (a project may be closed; the file
// names are enough to find the place), home directories are `~`.
//
// It is printed, not written: `pnpm lint` fails in the terminal and the report is
// right there to be pasted into an issue. Identical failures (the same phase,
// file, key and message) are printed once per process — a lint pass over a
// thousand files failing the same way is one block and a count.

import os from "node:os";
import path from "node:path";

const ISSUES_URL = "https://github.com/DrBoria/follow-architecture/issues/new?template=debug-report.md";
const MAX_STACK = 12;
const MAX_BEFORE = 12;

type Run = {
	mode: "cli" | "eslint";
	/** The config file as the run named it (relative to the repository root). */
	config?: string | null;
};

type Failure = {
	/** The step of the run that failed: `index.write`, `check`, `state`, `report.write`… */
	phase: string;
	/** The file being processed, relative to the repository root. */
	file?: string | null;
	/** The key of the fact or option involved, when known: `facts.css.templates[0]`. */
	key?: string | null;
	message: string;
	error?: unknown;
	/** The files processed before this one, last first. */
	before?: readonly string[];
};

const version = (): string => {
	try {
		// `package.json` is always in the published package; this file ships in `dist/report/`.
		const pkg = path.join(__dirname, "..", "..", "package.json") as string;

		return String((require(pkg) as { version?: string }).version ?? "unknown");
	} catch {
		return "unknown";
	}
};

const home = (text: string): string => text.replace(/\/(?:var\/)?home\/[^/\s()]+/g, "~");

const stackOf = (error: unknown): string[] => {
	const stack = error instanceof Error ? error.stack : null;

	return stack === null ? [] : stack.split("\n").slice(0, MAX_STACK).map(home);
};

const line = (label: string, value: string | null | undefined): string | null =>
	value === null || value === undefined || value === "" ? null : `${label}: ${value}`;

/** The block the terminal prints for one failure. Plain text, no colours. */
const debugBlock = (failure: Failure, run: Run): string =>
	[
		`follow-architecture ${version()} — debug report. Paste it into an issue: ${ISSUES_URL}`,
		line("mode", run.mode === "eslint" ? "eslint (the rule md-code/follow-architecture)" : "command line"),
		line("config", run.config),
		`node ${process.version} · ${process.platform} ${process.arch} · ${os.release()}`,
		line("phase", failure.phase),
		line("file", failure.file),
		line("key", failure.key),
		line("message", failure.message),
	]
		.filter((part): part is string => part !== null)
		.concat(
			stackOf(failure.error).length > 0 ? ["stack:", ...stackOf(failure.error).map((text) => `  ${text}`)] : [],
			failure.before && failure.before.length > 0 ? [`files before: ${failure.before.slice(-MAX_BEFORE).join(", ")}`] : [],
		)
		.join("\n");

const seen = new Map<string, number>();
let hooked = false;

const countKey = (failure: Failure): string => [failure.phase, failure.file ?? "", failure.key ?? "", failure.message].join("\u0000");

/** Print the failure once; identical ones that follow are counted and summed up on exit. */
const reportDebug = (failure: Failure, run: Run, write: (text: string) => void = (text) => process.stderr.write(text)): void => {
	const key = countKey(failure);
	const count = seen.get(key) ?? 0;

	if (count === 0) {
		write(`\n${debugBlock(failure, run)}\n`);
		if (!hooked) {
			hooked = true;
			process.on("exit", () => {
				const repeats = [...seen].filter(([, times]) => times > 1);

				if (repeats.length === 0) return;
				write(`\nfollow-architecture debug report: ${repeats.map(([, times]) => `${times - 1} more of the same kind`).join("; ")}\n`);
			});
		}
	}

	seen.set(key, count + 1);
};

/** The message the ESLint finding carries when the rule failed: where the details are. */
const DEBUG_POINTER = `The debug report is printed in the terminal — open an issue and paste it: ${ISSUES_URL}`;

export { debugBlock, reportDebug, DEBUG_POINTER, ISSUES_URL, version as toolVersion };
export type { Failure, Run };
