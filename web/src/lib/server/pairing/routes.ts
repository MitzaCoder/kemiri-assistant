import { isIP } from 'node:net';

/**
 * The URLs this server is reachable at (`KEMIRI_ASSISTANT_PUBLIC_URLS`), and the kind of
 * each, as `GET /.well-known/kemiri-assistant` reports them (AUTH.md). Every one is an
 * origin the app trusts, and the Android app checks the server's id on one
 * before it sends a token.
 *
 * Pure on purpose: the app passes the environment it read through
 * `$app/env/private`, the server CLI (`scripts/pair.ts`) its own, and both get
 * the same list and the same links.
 */

export type RouteKind = 'tailscale' | 'custom' | 'lan' | 'loopback';

export interface ServerRoute {
	/** The origin, or an origin with a path, and never a trailing slash. */
	url: string;
	kind: RouteKind;
}

/** Where a server with no `KEMIRI_ASSISTANT_PUBLIC_URLS` is: the dev server. */
export const DEFAULT_PUBLIC_URL = 'http://localhost:5173';

/** The routes of `KEMIRI_ASSISTANT_PUBLIC_URLS`: comma-separated, in the order given, without repeats. */
export function parsePublicUrls(raw: string | undefined | null): ServerRoute[] {
	const given = (raw ?? '')
		.split(',')
		.map((value) => value.trim())
		.filter(Boolean);
	const urls = [...new Set((given.length ? given : [DEFAULT_PUBLIC_URL]).map(normalise))];
	return urls.map((url) => ({ url, kind: routeKind(url) }));
}

/** The route pairing links use: the tailnet first, then a domain, then the LAN, then loopback. */
export function primaryRoute(routes: ServerRoute[]): ServerRoute | undefined {
	const order: RouteKind[] = ['tailscale', 'custom', 'lan', 'loopback'];
	return order.map((kind) => routes.find((route) => route.kind === kind)).find(Boolean);
}

function normalise(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error(
			`KEMIRI_ASSISTANT_PUBLIC_URLS: "${value}" is not a URL, such as https://kemiri-assistant.example.com`
		);
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:')
		throw new Error(`KEMIRI_ASSISTANT_PUBLIC_URLS: "${value}" must be an http or https URL`);
	if (url.search || url.hash)
		throw new Error(`KEMIRI_ASSISTANT_PUBLIC_URLS: "${value}" must not have a query or a fragment`);
	return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function routeKind(url: string): RouteKind {
	const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
	if (hostname.endsWith('.ts.net')) return 'tailscale';
	if (hostname === 'localhost' || hostname.endsWith('.localhost')) return 'loopback';
	const family = isIP(hostname);
	if (family === 6) return hostname === '::1' ? 'loopback' : 'lan';
	if (family === 4) {
		if (hostname.startsWith('127.')) return 'loopback';
		if (isPrivateAddress(hostname)) return 'lan';
	}
	if (hostname.endsWith('.local') || hostname.endsWith('.lan')) return 'lan';
	return 'custom';
}

/** The ranges a home network uses: private, link-local and carrier-grade NAT. */
function isPrivateAddress(address: string): boolean {
	const [a, b] = address.split('.').map(Number);
	if (a === 10) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 169 && b === 254) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
}
