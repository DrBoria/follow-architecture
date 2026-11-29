# Changelog

All notable changes to `@md-code/follow-architecture` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
