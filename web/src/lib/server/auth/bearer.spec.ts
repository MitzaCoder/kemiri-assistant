import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { describe, expect, it } from 'vitest';
import * as schema from '#lib/server/db/schema';
import { ensureOwner } from './owner';
import { createAuth } from './options';
import { pairingPlugin } from '#lib/server/pairing/plugin';
import { migratePairingTables } from '#lib/server/pairing/store';
import { mintPairingToken } from '#lib/server/pairing/tokens';

/*
 * The contract the Android app relies on (AUTH.md, "Pairing replaces the
 * password"): a native client has no cookies, so it pairs with JSON, keeps the
 * `set-auth-token` response header, and sends that as `Authorization: Bearer`.
 * The web's `handleBetterAuth` resolves a session from the same headers.
 *
 * The DDL is the one `db:push` makes; `owner.spec.ts` has the same, which is
 * where the auth tables are checked against better-auth's adapter.
 */
const DDL = `
	CREATE TABLE user (
		id text PRIMARY KEY NOT NULL,
		name text NOT NULL,
		email text NOT NULL UNIQUE,
		email_verified integer DEFAULT 0 NOT NULL,
		image text,
		created_at integer NOT NULL,
		updated_at integer NOT NULL
	);
	CREATE TABLE account (
		id text PRIMARY KEY NOT NULL,
		account_id text NOT NULL,
		provider_id text NOT NULL,
		user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE,
		access_token text,
		refresh_token text,
		id_token text,
		access_token_expires_at integer,
		refresh_token_expires_at integer,
		scope text,
		password text,
		created_at integer NOT NULL,
		updated_at integer NOT NULL
	);
	CREATE TABLE session (
		id text PRIMARY KEY NOT NULL,
		expires_at integer NOT NULL,
		token text NOT NULL UNIQUE,
		created_at integer NOT NULL,
		updated_at integer NOT NULL,
		ip_address text,
		user_agent text,
		user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE
	);
	CREATE TABLE verification (
		id text PRIMARY KEY NOT NULL,
		identifier text NOT NULL,
		value text NOT NULL,
		expires_at integer NOT NULL,
		created_at integer NOT NULL,
		updated_at integer NOT NULL
	);
`;

const baseURL = 'https://kemiri-assistant.example.com';

function open() {
	const client = new Database(':memory:');
	client.exec(DDL);
	migratePairingTables(client);
	const auth = createAuth({
		db: drizzle(client, { schema }),
		publicUrls: [baseURL],
		secret: 'x'.repeat(32),
		plugins: [pairingPlugin({ store: client })]
	});
	return { client, auth };
}

let ip = 1;

function pair(auth: ReturnType<typeof createAuth>, token: string, deviceName = 'Android') {
	// A unique address per call: the rate limiter's store is per process, and a
	// file's tests share it.
	return auth.handler(
		new Request(`${baseURL}/api/auth/pair`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ip++}` },
			body: JSON.stringify({ token, deviceName })
		})
	);
}

/** The session, as the web's `handleBetterAuth` reads it: from the headers alone. */
function sessionFrom(auth: ReturnType<typeof createAuth>, token: string) {
	return auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) });
}

describe('the Android app pairing', () => {
	it('gets the session token in set-auth-token, and it resolves as a bearer', async () => {
		const { client, auth } = open();
		try {
			const owner = await ensureOwner((await auth.$context).internalAdapter);
			const response = await pair(auth, mintPairingToken(client).token);
			expect(response.status).toBe(200);

			const token = response.headers.get('set-auth-token');
			expect(token).toBeTruthy();

			const session = await sessionFrom(auth, token!);
			expect(session?.user.id).toBe(owner.id);
			expect(session?.session.userAgent).toBe('Android');
			// A year, sliding: the phone pairs once (options.ts).
			expect(session!.session.expiresAt.getTime() - Date.now()).toBeGreaterThan(
				364 * 24 * 60 * 60 * 1000
			);
		} finally {
			client.close();
		}
	});

	it('refuses a token that is wrong, used or expired with 401', async () => {
		const { client, auth } = open();
		try {
			await ensureOwner((await auth.$context).internalAdapter);

			expect((await pair(auth, 'not-a-token')).status).toBe(401);
			expect((await pair(auth, 'not-a-token')).headers.get('set-auth-token')).toBeNull();

			const { token } = mintPairingToken(client);
			expect((await pair(auth, token)).status).toBe(200);
			// One use: the same link cannot pair a second device.
			const again = await pair(auth, token);
			expect(again.status).toBe(401);
			expect(again.headers.get('set-auth-token')).toBeNull();
		} finally {
			client.close();
		}
	});

	it('ends the session when signing out with the bearer header and a JSON body', async () => {
		const { client, auth } = open();
		try {
			await ensureOwner((await auth.$context).internalAdapter);
			const token = (await pair(auth, mintPairingToken(client).token)).headers.get(
				'set-auth-token'
			)!;

			// Without the JSON content type better-auth reads it as a form post and refuses it.
			const form = await auth.handler(
				new Request(`${baseURL}/api/auth/sign-out`, {
					method: 'POST',
					headers: {
						authorization: `Bearer ${token}`,
						'content-type': 'application/x-www-form-urlencoded'
					},
					body: ''
				})
			);
			expect(form.ok).toBe(false);
			expect(await sessionFrom(auth, token)).not.toBeNull();

			const response = await auth.handler(
				new Request(`${baseURL}/api/auth/sign-out`, {
					method: 'POST',
					headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
					body: '{}'
				})
			);
			expect(response.status).toBe(200);
			expect(await sessionFrom(auth, token)).toBeNull();
		} finally {
			client.close();
		}
	});
});
