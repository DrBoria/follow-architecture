# Changelog

All notable changes to `@md-code/follow-architecture` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-12-23

### Changed

- Matcher action checks cache target entities per file and report access builds violation
  counts once, replacing per-edge scans/sets.

## [0.3.10] - 2026-12-22

### Fixed

- Re-released against `@md-code/eslint-plugin` `^0.0.4` so fresh installs receive the
  corrected published manifest (`@md-code/utils` `^0.0.5`, no workspace protocol).

## [0.3.9] - 2026-12-22

### Fixed

- Restored `tsconfig` option and made `reportHtmlPath` explicitly opt-in (accepts `false`).
- README rewritten for `faPlugin` + `createEslintPlugin`/`createSagaRule` wiring and current options.
- Shared shell fixes included: ESLint `ConfigArray` scope, default settings and opt-in HTML report (`@md-code/eslint-plugin` `^0.0.3`).
- Rebuilt report bundle against the updated `@md-code/components` `^0.0.6`, `@md-code/utils` `^0.0.5` and `@md-code/eslint-plugin` `^0.0.3` dependencies (includes the EdgeLayer cross-marker fix).

## [0.3.8] - 2026-12-22

### Changed

- Analyzer architecture and checks; report UI updates.
- `@md-code/components` `^0.0.5`, `@md-code/utils` `^0.0.5`, new `@md-code/eslint-plugin` `^0.0.2` dependency.

## [0.3.7] - 2026-12-06

### Changed

- Peer range `eslint` `>=8.40.0` → `>=9.30.0`: ESLint reads the analysed tree and the canon folders itself, so a consumer config that uses flat-config `basePath` needs `@eslint/config-array` 0.21, i.e. ESLint 9.30 — older versions reject the key with `Unexpected key "basePath" found`.

## [0.3.6] - 2026-12-06

### Changed

- The index run no longer holds the whole repository. **Every** run reads `chunk` files at a time (default 50) — a project of the chunk plus the repo files that chunk imports directly, dropped before the next chunk opens — so nothing about a run depends on how big the repository is. The numbers are the rule's `chunk` and `memoryBudget` options (ESLint config), `--chunk <n>` and `--memory-budget <mb>` on the command line.
- `references` (and `implementations`) are answered from the occurrence index in every run, never from a project over the whole repository: one text scan per cold run, a lookup per declaration, the answer stored in the record (`fa-usage`) and read back by a warm run. A rule about an unused export therefore reports the same thing on 5 files and on 20 000.
- The scan pass is chunked the same way: the checks of a chunk share one project, and the next chunk opens its own.
- Each chunk's records are settled to the index before the next chunk is read, so a run that dies keeps everything it finished and the next run reads only the rest. Near the memory budget (80 % of it) the run settles what it has, says so on stderr, and carries on.
- The extraction prints one progress line per chunk on stderr (`index: 1200 / 9400 files read`) and one line per settle (`index: flushed at 412 MB of 512 (index, src/a.ts) read=1200 total=9400`).
- `--files <path>` narrows the walk itself: only those paths are enumerated and read (plus the repo files they import), instead of walking the whole repository and filtering afterwards. `ignores` and `--ignore` are applied while enumerating, before any file is parsed.

### Removed

- The `usage` option and the `--usage` flag. There was only ever one answer worth trusting in a run that cannot hold the repository, and a mode whose findings depend on the machine's memory is not a mode.

### Fixed

- A run of a large repository died of memory (`Reached heap limit` / exit code 134) after reading everything and saving nothing; the work it did now survives, and the restart continues from it.
- `--index off` on a repository above the limit built the whole-repo project for every reported file: it now checks a file in a project of its own closure, as the ESLint rule already did.
- A scan of more than 20 000 files with no `--ignore` at all prints one notice on stderr naming the ESLint config — a missing scope, not a finding.

## [0.3.5] - 2026-11-29

### Changed

- The tool carries no scan scope of any repository: `IGNORE_PATHS` is empty and `IGNORE_DIRS` is `node_modules`, `.git`, `.github`. A repository states its scope in its own ESLint config.
- The plugin is a plain ESLint plugin: `configs.recommended` and `configs.with({ ignores, indexPath, overview, config })` build the flat-config block for any `eslint.config.js`; `eslint.products.config.mjs` is gone (it imported `@md-code/config` — a circle).
- A failure prints a DEBUG REPORT in the terminal (phase, file, key, message, stack, version, runtime — never source text): a fact that is not plain data is reported and skipped instead of crashing `Converting circular structure to JSON`; a crash of the rule is one finding and the block, the lint server keeps running.
- `--version` prints the package version.
- `@md-code/utils` `^0.0.3` (the Windows `EPERM` fix), `@md-code/sections` `^0.0.4`.
## [0.3.4] - 2026-11-29

### Changed

- The report bundle carries `@md-code/sections` 0.0.4: in Graph View a drawing opens at
  100 % and centred whenever its content fits the panel (it used to open at ~82 % because
  the canvas reserves a ribbon margin on both sides).
- `dist/ignore.js` is rebuilt: `IGNORE_DIRS` is the owner-edited list from 0.3.3's source
  (`node_modules`, `.git`, `.github`); the published 0.3.3 still shipped the longer list.

## [0.3.3] - 2026-11-29

### Fixed

- The scan scope is no longer someone else's repository. `IGNORE_PATHS` shipped one
  monorepo's list — `apps/**`, `packages/{api,native,cli,infrastructure,stylelint}/**`,
  `scripts/**` and every `**/*.js`, `**/*.cjs`, `**/*.mjs` — so a consumer whose `apps/`,
  `scripts/` or build output happened to carry those names had those files skipped by the
  CLI and by the rule without ever asking for it. It is now empty: the tool ships the
  universal `IGNORE_DIRS` (dependencies, generated output, tool folders) only, and a
  repository states its own scope once — the rule's `ignores` option and the CLI's
  `--ignore` flags, both ADDED to the defaults.
- README: new "Scan scope" section (defaults vs. a repository's own scope), the `ignores`
  option's default corrected to `[]`, and the per-repository example.
- `@md-code/sections` 0.0.3: the report's graph opens at 100% with the content centred
  (an empty leading column no longer inflates the canvas).

## [0.3.2] - 2026-11-29

### Added

- Entity + node model: aliases, the barrel chain and the theme-mount law.
- `class` and `entry point` entities.
- The `framework.*` namespace, and a products ESLint scope.
- Graph screen: calm ribbons and the observed relations.

### Changed

- One architecture + config hash per lint run; the products pass writes no overview.
- Lazy references and an O(k) index instead of a full walk.
- The report UI is now a section from `@md-code/sections` and its atoms are components from
  `@md-code/components`: this package keeps the data payload, the routes and the vocabulary.
- Report screens render on the design system's components; one `zIndex` contract, the CSS laws
  moved into `architecture.yaml`.
- Import specifiers no longer carry the `.js` extension.
- The README is written as a standalone npm module (`pnpm add -D`) and is tested against the
  built package.

## [0.3.0] - 2026-11-24

### Fixed

- `edgeKindCounts` now maps `countBy` rows (`{ key, count }`) to pairs correctly.

### Changed

- CodePanel matched-line wash opacity raised from `0.14` to `0.30` for legibility.
