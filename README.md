# @md-code/follow-architecture

An ESLint rule that enforces a declarative architecture: where files may live, what they
may be named, and what they may contain. The policy is written once in
`architecture.yaml`; the rule executes its predicates and rules against the project's
entities and reports each violation with its code.

The package exports the tool description `faPlugin` (namespace `fa`); the shared shell
`@md-code/eslint-plugin` turns it into a standard ESLint v9 rule. One plugin, one
namespace, one core. The only interface is the ESLint rule: no CLI, no flags; the policy
arrives through `architecture.yaml` and the rule options below.

## Install

```sh
pnpm add -D @md-code/follow-architecture
```

| Dependency | Where | Why |
| --- | --- | --- |
| `eslint` `>=9.30.0` | peer | the rule is an ESLint v9 rule with flat-config semantics |
| `@md-code/eslint-plugin` | `dependencies` | the shared shell: session, index, storage, report, `createSagaRule`, `createEslintPlugin` |
| `@md-code/utils` | `dependencies` | shared normalization, hashing and CSR helpers |

Node `>=18`.

## Use

```js
// eslint.config.cjs
const { createEslintPlugin } = require("@md-code/eslint-plugin");
const { createSagaRule } = require("@md-code/eslint-plugin/rule/create-saga-rule");
const { faPlugin } = require("@md-code/follow-architecture");

const plugin = createEslintPlugin(
	{ name: "md-code-arch", version: "0.3.10" },
	{ "follow-architecture": createSagaRule(faPlugin) },
);

module.exports = [
	{
		files: ["**/*.{ts,tsx}"],
		plugins: { "md-code-arch": plugin },
		rules: { "md-code-arch/follow-architecture": "error" },
	},
];
```

`faPlugin` is the tool description (a `SagaRulePlugin`), not an ESLint plugin object;
there is no `require("@md-code/follow-architecture").plugin` — wire it through
`createEslintPlugin` as above. The rule id is `md-code-arch/follow-architecture`. The rule
emits messages of the form `Architecture violation rule/branch (severity) — …`; the
severity is the one you configure for the rule.

## File scope

The set of files the rule indexes and compares is decided **only by ESLint's own flat
config**: the `files` globs (brace globs and nested config objects included), the global
`ignores`, and `basePath`. The shared shell resolves the selection with ESLint's own
`ConfigArray` (`@eslint/config-array`) semantics — not a re-implementation. There is **no
rule-level `ignores` option**. When the flat config carries no `files` patterns at all,
the extension of the file ESLint is visiting is the only filter.

## HTML report

The HTML report is **opt-in** through `reportHtmlPath` (a rule option;
`context.settings.reportHtmlPath` is the plugin-level fallback). Omitted, `false`, `null`
or an empty string → **no HTML file is written at all**. A non-empty string turns the
report on: it is written atomically to that path, relative to the lint root.

## The architecture file

The policy is compiled from `architecture.yaml` at run start: entities (`infer`
predicates), rules with `where` gates, the limits a run is measured against and the
actions matrix. `architecturePath` points at it (relative paths resolve against the lint
root); the default is `architecture.yaml` in the root. The compiled plan — aliases,
capabilities, index keys, gates, limits, actions — is what the run's stages read, and the
gates, capabilities and limits in the options table below default to what the YAML
supplies.

## Options

All keys are optional; the schema rejects unknown keys (`additionalProperties: false`).
Defaults come from `FA_DEFAULT_CONFIG` / `FA_DEFAULT_POLICY` in `config/schema.ts` and the
compiled `architecture.yaml`:

| Option | Default | Meaning |
| --- | --- | --- |
| `architecturePath` | `"architecture.yaml"` (root) | path of the declarative architecture file; relative paths resolve against the lint root |
| `normalizeVersion` | `3` | version of the normalizer the L1 hash is taken over |
| `framework` | `"react"` | single project framework |
| `capabilities` | from YAML | capability constants the tap needs (defaults: compiled `architecture.yaml`) |
| `indexSpecVersion` | `1` | version of the posting/edge key specification |
| `dfEpoch` | `1` | document-frequency epoch of the index |
| `evaluatorVersion` | `1` | version of the compiled-predicate evaluator |
| `gates` | from YAML | gate rule ids (defaults: compiled `architecture.yaml`) |
| `maxFileLines` | `200` | maximum file size, in lines, a YAML rule asks for (defaults: `architecture.yaml`) |
| `actions` | from YAML | the YAML actions matrix: row = entity slug, column = relation, cell = `{ where, scopeAccess? }` (defaults: compiled `architecture.yaml`) |
| `tsconfig` | `null` | explicit tsconfig(s) for this consumer: a path, a list of paths, or `null` — the nearest `tsconfig.json` upward is used |
| `reportHtmlPath` | `false` | output path of the atomic HTML report; omitted / `false` → no report |

## Shared run settings (`context.settings`)

The shared shell reads these, all optional — omit them and the defaults apply. A present
non-finite value is an error naming the key:

| Setting | Default | Meaning |
| --- | --- | --- |
| `memory.budgetMb` | `512` | SQLite budget in MB (decides mmap size) |
| `memory.batchSize` | `200` | input ids per normalization batch |
| `concurrency.normalizeWorkers` | `2` | worker threads for the normalization phase |
| `concurrency.matchWorkers` | `4` | worker threads for the matching phase |
| `concurrency.rescheduleEvery` | `20` | Project reschedules between file batches |