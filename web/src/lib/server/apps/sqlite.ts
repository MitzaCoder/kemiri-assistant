import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/**
 * Opens an app's own database file, creating it and applying the
 * migrations it has not had yet. `migrations[i]` takes the schema from
 * version `i` to `i + 1`; the version is kept in `PRAGMA user_version`.
 * Only ever append to the list: an applied migration never runs again.
 */
export function openAppDatabase(file: string, migrations: readonly string[]): Database.Database {
	if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
	const db = new Database(file);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	db.pragma('busy_timeout = 5000');

	const version = db.pragma('user_version', { simple: true }) as number;
	if (version > migrations.length) {
		db.close();
		throw new Error(
			`${file} has schema version ${version}, newer than this code knows (${migrations.length}).`
		);
	}
	db.transaction(() => {
		for (const migration of migrations.slice(version)) db.exec(migration);
		db.pragma(`user_version = ${migrations.length}`);
	})();
	return db;
}

/**
 * A store kept on `globalThis` so it survives Vite's hot reloads in dev,
 * opened again when its class was reloaded: an instance of the old class
 * runs the old code, which the reloaded callers no longer match. The old
 * one is left open for whatever still holds it; its connection goes with it.
 */
export function current<T>(kept: T | undefined, Store: new (file: string) => T, file: string): T {
	return kept instanceof Store ? kept : new Store(file);
}

/** Lowercase without diacritics, so "mancare" finds "Mâncare". */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Makes `fold()` callable in the database's SQL. */
export function addFold(db: Database.Database) {
	db.function('fold', { deterministic: true }, (value: unknown) =>
		typeof value === 'string' ? fold(value) : null
	);
}

/** A `LIKE` pattern finding `text` anywhere in a folded column, with `ESCAPE '\\'`. */
export const like = (text: string) => `%${fold(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
