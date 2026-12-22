"use strict";

// The real repository tree of the run (only scanned files), annotated with
// the node each file belongs to and how many findings it carries.

import type { EnrichedFinding, FileTreeEntry } from "./user-report/shared/types.js";

const segmentsOf = (path: string): string[] => path.split("/").filter((segment) => segment.length > 0);

const parentOf = (path: string): string => {
	const segments = segmentsOf(path);
	segments.pop();
	return segments.join("/");
};

const emptyDir = (name: string, path: string): FileTreeEntry => ({
	name,
	path,
	type: "dir",
	nodeSlug: null,
	children: [],
	files: 0,
	findings: 0,
});

const rollUp = (dir: FileTreeEntry): void => {
	let files = 0;
	let findings = 0;
	for (const child of dir.children) {
		if (child.type === "dir") rollUp(child);
		files += child.files;
		findings += child.findings;
	}
	dir.files = files;
	dir.findings = findings;
};

const byType = (left: FileTreeEntry, right: FileTreeEntry): number => {
	if (left.type === right.type) return left.name.localeCompare(right.name);
	return left.type === "dir" ? -1 : 1;
};

const sortDir = (dir: FileTreeEntry): void => {
	dir.children.sort(byType);
	for (const child of dir.children) {
		if (child.type === "dir") sortDir(child);
	}
};

/** Build the file tree over the run's files with per-file findings counts. */
export const buildFileTree = (args: {
	readonly files: readonly string[];
	readonly findings: readonly EnrichedFinding[];
	readonly ownerOf: (fileKey: string) => string | null;
}): FileTreeEntry => {
	const findingCount = new Map<string, number>();
	for (const finding of args.findings) {
		findingCount.set(finding.file, (findingCount.get(finding.file) ?? 0) + 1);
	}
	const root = emptyDir(".", "");
	const dirs = new Map<string, FileTreeEntry>([["", root]]);

	const ensureDir = (dirPath: string): FileTreeEntry => {
		const existing = dirs.get(dirPath);
		if (existing !== undefined) return existing;
		const parent = ensureDir(parentOf(dirPath));
		const node = emptyDir(segmentsOf(dirPath).slice(-1)[0] ?? "", dirPath);
		parent.children.push(node);
		dirs.set(dirPath, node);
		return node;
	};

	for (const file of [...args.files].sort((left, right) => left.localeCompare(right))) {
		const parent = ensureDir(parentOf(file));
		parent.children.push({
			name: segmentsOf(file).slice(-1)[0] ?? "",
			path: file,
			type: "file",
			nodeSlug: args.ownerOf(file),
			children: [],
			files: 1,
			findings: findingCount.get(file) ?? 0,
		});
	}

	rollUp(root);
	sortDir(root);
	return root;
};
