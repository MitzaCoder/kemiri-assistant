import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { describe, expect, it } from 'vitest';
import * as schema from '#lib/server/db/schema';
import { user } from '#lib/server/db/schema';
import { createAuth } from './options';
import { ensureOwner } from './owner';

/*
 * The owner is made on the server, not on the network (AUTH.md): one better-auth
 * user with no email and no password. The DDL is what `db:push` makes.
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

function open() {
	const client = new Database(':memory:');
	client.exec(DDL);
	const db = drizzle(client, { schema });
	const auth = createAuth({
		db,
		publicUrls: ['https://kemiri-assistant.example.com'],
		secret: 'x'.repeat(32)
	});
	return { client, db, auth };
}

describe('the owner', () => {
	it('is made once, without a password, and returned again', async () => {
		const { client, db, auth } = open();
		try {
			const first = await ensureOwner((await auth.$context).internalAdapter);
			const second = await ensureOwner((await auth.$context).internalAdapter);

			expect(second.id).toBe(first.id);
			expect(first.emailVerified).toBe(true);
			expect(db.select().from(user).all()).toHaveLength(1);
		} finally {
			client.close();
		}
	});
});
