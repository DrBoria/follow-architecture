"use strict";

// packages/follow-architecture/normalize/tap.ts — the FA product's tap
// (§1.2, §2.3 step 3: "one SourceFile — one normal form — four projections").
//
// The tap is a `NormalizerTap<FaConfig>`: it PROJECTS the finished normal form.
// FA reads EVERY piece the file has (functions, entities, styles, values); the
// record fields are the query paths of architecture.yaml (§4.0): kind, location,
// framework, imports, exports, exported, calls, returns, branches, assignments,
// declarations, mutable, references.usedIn, lines, name. No flat copies and no
// summary live on the record.
//
// Stream 2 — the keys `fa:infer:<path>=<value>` → blake2b64, derived from the
// compiled index key list (§4.2) against the record form by `faPostingsOfForm`
// (`./keys.ts`), the ONE place the FA keys are produced.

import type { TypeChecker } from "ts-morph";
import type { EmittedRecord, NormalizedFile, NormalizedPiece, NormalizerTap } from "@md-code/eslint-plugin/rule/types";
import { canonicalizeCssValue } from "@md-code/utils/normalize";
import type { CanonicalCssDecl, Layer1Kind } from "@md-code/utils/normalize";
import type { CanonicalEntityShape, CanonicalFunctionIR, IrStatement } from "@md-code/utils/normalize/ast";
import type { CanonicalHtmlNode, CanonicalHtmlTree } from "@md-code/utils/normalize/markup";
import type { Relation } from "@md-code/utils/normalize";

import { FA_NAMESPACE } from "@md-code/follow-architecture/config/schema";
import type { FaConfig } from "@md-code/follow-architecture/config/schema";
import { faPostingsOfForm } from "./keys.js";

// --- the record the tap emits -----------------------------------------------------

export interface FaInitializerMember {
	readonly name: string;
	readonly type?: string;
}

export interface FaInitializerFact {
	readonly is: string;
	readonly origin: string | null;
	readonly members?: readonly FaInitializerMember[];
}

export interface FaKindFact {
	readonly own: Layer1Kind["own"];
	readonly parent: Layer1Kind["parent"];
	readonly ancestors: Layer1Kind["ancestors"];
	readonly descendants: Layer1Kind["descendants"];
	readonly initializer: FaInitializerFact | null;
	readonly chain: readonly string[];
}

export interface FaFileSibling {
	readonly fileName: string;
	readonly words: readonly string[];
}

export interface FaLocationFact {
	readonly fileName: string;
	readonly path: string;
	readonly piece: string | null;
	readonly segments: readonly string[];
	readonly node: string | null;
	readonly words: readonly string[];
	readonly siblings: readonly FaFileSibling[];
	readonly files: readonly string[];
}

export interface FaJsxAttribute {
	readonly name: string;
	readonly value: string | null;
}

export interface FaJsxNode {
	readonly tag: string;
	readonly attributes: readonly FaJsxAttribute[];
}

export interface FaLinkFact {
	readonly name: string;
	readonly module: string;
}

export interface FaClassToken {
	readonly raw: string;
	readonly known: boolean;
}

export interface FaCssPiece {
	readonly kind: "text" | "expr";
	readonly text: string;
}

export interface FaCssLiteral {
	readonly kind: string;
	readonly text: string;
	readonly prop: string;
}

export interface FaResolvedValue {
	readonly value: string;
	readonly object: string | null;
	readonly valid: boolean;
}

export interface FaUnresolvedValue {
	readonly kind: string;
	readonly object: string | null;
}

export interface FaCssResolution {
	readonly resolvedValues: readonly FaResolvedValue[];
	readonly unresolved: readonly FaUnresolvedValue[];
}

export interface FaCssDeclaration {
	readonly prop: string;
	readonly rawValue: string;
	readonly pieces: readonly FaCssPiece[];
	readonly literals: readonly FaCssLiteral[];
	readonly resolution?: FaCssResolution;
}

