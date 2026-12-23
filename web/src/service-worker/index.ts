/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/**
 * Makes the app start fast and work offline (`docs/OFFLINE.md`). Page loads go
 * to the network first (the chat is live) and fall back to the app's shell
 * kept here, so the pages run from what the browser keeps
 * (`#lib/offline`); without a shell, an offline page.
 *
 * - All build output is cached when the worker installs (~17 MB, mostly
 *   syntax-highlighting and diagram chunks): offline, a chunk never fetched
 *   would be missing. Its file names are content hashes, so a cached copy
 *   is never stale.
 * - The shell is the same for every page but for how deep its relative
 *   paths go (`../`), so one is kept per depth, fetched when the worker
 *   installs (online, as it was just downloaded; it may activate offline,
 *   once the last page of the old one closes) from pages that render
 *   nothing on the server.
 * - Media kept with chats and tickets (`/api/media/<id>`, content hashes)
 *   come from the cache first; the page fills it and empties it as chats
 *   come and go. So do replies read aloud (`#lib/offline/speech`), once
 *   played and kept whole, served with ranges as `<audio>` asks. Other responses are not cached: API data comes from the
 *   page's own copy, and the session event stream never finishes.
 * - With the tab closed, Background Sync sends what the user did offline
 *   (`#lib/offline/sender`) when the network is back.
 *
 * It also shows the server's push notifications (`#lib/server/push`), but
 * for a reminder an open tab rang itself offline (`#lib/offline/alarms`):
 * that one is replaced quietly, or not shown once acted on. Snooze and
 * Done on a reminder's notification are queued as any change is.
 */
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { asset } from '$app/paths';
import type { PushMessage } from '../lib/notifications';
import { markRang, pressed, rangKey, readRang } from '../lib/offline/alarms';
import { flush } from '../lib/offline/sender';
import { parseSpeechPath, ranged, SPEECH_CACHE } from '../lib/offline/speech';

const PREFIX = 'kemiri-assistant-';
const CACHE = PREFIX + version;
/** Kept across versions: content hashes, which the page fills and empties (`#lib/offline`). */
const MEDIA = 'kemiri-assistant-media';
/** Built artifact pages and their `public/` files; filled as frames are shown, for read-only offline. */
const ARTIFACTS = 'kemiri-assistant-artifacts';
const OFFLINE = asset('offline.html');

/** How deep a page's relative paths go: `/` and `/reminders` 0, `/c/<id>` 1, `/notes/a/b` 2. */
const depthOf = (pathname: string) => Math.max(0, pathname.split('/').filter(Boolean).length - 1);
/** Pages that render nothing on the server, one per depth, to keep the shell from. */
const SHELLS = [
	'/',
	'/c/offline',
	'/notes/offline/offline',
	'/notes/offline/offline/offline',
	'/notes/a/b/c/offline'
];
const shellKey = (depth: number) => `/__shell/${depth}`;

/** Keeps the shell for each depth, with its headers (the Content-Security-Policy among them). */
async function keepShells() {
	const cache = await caches.open(CACHE);
	await Promise.all(
		SHELLS.map(async (path) => {
			const res = await fetch(path, { credentials: 'same-origin' }).catch(() => undefined);
			if (res?.ok && res.headers.get('content-type')?.startsWith('text/html'))
				await cache.put(shellKey(depthOf(path)), res);
		})
	);
}

// `$app/manifest` paths are relative to the base path, where this worker lives.
const BUILD = new Set(immutable.map((file) => new URL(file.path, self.location.href).pathname));
const STATIC = new Set(assets.map((file) => asset(file.path)));

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => Promise.all([cache.addAll([...STATIC, ...BUILD]), keepShells()]))
	);
});

self.addEventListener('activate', (event) => {
	// Runs once no page uses the previous worker, so its cache is free to go.
	// Other caches are not ours: remote functions keep `sveltekit:*`.
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter(
							(k) =>
								k.startsWith(PREFIX) &&
								k !== CACHE &&
								k !== MEDIA &&
								k !== SPEECH_CACHE &&
								k !== ARTIFACTS
						)
						.map((k) => caches.delete(k))
				)
			)
	);
});

/** A page load: the network, else the shell for its depth, else the offline page. */
async function navigate(request: Request, pathname: string): Promise<Response> {
	try {
		return await fetch(request);
	} catch {
		const cache = await caches.open(CACHE);
		return (
			(await cache.match(shellKey(depthOf(pathname)))) ??
			(await caches.match(OFFLINE)) ??
			Response.error()
		);
	}
}

async function media(request: Request, pathname: string): Promise<Response> {
	const cache = await caches.open(MEDIA);
	const cached = await cache.match(pathname);
	if (cached) return cached;
	const response = await fetch(request);
	if (response.ok) void cache.put(pathname, response.clone());
	return response;
}

/** A reply read aloud: kept, from the cache, with the range asked for; else the server's stream. */
async function speech(request: Request, pathname: string): Promise<Response> {
	const kept = await (await caches.open(SPEECH_CACHE)).match(pathname);
	return kept ? ranged(kept, request.headers.get('range')) : fetch(request);
}

