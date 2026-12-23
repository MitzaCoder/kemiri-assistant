/**
 * Persisted page state: what the user did on the page (favourites, ticks,
 * last filters, items moved between days), kept by the host and shared with
 * every device and with the assistant.
 *
 * `persisted(key, initial)` returns a small reactive object: read and bind
 * `store.value` as if it were local `$state`, and every change is written
 * back through the bridge, debounced. A host `state.changed` event updates
 * the same object, so two devices showing the same page stay in step.
 */
import { ArtifactBridgeError, connection, on, request } from './bridge.svelte';

/** Reactive values by key; also the hydration target for `state.changed`. */
const values = $state<Record<string, unknown>>({});
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const lastSeen = new Map<string, string>();
/** The value a store started at, before hydration; an untouched default is not written back. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const baseline = new Map<string, string>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const stores = new Map<string, StateStore<unknown>>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const pendingWrites = new Map<string, unknown>();
/** Keys with a write waiting to be sent or in flight; a `state.changed` for one is its echo. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const writing = new Set<string>();
/** Bumped on every `schedule`, so a finished write does not clear a key a newer change owns. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const writeSeq = new Map<string, number>();
let hydrated = $state(false);
let hydrating: Promise<void> | undefined;
let writeTimer: ReturnType<typeof setTimeout> | undefined;

function serialize(value: unknown): string {
	if (value === undefined) return '\u0000undefined';
	try {
		return JSON.stringify(value) ?? 'null';
	} catch {
		return `\u0000${String(value)}`;
	}
}

function markRemote(key: string, value: unknown) {
	lastSeen.set(key, serialize(value));
}

async function hydrate(): Promise<void> {
	if (hydrated) return;
	hydrating ??= (async () => {
		try {
			const { values: all } = await request('state.getAll', {});
			for (const [key, value] of Object.entries(all ?? {})) {
				markRemote(key, value);
				values[key] = value;
			}
		} catch {
			// No host, or an export with no state: the page still runs with its defaults.
		} finally {
			hydrated = true;
		}
	})();
	return hydrating;
}

function schedule(key: string, value: unknown) {
	// `value` is a `$state` proxy; snapshot it to a plain object before it
	// crosses the bridge, or the MessagePort cannot structured-clone it.
	pendingWrites.set(key, $state.snapshot(value));
	writing.add(key);
	writeSeq.set(key, (writeSeq.get(key) ?? 0) + 1);
	if (writeTimer) clearTimeout(writeTimer);
	writeTimer = setTimeout(flush, 250);
}

async function flush(): Promise<void> {
	if (writeTimer) {
		clearTimeout(writeTimer);
		writeTimer = undefined;
	}
	const writes = [...pendingWrites.entries()];
	pendingWrites.clear();
	for (const [key, value] of writes) {
		const seq = writeSeq.get(key);
		try {
			await request('state.set', { key, value: value === undefined ? null : value });
		} catch (error) {
			if (error instanceof ArtifactBridgeError && error.code === 'read-only') {
				connection.readOnly = true;
				reportWriteError('This page is offline; your change stays on this device only.');
			} else {
				reportWriteError(error instanceof Error ? error.message : String(error));
			}
		} finally {
			// A change made while this write was in flight is still pending: keep it marked.
			if (writeSeq.get(key) === seq) writing.delete(key);
		}
	}
}

const writeErrors = $state<{ message: string; at: number }[]>([]);

function reportWriteError(message: string) {
	writeErrors.push({ message, at: Date.now() });
	console.warn('[kemiri-assistant] state not saved:', message);
}

/** The last few state-write failures, newest first; the kit can show them. */
export function stateWriteErrors(): { message: string; at: number }[] {
	return writeErrors;
}

if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => void flush());
	window.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') void flush();
	});
}

class StateStore<T> {
	readonly key: string;

	constructor(key: string, initial: T) {
		this.key = key;
		if (!(key in values)) values[key] = initial;
		if (!baseline.has(key)) baseline.set(key, serialize(initial));
		// Not tied to any component: the page keeps the value for its whole life.
		$effect.root(() => {
			$effect(() => {
				const current = values[this.key];
				const serialized = serialize(current);
				// Local changes made before hydration wait for it, then this runs again.
				if (!hydrated) return;
				if (serialized === lastSeen.get(this.key)) return;
				if (!lastSeen.has(this.key) && serialized === baseline.get(this.key)) {
					// The page never touched its default and the host has nothing: nothing to sync.
					lastSeen.set(this.key, serialized);
					return;
				}
				lastSeen.set(this.key, serialized);
				if (connection.mode === 'connecting' || connection.readOnly) return;
				schedule(this.key, current);
			});
		});
	}

	get value(): T {
		return values[this.key] as T;
	}

	set value(next: T) {
		values[this.key] = next;
	}
}

/**
 * A persisted value under `key`, started at `initial` when neither the host
 * nor the page has one yet. The same key always gives the same object.
 */
export function persisted<T>(key: string, initial: T): StateStore<T> {
	let store = stores.get(key) as StateStore<T> | undefined;
	if (!store) {
		store = new StateStore<T>(key, initial);
		stores.set(key, store as StateStore<unknown>);
	}
	void hydrate();
	return store;
}

on('state.changed', ({ key, value }) => {
	if (!key) return;
	const next = value ?? undefined;
	// The user has a write for this key on its way (the host should have
	// dropped its own echo, but a stale one from another device or a race can
	// still arrive): keep what they are doing rather than the older value.
	if (writing.has(key)) return;
	// Same value: replacing the object would re-run every `$derived` that
	// reads it (and `FlipGrid`'s animation) for nothing.
	if (serialize(next) === serialize(values[key])) return;
	markRemote(key, next);
	values[key] = next;
});