export interface FaCssTemplate {
	readonly tag: string;
	readonly comment: string | null;
	readonly declarations: readonly FaCssDeclaration[];
	readonly literals: readonly FaCssLiteral[];
}

export interface FaFrameworkFact {
	readonly component: boolean;
	readonly css: { readonly templates: readonly FaCssTemplate[] };
	readonly jsx: readonly FaJsxNode[];
	readonly links: readonly FaLinkFact[];
	readonly props: readonly string[];
	readonly forwarded: readonly string[];
	readonly tailwind: { readonly classes: readonly FaClassToken[] };
	readonly handler: boolean;
}

export interface FaImportFact {
	readonly form: string;
	readonly source: string;
}

export interface FaExportFact {
	readonly form: string;
	readonly from: string;
	readonly typeOnly: boolean;
}

export interface FaCallFact {
	readonly action: string;
	readonly origin: string;
	readonly bare: boolean;
	readonly line: number;
}

export interface FaReturnFact {
	readonly exprKind: string | null;
	readonly exits: number;
	readonly line: number;
}

export interface FaBranchFact {
	readonly subkind: string;
	readonly line: number;
}

export interface FaAssignmentFact {
	readonly target: string;
	readonly op: string;
	readonly line: number;
}

export interface FaDeclarationFact {
	readonly name: string;
	readonly type: string | null;
	readonly initializer: { readonly is: string | null } | null;
}

/** The FA record form: exactly the query paths of architecture.yaml (§4.0). */
export interface FaRecordForm {
	readonly name: string;
	readonly lines: { readonly start: number; readonly end: number; readonly length: number };
	readonly kind: FaKindFact;
	readonly location: FaLocationFact;
	readonly framework: FaFrameworkFact;
	readonly imports: readonly FaImportFact[];
	readonly exports: readonly FaExportFact[];
	readonly exported: boolean;
	readonly calls: readonly FaCallFact[];
	readonly returns: readonly FaReturnFact[];
	readonly branches: readonly FaBranchFact[];
	readonly assignments: readonly FaAssignmentFact[];
	readonly declarations: readonly FaDeclarationFact[];
	readonly mutable: boolean;
	readonly references: { readonly usedIn: readonly string[] };
}

/** The field name architecture.yaml uses to read the file's piece set. */
export const FILE_PIECE_SET_FIELD = "fileEntities";

/** One piece view of the file-level rule (the file's piece set). */
export interface FaPieceView extends FaRecordForm {
	readonly entity?: string;
}

/** The record view the matcher reads: the tap form plus runSaga-merged facts. */
export interface FaRecordView extends FaRecordForm {
	readonly entity?: string;
	readonly entities: readonly string[];
	readonly [FILE_PIECE_SET_FIELD]: readonly FaPieceView[];
}

export interface FaEmittedRecord extends EmittedRecord {
	readonly stream1Form: FaRecordForm;
}

// --- generic helpers ---------------------------------------------------------------

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The file name without its last extension: `PromoBox.tsx` → `PromoBox`. */
export const fileBaseName = (fileKey: string): string => {
	const segments = fileKey.split("/");
	const last = segments[segments.length - 1] ?? fileKey;
	const dot = last.lastIndexOf(".");
	return dot > 0 ? last.slice(0, dot) : last;
};

/** The words of a file name: `PromoBox` → [`Promo`, `Box`]. */
export const wordsOf = (name: string): string[] =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.split(/[^A-Za-z0-9]+/)
		.filter((word) => word.length > 0);

/** One segment of a CSS value: literal text or a template hole (raw inner text). */
export interface FaValueSegment {
	readonly kind: "text" | "expr";
	readonly text: string;
}

