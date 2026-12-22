"use strict";

// Answer a subject by its discriminant: the claiming reader's answer when a
// reader claims the case, the default reading otherwise (computed lazily).

const dispatchOn = <Subject, Discriminant extends string | number, Answer>(
	subject: Subject | null | undefined,
	discriminantOf: (subject: Subject) => Discriminant | null | undefined,
	readers: ReadonlyMap<Discriminant, (subject: Subject) => Answer>,
	fallback: (subject: Subject | null | undefined) => Answer,
): Answer => {
	if (subject == null) return fallback(subject);
	const discriminant = discriminantOf(subject);
	const reader = discriminant == null ? undefined : readers.get(discriminant);
	if (!reader) return fallback(subject);

	return reader(subject);
};

export { dispatchOn };
