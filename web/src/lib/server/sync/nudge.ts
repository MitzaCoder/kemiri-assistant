// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/** How often the server compares the datasets' versions. */
export const CHECK_EVERY_MS = 15_000;

/** At most one nudge this often, unless an urgent dataset changed. */
export const NUDGE_GAP_MS = 60_000;

/**
 * Changes that can't wait for the gap: a reminder set in a chat must
 * reach the phone's alarm before it goes off, a ticket before the train.
 */
export const URGENT: ReadonlySet<string> = new Set(['reminders', 'tickets']);

export interface NudgerDeps {
	/** Every dataset's version (`#lib/sync/types`). */
	versions: () => Promise<Record<string, string>>;
	/** Tells the installs which datasets changed; `urgent` wakes them. */
	send: (datasets: string[], urgent: boolean) => Promise<void>;
	now?: () => number;
}

/**
 * Compares the datasets' versions with the last it saw and nudges the
 * installs about what changed: at once for an urgent dataset, otherwise
 * at most every `NUDGE_GAP_MS`, gathering what changed meanwhile. The
 * first check only learns the versions.
 */
export function nudger(deps: NudgerDeps): () => Promise<void> {
	let known: Record<string, string> | undefined;
	const pending = new Set<string>();
	let lastSent = -Infinity;
	return async function check() {
		const versions = await deps.versions();
		if (known)
			for (const [name, version] of Object.entries(versions))
				if (known[name] !== version) pending.add(name);
		known = versions;
		if (pending.size === 0) return;
		const now = deps.now?.() ?? Date.now();
		const urgent = [...pending].some((name) => URGENT.has(name));
		if (!urgent && now - lastSent < NUDGE_GAP_MS) return;
		const datasets = [...pending].sort();
		// Forget what went out only once the send returns: a failed send keeps
		// the changed datasets pending, so the next check tries again.
		await deps.send(datasets, urgent);
		for (const name of datasets) pending.delete(name);
		lastSent = now;
	};
}
