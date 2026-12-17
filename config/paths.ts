"use strict";

// THE PATHS FA'S CONFIG NAMES, IN ONE FORM. `config` names the architecture
// file, and every consumer — the loader in `config/architecture.ts`, the page
// that shows the file back — spells it the same way: an absolute path is taken
// as it is, a relative one is resolved against the lint root (never the process
// working directory, so a run started from any folder reads the same file).

import * as path from "node:path";

/** The architecture file a run names, spelled against the lint root. */
export const architecturePathOf = (root: string, config: string): string =>
	path.isAbsolute(config) ? config : path.resolve(root, config);
