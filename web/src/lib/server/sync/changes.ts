import path from 'node:path';
import { current } from '#lib/server/apps/sqlite';
import { syncDir } from '#lib/server/pi/box';
import { SyncStore } from './store';

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const kept = globalThis as typeof globalThis & {
	__kemiriAssistantSyncStore?: SyncStore;
	/** The changes being run (`changes.spec.ts`), kept across an HMR reload with the store. */
	__kemiriAssistantChangesUnderway?: Map<string, Promise<string>>;
};

/** The app installs that sync in the background (`/api/sync/devices`), and the changes they sent. */
export function syncStore(): SyncStore {
	return (kept.__kemiriAssistantSyncStore = current(
		kept.__kemiriAssistantSyncStore,
		SyncStore,
		path.join(syncDir, 'sync.db')
	));
}

/**
 * Changes being run now, by their kind and the id the device gave: one
 * underway keeps its own promise, and a call that finds it waits for it
 * instead of running the same change again. Taken off either way the run
 * settles, so a retry after a failure runs again.
 */
const changesUnderway = (kept.__kemiriAssistantChangesUnderway ??= new Map<
	string,
	Promise<string>
>());

/**
 * Runs a change a device made offline once: sent again with the same
 * `clientId` (a timeout, a retry), it gives what it gave the first time —
 * waiting on it when that run is still going. The id is claimed before the
 * change runs, so two calls sent at once cannot both run it. Only what a
 * change made is kept: one whose `run` threw is not known applied, so a
 * later retry runs again. Without an id, it just runs.
 */
export async function once(
	clientId: string | undefined,
	kind: string,
	run: () => Promise<string> | string
): Promise<string> {
	if (!clientId) return run();
	const done = syncStore().applied(clientId, kind);
	if (done !== undefined) return done;
	const key = `${kind}:${clientId}`;
	const underway = changesUnderway.get(key);
	if (underway) return underway;
	const made = (async () => {
		const result = await run();
		syncStore().record(clientId, kind, result);
		return result;
	})();
	changesUnderway.set(key, made);
	try {
		return await made;
	} finally {
		changesUnderway.delete(key);
	}
}
