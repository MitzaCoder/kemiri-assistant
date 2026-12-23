// First: points the pi SDK at the Kemiri Assistant box before anything imports it.
import { sqlite } from '#lib/server/db';
import { setupStep } from '#lib/server/db/initialize';
import { agentDir } from '#lib/server/pi/box';
import { redirect } from '@sveltejs/kit';
import { sequence, type Handle, type ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { auth } from '#lib/server/auth';
import { createBoxFiles } from '#lib/server/pi/box-files';
import { announcePairing } from '#lib/server/pairing';
import { startScheduler } from '#lib/server/tasks/scheduler';
import { startApps } from '#lib/server/apps';
import { startSync } from '#lib/server/sync';
import { CONTENT_SECURITY_POLICY } from '#lib/csp';
import { getTextDirection } from '#lib/paraglide/runtime';
import { paraglideMiddleware } from '#lib/paraglide/server';

export const init: ServerInit = async () => {
	if (building) return;
	// The repository tracks the box's examples; a fresh checkout gets its own files.
	createBoxFiles(agentDir);
	startScheduler();
	startApps();
	startSync();
	await announcePairing((await auth.$context).internalAdapter);
};

/**
 * The only paths answered without a session. Everything else is private by
 * default, including routes added later and the remote functions under
 * `/_app/remote/`; a public entry needs a reason here (AUTH.md).
 *
 * An entry covers itself and its subpaths.
 */
export const PUBLIC = [
	// The pairing page: a device with no session exchanges the token in its
	// fragment for one. Without a token it only says how to get a link.
	'/pair',
	// The server's own description: its id, name, version and routes. A client
	// checks the id before it sends a token or a session to any route.
	'/.well-known/kemiri-assistant',
	// better-auth's endpoints: pair, get-session, sign-out and the devices list.
	// A session is what the rest of the app needs; these are how one is made.
	'/api/auth',
	// The PWA manifest and the offline page the service worker shows when the
	// server is unreachable. Both are static and name no data.
	'/manifest.webmanifest',
	'/offline.html',
	// The service worker itself: the browser must be able to fetch it before
	// pairing, and it shows only cached app output and the offline page.
	'/service-worker.js'
] as const;

export function isPublic(pathname: string): boolean {
	return PUBLIC.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** A path whose clients want a 401 they can read, not a page to render. */
function wantsJson(pathname: string): boolean {
	return (
		pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/_app/remote/')
	);
}

function unauthorized(): Response {
	return new Response(JSON.stringify({ error: 'Unauthorized' }), {
		status: 401,
		headers: {
			'content-type': 'application/json',
			'cache-control': 'no-store',
			// The Android app sends the session as `Authorization: Bearer` (AUTH.md).
			'www-authenticate': 'Bearer'
		}
	});
}

// `event.request` is read-only in Kit 3; `reroute` already de-localizes the URL.
const handleParaglide: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, ({ locale }) => {
		return resolve(event, {
			transformPageChunk: ({ html }) =>
				html
					.replace('%paraglide.lang%', locale)
					.replace('%paraglide.dir%', getTextDirection(locale))
		});
	});

/** Whether a request is better-auth's to answer (`/api/auth` and below). */
function isAuthPath(pathname: string): boolean {
	return pathname === '/api/auth' || pathname.startsWith('/api/auth/');
}

const handleBetterAuth: Handle = async ({ event, resolve }) => {
	const session = await auth.api.getSession({ headers: event.request.headers });

	if (session) {
		event.locals.session = session.session;
		event.locals.user = session.user;
	}

	// Not better-auth's own `svelteKitHandler`: it cannot follow a dynamic
	// `baseURL` across the server's routes (AUTH.md), so the path check is here.
	if (!building && isAuthPath(event.url.pathname)) return auth.handler(event.request);

	return resolve(event);
};

/**
 * Deny by default: without a session, APIs and remote functions answer 401
 * and pages go to `/pair`. The tailnet is the outer wall; this keeps a device
 * or process on it that is not paired from reaching the agent.
 */
const handleAuth: Handle = async ({ event, resolve }) => {
	if (event.locals.user && event.url.pathname === '/' && setupStep(sqlite)) redirect(303, '/setup');
	if (isPublic(event.url.pathname) || event.locals.user) return resolve(event);

	if (wantsJson(event.url.pathname)) return unauthorized();

	const target = event.url.pathname + event.url.search;
	redirect(303, `/pair?redirect=${encodeURIComponent(target)}`);
};

/** Pages load resources from the app only (see `#lib/csp`); a route that sets its own CSP (the artifact frame) keeps it. */
const handleCsp: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	if (
		!response.headers.has('content-security-policy') &&
		response.headers.get('content-type')?.startsWith('text/html')
	)
		response.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
	return response;
};

export const handle: Handle = sequence(
	handleCsp,
	handleParaglide,
	// Sets `locals.user`/`locals.session` and answers better-auth's own paths.
	handleBetterAuth,
	// Last: it must see the session before it can let a request through.
	handleAuth
);
