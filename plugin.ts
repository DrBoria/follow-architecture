"use strict";

// packages/follow-architecture/plugin.ts — the FA product's self-description
// (§1.4, step 2: "the product describes itself"): the namespace, the rule meta,
// `compileConfig` (config + the shared L1 payload + the namespace layer hashes
// + the normalizer tap) and `runSaga`. Same shape as the other three products:
// one plugin, four namespaces, one core (@md-code/eslint-plugin).
//
// The YAML compiler (§4) supplies the aliases, capabilities, gates, limits and
// actions of architecture.yaml; the layer hashes (L2..L4 through `faLayerHashes`,
// L1 through `faNormalizeLayerPayload`) are computed over the compiled policy, and
// runSaga runs the same four stages as the other products.

import path from "node:path";

import type { SagaOutput, SagaRulePlugin, SagaStreamContext } from "@md-code/eslint-plugin/rule/types";
import { faNormalizerTap } from "./normalize/tap.js";
import { faPostingsOfForm } from "./normalize/keys.js";

import {
	FA_DEFAULT_CONFIG,
	FA_DEFAULT_POLICY,
	FA_META,
	FA_NAMESPACE,
} from "./config/schema.js";
import type { FaConfig, FaOptions } from "./config/schema.js";
import { faLayerHashes, faNormalizeLayerPayload } from "./config/layers.js";
import type { CompiledFaPlan } from "./config/yaml-compiler.js";
import { loadFaYaml, resolveArchitecturePath } from "./config/yaml-compiler.js";
import { classifyFaRecords } from "./filter/classify.js";
import type { FaClassification } from "./filter/classify.js";
import { runFaMatcherStage } from "./matcher/run.js";
import type { FaGateState } from "./matcher/run.js";
import { decideFa } from "./decision-maker/decide.js";
import { formatFaReport } from "./report/format.js";
import { renderReportHtml } from "@md-code/follow-architecture/report/page";
import { registerReportPageRenderer } from "@md-code/eslint-plugin/report/html";

const FA_HTML_VIEW_MODULE = "@md-code/follow-architecture/report/page";

registerReportPageRenderer(FA_HTML_VIEW_MODULE, (_viewModule, payload) => renderReportHtml(payload));

const faOptionsOf = (options: readonly FaOptions[]): FaOptions => {
	const first = options[0];
	return first === undefined ? {} : first;
};

/** The architecture path as a reader names it: relative to the root, in POSIX form. */
const architecturePathOf = (rootDir: string, resolvedPath: string): string =>
	path.relative(rootDir, resolvedPath).replace(/\\/g, "/") || path.basename(resolvedPath);

const faConfigOf = (raw: FaOptions, compiled: CompiledFaPlan, architecturePath: string): FaConfig => ({
	architecturePath,
	normalizeVersion: raw.normalizeVersion ?? FA_DEFAULT_CONFIG.normalizeVersion,
	framework: raw.framework ?? FA_DEFAULT_CONFIG.framework,
	capabilities: raw.capabilities ?? compiled.capabilities,
	indexSpecVersion: raw.indexSpecVersion ?? FA_DEFAULT_CONFIG.indexSpecVersion,
	dfEpoch: raw.dfEpoch ?? FA_DEFAULT_CONFIG.dfEpoch,
	evaluatorVersion: raw.evaluatorVersion ?? FA_DEFAULT_CONFIG.evaluatorVersion,
	gates: raw.gates ?? compiled.gates,
	limits: {
		...FA_DEFAULT_POLICY.limits,
		maxFileLines: raw.maxFileLines ?? compiled.limits.maxFileLines,
	},
	actions: raw.actions ?? compiled.actionsMatrix,
	policyVersion: FA_DEFAULT_CONFIG.policyVersion,
	plan: compiled,
});

const faPayloadOf = (config: FaConfig, keySpec: readonly string[]) => ({
	normalizeVersion: config.normalizeVersion,
	framework: config.framework,
	capabilities: config.capabilities,
	indexSpecVersion: config.indexSpecVersion,
	keySpec,
	dfEpoch: config.dfEpoch,
	evaluatorVersion: config.evaluatorVersion,
	gates: config.gates,
	policyVersion: config.policyVersion,
	limits: config.limits,
	actions: config.actions,
});

export const faPlugin: SagaRulePlugin<FaOptions, FaConfig> = {
	namespace: FA_NAMESPACE,
	meta: FA_META,
	htmlViewModule: FA_HTML_VIEW_MODULE,
	compileConfig: (options, _settings, rootDir) => {
		const raw = faOptionsOf(options);
		const resolvedPath = resolveArchitecturePath(rootDir, raw.architecturePath);
		const compiled = loadFaYaml(resolvedPath);
		const config = faConfigOf(raw, compiled, architecturePathOf(rootDir, resolvedPath));
		const payload = faPayloadOf(config, compiled.keySpec);
		return {
			config,
			tsconfig: raw.tsconfig ?? null,
			layers: faLayerHashes(payload),
			normalizeLayer: faNormalizeLayerPayload(payload),
			aliasMaps: compiled.aliases,
			normalizerTap: {
				namespace: FA_NAMESPACE,
				needsTypeChecker: true,
				extract: (file, checker, config, resolutions) => faNormalizerTap.extract(file, checker, config, resolutions),
			},
			reindexFromStream1: (_recordId: number, form: unknown, runConfig: FaConfig) =>
				faPostingsOfForm(form, runConfig),
		};
	},
	runSaga: (stream: SagaStreamContext<FaConfig>): SagaOutput => {
		const plan = stream.config.plan;
		const filtered = runFaFilterStage(stream, plan);
		stream.addDerivedKeys(filtered.derivedKeys);
		const matched = runFaMatcherStage(stream, filtered, plan.entities, plan);
		const verdicts = decideFa(stream, matched, plan);
		const { diagnostics, htmlPayload } = formatFaReport(stream, verdicts, {
			classification: filtered.classification,
			matches: matched,
		});
		return { diagnostics, htmlPayload };
	},
};

interface FaFilterStageResult extends FaGateState {
	readonly derivedKeys: FaClassification["derivedKeys"];
}

/** The FA filter stage: classification in YAML order; derived keys returned. */
const runFaFilterStage = (
	stream: SagaStreamContext<FaConfig>,
	plan: CompiledFaPlan,
): FaFilterStageResult => {
	const classification = classifyFaRecords(stream, plan.entities);
	return { classification, derivedKeys: classification.derivedKeys };
};

export type { FaConfig, FaOptions };
