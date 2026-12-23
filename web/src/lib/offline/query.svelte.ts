import { offline } from './store.svelte';

/** What pages read of a remote query (SvelteKit's `query`): its value, its error, and getting it again. */
interface Readable<T> {
	readonly current: T | undefined;
	readonly error: unknown;
	readonly loading: boolean;
	refresh(): Promise<void>;
}

/**
 * A remote query that works offline (`docs/OFFLINE.md`): the server's answer
 * while it answers, and what `local` makes of the browser's copy when it
 * does not (or while the first answer loads), so a page reads the same
 * either way and shows no error offline when the copy has its data.
 */
export function offlineQuery<T>(remote: Readable<T>, local: () => T | undefined): Readable<T> {
	return {
		get current() {
			// While changes wait to be sent, the copy shows them done; the server's answer does not yet.
			const waiting = offline.queue.changes.length > 0;
			if (remote.current !== undefined && !remote.error && offline.reachable && !waiting)
				return remote.current;
			return local() ?? remote.current;
		},
		get error() {
			return local() !== undefined ? undefined : remote.error;
		},
		get loading() {
			return remote.loading && local() === undefined;
		},
		refresh: () => remote.refresh().catch(() => {})
	};
}
