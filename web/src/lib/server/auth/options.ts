import { betterAuth } from 'better-auth/minimal';
import type { BetterAuthPlugin } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer } from 'better-auth/plugins';
import { PAIR_ENDPOINT } from '../pairing/constants';

/**
 * The app's auth settings, kept free of SvelteKit imports so the server CLI
 * (`scripts/pair.ts`) can make the owner with the same configuration.
 *
 * better-auth is the session engine and nothing else (AUTH.md, "Pairing
 * replaces the password"): one owner made on the server, sessions a year long
 * that slide with use, the bearer plugin for the Android app, rate limiting
 * everywhere. A device gets in by pairing (`#lib/server/pairing`), so there is
 * no email and password sign-in, no sign-up and no email flow at all.
 */

/** A year: the phone's session should outlive the phone. */
export const SESSION_SECONDS = 60 * 60 * 24 * 365;
/** Refresh at most once a day, so a session that is used keeps sliding. */
export const SESSION_UPDATE_SECONDS = 60 * 60 * 24;

/** Pairing tries per minute per address: a token is already 256 random bits. */
export const PAIR_RATE_LIMIT = { window: 60, max: 5 };

export interface AuthSettings {
	/** A drizzle SQLite database: better-sqlite3 in the app, bun:sqlite in the CLI. */
	db: Parameters<typeof drizzleAdapter>[0];
	/** Every URL the server is reachable at (`KEMIRI_ASSISTANT_PUBLIC_URLS`), no trailing slash. */
	publicUrls: string[];
	secret: string;
	/** Extra plugins; `sveltekitCookies` must come last (it must be the last plugin). */
	plugins?: BetterAuthPlugin[];
}

export function authOptions({ db, publicUrls, secret, plugins = [] }: AuthSettings) {
	const allowedHosts = [...new Set(publicUrls.map((url) => new URL(url).host))];
	return {
		// A route per public URL, not one pinned origin (AUTH.md): better-auth
		// resolves the base URL from the Host the request arrived with, and
		// trusts every route in `KEMIRI_ASSISTANT_PUBLIC_URLS`.
		baseURL: { allowedHosts, fallback: publicUrls[0] },
		trustedOrigins: publicUrls.map((url) => new URL(url).origin),
		secret,
		database: drizzleAdapter(db, { provider: 'sqlite' }),
		session: {
			expiresIn: SESSION_SECONDS,
			updateAge: SESSION_UPDATE_SECONDS
		},
		rateLimit: {
			// Explicit: better-auth otherwise limits only in production. Pairing keeps
			// its own rule; the rest get this.
			enabled: true,
			window: 60,
			max: 120,
			storage: 'memory' as const,
			customRules: { [PAIR_ENDPOINT]: PAIR_RATE_LIMIT }
		},
		advanced: {
			// The app is served over HTTPS (Caddy, `tailscale serve`) even in dev, and
			// the session cookie guards a shell: never let it travel over plain HTTP.
			cookiePrefix: 'kemiri-assistant',
			useSecureCookies: true
		},
		plugins: [bearer(), ...plugins]
	};
}

export function createAuth(settings: AuthSettings) {
	return betterAuth(authOptions(settings));
}

/** The `auth` instance as the web app and the server CLI build it. */
export type AssistantAuth = ReturnType<typeof createAuth>;