/** Split a declaration's raw value at `${…}` / `#{…}` hole boundaries. */
export const valueSegmentsOf = (rawValue: string): readonly FaValueSegment[] => {
	const segments: FaValueSegment[] = [];
	let cursor = 0;
	let textStart = 0;
	while (cursor < rawValue.length) {
		const marker = rawValue[cursor];
		const isHole = (marker === "$" || marker === "#") && rawValue[cursor + 1] === "{";
		if (!isHole) {
			cursor += 1;
			continue;
		}
		if (cursor > textStart) segments.push({ kind: "text", text: rawValue.slice(textStart, cursor) });
		let depth = 1;
		let end = cursor + 2;
		while (end < rawValue.length && depth > 0) {
			const ch = rawValue[end];
			if (ch === "{") depth += 1;
			else if (ch === "}") depth -= 1;
			end += 1;
		}
		const inner = rawValue.slice(cursor + 2, depth === 0 ? end - 1 : end);
		segments.push({ kind: "expr", text: inner });
		cursor = end;
		textStart = end;
	}
	if (textStart < rawValue.length) segments.push({ kind: "text", text: rawValue.slice(textStart) });
	return segments.filter((segment) => segment.kind === "expr" || segment.text.length > 0);
};

const outerParenthesesBalanced = (text: string): boolean => {
	let depth = 0;
	for (let index = 0; index < text.length; index += 1) {
		const ch = text[index];
		if (ch === "(") depth += 1;
		else if (ch === ")") {
			depth -= 1;
			if (depth === 0 && index < text.length - 1) return false;
		}
	}
	return depth === 0;
};

/** The expression a hole reads: the arrow body when the hole is a callback, unwrapped. */
export const normalizedExprText = (inner: string): string => {
	let expr = inner.trim();
	const arrow = expr.lastIndexOf("=>");
	if (arrow !== -1) expr = expr.slice(arrow + 2).trim();
	while (expr.startsWith("(") && expr.endsWith(")") && outerParenthesesBalanced(expr)) {
		expr = expr.slice(1, -1).trim();
	}
	return expr;
};

const valuePiecesOf = (rawValue: string): FaCssPiece[] => {
	const segments = valueSegmentsOf(rawValue);
	if (!segments.some((segment) => segment.kind === "expr")) {
		return rawValue.length === 0 ? [] : [{ kind: "text", text: rawValue }];
	}
	const substituted = segments
		.map((segment) => (segment.kind === "text" ? segment.text : normalizedExprText(segment.text)))
		.join("");
	const pieces: FaCssPiece[] = [];
	let expressionAdded = false;
	for (const segment of segments) {
		if (segment.kind === "text") {
			if (segment.text.length > 0) pieces.push({ kind: "text", text: segment.text });
		} else if (!expressionAdded) {
			// The expression as a whole — arithmetic inside or around the hole stays visible.
			pieces.push({ kind: "expr", text: substituted });
			expressionAdded = true;
		}
	}
	return pieces;
};

const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9";
const isHexDigit = (ch: string): boolean =>
	isDigit(ch) || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
