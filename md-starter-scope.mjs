// THE SCAN SCOPE OF THIS REPOSITORY (md-starter), in ONE list.
//
// The tool ships none of it: `IGNORE_PATHS` in `ignore.ts` is empty, because the
// apps, the platform packages only they consume, the tooling scripts and every JS
// file are md-starter's decision — a published list of them hid a consumer's
// `apps/`, `scripts/` and `.js` files behind the same names.
//
// TWO CALLERS, this one constant: `eslint.products.config.mjs` hands it to the
// architecture rule (`ignores`) and to the flat config's global `ignores`, and
// `scripts/fa-ignore.mjs` prints it as the CLI's `--ignore` flags. A scan run and
// a lint run therefore look at the same files, and a new entry is added once.
//
// Every entry is a minimatch pattern against a path relative to the repo root.
export const MD_STARTER_IGNORE = [
	"apps/**",
	"packages/api/**",
	"packages/native/**",
	"packages/cli/**",
	"packages/infrastructure/**",
	"packages/stylelint/**",
	"scripts/**",
	// Every JS file, at any depth: the repo's sources are TypeScript, so a `.js`,
	// `.cjs` or `.mjs` here is a config or a build artifact, not contract code. This
	// also covers the root configs (`eslint.config.mjs`, `*.config.js`).
	"**/*.js",
	"**/*.cjs",
	"**/*.mjs",
];
