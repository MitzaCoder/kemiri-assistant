<script lang="ts">
	import { onDestroy } from 'svelte';
	import { ExternalLink } from '@lucide/svelte';
	import {
		dataUrl,
		errorsUrl,
		eventsUrl,
		fetchUrl,
		frameSrc,
		stateUrl
	} from '#lib/apps/artifacts/api';
	import { cachedArtifactFrame, cacheGet, cachePut } from '#lib/apps/artifacts/offline';
	import type {
		ArtifactEvents,
		ArtifactEventName,
		ArtifactFetchRequest,
		ArtifactFetchResponse,
		ArtifactInitMessage
	} from '#lib/artifacts/protocol';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * Names this tab on every `state.set`, so the host can tell the SSE echo of
	 * this tab's own writes from another device's (`docs/ARTIFACTS.md`). One id
	 * per tab, stable across the frames a tab opens. `randomUUID` is missing on
	 * a plain-http origin, as a scratch server is.
	 */
	const CLIENT_ID = (() => {
		const random =
			typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
				? crypto.randomUUID()
				: `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
		return `web-${random}`;
	})();

	/**
	 * The host side of the bridge (`docs/ARTIFACTS.md`): an iframe kept in an
	 * opaque origin (`sandbox="allow-scripts allow-forms"`, plus the CSP the
	 * server sends) that reaches nothing itself. Everything — data, state,
	 * outside hosts, links, asking the assistant, reporting errors — goes over a
	 * `MessagePort`. The host keeps the last `fetch` of each request (and the
	 * page's data and state) on the device, so a page works read-only offline.
	 */
	let {
		artifact,
		links = [],
		readOnly = false,
		onAsk,
		onBuild,
		onManifest,
		onApproveLink
	}: {
		artifact: { id: string; title: string };
		/** Hosts links open to without asking. */
		links?: string[];
		readOnly?: boolean;
		onAsk: (text: string) => void;
		onBuild?: (build: { id: string | null; ok: boolean }) => void;
		onManifest?: () => void;
		onApproveLink?: (host: string) => void;
	} = $props();

	let iframe = $state<HTMLIFrameElement>();
	/** Bumped by a new build: the frame reloads with the built page. */
	let build = $state<string>();
	/** Offline: the built page kept on the device, opened from a blob the host makes. */
	let offlineUrl = $state<string>();
	let offlineObject: string | undefined;
	/** The port the runtime talks over; a new init replaces it. */
	let port: MessagePort | undefined;
	/** A link the page asked to open, waiting for the user. */
	let asking = $state<{ url: string; host: string }>();
	let alwaysForHost = $state(false);
	/** Resolves the bridge request once the dialog is answered. */
	let answerLink: ((open: boolean) => void) | undefined;

	const online = $derived(offline.reachable);
	const dark = matchMedia('(prefers-color-scheme: dark)');
	let mode = $state<'light' | 'dark'>(dark.matches ? 'dark' : 'light');

	const validName = (value: unknown): value is string =>
		typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value);

	function post(message: unknown) {
		port?.postMessage(message);
	}

	function event<E extends ArtifactEventName>(name: E, data: ArtifactEvents[E]) {
		post({ event: name, data });
	}

	/** A bridge error, as the runtime sees it. */
	class BridgeError extends Error {
		code: string;

		constructor(code: string, message: string) {
			super(message);
			this.code = code;
		}
	}

	async function dataGet(params: { name?: unknown }) {
		if (!validName(params?.name)) throw new BridgeError('bad-request', 'Bad data name');
		const name = params.name;
		const known = await cacheGet<{ value: unknown; version: string }>(artifact.id, 'data', name);
		if (!online) {
			if (known) return { value: known.value, version: known.version };
			throw new BridgeError('offline', 'Offline, and nothing kept for this data.');
		}
		const res = await fetch(dataUrl(artifact.id, name), {
			headers: known?.version ? { 'if-none-match': `"${known.version}"` } : undefined
		}).catch(() => undefined);
		if (!res) {
			if (known) return { value: known.value, version: known.version };
			throw new BridgeError('offline', 'The server is out of reach.');
		}
		if (res.status === 304 && known) return { value: known.value, version: known.version };
		if (!res.ok) {
			if (known) return { value: known.value, version: known.version };
			throw new BridgeError('error', `data/${name}: HTTP ${res.status}`);
		}
		const value: unknown = await res.json();
		const version = (res.headers.get('etag') ?? '').replace(/^"|"$/g, '');
		await cachePut(artifact.id, { value, version }, 'data', name);
		return { value, version };
	}

	async function stateGetAll() {
		const known = await cacheGet<{ values: Record<string, unknown>; version: number }>(
			artifact.id,
			'state'
		);
		if (!online) {
			if (known) return { values: known.values, version: known.version };
			return { values: {}, version: '' };
		}
		const res = await fetch(stateUrl(artifact.id)).catch(() => undefined);
		if (!res?.ok) {
			if (known) return { values: known.values, version: known.version };
			throw new BridgeError('offline', 'The server is out of reach.');
		}
		const body = (await res.json()) as { values: Record<string, unknown>; version: number };
		await cachePut(artifact.id, body, 'state');
		return body;
	}

	async function stateSet(params: { key?: unknown; value?: unknown }) {
		if (readOnly || !online) throw new BridgeError('read-only', 'Offline: the page cannot save.');
		if (!validName(params?.key)) throw new BridgeError('bad-request', 'Bad state key');
		const key = params.key;
		const res = await fetch(stateUrl(artifact.id, key), {
			method: 'PUT',
			headers: { 'content-type': 'application/json', 'X-Kemiri-Assistant-Client': CLIENT_ID },
			body: JSON.stringify({ value: params.value ?? null })
		}).catch(() => undefined);
		if (!res?.ok) throw new BridgeError('offline', 'The server is out of reach.');
		const body = (await res.json()) as { version: number };
		const known = await cacheGet<{ values: Record<string, unknown>; version: number }>(
			artifact.id,
			'state'
		);
		const values = { ...(known?.values ?? {}) };
		if (params.value === null) delete values[key];
		else values[key] = params.value;
		await cachePut(artifact.id, { values, version: body.version }, 'state');
		return body;
	}

	async function doFetch(params: ArtifactFetchRequest) {
		if (!params || typeof params.url !== 'string')
			throw new BridgeError('bad-request', 'Bad fetch request');
		const requestKey = ['fetch', params.method ?? 'GET', params.url] as const;
		const known = await cacheGet<{
			status: number;
			headers: Record<string, string>;
			body: string;
			at: number;
		}>(artifact.id, ...requestKey);
		if (!online) {
			if (known) return { ...known, cached: true };
			throw new BridgeError('offline', 'Offline, and nothing kept for this request.');
		}
		const res = await fetch(fetchUrl(artifact.id), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(params)
		}).catch(() => undefined);
		if (!res) {
			if (known) return { ...known, cached: true };
			throw new BridgeError('offline', 'The server is out of reach.');
		}
		if (res.status === 403) {
			const body = (await res.json().catch(() => ({}))) as { error?: string; host?: string };
			if (body.error === 'not-approved')
				throw new BridgeError('not-approved', body.host ?? 'not approved');
			if (known) return { ...known, cached: true };
			throw new BridgeError('error', 'Forbidden');
		}
		if (!res.ok) {
			if (known) return { ...known, cached: true };
			throw new BridgeError('error', `The server answered ${res.status}.`);
		}
		const body = (await res.json()) as ArtifactFetchResponse;
		await cachePut(artifact.id, body, ...requestKey);
		return { ...body, cached: false };
	}

	function hostOf(url: string): string | undefined {
		try {
			const parsed = new URL(url);
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
			return parsed.host;
		} catch {
			return undefined;
		}
	}

	function ownFile(url: string): boolean {
		try {
			const target = new URL(url);
			return (
				target.origin === location.origin &&
				target.pathname.startsWith(`/api/apps/artifacts/${artifact.id}/frame/public/`)
			);
		} catch {
			return false;
		}
	}

	function openLink(params: { url?: unknown }): Promise<Record<string, never>> {
		const url = typeof params?.url === 'string' ? params.url : '';
		const host = hostOf(url);
		if (!host) throw new BridgeError('bad-request', 'Only http and https links open.');
		// The artifact's own files (`open(asset(…))`) open without asking.
		if (links.includes(host) || ownFile(url)) {
			window.open(url, '_blank', 'noopener,noreferrer');
			return Promise.resolve({});
		}
		alwaysForHost = false;
		asking = { url, host };
		return new Promise((resolve) => {
			answerLink = (open) => {
				if (open) {
					window.open(url, '_blank', 'noopener,noreferrer');
					if (alwaysForHost) onApproveLink?.(host);
				}
				resolve({});
			};
		});
	}

	function answering(open: boolean) {
		const answer = answerLink;
		answerLink = undefined;
		asking = undefined;
		answer?.(open);
	}

	async function handle(request: { id?: unknown; method?: unknown; params?: unknown }) {
		const params = (request?.params ?? {}) as Record<string, unknown>;
		switch (request?.method) {
			case 'data.get':
				return dataGet(params);
			case 'state.getAll':
				return stateGetAll();
			case 'state.set':
				return stateSet(params);
			case 'fetch':
				return doFetch(params as unknown as ArtifactFetchRequest);
			case 'ask': {
				const text = typeof params.text === 'string' ? params.text.slice(0, 4000) : '';
				if (!text.trim()) throw new BridgeError('bad-request', 'Nothing to ask.');
				onAsk(text);
				return {};
			}
			case 'open':
				return openLink(params);
			case 'error': {
				const message = typeof params.message === 'string' ? params.message : 'Unknown error';
				const stack = typeof params.stack === 'string' ? params.stack : undefined;
				void fetch(errorsUrl(artifact.id), {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ message, stack })
				}).catch(() => {});
				return {};
			}
			default:
				throw new BridgeError('bad-request', `Unknown method ${String(request?.method)}`);
		}
	}

	function onMessage(event: MessageEvent) {
		const request = event.data as { id?: unknown; method?: unknown; params?: unknown };
		if (typeof request?.id !== 'number' || typeof request?.method !== 'string') return;
		const id = request.id;
		Promise.resolve()
			.then(() => handle(request))
			.then((result) => post({ id, result }))
			.catch((err: unknown) =>
				post({
					id,
					error: {
						code: err instanceof BridgeError ? err.code : 'error',
						message: err instanceof Error ? err.message : String(err)
					}
				})
			);
	}

	/** Hand the runtime a fresh port and everything it needs to start; a re-init switches it. */
	function init() {
		const target = iframe?.contentWindow;
		if (!target) return;
		port?.close();
		const channel = new MessageChannel();
		port = channel.port1;
		port.onmessage = onMessage;
		const message: ArtifactInitMessage = {
			kemiriAssistant: 'init',
			version: 1,
			artifact: { id: artifact.id, title: artifact.title },
			theme: { mode },
			online,
			readOnly: readOnly || !online
		};
		target.postMessage(message, '*', [channel.port2]);
	}

	let source: EventSource | undefined;

	function listen() {
		source?.close();
		source = new EventSource(eventsUrl(artifact.id));
		source.addEventListener('build', (e) => {
			const data = JSON.parse((e as MessageEvent).data) as { id: string | null; ok: boolean };
			// A new src reloads the frame; its load starts a new bridge port.
			build = data.id ?? String(Date.now());
			onBuild?.(data);
		});
		source.addEventListener('data', (e) => {
			const data = JSON.parse((e as MessageEvent).data) as { name: string };
			event('data.changed', { name: data.name });
		});
		source.addEventListener('state', (e) => {
			const data = JSON.parse((e as MessageEvent).data) as {
				key: string;
				value: unknown;
				version: string;
				by?: string;
			};
			// The echo of this tab's own write: the page already has the value, and
			// re-applying it would re-derive everything the page shows.
			if (data.by === CLIENT_ID) return;
			event('state.changed', { key: data.key, value: data.value });
		});
		source.addEventListener('manifest', () => onManifest?.());
	}

	$effect(() => {
		if (online) {
			if (offlineObject) {
				URL.revokeObjectURL(offlineObject);
				offlineObject = undefined;
			}
			offlineUrl = undefined;
			return;
		}
		// A sandboxed frame is an opaque origin, which a service worker does not
		// control: the host reads the kept page itself and opens it from a blob.
		let stale = false;
		void cachedArtifactFrame(artifact.id).then(async (response) => {
			if (!response || stale) return;
			const html = await response.text();
			if (stale) return;
			if (offlineObject) URL.revokeObjectURL(offlineObject);
			offlineObject = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
			offlineUrl = offlineObject;
		});
		return () => {
			stale = true;
		};
	});

	$effect(() => {
		void artifact.id;
		listen();
		return () => source?.close();
	});

	$effect(() => {
		// Read the reactive values the runtime is told about.
		void mode;
		void online;
		void readOnly;
		if (!port) return;
		event('theme', { mode });
		event('online', { online, readOnly: readOnly || !online });
	});

	$effect(() => {
		const onScheme = () => (mode = dark.matches ? 'dark' : 'light');
		dark.addEventListener('change', onScheme);
		return () => dark.removeEventListener('change', onScheme);
	});

	onDestroy(() => {
		source?.close();
		port?.close();
		if (offlineObject) URL.revokeObjectURL(offlineObject);
	});
</script>

{#if asking}
	{@const link = asking}
	<!-- The page asked to open a link; the user sees the URL before it is. -->
	<div
		class="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 backdrop-blur-sm sm:place-items-center"
		role="presentation"
	>
		<div
			class="mb-[env(safe-area-inset-bottom)] w-full max-w-md rounded-3xl border border-(--border) bg-(--bg) p-5 shadow-(--shadow-lg)"
			role="alertdialog"
			aria-modal="true"
		>
			<p class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-(--fg-subtle)">
				<ExternalLink class="size-3.5" />
				{m.artifact_link_title()}
			</p>
			<p class="text-sm break-all text-(--fg-muted)">{link.url}</p>
			<label class="mt-3 flex items-center gap-2 text-sm">
				<input
					type="checkbox"
					bind:checked={alwaysForHost}
					class="size-4 accent-(--color-accent-2)"
				/>
				{m.artifact_link_always({ host: link.host })}
			</label>
			<div class="mt-5 flex justify-end gap-2">
				<button type="button" class="btn" onclick={() => answering(false)}>{m.cancel()}</button>
				<button type="button" class="btn primary" onclick={() => answering(true)}>
					{m.artifact_link_open()}
				</button>
			</div>
		</div>
	</div>
{/if}

<div class="relative h-full min-h-0 bg-white">
	{#if readOnly || !online}
		<p
			class="absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-full bg-(--warning)/15 px-3 py-1 text-xs text-(--warning)"
		>
			{m.artifact_read_only()}
		</p>
	{/if}
	<iframe
		bind:this={iframe}
		src={offlineUrl ?? frameSrc(artifact.id, build)}
		sandbox="allow-scripts allow-forms"
		referrerpolicy="no-referrer"
		title={artifact.title}
		class="size-full"
		onload={init}
	></iframe>
</div>

<style>
	.btn {
		height: 2.5rem;
		padding: 0 1.1rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.875rem;
		font-weight: 550;
	}
	.btn:hover {
		background: var(--surface-2);
	}
	.btn.primary {
		border: 0;
		color: white;
		background: var(--grad);
	}
</style>
