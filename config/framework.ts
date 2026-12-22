"use strict";

// packages/follow-architecture/config/framework.ts — the framework resolver choice (§1.6).
//
// FA reads markup through the same framework adapters as CU: the single
// framework (react / vue / angular) is passed once in the product
// configuration and selects one markup adapter from
// `@md-code/utils/normalize/markup/` (§1.6). FA creates NO framework-specific
// tables or indexes: all framework markup and styles are projected into the
// shared framework.* space, so architecture.yaml rules never mention a concrete
// framework or style dialect (§3.1 of §2, the "framework.*" line). The react
// resolver is the default the product ships with.

/**
 * The framework resolvers the product uses (§1.6): the single active framework
 * of an FA run. The concrete markup adapter arrives with the normalize stage;
 * here the choice is declared — FA is a react product, and no
 * framework-specific index is created for any other framework.
 */
export const faFrameworkResolvers = (): readonly Record<string, unknown>[] => [
	{ framework: "react" },
];
