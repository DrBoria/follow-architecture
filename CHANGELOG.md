# Changelog

All notable changes to `@md-code/follow-architecture` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
