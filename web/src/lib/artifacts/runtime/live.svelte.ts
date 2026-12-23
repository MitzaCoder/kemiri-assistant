/**
 * Live data from an approved host, through the server (`docs/ARTIFACTS.md`):
 * weather, transit, flights. `fetchLive(name, url)` keeps the last value
 * while it refreshes, and the host answers with its stored copy (`cached`)
 * when the device is offline or the upstream fails — so a page shows the
 * last known numbers rather than nothing.
 *
 * In an export the same call serves the last response the build inlined for
 * that `name`, and never reaches the network.
 */
import { ArtifactBridgeError, connection, exportFetched, on, request } from './bridge.svelte';
import type { ArtifactFetchRequest, ArtifactFetchResponse } from '../protocol';

export interface LiveOptions<T> {
	method?: string;
	headers?: Record<string, string>;
	body?: string;
	/** Turns the response body into the value; JSON by default. */
	parse?: (body: string, response: ArtifactFetchResponse) => T;
	/** Refresh every N ms while the page is visible. */
	every?: number;
	/** Start a fetch right away (default true). */
	immediate?: boolean;
}

function parseBody(body: string): unknown {
	try {
		return JSON.parse(body);
	} catch {
		return body;
	}
}

class LiveStore<T> {
	readonly name: string;
	readonly url: string;
	readonly options: LiveOptions<T>;
	value = $state<T | undefined>(undefined);
	at = $state<number | undefined>(undefined);
	cached = $state(false);
	loading = $state(false);
	error = $state<string | undefined>(undefined);
	private timer: ReturnType<typeof setInterval> | undefined;

	constructor(name: string, url: string, options: LiveOptions<T>) {
		this.name = name;
		this.url = url;
		this.options = options;
		if (options.every) {
			this.timer = setInterval(() => {
				if (typeof document === 'undefined' || document.visibilityState === 'visible') {
					void this.refresh();
				}
			}, options.every);
		}
		if (options.immediate !== false) void this.refresh();
	}

	async refresh(): Promise<void> {
		this.loading = true;
		try {
			const response = await this.fetch();
			if (!response) throw new ArtifactBridgeError('offline', 'No stored answer for this data.');
			const parse = this.options.parse as
				undefined | ((body: string, r: ArtifactFetchResponse) => T);
			this.value = parse ? parse(response.body, response) : (parseBody(response.body) as T);
			this.at = response.at;
			this.cached = response.cached;
			this.error = response.status >= 400 ? `HTTP ${response.status}` : undefined;
		} catch (error) {
			// Keep the last value: a failed refresh shows stale data with the error beside it.
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.loading = false;
		}
	}

	private fetch(): Promise<ArtifactFetchResponse | undefined> {
		if (connection.mode === 'export') {
			return Promise.resolve(exportFetched(this.name) as ArtifactFetchResponse | undefined);
		}
		const params: ArtifactFetchRequest = { url: this.url };
		if (this.options.method) params.method = this.options.method;
		if (this.options.headers) params.headers = this.options.headers;
		if (this.options.body !== undefined) params.body = this.options.body;
		return request('fetch', params) as Promise<ArtifactFetchResponse>;
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = undefined;
	}
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity
const stores = new Map<string, LiveStore<unknown>>();

/**
 * A value from an approved host. `name` keys the host's stored copy and the
 * export's inlined answer; the same `name` always gives the same object.
 */
export function fetchLive<T = unknown>(
	name: string,
	url: string,
	options: LiveOptions<T> = {}
): LiveStore<T> {
	let store = stores.get(name) as LiveStore<T> | undefined;
	if (!store) {
		store = new LiveStore<T>(name, url, options);
		stores.set(name, store as LiveStore<unknown>);
	}
	return store;
}

// A device coming back online refreshes what it is showing.
on('online', ({ online }) => {
	if (!online) return;
	for (const store of stores.values()) void store.refresh();
});
