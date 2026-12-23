import type Database from 'better-sqlite3';
import { openAppDatabase } from '#lib/server/apps/sqlite';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

export const MIGRATIONS = [
	`-- App installs that sync in the background, by their FCM token: they get a nudge when data
	-- changes. Apart from the push tokens, as an app too old to know a nudge would show it.
	CREATE TABLE device (token TEXT PRIMARY KEY, registered_at INTEGER NOT NULL);`,
	`-- Changes devices made offline, by the id the device gave each, and what came of them (the
	-- chat or the reminder made): a change sent again, after a timeout, happens once.
	CREATE TABLE change (
		id TEXT PRIMARY KEY,
		kind TEXT NOT NULL,
		result TEXT NOT NULL,
		at INTEGER NOT NULL
	);
	CREATE INDEX change_at ON change (at);`,
	`-- Devices registered before the app had accounts (AUTH.md): the tokens only ever
	-- got a data-free "something changed" nudge, and a device re-registers after
	-- signing in. Clear them, as the push migration does.
	DELETE FROM device;`
];

/** Changes are remembered this long: a device offline longer sends none it could send twice. */
export const KEEP_CHANGES_MS = 60 * 24 * 60 * 60_000;

/** What keeping devices in sync keeps, in `sync.db`: the installs to nudge, and the changes applied. */
export class SyncStore {
	readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
	}

	tokens(): string[] {
		return (
			this.db.prepare('SELECT token FROM device ORDER BY token').all() as { token: string }[]
		).map((row) => row.token);
	}

	add(token: string, now = Date.now()) {
		this.db
			.prepare(
				`INSERT INTO device (token, registered_at) VALUES (?, ?)
				ON CONFLICT (token) DO UPDATE SET registered_at = excluded.registered_at`
			)
			.run(token, now);
	}

	remove(token: string) {
		this.db.prepare('DELETE FROM device WHERE token = ?').run(token);
	}

	/** What change `id` of `kind` made, if it was applied already. */
	applied(id: string, kind: string): string | undefined {
		const row = this.db
			.prepare('SELECT result FROM change WHERE id = ? AND kind = ?')
			.get(id, kind) as { result: string } | undefined;
		return row?.result;
	}

	/** Change `id` of `kind` was applied and made `result`. */
	record(id: string, kind: string, result: string, now = Date.now()) {
		this.db
			.prepare('INSERT OR REPLACE INTO change (id, kind, result, at) VALUES (?, ?, ?, ?)')
			.run(id, kind, result, now);
		this.db.prepare('DELETE FROM change WHERE at < ?').run(now - KEEP_CHANGES_MS);
	}

	close() {
		this.db.close();
	}
}
