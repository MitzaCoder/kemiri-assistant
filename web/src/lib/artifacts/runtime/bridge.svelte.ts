/**
 * The runtime's bridge to the host: the handshake, requests, host events and
 * the standalone (export) mode. Everything the page does over the network,
 * the clipboard or the app goes through here.
 *
 * The rest of the runtime (`data`, `state`, `fetchLive`) is built on the two
 * exports this file keeps small: `request` and `on`.
 */
import {
	ARTIFACT_PROTOCOL_VERSION,
	isArtifactInit,
	type ArtifactEventName,
	type ArtifactEvents,
	type ArtifactExportData,
	type ArtifactFetchRequest,
	type ArtifactIdentity,
	type ArtifactMethod,
	type ArtifactMethods,
	type ArtifactThemeMode
} from '../protocol';

/** An error a host sent back, or the runtime's own `no-host`. */
export class ArtifactBridgeError extends Error {
	readonly code: string;
	/** For `not-approved`: the host the page asked for. */
	readonly host: string | undefined;

	constructor(code: string, message: string, host?: string) {
		super(message);
		this.name = 'ArtifactBridgeError';
		this.code = code;
		this.host = host;
	}
}

export type ConnectionMode = 'connecting' | 'host' | 'export';

/**
 * What the page knows about itself and its host, reactive. `mode` is
 * `connecting` until the init handshake (or an export) lands; `theme`,
 * `online` and `readOnly` follow the host's events.
 */
export const connection = $state({
	mode: 'connecting' as ConnectionMode,
	connected: false,
	theme: 'light' as ArtifactThemeMode,
	online: true,
	readOnly: false,
	artifact: { id: '', title: '' } as ArtifactIdentity
});

let port: MessagePort | undefined;
/** How a page-to-host message travels on the port: an object, or JSON text (Android's WebView). */
let transport: 'object' | 'string' = 'object';
let booted = false;
let nextId = 1;
let exportData: ArtifactExportData | undefined;

interface Pending {
	resolve: (value: unknown) => void;
	reject: (error: ArtifactBridgeError) => void;
}

// Plain bookkeeping, not reactive state: the port's pending replies and the event listeners.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const pending = new Map<number, Pending>();
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const listeners = new Map<ArtifactEventName, Set<(data: unknown) => void>>();

let resolveReady: (() => void) | undefined;
const ready = new Promise<void>((resolve) => {
	resolveReady = resolve;
});

function markConnected() {
	connection.connected = true;
	resolveReady?.();
	resolveReady = undefined;
}

function toBridgeError(error: unknown): ArtifactBridgeError {
	if (error instanceof ArtifactBridgeError) return error;
	return new ArtifactBridgeError(
		'internal',
		error instanceof Error ? error.message : String(error)
	);
}

/** The export's data, when this page is a standalone export. */
export function exportState(): ArtifactExportData | undefined {
	return exportData;
}

/**
 * Starts listening for the host. The generated entry calls this before it
 * mounts `App.svelte`; calling it twice does nothing. In an export the
 * embedded data decides the mode instead.
 */
export function boot(): void {
	if (booted || typeof window === 'undefined') return;
	booted = true;
	const exported = window.__KEMIRI_ASSISTANT_EXPORT__;
	if (exported) {
		startExport(exported);
		return;
	}
	window.addEventListener('message', onWindowMessage);
	window.addEventListener('error', onWindowError);
	window.addEventListener('unhandledrejection', onUnhandledRejection);
}

function forEachListener(
	event: ArtifactEventName,
	run: (handler: (data: unknown) => void) => void
) {
	for (const handler of listeners.get(event) ?? []) run(handler);
}

/** Subscribes to a host event; the returned function unsubscribes. */
export function on<E extends ArtifactEventName>(
	event: E,
	handler: (data: ArtifactEvents[E]) => void
): () => void {
	let set = listeners.get(event);
	if (!set) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		set = new Set();
		listeners.set(event, set);
	}
	const entry = handler as (data: unknown) => void;
	set.add(entry);
	return () => set.delete(entry);
}

function emit<E extends ArtifactEventName>(event: E, data: ArtifactEvents[E]) {
	forEachListener(event, (handler) => handler(data));
}

/**
 * Sends one request. Rejects with `no-host` when the host never connected,
 * or with the host's `{ code, message }` (see `ArtifactMethods`).
 */
