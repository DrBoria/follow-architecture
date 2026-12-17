"use strict";

// The alias map the resolution walks read. The parser loads NO Project of its own:
// the worker owns the ts-morph Project (`index/worker.ts`) and hands each file's
// `SourceFile` to the normalizer, so this module holds only the map.

// The architecture's alias map.
type AliasMap = Record<string, string>;

export type { AliasMap };
