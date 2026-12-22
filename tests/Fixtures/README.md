# FA reference sheets

Black-box sheets of `@md-code/follow-architecture`: each folder holds the source
files, its own `architecture.yaml` (the rule reads it from the run folder) and
`expected.json`. The runner is `tests/references.test.ts`; it runs the real
`md/follow-architecture` rule through ESLint over a copy of the folder.

## Expected shape — proposed for the owner's approval

The testing skill defines `expected.json` for CU/EU/UU, not for FA. The minimal
shape used here is:

```json
{ "findings": [ { "path": "a.ts", "line": 1, "rule": "proper-values", "branch": "d", "what": "Section", "severity": "error" } ] }
```

**Форма для FA — на утверждение владельца.** `findings: []` means silence.

## Sheets

- `Duplicates/worked-example-promo` — the worked example of `fa-workflow.md`
  §3–5 (`PromoBox`, `PromoPanel`, `PromoTag`, `promoTheme`); the expectation is
  the ten rows of §5.3.
- `Non_Duplicates/proper-values`, `Non_Duplicates/no-tailwind`,
  `Non_Duplicates/one-responsibility` — synthetic (`синтетика`) quiet sources:
  theme-driven CSS values, plain Tailwind utilities, a single-responsibility
  helper. Each is meant to leave the covered rule silent.
