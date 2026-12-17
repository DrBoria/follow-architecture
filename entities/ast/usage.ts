"use strict";

// What ts-morph knows BEYOND the syntax tree: who uses a name, and who
// implements a shape. Both are questions about the whole project, so they are
// asked once per named candidate and only where the answer can change a verdict:
// a name nothing outside its file mentions is a name nobody needs.

// What ts-morph knows BEYOND the syntax tree was once asked here as a dead
// reference counter (`usageFact`): 0 importers. The LIVE path is
// `usageFromIndex` in `../../usage/index`, which asks the occurrence index of
// the repo's text — this module carries no answer any more.

export {};
