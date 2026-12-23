import { randomBytes } from 'node:crypto';

/**
 * The little of a SQLite handle pairing needs: better-sqlite3 in the app,
 * `bun:sqlite` in the server CLI. The tables are created by
 * `migratePairingTables` before either is used.
 */
export interface SqliteStore {
	prepare(sql: string): {
		get(...params: unknown[]): unknown;
		all(...params: unknown[]): unknown[];
		run(...params: unknown[]): unknown;
	};
	exec(sql: string): void;
}

/**
 * The pairing tables (AUTH.md): the server's own random id, and the one-time
 * tokens hashed rather than kept. Additive, so an existing database gets them
 * at start without `db:push`; `db:push` creates the same tables from
 * `#lib/server/db/schema`.
 */
export function migratePairingTables(store: SqliteStore): void {
	store.exec(`
		CREATE TABLE IF NOT EXISTS server_identity (
			id integer PRIMARY KEY NOT NULL,
			server_id text NOT NULL
		);
		CREATE TABLE IF NOT EXISTS pairing_token (
			hash text PRIMARY KEY NOT NULL,
			created_at integer NOT NULL,
			expires_at integer NOT NULL,
			used_at integer
		);
	`);
}

/**
 * The server's id, made once and kept: the Android app remembers it per server
 * and refuses to send a session to a route that answers with another.
 */
export function serverIdentity(store: SqliteStore): string {
	const saved = store.prepare('SELECT server_id FROM server_identity WHERE id = 1').get() as
		{ server_id: string } | undefined;
	if (saved) return saved.server_id;

	const id = randomBytes(16).toString('base64url');
	store.prepare('INSERT OR IGNORE INTO server_identity (id, server_id) VALUES (1, ?)').run(id);
	return (
		store.prepare('SELECT server_id FROM server_identity WHERE id = 1').get() as {
			server_id: string;
		}
	).server_id;
}

/** Whether any device is paired: a session is what a pairing leaves behind. */
export function hasPairedDevice(store: SqliteStore): boolean {
	if (!hasTable(store, 'session')) return false;
	return Boolean(store.prepare('SELECT 1 FROM session LIMIT 1').get());
}

function hasTable(store: SqliteStore, table: string): boolean {
	return Boolean(
		store.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
	);
}
