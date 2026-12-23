/**
 * The artifact bridge: the contract between a built artifact page and its
 * host (the web app's `ArtifactFrame`, or Android's WebView).
 *
 * This file is imported by the host code and by the in-page runtime
 * (`$lib/artifacts/runtime`), and is bundled into the page. Keep it free of
 * anything the page cannot run: types, a few constants and guards only.
 *
 * The handshake, from `docs/ARTIFACTS.md`:
 *
 * 1. When the page loads, the host posts the init message to the page's
 *    window with a `MessagePort` (`iframe.contentWindow.postMessage(init, '*',
 *    [port])` on the web; `WebView.postWebMessage` with a port from
 *    `createWebMessageChannel` on Android). The runtime listens for it and
 *    uses that port for everything after.
 * 2. On the port, JSON requests and replies (`{ id, method, params }` /
 *    `{ id, result }` / `{ id, error }`) and host events (`{ event, data }`).
 *
 * A host may re-init at any time (a new build, a theme flip, a device
 * rotation); the runtime then drops the old port and uses the new one.
 */

/** Bumped only when a change would break a host or a page built for the old one. */
export const ARTIFACT_PROTOCOL_VERSION = 1;

/** Keys (state) and names (data) are this, up to 64 characters. */
export const ARTIFACT_KEY_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** Whether `key` is a valid data name or state key. */
export function isArtifactKey(key: string): boolean {
	return ARTIFACT_KEY_RE.test(key);
}

export type ArtifactThemeMode = 'light' | 'dark';

export interface ArtifactIdentity {
	/** The artifact's id: `[a-z0-9-]`, matching its folder under `agent/artifacts/`. */
	id: string;
	title: string;
}

/**
 * The first message on the page's window, with the port in `event.ports[0]`.
 * `theme` is what the host shows now; `online`/`readOnly` describe the
 * device's network, where offline reads work but writes do not.
 */
export interface ArtifactInitMessage {
	kemiriAssistant: 'init';
	version: number;
	artifact: ArtifactIdentity;
	theme: { mode: ArtifactThemeMode };
	online: boolean;
	readOnly: boolean;
	/**
	 * How the page sends a message back to the host. Omitted means the host's
	 * port carries structured objects, as the web's `MessagePort` does.
	 * Android's `WebView` port carries only strings, so its init says
	 * `'string'` and the runtime sends JSON text instead.
	 */
	transport?: 'string';
}

export interface ArtifactFetchRequest {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
}

/** What the proxy answered, or the host's last stored answer of the same URL. */
export interface ArtifactFetchResponse {
	status: number;
	headers: Record<string, string>;
	body: string;
	/** When the answer was made, ms since the epoch. */
	at: number;
	/** True when the host served its stored copy (offline, or upstream failed). */
	cached: boolean;
}

/**
 * Every request the page can make. `params` and `result` are JSON.
 *
 * Error `code`s the runtime understands: `read-only` (`state.set` offline),
 * `not-approved` (the host is included in `error.host`), `offline` (a
 * `fetch` with nothing stored), `bad-request`, `unknown-method`, `internal`.
 */
export interface ArtifactMethods {
	/** `data/<name>.json`, as the server has it. */
	'data.get': { params: { name: string }; result: { value: unknown; version: string } };
	/** Every state value at once, used to hydrate on boot. */
	'state.getAll': {
		params: Record<string, never>;
		result: { values: Record<string, unknown>; version: number };
	};
	/** Writes one key; `value: null` deletes it. Returns the store's new version. */
	'state.set': { params: { key: string; value: unknown }; result: { version: number } };
	/** An approved host, through the server (`connect`), with the host's cache behind it. */
	fetch: { params: ArtifactFetchRequest; result: ArtifactFetchResponse };
	/** Puts `text` in the composer of the artifact's chat; the user sends it. */
	ask: { params: { text: string }; result: Record<string, never> };
	/** Opens `url` after a confirmation (unless the host is already allowed for it). */
	open: { params: { url: string }; result: Record<string, never> };
	/** A page error, kept for `artifact_check`. */
	error: { params: { message: string; stack?: string }; result: Record<string, never> };
}

export type ArtifactMethod = keyof ArtifactMethods;

export interface ArtifactRpcRequest<M extends ArtifactMethod = ArtifactMethod> {
	id: number;
	method: M;
	params: ArtifactMethods[M]['params'];
}

