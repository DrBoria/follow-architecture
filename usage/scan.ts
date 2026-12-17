import { ts } from "ts-morph";

// THE OCCURRENCE SCANNER: one file's text in, the roles each name plays out.
// Tokens, no AST, no project, no checker — the scanner is the parser's own lexer,
// so it knows a comment from a string from a template from a regex.

// One file's part of a name: the occurrences the scanner saw, split by the role
// each one plays. `declares` marks a file that owns the name at its own top level.
type Occurrences = {
	declares: boolean;
	// Value positions: `foo`, `foo(…)`, `{ foo }`, `x = foo`.
	plain: number;
	// After `.` or `?.`: `a.foo` — a member of `a`, never the name itself.
	member: number;
	// `import { foo } from …` — the checker counts the binding as a reference.
	imported: number;
	// Inside `export { … } from` — a republish: `files` counts it, `usedIn` does not.
	exported: number;
	// The declaration identifier itself is not a use.
	declared: number;
};

const empty = (): Occurrences => ({ declares: false, plain: 0, member: 0, imported: 0, exported: 0, declared: 0 });

// name → file → what that file does with the name.
type NameIndex = Map<string, Map<string, Occurrences>>;

const isDeclKeyword = (kind: ts.SyntaxKind): boolean =>
	kind === ts.SyntaxKind.FunctionKeyword ||
	kind === ts.SyntaxKind.ClassKeyword ||
	kind === ts.SyntaxKind.ConstKeyword ||
	kind === ts.SyntaxKind.LetKeyword ||
	kind === ts.SyntaxKind.VarKeyword ||
	kind === ts.SyntaxKind.InterfaceKeyword ||
	kind === ts.SyntaxKind.TypeKeyword ||
	kind === ts.SyntaxKind.EnumKeyword ||
	kind === ts.SyntaxKind.AbstractKeyword ||
	kind === ts.SyntaxKind.AsyncKeyword;

// One file's text → its occurrences. The scanner is the parser's own lexer: it
// knows a comment from a string from a template from a regex, which is the reason
// the index can be built without an AST at all.
// eslint-disable-next-line complexity, max-lines-per-function -- a token scanner is a state machine: the roles (value / member / import / export / declaration) are decided from one running cursor and the previous token, and the branches are its states.
const scanInto = (into: NameIndex, rel: string, text: string): void => {
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, text);
	const touch = (name: string): Occurrences => {
		let files = into.get(name);
		if (!files) {
			files = new Map<string, Occurrences>();
			into.set(name, files);
		}
		let found = files.get(rel);
		if (!found) {
			found = empty();
			files.set(rel, found);
		}

		return found;
	};
	let previous: ts.SyntaxKind = ts.SyntaxKind.Unknown;
	let depth = 0;
	// `export { … } from "x"`: the names between the braces, kept until `from`
	// says they are a republish. Any other token ends the guess.
	let pendingExport: string[] | null = null;
	let pendingState: "idle" | "after-export" | "in-list" | "after-close" = "idle";
	// `import { … } from` / `import x from`: the same shape, marked as a binding.
	let pendingImport: string[] | null = null;
	let importing = false;
	// The next identifier is a declaration of its own name (`function foo`).
	let declareNext = false;
	const flush = (names: string[] | null, field: "exported" | "imported"): void => {
		for (const name of names ?? []) touch(name)[field] += 1;
	};
	for (;;) {
		const kind = scanner.scan();
		if (kind === ts.SyntaxKind.EndOfFileToken) break;
		if (kind === ts.SyntaxKind.OpenBraceToken) {
			depth += 1;
			if (pendingState === "after-export") {
				pendingExport = [];
				pendingState = "in-list";
			} else if (pendingState !== "in-list") {
				flush(pendingExport, "exported");
				pendingExport = null;
				pendingState = "idle";
				flush(pendingImport, "imported");
				pendingImport = null;
				importing = false;
			}
			previous = kind;
			continue;
		}
		if (kind === ts.SyntaxKind.CloseBraceToken) {
			depth -= 1;
			if (pendingState === "in-list") pendingState = "after-close";
			previous = kind;
			continue;
		}
		if (kind === ts.SyntaxKind.ExportKeyword) {
			flush(pendingExport, "exported");
			pendingExport = null;
			pendingState = "after-export";
			declareNext = false;
			previous = kind;
			continue;
		}
		if (kind === ts.SyntaxKind.ImportKeyword) {
			importing = true;
			pendingImport = null;
			previous = kind;
			continue;
		}
		if (kind === ts.SyntaxKind.FromKeyword) {
			flush(pendingExport, "exported");
			pendingExport = null;
			pendingState = "idle";
			flush(pendingImport, "imported");
			pendingImport = null;
			importing = false;
			previous = kind;
			continue;
		}
		if (kind === ts.SyntaxKind.Identifier) {
			const name = scanner.getTokenText();
			const found = touch(name);
			if (declareNext && depth === 0) {
				found.declares = true;
				found.declared += 1;
				declareNext = false;
			} else if (pendingState === "in-list") {
				if (pendingExport !== null) pendingExport.push(name);
			} else if (pendingState === "after-export") {
				// `export const x` / `export default x`: no list, the name is a value.
				pendingState = "idle";
				if (previous === ts.SyntaxKind.DotToken || previous === ts.SyntaxKind.QuestionDotToken) found.member += 1;
				else found.plain += 1;
			} else if (importing) {
				pendingImport?.push(name);
				found.imported += 1;
				if (pendingImport === null) pendingImport = [name];
			} else if (previous === ts.SyntaxKind.DotToken || previous === ts.SyntaxKind.QuestionDotToken) {
				found.member += 1;
			} else {
				found.plain += 1;
			}
			previous = kind;
			continue;
		}
		// Anything else ends a list being guessed at (an `as` alias keeps it: the
		// LOCAL name is a binding of the imported one, and the checker names the
		// pair by the one on the left).
		if (kind !== ts.SyntaxKind.CommaToken && kind !== ts.SyntaxKind.AsKeyword) {
			if (pendingState !== "idle") {
				flush(pendingExport, "exported");
				pendingExport = null;
				pendingState = "idle";
			}
			if (pendingImport !== null || importing) {
				flush(pendingImport, "imported");
				pendingImport = null;
				importing = false;
			}
		}
		if (depth === 0 && isDeclKeyword(kind)) declareNext = true;
		else if (kind !== ts.SyntaxKind.DefaultKeyword) declareNext = false;
		previous = kind;
	}
	flush(pendingExport, "exported");
	flush(pendingImport, "imported");
};

export { scanInto };
export type { NameIndex, Occurrences };
