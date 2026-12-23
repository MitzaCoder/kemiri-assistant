import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isRedirect, type RequestEvent } from '@sveltejs/kit';
// @ts-expect-error The internal export has no public types of its own.
import { with_request_store } from '@sveltejs/kit/internal/server';
import { describe, expect, it, vi } from 'vitest';
import { handle, isPublic, PUBLIC } from './hooks.server';

// `$app/server` pulls SvelteKit's remote-function runtime, which vitest cannot
// resolve (the same `<sveltekit:generated>` gap as the chat specs). The hook
// only hands the getter to better-auth's cookie plugin, which this test never
// reaches: no cookie is ever set.
vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));

/*
 * The guard against forgetting auth (AUTH.md): every route and every remote
 * function is called through the real `handle` without a session, and must be
 * answered by the gate unless it is on the short PUBLIC list. A new private
 * route needs no test; a public one fails here until it is added with a
 * reason.
 */

const appDir = process.cwd();
const routesDir = path.join(appDir, 'src/routes');
const libDir = path.join(appDir, 'src/lib');

function walk(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(dir, entry.name);
		return entry.isDirectory() ? walk(file) : [file];
	});
}

/** `/api/apps/artifacts/[id]/frame` from its directory; groups and params become `x`. */
function routePath(dir: string): string {
	const segments = path
		.relative(routesDir, dir)
		.split(path.sep)
		.filter(Boolean)
		.filter((segment) => !/^\(.+\)$/.test(segment))
		.map((segment) => {
			if (/^\[\[?\.\.\..+\]\]?$/.test(segment)) return 'x/y';
			return /^\[.+\]$/.test(segment) ? 'x' : segment;
		});
	return `/${segments.join('/')}`;
}

/** The methods a `+server.ts` exports; a page or an action answers GET/POST on its path. */
function methodsOf(file: string): string[] {
	const source = readFileSync(file, 'utf8');
	const methods = [
		...source.matchAll(/export const (GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|FALLBACK)\b/g)
	];
	return methods.map((match) => (match[1] === 'FALLBACK' ? 'GET' : match[1]));
}

function pageAndApiRoutes(): { pathname: string; method: string }[] {
	const routes: { pathname: string; method: string }[] = [];
	for (const file of walk(routesDir)) {
		const base = path.basename(file);
		if (base === '+page.svelte')
			routes.push({ pathname: routePath(path.dirname(file)), method: 'GET' });
		else if (base === '+server.ts')
			for (const method of methodsOf(file))
				routes.push({ pathname: routePath(path.dirname(file)), method });
	}
	return routes;
}

/** SvelteKit's remote hash (djb2 of the module's path from the app root). */
function remoteHash(file: string): string {
	const value = path.relative(appDir, file).split(path.sep).join('/');
	let hash = 5381;
	let index = value.length;
	while (index) hash = (hash * 33) ^ value.charCodeAt(--index);
	return (hash >>> 0).toString(36);
}

function remoteRoutes(): string[] {
	const routes: string[] = [];
	for (const file of walk(libDir)) {
		if (!file.endsWith('.remote.ts')) continue;
		const hash = remoteHash(file);
		for (const match of readFileSync(file, 'utf8').matchAll(/export const ([A-Za-z_$][\w$]*)/g))
			routes.push(`/_app/remote/${hash}/${match[1]}`);
	}
	return routes;
}

/** Calls the real hook stack with no cookie, and records whether the request reached a route. */
async function call(pathname: string, method = 'GET') {
	let resolved = false;
	const url = new URL(pathname, 'http://localhost:5173');
	const request = new Request(url, { method });
	const event = {
		url,
		request,
		locals: {},
		params: {},
		route: { id: null },
		cookies: {
			get: () => undefined,
			getAll: () => [],
			set: () => {},
			delete: () => {},
			serialize: () => ''
		},
		setHeaders: () => {},
		getClientAddress: () => '127.0.0.1',
		isDataRequest: false,
		isSubRequest: false,
		platform: undefined,
		fetch
	} as unknown as RequestEvent;
	const resolve = vi.fn(async () => {
		resolved = true;
		return new Response('<html lang="en" dir="ltr"></html>', {
			status: 200,
			headers: { 'content-type': 'text/html' }
		});
	});

	try {
		// `sequence` (the real hook chain) needs the request store `respond` sets up.
		const response = await with_request_store({ event, state: {} }, () =>
			handle({ event, resolve })
		);
		return { response, resolved };
	} catch (err) {
		// `redirect()` in a hook is thrown; SvelteKit turns it into the response.
		if (isRedirect(err))
			return {
				response: new Response(null, {
					status: err.status,
					headers: { location: err.location }
				}),
				resolved
			};
		throw err;
	}
}

const routeCalls = pageAndApiRoutes()
	.filter((route) => !isPublic(route.pathname))
	.map((route) => [route.pathname, route.method] as const);
const remoteCalls = remoteRoutes();

describe('the auth gate', () => {
	it('does not let the first network visitor configure an unpaired server', async () => {
		const attempt = await call('/api/setup', 'POST');
		expect(attempt.resolved).toBe(false);
		expect(attempt.response.status).toBe(401);
		expect((await call('/setup')).response.headers.get('location')).toMatch(/^\/pair/);
	});
	it('has a small PUBLIC list, each entry a path with a reason', () => {
		expect(PUBLIC.length).toBeLessThanOrEqual(6);
		for (const entry of PUBLIC) expect(entry).toMatch(/^\//);
		expect(isPublic('/pair')).toBe(true);
		expect(isPublic('/.well-known/kemiri-assistant')).toBe(true);
		expect(existsSync(path.join(routesDir, '.well-known/kemiri-assistant/+server.ts'))).toBe(true);
		expect(isPublic('/api/auth/pair')).toBe(true);
		expect(isPublic('/api/authish')).toBe(false);
		expect(isPublic('/c/1')).toBe(false);
	});

	it('has no /demo routes', () => {
		expect(existsSync(path.join(routesDir, 'demo'))).toBe(false);
	});

	it.each(routeCalls)('denies %s %s without a session', async (pathname, method) => {
		const { response, resolved } = await call(pathname, method);
		expect(resolved).toBe(false);
		const wantsJson =
			pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/_app/remote/');
		expect(response.status).toBe(wantsJson ? 401 : 303);
		if (!wantsJson) expect(response.headers.get('location')).toMatch(/^\/pair\?redirect=/);
	});

	it.each(remoteCalls)('denies the remote function %s without a session', async (pathname) => {
		const { response, resolved } = await call(pathname, 'GET');
		expect(resolved).toBe(false);
		expect(response.status).toBe(401);
	});

	it('answers the PUBLIC pages without a session', async () => {
		for (const pathname of PUBLIC) {
			// better-auth's own endpoints are answered by its handler, not by a route here.
			if (pathname.startsWith('/api/auth')) continue;
			expect((await call(pathname)).resolved, pathname).toBe(true);
		}
	});
});
