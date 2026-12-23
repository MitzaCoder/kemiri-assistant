import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { describe, expect, it } from 'vitest';
import * as schema from '#lib/server/db/schema';
import { session, user } from '#lib/server/db/schema';
import { listDevices, revokeDevice } from './devices';

function open() {
	const client = new Database(':memory:');
	client.exec(`
		CREATE TABLE user (
			id text PRIMARY KEY NOT NULL, name text NOT NULL, email text NOT NULL UNIQUE,
			email_verified integer DEFAULT 0 NOT NULL, image text,
			created_at integer NOT NULL, updated_at integer NOT NULL
		);
		CREATE TABLE session (
			id text PRIMARY KEY NOT NULL, expires_at integer NOT NULL, token text NOT NULL UNIQUE,
			created_at integer NOT NULL, updated_at integer NOT NULL, ip_address text,
			user_agent text, user_id text NOT NULL REFERENCES user(id) ON DELETE CASCADE
		);
	`);
	const db = drizzle(client, { schema });
	const now = new Date();
	db.insert(user)
		.values([
			{ id: 'owner', name: 'Owner', email: 'owner@example.com' },
			{ id: 'other', name: 'Other', email: 'other@example.com' }
		])
		.run();
	const insert = (id: string, userId: string, expiresAt: Date) =>
		db
			.insert(session)
			.values({
				id,
				userId,
				token: `token-${id}`,
				userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
				expiresAt,
				createdAt: now,
				// `old` must sort after `current`.
				updatedAt: id === 'old' ? new Date(now.getTime() - 1000) : now
			})
			.run();
	insert('current', 'owner', new Date(now.getTime() + 60_000));
	insert('old', 'owner', new Date(now.getTime() + 60_000));
	insert('expired', 'owner', new Date(now.getTime() - 60_000));
	insert('someone-else', 'other', new Date(now.getTime() + 60_000));
	return { client, db, now };
}

describe('the signed-in devices', () => {
	it("lists the owner's active sessions, marking the current one", () => {
		const { client, db, now } = open();
		try {
			const devices = listDevices(db, 'owner', 'current', now);
			expect(devices.map((d) => d.id)).toEqual(['current', 'old']);
			expect(devices.find((d) => d.current)?.id).toBe('current');
			expect(devices[0].userAgent).toContain('iPhone');
		} finally {
			client.close();
		}
	});

	it("revokes only the owner's sessions", () => {
		const { client, db } = open();
		try {
			expect(revokeDevice(db, 'owner', 'someone-else')).toBe(false);
			expect(revokeDevice(db, 'owner', 'old')).toBe(true);
			expect(
				db
					.select()
					.from(session)
					.all()
					.map((s) => s.id)
			).toEqual(['current', 'expired', 'someone-else']);
		} finally {
			client.close();
		}
	});
});
