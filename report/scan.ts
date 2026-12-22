"use strict";

// Filesystem reads for the report document: cached file text, code snippets
// around a line and line counts. Each file is read at most once per run.

import * as fs from "node:fs";
import * as path from "node:path";

import type { Snippet } from "./user-report/shared/types.js";

/** Read-only source access rooted at the run's repository root. */
export interface SourceReader {
	readonly readText: (fileKey: string) => string | null;
	readonly snippet: (
		fileKey: string,
		line: number | null | undefined,
		options?: { readonly before?: number; readonly max?: number },
	) => Snippet | null;
	readonly lineCount: (fileKey: string) => number;
}

/**
 * Build a source reader for one run: file keys are repo-relative POSIX keys,
 * reads are cached for the lifetime of the document build, and a missing file
 * answers `null` / `0` instead of throwing.
 */
export const createSourceReader = (rootDir: string): SourceReader => {
	const cache = new Map<string, string | null>();

	const readText = (fileKey: string): string | null => {
		const cached = cache.get(fileKey);
		if (cached !== undefined) return cached;
		let text: string | null = null;
		try {
			text = fs.readFileSync(path.join(rootDir, fileKey), "utf8");
		} catch {
			text = null;
		}
		cache.set(fileKey, text);
		return text;
	};

	const snippet = (
		fileKey: string,
		line: number | null | undefined,
		options: { readonly before?: number; readonly max?: number } = {},
	): Snippet | null => {
		const text = readText(fileKey);
		if (text === null) return null;
		const { before = 0, max = 14 } = options;
		const lines = text.split("\n");
		const start = Math.max(0, (line ?? 1) - 1 - before);
		const body = lines.slice(start, start + max).map((entry) => entry.replace(/\t/g, "  "));
		while (body.length > 0 && body[body.length - 1]?.trim() === "") body.pop();
		return { startLine: start + 1, lines: body, truncated: lines.length > start + max };
	};

	const lineCount = (fileKey: string): number => {
		const text = readText(fileKey);
		return text === null ? 0 : text.split("\n").length;
	};

	return { readText, snippet, lineCount };
};
