/**
 * Data the page shows: `data/<name>.json`, written by the assistant or a refresh
 * script. `data(name)` gives a reactive object that reloads itself when the
 * server announces a new version, so a page left open follows the assistant's edits.
 *
 * `data(name, { lazy: true })` does not load on construction: it waits for
 * the first `.value` read (or an explicit `.load()`), for data the page may
 * never show (a listing set behind a tab, a big file).
 */
import { connection, on, request } from './bridge.svelte';

export interface DataOptions {
	/** Do not load until the first `.value` read (or `.load()`); for big data. */
	lazy?: boolean;
}

class DataStore<T> {
	readonly name: string;
	private current = $state<T | undefined>(undefined);
	version = $state<string | undefined>(undefined);
	loading = $state(false);
	error = $state<string | undefined>(undefined);
	private readonly lazy: boolean;
	private started = false;

	constructor(name: string, options: DataOptions) {
		this.name = name;
		this.lazy = options.lazy === true;
		if (!this.lazy) this.start();
	}

	/**
	 * The data. Reading it starts a lazy load; the first read is `undefined`
	 * and the value arrives a moment later.
	 */
	get value(): T | undefined {
		if (this.lazy && !this.started) queueMicrotask(() => this.start());
		return this.current;
	}

	private start(): void {
		if (this.started) return;
		this.started = true;
		void this.load();
	}

	async load(): Promise<void> {
		this.started = true;
		this.loading = true;
		try {
			const { value, version } = await request('data.get', { name: this.name });
			this.current = value as T;
			this.version = version;
			this.error = undefined;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.loading = false;
		}
	}

	refresh(): void {
		void this.load();
	}

	/** A `data.changed` event: reload only if the page has already asked for it. */
	notifyChanged(): void {
		if (this.started) this.refresh();
	}
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity
const stores = new Map<string, DataStore<unknown>>();

/** The page's copy of `data/<name>.json`, kept current across builds. */
export function data<T = unknown>(name: string, options: DataOptions = {}): DataStore<T> {
	let store = stores.get(name) as DataStore<T> | undefined;
	if (!store) {
		store = new DataStore<T>(name, options);
		stores.set(name, store as DataStore<unknown>);
		on('data.changed', (event) => {
			if (event.name === name) store!.notifyChanged();
		});
	}
	return store;
}

/** True while the page has no host yet (very early, or opened without the assistant). */
export function isConnecting(): boolean {
	return connection.mode === 'connecting';
}
