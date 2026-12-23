import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import { initializeDatabase, setupStep, migrations, schemaDDL } from './initialize';

test('an interrupted setup resumes, and completion survives restart', () => {
	const db = new Database(':memory:');
	initializeDatabase(db);
	expect(setupStep(db)).toBe('model');
	db.exec("UPDATE setup_progress SET step='notes'");
	initializeDatabase(db);
	expect(setupStep(db)).toBe('notes');
	db.exec('DELETE FROM setup_progress');
	initializeDatabase(db);
	expect(setupStep(db)).toBeNull();
});
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import * as schema from './schema';

test('numbered migrations match the schema in code', async () => {
	const expected = new Database(':memory:');
	const actual = new Database(':memory:');
	const statements = await generateSQLiteMigration(
		await generateSQLiteDrizzleJson({}),
		await generateSQLiteDrizzleJson(schema)
	);
	for (const sql of statements) expected.exec(sql);
	initializeDatabase(actual);
	expect(schemaDDL(actual)).toBe(schemaDDL(expected));
	initializeDatabase(expected);
	expect(setupStep(expected)).toBeNull();
});
test('refuses unversioned databases and newer programs’ databases', () => {
	const db = new Database(':memory:');
	db.exec('CREATE TABLE user(id TEXT)');
	expect(() => initializeDatabase(db)).toThrow('back up the database');
	db.pragma('user_version=900');
	expect(() => initializeDatabase(db)).toThrow('newer');
});
test('backs up WAL rows, rolls back a failed upgrade and retries without losing data', () => {
	const dir = mkdtempSync(join(tmpdir(), 'kemiri-db-'));
	const db = new Database(join(dir, 'local.db'));
	try {
		db.pragma('journal_mode=WAL');
		db.exec(migrations[0]);
		db.pragma('user_version=1');
		db.exec("INSERT INTO task VALUES ('1','kept',1)");
		expect(() => initializeDatabase(db, [...migrations, 'INVALID SQL'])).toThrow();
		expect(db.pragma('user_version', { simple: true })).toBe(1);
		initializeDatabase(db);
		initializeDatabase(db);
		expect(setupStep(db)).toBeNull();
		const copies = readdirSync(dir).filter((name) => name.startsWith('local.db.before-'));
		expect(copies).toHaveLength(2);
		const copy = new Database(join(dir, copies[0]));
		expect(copy.pragma('user_version', { simple: true })).toBe(1);
		expect(copy.prepare('SELECT title FROM task').pluck().get()).toBe('kept');
		expect(db.prepare('SELECT title FROM task').pluck().get()).toBe('kept');
		copy.close();
	} finally {
		db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
