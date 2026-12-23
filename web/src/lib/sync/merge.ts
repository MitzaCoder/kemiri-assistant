/**
 * Changes made offline meet the server's (`docs/OFFLINE.md`): a change names the
 * values it was made on (`base`), and meets what the item is now
 * (`theirs`). Pure, for tests and both sides.
 */

/** Equal as JSON: records and lists of plain values. */
export function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

function sorted(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sorted);
	if (value && typeof value === 'object')
		return Object.fromEntries(
			Object.keys(value as object)
				.sort()
				.map((k) => [k, sorted((value as Record<string, unknown>)[k])])
		);
	return value === undefined ? null : value;
}

export interface Merged<T> {
	/** Theirs, with the fields this change set; only the fields it changed are taken from it. */
	merged: T;
	/** The fields both changed, each its own way: the user is asked about these. */
	conflicts: (keyof T)[];
}

/**
 * Three-way: a field this change left as it was is kept as it is now; one
 * it changed is taken, unless it changed elsewhere too, to something else.
 * Fields `mine` leaves out are not changed.
 */
export function merge3<T extends Record<string, unknown>>(
	base: Partial<T>,
	mine: Partial<T>,
	theirs: T
): Merged<T> {
	const merged = { ...theirs };
	const conflicts: (keyof T)[] = [];
	for (const key of Object.keys(mine) as (keyof T)[]) {
		if (same(mine[key], base[key])) continue;
		if (same(theirs[key], base[key]) || same(theirs[key], mine[key]))
			merged[key] = mine[key] as T[keyof T];
		else conflicts.push(key);
	}
	return { merged, conflicts };
}

/** A set changed on both sides: what this change added and removed, done to what it is now. Never a conflict. */
export function mergeSet(
	base: readonly string[],
	mine: readonly string[],
	theirs: readonly string[]
): string[] {
	const added = mine.filter((x) => !base.includes(x));
	const removed = base.filter((x) => !mine.includes(x));
	return [...new Set([...theirs, ...added])].filter((x) => !removed.includes(x));
}