const isAsciiLetter = (ch: string): boolean => (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z");
const isWordChar = (ch: string): boolean => isAsciiLetter(ch) || isDigit(ch) || ch === "_";

/** `#[0-9a-fA-F]{3,8}\b` at `start`: returns the token text or null. */
const hexColorAt = (text: string, start: number): string | null => {
	let index = start + 1;
	while (index < text.length && isHexDigit(text.charAt(index)) && index - start - 1 < 8) index += 1;
	if (index - start - 1 < 3) return null;
	if (index < text.length && isWordChar(text.charAt(index))) return null;
	return text.slice(start, index);
};

/** `-?(?:\d+\.\d+|\.\d+|\d+)(?:[a-zA-Z]+|%)?` at `start`: returns the token text or null. */
const numericLiteralAt = (text: string, start: number): string | null => {
	let index = start;
	if (text.charAt(index) === "-") index += 1;
	if (isDigit(text.charAt(index))) {
		while (isDigit(text.charAt(index))) index += 1;
		if (text.charAt(index) === "." && isDigit(text.charAt(index + 1))) {
			index += 1;
			while (isDigit(text.charAt(index))) index += 1;
		}
	} else if (text.charAt(index) === "." && isDigit(text.charAt(index + 1))) {
		index += 1;
		while (isDigit(text.charAt(index))) index += 1;
	} else {
		return null;
	}
	if (text.charAt(index) === "%") {
		index += 1;
	} else {
		while (isAsciiLetter(text.charAt(index))) index += 1;
	}
	return text.slice(start, index);
};

/** CSS literal tokens of a text segment: hex colours and numbers with an optional unit. */
const literalTokensIn = (text: string): readonly string[] => {
	const tokens: string[] = [];
	let index = 0;
	while (index < text.length) {
		const ch = text.charAt(index);
		if (ch === "#") {
			const hex = hexColorAt(text, index);
			if (hex !== null) {
				tokens.push(hex);
				index += hex.length;
				continue;
			}
		}
		const numeric = numericLiteralAt(text, index);
		if (numeric !== null) {
			tokens.push(numeric);
			index += numeric.length;
			continue;
		}
		index += 1;
	}
	return tokens;
};

const literalsOfDeclaration = (decl: CanonicalCssDecl): FaCssLiteral[] => {
	const literals: FaCssLiteral[] = [];
	for (const segment of valueSegmentsOf(decl.rawText)) {
		if (segment.kind !== "text") continue;
		for (const token of literalTokensIn(segment.text)) {
			const canonical = canonicalizeCssValue(token, decl.sourceDialect);
			if (
				canonical.kind === "dimension" ||
				canonical.kind === "hash" ||
				canonical.kind === "number" ||
				canonical.kind === "percentage"
			) {
				literals.push({ kind: canonical.kind, text: token, prop: decl.prop });
			}
		}
	}
	return literals;
};

// --- canonical form readers --------------------------------------------------------

const isCanonicalEntityShape = (canonical: unknown): canonical is CanonicalEntityShape =>
	isRecord(canonical) &&
	"members" in canonical &&
	"extends" in canonical &&
	"implements" in canonical &&
	typeof canonical.kind === "string" &&
	Array.isArray(canonical.members);

const entityShapeOf = (canonical: unknown): CanonicalEntityShape | null =>
	isCanonicalEntityShape(canonical) ? canonical : null;

const isCanonicalFunctionIr = (canonical: unknown): canonical is CanonicalFunctionIR =>
	isRecord(canonical) &&
	"signature" in canonical &&
	"returns" in canonical &&
	"written" in canonical &&
	"calls" in canonical &&
	"branches" in canonical &&
	"assignments" in canonical;

const functionIrOf = (canonical: unknown): CanonicalFunctionIR | null =>
	isCanonicalFunctionIr(canonical) ? canonical : null;

const isCanonicalHtmlTree = (canonical: unknown): canonical is CanonicalHtmlTree =>
	isRecord(canonical) && "roots" in canonical && Array.isArray(canonical.roots);

const markupOf = (canonical: unknown): CanonicalHtmlTree | null => {
	if (isCanonicalHtmlTree(canonical)) return canonical;
	if (isRecord(canonical) && "markup" in canonical && isCanonicalHtmlTree(canonical.markup)) {
		return canonical.markup;
	}
	return null;
};

const cssDeclsOf = (canonical: unknown): readonly CanonicalCssDecl[] => {
	if (!Array.isArray(canonical)) return [];
	return canonical.filter(
		(entry): entry is CanonicalCssDecl =>
			isRecord(entry) && typeof entry.prop === "string" && typeof entry.rawText === "string",
	);
};

const tailwindClassesOf = (canonical: unknown): FaClassToken[] => {
	if (!isRecord(canonical) || !("tailwindClasses" in canonical)) return [];
	const raw = canonical.tailwindClasses;
	if (!Array.isArray(raw)) return [];
	const tokens: FaClassToken[] = [];
	for (const entry of raw) {
		if (!isRecord(entry) || typeof entry.raw !== "string" || typeof entry.known !== "boolean") continue;
		if (tokens.some((token) => token.raw === entry.raw)) continue;
		tokens.push({ raw: entry.raw, known: entry.known });
	}
	return tokens;
};

const walkMarkup = (tree: CanonicalHtmlTree, visit: (node: CanonicalHtmlNode) => void): void => {
	const walk = (node: CanonicalHtmlNode): void => {
		// Layer 1 is the file AS WRITTEN: a node the codec expanded from an
		// imported component body (non-empty `via`) is not written in this file.
		// The authored children grafted into the component usage have no `via`
		// and are visited.
		if ((node.via?.length ?? 0) === 0) visit(node);
		for (const child of node.children) walk(child);
	};
	for (const root of tree.roots) walk(root);
};

const jsxOfTree = (tree: CanonicalHtmlTree): FaJsxNode[] => {
	const nodes: FaJsxNode[] = [];
	walkMarkup(tree, (node) => {
		nodes.push({
			tag: node.writtenTag ?? node.tag,
			attributes: node.attributes.map((attribute) => ({ name: attribute.name, value: attribute.value })),
		});
	});
	return nodes;
};

const splitTopLevel = (text: string, separator: string): string[] => {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let current = "";
	for (let index = 0; index < text.length; index += 1) {
		const ch = text[index] ?? "";
		if (quote !== null) {
			current += ch;
			if (ch === quote && text[index - 1] !== "\\") quote = null;
			continue;
		}
		if (ch === "\"" || ch === "'" || ch === "`") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "{" || ch === "[" || ch === "(") depth += 1;
		else if (ch === "}" || ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
		if (ch === separator && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += ch;
	}
	if (current.trim().length > 0) parts.push(current);
	return parts;
};

const destructuredPropNames = (parameterText: string): string[] => {
	const text = parameterText.trim();
	if (!text.startsWith("{") || !text.endsWith("}")) return [];
	const inner = text.slice(1, -1);
	const names: string[] = [];
	for (const entry of splitTopLevel(inner, ",")) {
		let item = entry.trim();
		if (item.length === 0) continue;
		if (item.startsWith("...")) item = item.slice(3).trim();
		const colon = item.indexOf(":");
		if (colon !== -1) item = item.slice(0, colon).trim();
		const equals = item.indexOf("=");
		if (equals !== -1) item = item.slice(0, equals).trim();
		if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(item) && !names.includes(item)) names.push(item);
	}
	return names;
};

const collectVarDeclarations = (nodes: readonly IrStatement[], out: FaDeclarationFact[]): void => {
	for (const node of nodes) {
		if (node.type === "VarDecl") {
			out.push({
				name: node.name,
				type: null,
				initializer: node.init === null ? null : { is: node.init.type },
			});
			continue;
		}
		if (node.type === "Seq") {
			collectVarDeclarations(node.statements, out);
			continue;
		}
		if (node.type === "Branch") {
			for (const entry of node.cases) collectVarDeclarations(entry.body, out);
			continue;
		}
		if (node.type === "Loop") {
			if (node.init !== null) collectVarDeclarations(node.init, out);
			if (node.step !== null) collectVarDeclarations(node.step, out);
			collectVarDeclarations(node.body, out);
		}
	}
};

const callFactsOf = (ir: CanonicalFunctionIR): FaCallFact[] =>
	ir.calls.map((call) => {
		const parts = call.name.split(".").filter((part) => part.length > 0);
		const action = parts.length > 0 ? (parts[parts.length - 1] ?? call.name) : call.name;
		const origin = parts.length > 0 ? (parts[0] ?? call.name) : call.name;
		return { action, origin, bare: parts.length <= 1, line: call.origin.line };
	});

// --- the record builder ------------------------------------------------------------

interface FileFacts {
	readonly fileKey: string;
	readonly imports: readonly FaImportFact[];
	readonly exports: readonly FaExportFact[];
	readonly localKeys: ReadonlySet<string>;
	readonly relations: readonly Relation[];
	readonly importSources: readonly string[];
}

const fileFactsOf = (file: NormalizedFile): FileFacts => {
	const imports: FaImportFact[] = [];
	const exports: FaExportFact[] = [];
	for (const relation of file.relations) {
		if (relation.from !== file.fileKey) continue;
		if (relation.kind === "import" || relation.kind === "typeImport") {
			if (!imports.some((entry) => entry.form === relation.kind && entry.source === relation.target)) {
				imports.push({ form: relation.kind, source: relation.target });
			}
		} else if (relation.kind === "export") {
			if (!exports.some((entry) => entry.from === relation.target)) {
				exports.push({ form: "export", from: relation.target, typeOnly: false });
			}
		}
	}
	return {
		fileKey: file.fileKey,
		imports,
		exports,
		localKeys: new Set(file.pieces.map((piece) => piece.localKey)),
		relations: file.relations,
		importSources: imports.map((entry) => entry.source),
	};
};

const kindFactOf = (piece: NormalizedPiece): FaKindFact => {
	const layer1 = piece.kind;
	let initializer: FaInitializerFact | null = null;
	if (layer1.initializer !== null) {
		const shape = entityShapeOf(piece.canonical);
		let members: FaInitializerMember[] | undefined;
		if (shape !== null && shape.kind === "object") {
			members = shape.members.map((member) => ({
				name: member.name,
				...(member.kind === "property" ? { type: member.type } : {}),
			}));
		}
		initializer = {
			is: layer1.initializer.is,
			origin: layer1.initializer.origin,
			...(members === undefined ? {} : { members }),
		};
	}
	return {
		own: layer1.own,
		parent: layer1.parent,
		ancestors: layer1.ancestors,
		descendants: layer1.descendants,
		initializer,
		chain: piece.chain,
	};
};

const locationFactOf = (piece: NormalizedPiece, fileKey: string): FaLocationFact => {
	const fileName = fileBaseName(fileKey);
	return {
		fileName,
		path: fileKey,
		piece: piece.parentLocalKey,
		segments: fileKey.split("/").filter((segment) => segment.length > 0),
		node: null,
		words: wordsOf(fileName),
		siblings: [],
		files: [],
	};
};

const linksOf = (tree: CanonicalHtmlTree, file: FileFacts): FaLinkFact[] => {
	const links: FaLinkFact[] = [];
	walkMarkup(tree, (node) => {
		const tag = node.writtenTag ?? node.tag;
		if (file.localKeys.has(tag)) return;
		if (/^[a-z]/.test(tag)) return;
		if (links.some((link) => link.name === tag)) return;
		let module: string | null = null;
		for (const source of file.importSources) {
			const segments = source.split("/");
			if (segments.some((segment) => segment === tag || segment.replace(/\.[A-Za-z0-9]+$/, "") === tag)) {
				module = source;
				break;
			}
		}
		if (module === null && file.importSources.length === 1) module = file.importSources[0] ?? null;
		if (module !== null) links.push({ name: tag, module });
	});
	return links;
};

const templateOfStyled = (piece: NormalizedPiece, decls: readonly CanonicalCssDecl[]): FaCssTemplate[] => {
	if (decls.length === 0) return [];
	const elementPath = decls[0]?.elementPath ?? "";
	const tag =
		elementPath.length === 0 ? "styled" : elementPath.startsWith("styled.") ? elementPath : `styled.${elementPath}`;
	const declarations: FaCssDeclaration[] = decls.map((decl) => ({
		prop: decl.prop,
		rawValue: decl.rawText,
		pieces: valuePiecesOf(decl.rawText),
		literals: literalsOfDeclaration(decl),
	}));
	const literals = declarations.flatMap((declaration) => declaration.literals);
	// A comment above the block is any comment the parser recorded as a leading
	// trivia or jsDoc kind (§2.6: the template carries what is written above it).
	const hasComment = piece.kind.descendants.some(
		(entry) => entry.is === "JSDoc" || entry.is.endsWith("CommentTrivia"),
	);
	const comment = hasComment ? "" : null;
	return [{ tag, comment, declarations, literals }];
};

const buildRecordForm = (piece: NormalizedPiece, file: NormalizedFile, facts: FileFacts): FaRecordForm => {
	const ir = functionIrOf(piece.canonical);
	const tree = markupOf(piece.canonical);
	const decls = cssDeclsOf(piece.canonical);
	const isStyled = piece.sourceKind === "styled";
	const templates = isStyled ? templateOfStyled(piece, decls) : [];
	const jsx = tree === null ? [] : jsxOfTree(tree);
	const links = tree === null ? [] : linksOf(tree, facts);
	const props = ir === null ? [] : destructuredPropNames(ir.signature.parameters[0]?.name ?? "");
	const forwarded = props.filter((prop) =>
		jsx.some((node) =>
			node.attributes.some(
				(attribute) =>
					attribute.name === prop ||
					(attribute.value ?? "").includes(`props.${prop}`) ||
					(attribute.value ?? "").includes(`...${prop}`),
			),
		),
	);
	const handler =
		piece.sourceKind === "function" &&
		facts.relations.some(
			(relation) => relation.from !== piece.localKey && relation.kind === "read" && relation.target === piece.localKey,
		);
	const declarations: FaDeclarationFact[] = [];
	if (ir !== null) collectVarDeclarations(ir.nodes, declarations);

	return {
		name: piece.name,
		lines: {
			start: piece.lineStart,
			end: piece.lineEnd,
			length: Math.max(1, piece.lineEnd - piece.lineStart + 1),
		},
		kind: kindFactOf(piece),
		location: locationFactOf(piece, file.fileKey),
		framework: {
			component: piece.sourceKind === "function" && tree !== null,
			css: { templates },
			jsx,
			links,
			props,
			forwarded,
			tailwind: { classes: tailwindClassesOf(piece.canonical) },
			handler,
		},
		imports: facts.imports,
		exports: facts.exports,
		// The export modifier is not part of layer 1 of the shared normal form;
		// the flag stays false until the shared layer exposes it.
		exported: false,
		calls: ir === null ? [] : callFactsOf(ir),
		returns:
			ir === null
				? []
				: ir.returns.map((entry) => ({
						exprKind: entry.value === null ? null : entry.value.type,
						exits: entry.exits,
						line: entry.origin.line,
					})),
		branches:
			ir === null
				? []
				: ir.branches.map((entry) => ({ subkind: entry.subkind, line: entry.origin.line })),
		assignments:
			ir === null
				? []
				: ir.assignments.map((entry) => ({ target: entry.target, op: entry.op, line: entry.origin.line })),
		declarations,
		// let/var vs const is not in layer 1 of the shared normal form yet.
		mutable: false,
		references: { usedIn: [] },
	};
};

// --- the tap ------------------------------------------------------------------------

/**
 * The FA tap: from one NormalizedFile to a record for EVERY piece.
 * FA reads all facets of the file — functions, entities, styles, values — and
 * emits the `fa:infer:*` observable predicate keys that the YAML predicates
 * read during saga execution (fa-workflow.md §1.3).
 */
export const faNormalizerTap: NormalizerTap<FaConfig> = {
	namespace: FA_NAMESPACE,
	needsTypeChecker: true,
	extract: (
		file: NormalizedFile,
		_checker: TypeChecker | null,
		config: FaConfig,
	): readonly EmittedRecord[] => {
		const records: FaEmittedRecord[] = [];
		const facts = fileFactsOf(file);

		for (const piece of file.pieces) {
			const form = buildRecordForm(piece, file, facts);
			records.push({
				localKey: piece.localKey,
				parentLocalKey: piece.parentLocalKey,
				kindCode: piece.kindCode,
				name: piece.name,
				lineStart: piece.lineStart,
				lineEnd: piece.lineEnd,
				sizeMetric: piece.sizeMetric,
				formHash: piece.formHash,
				stream1Form: form,
				stream2Postings: faPostingsOfForm(form, config),
			});
		}

		return records;
	},
};
