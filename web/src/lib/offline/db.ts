/**
 * The browser's copy for offline (`docs/OFFLINE.md`), in IndexedDB, which the
 * page and the service worker both open: `datasets` by name, `chats` by id
 * (each its copy and when it was opened here), `meta` (the queue, when it
 * last synced, the reminders rung here), and `voice` (dictation recorded
 * offline, by id). A thin promise wrapper; no library.
 */

const NAME = 'kemiri-assistant-offline';
const VERSION = 2;
export const STORES = ['datasets', 'chats', 'meta', 'voice'] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
	opening ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(NAME, VERSION);
		request.onupgradeneeded = () => {
			for (const store of STORES)
				if (!request.result.objectStoreNames.contains(store))
					request.result.createObjectStore(store);
		};
		request.onsuccess = () => {
			const db = request.result;
			// A newer page or worker upgrades the database: let go, and open it again when next asked.
			db.onversionchange = () => {
				db.close();
				opening = undefined;
			};
			resolve(db);
		};
		request.onerror = () => reject(request.error);
	}).catch((err) => {
		opening = undefined;
		throw err;
	});
	return opening;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export async function get<T>(store: StoreName, key: string): Promise<T | undefined> {
	const db = await open();
	return done(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function put(store: StoreName, key: string, value: unknown): Promise<void> {
	const db = await open();
	const tx = db.transaction(store, 'readwrite');
	tx.objectStore(store).put(value, key);
	await new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function remove(store: StoreName, key: string): Promise<void> {
	const db = await open();
	const tx = db.transaction(store, 'readwrite');
	tx.objectStore(store).delete(key);
	await new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function keys(store: StoreName): Promise<string[]> {
	const db = await open();
	return (await done(db.transaction(store).objectStore(store).getAllKeys())) as string[];
}

/** Everything in a store, by key. */
export async function all<T>(store: StoreName): Promise<Record<string, T>> {
	const db = await open();
	const os = db.transaction(store).objectStore(store);
	const [ks, vs] = await Promise.all([done(os.getAllKeys()), done(os.getAll())]);
	return Object.fromEntries((ks as string[]).map((k, i) => [k, vs[i] as T]));
}
