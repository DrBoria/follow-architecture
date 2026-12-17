"use strict";

// One holder for THE GRAPH, the shared import graph, while fa uses it.
//
// The worker opens the graph once (`ensureGraph`) and both the extract phase and
// the check phase of fa's scan need it: they read the stored edge of an import
// instead of resolving the specifier again. The graph, however, is a resource —
// it owns file handles and a database — so it must not leak when a run ends or
// fails. This module holds the CURRENT graph, exactly as
// `@md-code/utils-uniqueness/entities/tree/graph-context` and
// `@md-code/component-uniqueness/playgrounds/graph-context` hold theirs, and is
// the single point where the run's `finally` clears it.
//
// What is held is the graph and the root its paths are relative to. No resolver,
// no cache of resolved modules, no second copy of any fact: a stored edge is the
// only answer. `setUsageGraph` is called before the phases start; `clearUsageGraph`
// runs in the same `finally` that closes the graph (LIFO).

import type { LandingGraph } from "@md-code/eslint-plugin/index/worker";

let graph: LandingGraph | null = null;
let root = "";

/** Publish the graph the scan must use; `scanRoot` is the root its paths are relative to. */
export const setUsageGraph = (next: LandingGraph, scanRoot: string): void => {
        graph = next;
        root = scanRoot;
};

/** Forget the graph. Called by the run's `finally`, right before `graph.close()`. */
export const clearUsageGraph = (): void => {
        graph = null;
        root = "";
};

/** The graph the scan should use, with its root, or `null` before `setUsageGraph`. */
export const usageGraphOf = (): { readonly graph: LandingGraph; readonly root: string } | null =>
	graph === null ? null : { graph, root };