export async function request<M extends ArtifactMethod>(
	method: M,
	params: ArtifactMethods[M]['params']
): Promise<ArtifactMethods[M]['result']> {
	if (connection.mode === 'export') {
		return (await standalone(method, params)) as ArtifactMethods[M]['result'];
	}
	if (!connection.connected) {
		// One timeout only while the host has not said hello yet; afterwards the port is here.
		await Promise.race([
			ready,
			new Promise<never>((_, reject) =>
				setTimeout(
					() =>
						reject(
							new ArtifactBridgeError(
								'no-host',
								'Kemiri Assistant did not connect to this page in time.'
							)
						),
					10_000
				)
			)
		]);
	}
	const activePort = port;
	if (!activePort)
		throw new ArtifactBridgeError('no-host', 'This page is not connected to Kemiri Assistant.');
	const id = nextId++;
	const message = { id, method, params };
	return new Promise<ArtifactMethods[M]['result']>((resolve, reject) => {
		pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
		try {
			activePort.postMessage(transport === 'string' ? JSON.stringify(message) : message);
		} catch (error) {
			pending.delete(id);
			reject(toBridgeError(error));
		}
	});
}

function parseMessage(data: unknown): unknown {
	if (typeof data === 'string') {
		try {
			return JSON.parse(data);
		} catch {
			return undefined;
		}
	}
	return data;
}

function onWindowMessage(event: MessageEvent) {
	const message = parseMessage(event.data);
	if (!isArtifactInit(message)) return;
	const next = event.ports?.[0];
	if (!next) return;
	adoptPort(next, message);
}

function adoptPort(
	next: MessagePort,
	init: {
		artifact: ArtifactIdentity;
		theme?: { mode?: string };
		online?: boolean;
		readOnly?: boolean;
		/** Android's WebView port carries only strings, so it asks for JSON text. */
		transport?: string;
	}
) {
	port?.close();
	transport = init.transport === 'string' ? 'string' : 'object';
	for (const [id, entry] of pending) {
		pending.delete(id);
		entry.reject(new ArtifactBridgeError('reconnect', 'The host reconnected to the page.'));
	}
	port = next;
	next.onmessage = onPortMessage;
	next.start();
	connection.artifact = init.artifact;
	connection.theme = init.theme?.mode === 'dark' ? 'dark' : 'light';
	connection.online = init.online !== false;
	connection.readOnly = init.readOnly === true;
	connection.mode = 'host';
	applyTheme();
	markConnected();
}

function onPortMessage(event: MessageEvent) {
	const message = parseMessage(event.data);
	if (typeof message !== 'object' || message === null) return;
	if ('event' in message) {
		const { event: name, data } = message as { event: ArtifactEventName; data: unknown };
		handleEvent(name, data);
		return;
	}
	if ('id' in message) {
		const reply = message as {
			id: number;
			result?: unknown;
			error?: { code: string; message: string; host?: string };
		};
		const entry = pending.get(reply.id);
		if (!entry) return;
		pending.delete(reply.id);
		if (reply.error)
			entry.reject(
				new ArtifactBridgeError(reply.error.code, reply.error.message, reply.error.host)
			);
		else entry.resolve(reply.result);
	}
}

function handleEvent(name: ArtifactEventName, data: unknown) {
	if (name === 'theme') {
		const mode = (data as ArtifactEvents['theme']).mode;
		connection.theme = mode === 'dark' ? 'dark' : 'light';
		applyTheme();
	} else if (name === 'online') {
		const next = data as ArtifactEvents['online'];
		connection.online = next.online !== false;
		connection.readOnly = next.readOnly === true;
	}
	emit(name, data as ArtifactEvents[typeof name]);
}

function applyTheme() {
	if (typeof document === 'undefined') return;
	document.documentElement.dataset.theme = connection.theme;
}

function onWindowError(event: ErrorEvent) {
	reportError(event.message, event.error instanceof Error ? event.error.stack : undefined);
}

function onUnhandledRejection(event: PromiseRejectionEvent) {
	const reason = event.reason;
	reportError(
		reason instanceof Error ? reason.message : String(reason),
		reason instanceof Error ? reason.stack : undefined
	);
}

/** Sends a runtime error to the host, where `artifact_check` can read it. */
export function reportError(message: string, stack?: string): void {
	console.error(message, stack ?? '');
	if (connection.mode === 'host') void request('error', { message, stack }).catch(() => {});
}

