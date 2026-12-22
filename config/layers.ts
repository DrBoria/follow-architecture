"use strict";

// packages/follow-architecture/config/layers.ts — the per-namespace layer hashes
// (§3.1; §3.3: the mechanism NamespaceLayerHashes + planNamespaceInvalidation is
// fully uniform for all four products — only the payload differs per product).
//
// FA's payload follows §3.3 "FA (base): architecture.yaml v1" — the document's
// own FA row: l1 = the capabilities, l2 = the predicate keys, l3 = the
// evaluator versions + the gates, l4 = the limits + actions. FA has no
// SCORING_VERSION: the §4 Evaluator does not go through the scoring engine.
//
// L1 (normalization) is SHARED: one codec, one hash per run, no namespace — the
// product only declares the payload (`faNormalizeLayerPayload`), the shared
// `hashNormalizeLayer` of `@md-code/utils` hashes it once, and it lives in
// `run_meta`. The FA namespace owns only L2, L3 and L4.
// `hashConfigLayer` takes one canonical payload per layer; the payload is what
// determines whether that layer had to be recomputed (§3.1).

import type { NamespaceLayerHashes, SharedLayerPayload } from "@md-code/eslint-plugin/rule/types";
import { hashConfigLayer } from "@md-code/utils/hash/layer-hash";

import { FA_NAMESPACE  } from "./schema.js";
import type {FaPolicy} from "./schema.js";

/**
 * The payload each layer is hashed over (§3.1, §3.3 "FA (base)"): the YAML
 * policy (the limits and the actions matrix content) plus the run constants
 * the layer owners declare — the versions, the framework, the capabilities,
 * the predicate key specification, the df epoch, the evaluator version and the
 * gates. l4Policy hashes the CONTENT of `limits` and `actions` (§3.1: "FA
 * policies/limits/actions of YAML"), not a version number.
 */
export interface FaLayerPayload extends FaPolicy {
	readonly normalizeVersion: number;
	readonly framework: string;
	readonly capabilities: readonly string[];
	readonly indexSpecVersion: number;
	readonly keySpec: readonly string[];
	readonly dfEpoch: number;
	readonly evaluatorVersion: number;
	readonly gates: readonly string[];
	readonly policyVersion: number;
}

/**
 * The shared L1 payload of the `fa` product (§3.1): the normalizer version, the
 * framework selection and the capabilities (which readers are enabled). It is
 * hashed by the shared `hashNormalizeLayer` of `@md-code/utils` once per run,
 * without a namespace.
 */
export const faNormalizeLayerPayload = (payload: FaLayerPayload): SharedLayerPayload => ({
	normalizeVersion: payload.normalizeVersion,
	framework: payload.framework,
	capabilities: payload.capabilities,
});

/**
 * Compute the three hashes of the L2..L4 layers for the `fa` namespace (§3.1).
 * L1 is shared and has no namespace — see `faNormalizeLayerPayload` above.
 * `payload` — the values each layer is hashed over: the product's own, without
 * defaults — the rule takes it from the rule options or from the compiled
 * architecture.yaml.
 */
export const faLayerHashes = (payload: FaLayerPayload): NamespaceLayerHashes => ({
	l2Index: hashConfigLayer(FA_NAMESPACE, "l2-index", {
		indexSpecVersion: payload.indexSpecVersion,
		keySpec: payload.keySpec,
		dfEpoch: payload.dfEpoch,
	}),
	l3Match: hashConfigLayer(FA_NAMESPACE, "l3-match", {
		evaluatorVersion: payload.evaluatorVersion,
		gates: payload.gates,
	}),
	l4Policy: hashConfigLayer(FA_NAMESPACE, "l4-policy", {
		policyVersion: payload.policyVersion,
		limits: payload.limits,
		actions: payload.actions,
	}),
});