async function cacheFirst(request: Request, pathname: string) {
	const cache = await caches.open(CACHE);
	const cached = await cache.match(pathname);
	if (cached) return cached;
	const response = await fetch(request);
	if (response.ok) void cache.put(pathname, response.clone());
	return response;
}

/** A built artifact page (or a `public/` file): the network, then the last one kept (read-only offline). */
async function artifactPage(request: Request, pathname: string) {
	const cache = await caches.open(ARTIFACTS);
	try {
		const response = await fetch(request);
		if (response.ok) void cache.put(pathname, response.clone());
		return response;
	} catch (err) {
		const cached = await cache.match(pathname);
		if (cached) return cached;
		throw err;
	}
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;

	if (BUILD.has(url.pathname) || STATIC.has(url.pathname)) {
		event.respondWith(cacheFirst(request, url.pathname));
	} else if (
		/^\/api\/apps\/artifacts\/[a-z0-9-]{1,48}\/frame\/?(?:\/public\/.*)?$/.test(url.pathname)
	) {
		// A frame is a navigation, so it must be caught before the generic shell.
		event.respondWith(artifactPage(request, url.pathname));
	} else if (request.mode === 'navigate') {
		event.respondWith(navigate(request, url.pathname));
	} else if (/^\/api\/media\/[0-9a-f]{32}$/.test(url.pathname) && !url.search) {
		event.respondWith(media(request, url.pathname));
	} else if (parseSpeechPath(url.pathname) && !url.search) {
		event.respondWith(speech(request, url.pathname));
	}
});

interface SyncEvent extends ExtendableEvent {
	readonly tag: string;
}

/** The open pages read the queue again: the worker sent or added to it. */
async function queueChanged() {
	for (const client of await self.clients.matchAll({ type: 'window' }))
		client.postMessage({ type: 'queue' });
}

/** Asks the browser to send the queue once the network is back, even with no tab open. */
const syncLater = () =>
	(
		self.registration as ServiceWorkerRegistration & {
			sync?: { register(tag: string): Promise<void> };
		}
	).sync
		?.register('kemiri-assistant-outbox')
		.catch(() => {});

// What the user did offline, sent with the tab closed once the network is back; the open pages read it again.
self.addEventListener('sync', ((event: SyncEvent) => {
	if (event.tag !== 'kemiri-assistant-outbox') return;
	event.waitUntil(
		flush().then(async (flushed) => {
			await queueChanged();
			// Still something to send: the browser tries again later.
			if (!flushed.empty) throw new Error('The server is out of reach.');
		})
	);
}) as EventListener);

self.addEventListener('push', (event) => {
	const message: PushMessage = event.data?.json() ?? {
		title: 'Kemiri Assistant',
		body: '',
		url: '',
		tag: ''
	};
	// A push must always show a notification: browsers revoke the subscription
	// of sites that stay silent. The server skips chats someone is looking at.
	event.waitUntil(
		(async () => {
			// A reminder an open tab rang itself while offline: the late push replaces it quietly,
			// and once it was snoozed or done there it shows nothing (rare enough for the browser
			// to let it pass).
			const rang =
				message.reminder && message.at
					? (await readRang())[rangKey(message.reminder, message.at)]
					: undefined;
			const here = rang !== undefined;
			if (rang?.acted) return;
			await self.registration.showNotification(message.title, {
				body: message.body,
				tag: message.tag,
				icon: asset('icon-192.png'),
				silent: here,
				data: {
					url: message.url,
					reminder: message.reminder,
					at: message.at,
					chat: message.chat,
					question: message.question
				},
				...(message.actions ? { actions: message.actions } : {})
			} as NotificationOptions);
		})()
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const { reminder, at } = (event.notification.data ?? {}) as { reminder?: string; at?: string };
	if (reminder && (event.action === 'snooze' || event.action === 'done')) {
		// Snoozed or done in place, offline too: the reminder's page needn't open.
		const action = event.action;
		event.waitUntil(
			(async () => {
				if (at) await markRang(Number(reminder), Number(at), true);
				const flushed = await pressed(Number(reminder), action);
				await queueChanged();
				if (!flushed.empty) await syncLater();
			})().catch((err) => console.error('Failed to act on the reminder', err))
		);
		return;
	}
	const url = new URL(event.notification.data?.url ?? '', self.registration.scope);
	const { chat, question } = (event.notification.data ?? {}) as {
		chat?: string;
		question?: string;
	};
	const answer = event.action === 'allow' || event.action === 'deny';
	event.waitUntil(
		(async () => {
			if (chat && question && answer) {
				// Answered in place; the chat opens when that fails or the question had closed.
				const api = new URL(`api/sessions/${chat}/ui/${question}`, self.registration.scope);
				const res = await fetch(api, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ confirmed: event.action === 'allow' })
				}).catch(() => undefined);
				if (res?.ok) return;
			}
			const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const open = windows.find((w) => w.url === url.href) ?? windows[0];
			if (!open) {
				await self.clients.openWindow(url.href);
				return;
			}
			await open.focus();
			// Navigating inside the app keeps it running, unlike `client.navigate()`.
			if (open.url !== url.href) open.postMessage({ type: 'open', url: url.pathname });
		})()
	);
});
