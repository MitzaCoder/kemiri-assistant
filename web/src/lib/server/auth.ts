import { BETTER_AUTH_SECRET } from '$app/env/private';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';
import { db, sqlite } from '#lib/server/db';
import { PUBLIC_ROUTES } from './pairing/config';
import { pairingPlugin } from './pairing/plugin';
import { createAuth } from './auth/options';

if (!BETTER_AUTH_SECRET) {
	throw new Error(
		'BETTER_AUTH_SECRET is not set: make one with `openssl rand -base64 32` and keep it on the server.'
	);
}

export const auth = createAuth({
	db,
	publicUrls: PUBLIC_ROUTES.map((route) => route.url),
	secret: BETTER_AUTH_SECRET,
	plugins: [
		// `POST /api/auth/pair`: a pairing link becomes a session (AUTH.md).
		pairingPlugin({ store: sqlite }),
		sveltekitCookies(getRequestEvent) // make sure this is the last plugin in the array
	]
});
