"use strict";

// A source file: everything that is true about it. The entity is split by
// question, each half in its own module, re-exported here so every consumer keeps
// importing `entities/ast/file`:
//   • `./resolve`     — import resolution and "which file declares this value";
//   • `./file-facts`  — fact collection: the whole file's imports/exports/reads.
// The Project itself is the worker's (`index/worker.ts`): this product never
// creates one, so there is no loading half any more.

export {
	importNameModules,
	declaredFileOfNode,
	declaredFileOf,
	declaredFileOfType,
	declaredFileOfExpr,
	repoRelative,
	inRepo,
} from "./resolve";
export { collectFileFacts, releaseFileFacts } from "./file-facts";
export type { DeclInfo } from "./resolve";
export type { AliasMap } from "./project";