/** A `public/` file: relative in the frame, a data URL in an export. */
export function asset(path: string): string {
	const clean = path.replace(/^\.?\//, '').replace(/^public\//, '');
	if (connection.mode === 'export') return exportData?.assets?.[clean] ?? '';
	return `public/${clean}`;
}

/**
 * A remote image, shown through the server: `image('https://cdn/x.jpg')`
 * becomes `/api/apps/artifacts/<id>/image?url=…`, so the image's host must be
 * in the artifact's `connect` list (the user approves it) and the server
 * caches the bytes. A local path (`public/…`, `/…`, `data:`, `blob:`) passes
 * through unchanged.
 *
 * In an export there is no server to proxy it, so the URL itself is returned
 * and the browser loads it directly (the export's CSP allows `https:`
 * images; offline it is simply blank).
 */
export function image(url: string): string {
	if (!url) return '';
	// Only an https remote URL is proxied; a local path or `data:`/`blob:` is already fine.
	if (!/^https:\/\//i.test(url)) return url;
	if (connection.mode === 'export') return url;
	const id = artifactId();
	if (!id) return '';
	return `/api/apps/artifacts/${id}/image?url=${encodeURIComponent(url)}`;
}

/**
 * The artifact this page belongs to: from the host once it says hello, or
 * from the frame's own URL before that (so an `image()` call in setup works).
 */
function artifactId(): string {
	if (connection.artifact.id) return connection.artifact.id;
	if (typeof location === 'undefined') return '';
	return location.pathname.match(/\/api\/apps\/artifacts\/([a-z0-9-]{1,48})\/frame\//)?.[1] ?? '';
}

/** Puts `text` in the composer of the artifact's chat; the user sends it. */
export function ask(text: string): Promise<void> {
	return request('ask', { text }).then(() => undefined);
}

/**
 * Resolves a link against the frame's own URL, so `open(asset('ticket.pdf'))`
 * (a relative `public/…` path) reaches the host as an absolute URL. An
 * absolute URL is left as it is.
 */
function resolveUrl(url: string): string {
	if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
	try {
		return new URL(url, location.href).href;
	} catch {
		return url;
	}
}

/** Opens a link through the host, after its confirmation. */
export function open(url: string): Promise<void> {
	return request('open', { url: resolveUrl(url) }).then(() => undefined);
}

// ---------------------------------------------------------------- export mode

function startExport(data: ArtifactExportData) {
	exportData = data;
	connection.mode = 'export';
	connection.artifact = data.artifact ?? { id: 'export', title: 'Artifact' };
	const media =
		typeof window.matchMedia === 'function'
			? window.matchMedia('(prefers-color-scheme: dark)')
			: undefined;
	connection.theme = media?.matches ? 'dark' : 'light';
	connection.online = typeof navigator === 'undefined' ? true : navigator.onLine;
	connection.readOnly = false;
	applyTheme();
	media?.addEventListener?.('change', (event) => {
		connection.theme = event.matches ? 'dark' : 'light';
		applyTheme();
	});
	window.addEventListener('online', () => emit('online', { online: true, readOnly: false }));
	window.addEventListener('offline', () => emit('online', { online: false, readOnly: false }));
	markConnected();
}

function exportStateKey(): string {
	return `kemiri-assistant.export.${connection.artifact.id || 'artifact'}.state`;
}

function readExportState(): Record<string, unknown> {
	let stored: Record<string, unknown>;
	try {
		stored = JSON.parse(localStorage.getItem(exportStateKey()) ?? '{}') as Record<string, unknown>;
	} catch {
		stored = {};
	}
	return { ...(exportData?.state ?? {}), ...stored };
}

/**
 * The export's kept answers to `fetchLive`, by name. The build inlines the
 * last response of each; the page shows it when there is no live data.
 */
export function exportFetched(name: string): unknown {
	return exportData?.fetched?.[name];
}

async function standalone<M extends ArtifactMethod>(
	method: M,
	params: ArtifactMethods[M]['params']
): Promise<unknown> {
	switch (method) {
		case 'data.get': {
			const { name } = params as ArtifactMethods['data.get']['params'];
			return { value: exportData?.data?.[name], version: 'export' };
		}
		case 'state.getAll':
			return { values: readExportState(), version: 1 };
		case 'state.set': {
			const { key, value } = params as ArtifactMethods['state.set']['params'];
			const values = readExportState();
			if (value === null || value === undefined) delete values[key];
			else values[key] = value;
			try {
				localStorage.setItem(exportStateKey(), JSON.stringify(values));
			} catch {
				// Private mode or a full disk: keep going, the page still works for this visit.
			}
			return { version: 1 };
		}
		case 'fetch':
			throw new ArtifactBridgeError('offline', 'A standalone page has no live data.');
		case 'ask':
			throw new ArtifactBridgeError('offline', 'A standalone page cannot ask the assistant.');
		case 'open': {
			const { url } = params as ArtifactMethods['open']['params'];
			window.open(url, '_blank', 'noopener,noreferrer');
			return {};
		}
		case 'error': {
			const { message } = params as ArtifactMethods['error']['params'];
			console.error(message);
			return {};
		}
		default:
			throw new ArtifactBridgeError('unknown-method', `Unknown method ${String(method)}`);
	}
}

export { ARTIFACT_PROTOCOL_VERSION };
export type { ArtifactExportData, ArtifactFetchRequest, ArtifactIdentity, ArtifactThemeMode };