export interface ArtifactRpcResult<M extends ArtifactMethod = ArtifactMethod> {
	id: number;
	result: ArtifactMethods[M]['result'];
}

export interface ArtifactRpcError {
	id: number;
	error: { code: string; message: string; host?: string };
}

/** Events the host pushes to every connected page of one artifact. */
export interface ArtifactEvents {
	/** `data/<name>.json` changed; `version` is the new one when known. */
	'data.changed': { name: string; version?: string };
	/** A state value changed (on any device); `value: null` means deleted. */
	'state.changed': { key: string; value: unknown; version?: number };
	theme: { mode: ArtifactThemeMode };
	online: { online: boolean; readOnly: boolean };
}

export type ArtifactEventName = keyof ArtifactEvents;

export interface ArtifactEvent<E extends ArtifactEventName = ArtifactEventName> {
	event: E;
	data: ArtifactEvents[E];
}

/** Anything a host may post to the page's window or its port. */
export type ArtifactMessage =
	ArtifactInitMessage | ArtifactRpcRequest | ArtifactRpcResult | ArtifactRpcError | ArtifactEvent;

/** Whether a parsed message is the init handshake. */
export function isArtifactInit(value: unknown): value is ArtifactInitMessage {
	if (typeof value !== 'object' || value === null) return false;
	const message = value as Partial<ArtifactInitMessage>;
	return (
		message.kemiriAssistant === 'init' &&
		typeof message.version === 'number' &&
		typeof message.artifact === 'object' &&
		message.artifact !== null &&
		typeof message.artifact.id === 'string' &&
		message.artifact.id.length > 0
	);
}

/**
 * The frame's policy, as a header (the web app and Android set it) and as a
 * meta tag (the build writes it, so a page opened directly is still fenced).
 *
 * `connect-src 'none'` is the important one: the page reaches the network
 * only through the bridge, where the server checks the host against the
 * user's approvals. `img-src 'self'` lets it show its own `public/` files,
 * the map tiles and the server's image proxy (`image(url)`);
 * `data:`/`blob:` cover inlined export assets and the runtime's own needs.
 * `form-action 'none'` stops a real submit even though `allow-forms` lets a
 * page's `onsubmit` handler run. `sandbox` in the header keeps a
 * directly-opened URL sandboxed too.
 *
 * `frame-ancestors 'self'` is what lets the app frame the page; it is
 * ignored in a meta tag, which is fine.
 */
function artifactCspRules(imageSources: string): string[] {
	return [
		"default-src 'none'",
		"script-src 'unsafe-inline'",
		"style-src 'unsafe-inline'",
		`img-src ${imageSources}`,
		"font-src 'self' data:",
		"media-src 'self' data: blob:",
		"connect-src 'none'",
		"object-src 'none'",
		"form-action 'none'",
		"base-uri 'none'"
	];
}

export const ARTIFACT_FRAME_CSP = [
	...artifactCspRules("'self' data: blob:"),
	'sandbox allow-scripts allow-forms',
	"frame-ancestors 'self'"
].join('; ');

/**
 * The export's policy: the same fence, without `sandbox`. An export is opened
 * on its own, and an opaque origin would break the `localStorage` it keeps
 * its state in and `window.open` for its links. `connect-src 'none'` still
 * holds, so it reaches nothing on its own.
 *
 * `img-src` also allows `https:`: an export has no server to proxy a listing
 * photo through, so `image(url)` returns the remote URL and the browser loads
 * it directly (a no-op offline). The frame never does this — it always goes
 * through the proxy, where the host is checked.
 */
export const ARTIFACT_EXPORT_CSP = [
	...artifactCspRules("'self' data: blob: https:"),
	"frame-ancestors 'none'"
].join('; ');

/** What the export build injects before the page script, for a standalone page. */
export interface ArtifactExportData {
	artifact: ArtifactIdentity;
	/** `data/<name>.json` by name. */
	data: Record<string, unknown>;
	/** `state/<key>.json` by key. */
	state: Record<string, unknown>;
	/** `public/<path>` as a data URL, by path. */
	assets: Record<string, string>;
	/** The host's stored answers, by the key the page passed to `fetchLive`. */
	fetched?: Record<string, ArtifactFetchResponse>;
}

declare global {
	interface Window {
		/** Set by the export build; its presence puts the runtime in standalone mode. */
		__KEMIRI_ASSISTANT_EXPORT__?: ArtifactExportData;
	}
}
