"use strict";

// The policy of this sheet: FA has no pair sign and no threshold; the sheet's
// config only names the sheet's own `architecture.yaml` — a copy of the root
// YAML restricted to the four rules the worked example analyses (`proper-values`,
// `no-tailwind`, `one-responsibility`, `proper-documentation`, §5.3). The
// product's default policy stays the document's own.
const parser = require("@typescript-eslint/parser");
const { createSagaRule } = require("@md-code/eslint-plugin/rule/create-saga-rule");
const product = require("@md-code/follow-architecture");
const rule = createSagaRule(product.faPlugin);

module.exports = [
        {
                files: ["**/*.ts", "**/*.tsx"],
                languageOptions: {
                        parser,
                        ecmaVersion: 2022,
                        sourceType: "module",
                        parserOptions: { ecmaFeatures: { jsx: true } },
                },
                plugins: { md: { rules: { "follow-architecture": rule } } },
                settings: {
                        memory: { budgetMb: 1024, batchSize: 200 },
                        concurrency: { normalizeWorkers: 1, matchWorkers: 1, rescheduleEvery: 20 },
                },
                rules: {
                        "md/follow-architecture": [
                                "error",
                                { architecturePath: "architecture.yaml", reportHtmlPath: "report.html" },
                        ],
                },
        },
];
