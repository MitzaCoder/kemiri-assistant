import { dataUrl, stateUrl } from './api';
import type { ArtifactOfflineSummary, ArtifactSummary } from './types';

/**
 * What the browser keeps of an artifact for read-only offline
 * (`docs/ARTIFACTS.md`, "Offline"): the built page by its build id, each
 * `data/` file and the state by their versions, and the last `fetch` answer
 * of each request the page made. All of it lives in the Cache API, which
 * holds the megabytes a page's data can be — `localStorage` would not.
 *
 * The offline dataset carries what to prefetch (`ArtifactOfflineSummary`),
 * so the browser keeps an artifact the user has not opened yet. `public/`
 * files are a known gap on the web: the offline frame is a blob, whose
 * opaque origin cannot be served by the service worker.
 */

const CACHE = 'kemiri-assistant-artifacts';
/** Frame URLs stay as the server serves them, so the service worker's copy is the same. */
const frameUrl = (id: string) => `/api/apps/artifacts/${id}/frame/`;
const key = (id: string, ...parts: string[]) =>
	`/__kemiriAssistant-artifact/${id}/${parts.map(encodeURIComponent).join('/')}`;

const cacheAvailable = () => typeof caches !== 'undefined';

/** What the browser kept under `id`/`parts`, or undefined. */
export async function cacheGet<T>(id: string, ...parts: string[]): Promise<T | undefined> {
	if (!cacheAvailable()) return undefined;
	try {
		const response = await (await caches.open(CACHE)).match(key(id, ...parts));
		return response ? ((await response.json()) as T) : undefined;
	} catch {
		return undefined;
	}
}

/** Keeps a JSON value under `id`/`parts`; failures (quota) leave the page online-only. */
export async function cachePut(id: string, value: unknown, ...parts: string[]) {
	if (!cacheAvailable()) return;
	try {
		await (
			await caches.open(CACHE)
		).put(
			key(id, ...parts),
			new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
		);
	} catch {
		// Full or unavailable: the page still works online.
	}
}

/** The built page kept for offline, or undefined when none was. */
export async function cachedArtifactFrame(id: string): Promise<Response | undefined> {
	if (!cacheAvailable()) return undefined;
	try {
		return await (await caches.open(CACHE)).match(frameUrl(id));
	} catch {
		return undefined;
	}
}

/** Fetches and keeps the built page when its build id differs from the one on the device. */
export async function ensureFrame(id: string, build: string | undefined) {
	if (!build || !cacheAvailable()) return;
	const kept = await cacheGet<{ build: string }>(id, 'build');
	if (kept?.build === build) return;
	try {
		const response = await fetch(frameUrl(id), { cache: 'no-store' });
		if (!response.ok) return;
		const cache = await caches.open(CACHE);
		await cache.put(frameUrl(id), response.clone());
		await cachePut(id, { build }, 'build');
	} catch {
		// Offline: the page it kept last time stays.
	}
}

/** How long a prefetch runs at most before it is left for the next sync. */
const PREFETCH_TIMEOUT_MS = 60_000;
let prefetching: Promise<void> | undefined;

/** Keeps what the offline dataset says an artifact needs, dropping what is gone. */
export function prefetchArtifacts(artifacts: ArtifactOfflineSummary[]): Promise<void> {
	prefetching ??= runPrefetch(artifacts).finally(() => (prefetching = undefined));
	return prefetching;
}

async function runPrefetch(artifacts: ArtifactOfflineSummary[]) {
	const started = Date.now();
	await pruneArtifacts(new Set(artifacts.map((a) => a.id)));
	for (const artifact of artifacts) {
		if (!artifact.offline || Date.now() - started > PREFETCH_TIMEOUT_MS) continue;
		await ensureFrame(artifact.id, artifact.build?.id);
		await prefetchData(artifact);
		await prefetchState(artifact);
	}
}

async function prefetchData(artifact: ArtifactOfflineSummary) {
	const wanted = new Set(artifact.data.map((file) => file.name));
	for (const file of artifact.data) {
		const kept = await cacheGet<{ version: string }>(artifact.id, 'data', file.name);
		if (kept?.version === file.version) continue;
		try {
			const response = await fetch(dataUrl(artifact.id, file.name), {
				headers: { accept: 'application/json' }
			});
			if (!response.ok) continue;
			const value: unknown = await response.json();
			await cachePut(artifact.id, { value, version: file.version }, 'data', file.name);
		} catch {
			// Offline: keep the last copy.
		}
	}
	await pruneKeys(artifact.id, 'data', wanted);
}

async function prefetchState(artifact: ArtifactOfflineSummary) {
	if (!artifact.stateVersion) return;
	const kept = await cacheGet<{ version: string }>(artifact.id, 'state');
	if (kept?.version === artifact.stateVersion) return;
	try {
		const response = await fetch(stateUrl(artifact.id));
		if (!response.ok) return;
		const body = (await response.json()) as { values: Record<string, unknown>; version: string };
		await cachePut(artifact.id, body, 'state');
	} catch {
		// Offline: keep the last copy.
	}
}

/** The keys under an artifact's namespace, as their path. */
async function keysUnder(id: string): Promise<{ key: string; pathname: string; name: string }[]> {
	if (!cacheAvailable()) return [];
	const cache = await caches.open(CACHE);
	const prefix = `/__kemiriAssistant-artifact/${id}/`;
	return (await cache.keys())
		.map((request) => new URL(request.url).pathname)
		.filter((pathname) => pathname.startsWith(prefix))
		.map((pathname) => ({ key: pathname, pathname, name: pathname.slice(prefix.length) }));
}

/** Drops the `<kind>/<name>` entries not in `wanted`. */
async function pruneKeys(id: string, kind: string, wanted: Set<string>) {
	if (!cacheAvailable()) return;
	const cache = await caches.open(CACHE);
	for (const { pathname, name } of await keysUnder(id)) {
		const [entryKind, ...rest] = name.split('/');
		if (entryKind !== kind) continue;
		if (!wanted.has(decodeURIComponent(rest.join('/')))) await cache.delete(pathname);
	}
}

/** Drops every kept copy of an artifact that is no longer there. */
async function pruneArtifacts(ids: Set<string>) {
	if (!cacheAvailable()) return;
	const cache = await caches.open(CACHE);
	const prefix = '/__kemiriAssistant-artifact/';
	for (const request of await cache.keys()) {
		const pathname = new URL(request.url).pathname;
		if (pathname.startsWith(prefix)) {
			const id = pathname.slice(prefix.length).split('/')[0];
			if (!ids.has(id)) await cache.delete(pathname);
		} else if (/^\/api\/apps\/artifacts\/[a-z0-9-]{1,48}\/frame\/?$/.test(pathname)) {
			const id = pathname.split('/')[4];
			if (!ids.has(id)) await cache.delete(pathname);
		}
	}
}

/** A plain summary (the API list) still gets its page kept. */
export function primeArtifactFrames(artifacts: ArtifactSummary[]) {
	return Promise.all(artifacts.map((a) => ensureFrame(a.id, a.build?.id))).then(() => undefined);
}
