// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * A change made offline that meets another made elsewhere to the same
 * fields (`#lib/sync/merge`), or to something since deleted: the device asks
 * the user which to keep. `current` is the item as it is now, for them to
 * compare; `fields` what both changed.
 */
export class Conflict extends Error {
	constructor(
		message: string,
		readonly current: unknown,
		readonly fields: string[] = []
	) {
		super(message);
	}
}
