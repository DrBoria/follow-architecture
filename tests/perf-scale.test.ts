import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildArchitecture } from "../main";
import { createTsProject } from "../entities/ast";
import { checkFile } from "../pipeline";

// PERF REGRESSION — follow-architecture.
//
// Guards the project-wide scan: the checker-costly references/implementations
// facts are only computed when a rule can read them, and the entity index no
// longer spread-copies its buckets. Budgets are loose — they catch an
// algorithmic regression, not CI load.
const N = 100;

const ARCH = {
	aliases: {},
	entities: [{ slug: "fn", name: "fn", infer: [{ kind: { own: { is: { equals: "FunctionDeclaration" } } } }] }],
	nodes: [{ slug: "root", name: "src", children: ["{kebab-case}"] }],
	rules: [{ id: "entity-scope-use", when: { entity: { fn: { length: { gt: 0 } } } }, report: "fn pieces exist" }],
};

// THE CORPUS IS THE TEST'S OWN. A perf run only needs a folder of real files on
// disk with work for the entity rules, so this file writes that folder itself:
// no other package's bench harness, no fixture shared across products.
const sourceOf = (index: number): string => `export function compute${index}(input: number, scale: number): number {
	let total = input * scale;
	const capped = total > 100 ? 100 : total;
	if (capped % 2 === 0) {
		total += capped;
	} else {
		total -= capped;
	}
	for (let step = 0; step < 3; step += 1) {
		total += step * scale;
	}

	return Math.round(total);
}

export function Widget${index}(props: { label: string }) {
	return (
		<div className="widget-${index}">
			<span className="widget-label">{props.label}</span>
		</div>
	);
}
`;

/** A temporary repo of `files` sources under `src/gen`, with the project marker a scan expects. */
const writeCorpus = (files: number): string => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-perf-bench-"));
	const src = path.join(dir, "src", "gen");
	fs.mkdirSync(src, { recursive: true });
	fs.writeFileSync(path.join(dir, "package.json"), '{ "name": "fa-perf-corpus", "private": true, "version": "0.0.0" }');
	fs.writeFileSync(
		path.join(dir, "tsconfig.json"),
		'{ "compilerOptions": { "jsx": "react-jsx", "target": "ES2022", "module": "CommonJS", "strict": false, "skipLibCheck": true } }',
	);
	for (let index = 0; index < files; index += 1) {
		fs.writeFileSync(path.join(src, `f${index}.tsx`), sourceOf(index));
	}

	return dir;
};

/** The absolute paths of a corpus's generated files, in stable order. */
const corpusFiles = (dir: string): string[] => {
	const src = path.join(dir, "src", "gen");

	return fs
		.readdirSync(src)
		.filter((name) => name.endsWith(".tsx") || name.endsWith(".ts"))
		.sort()
		.map((name) => path.join(src, name));
};

describe("perf — follow-architecture scan", () => {
	it("checks a corpus within a generous budget", { timeout: 240_000 }, () => {
		const corpus = writeCorpus(N);
		const arch = buildArchitecture(ARCH);
		arch.repoRoot = corpus;
		const project = createTsProject({ repoRoot: corpus, aliases: {} });
		const rels = corpusFiles(corpus).map((abs) => path.relative(corpus, abs).split(path.sep).join("/"));
		const dedupe = new Map();

		const started = Date.now();
		let findings = 0;
		for (const rel of rels) findings += checkFile(path.join(corpus, rel), arch, project, rels, dedupe).length;
		const scanMs = Date.now() - started;

		expect(findings).toBeGreaterThan(0);
		expect(scanMs).toBeLessThan(180_000);
	});
});
