import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { plugin } from "../../config";

// `exportPath` IS THE RULE OPTION'S NAME; `overview` is the spelling the seam
// shipped with. Both are valid on `configs.with()`, `exportPath` wins when both are
// given, and the reports folder a config names is also where its index lives when
// the config names no path of its own (`indexPathOf`: explicit → `<dir>/index/
// file-index.jsonl` → the tool's default).

const RULE = "md-code/follow-architecture";

const optionsOf = (withOptions: Record<string, unknown>): Record<string, unknown> => {
	const blocks = plugin.configs.with(withOptions);
	const block = blocks[blocks.length - 1];

	return block?.rules?.[RULE]?.[1] as Record<string, unknown>;
};

const CONFIG = `entities: []
rules:
  - id: unused-export
    infer:
      - references:
          usedIn:
            length:
              equals: 0
    report:
      code: add
      description: "\`{name}\` is never used"
nodes:
  - slug: root
    name: .
    children: ["**"]
`;

let made: string[] = [];
afterEach(() => {
	for (const root of made) fs.rmSync(root, { recursive: true, force: true });
	made = [];
});

const repo = (): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fa-export-path-"));
	made.push(root);
	fs.mkdirSync(path.join(root, "src"), { recursive: true });
	fs.writeFileSync(path.join(root, "architecture.yaml"), CONFIG);
	fs.writeFileSync(path.join(root, "src/a.ts"), "export const helper = (): number => 1;\n");

	return root;
};

describe("configs.with — exportPath and the index it implies", () => {
	it("takes `exportPath` as the option it writes", () => {
		expect(optionsOf({ exportPath: "reports/page.html" }).exportPath).toBe("reports/page.html");
	});

	it("still takes `overview`, the old spelling", () => {
		expect(optionsOf({ overview: "reports/page.html" }).exportPath).toBe("reports/page.html");
	});

	it("prefers `exportPath` when both are given", () => {
		expect(optionsOf({ exportPath: "reports/new.html", overview: "reports/old.html" }).exportPath).toBe("reports/new.html");
	});

	it("keeps `false` as the no-page default", () => {
		expect(optionsOf({}).exportPath).toBe(false);
	});

	it("writes no indexPath of its own: the path is resolved where the repo root is", () => {
		expect(optionsOf({ exportPath: "reports" })).not.toHaveProperty("indexPath");
	});

	it("names the exportDir-derived index in the cold message", () => {
		const root = repo();
		const file = path.join(root, "src/a.ts");
		const reports: { message: string }[] = [];
		const context = {				cwd: root,			options: [{ config: "architecture.yaml", exportPath: "reports", warmIndex: false }],
			filename: file,
			getFilename: () => file,
			report: (descriptor: { message: string }) => reports.push(descriptor),
		};
		const visitors = plugin.rules["follow-architecture"].create(context);
		if (typeof visitors.Program === "function") visitors.Program({});

		const expected = path.join(root, "reports/index/file-index.jsonl");
		expect(reports.map((report) => report.message)).toEqual([
			`the architecture index is not built or is out of date for this workspace (${expected}); run \`pnpm index:warm\` — this file is not checked until then`,
		]);
	});
});
