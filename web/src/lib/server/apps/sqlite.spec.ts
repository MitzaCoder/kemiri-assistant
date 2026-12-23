import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { current, openAppDatabase } from './sqlite';

const scratch = () =>
	path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-app-db-')), 'x', 'app.db');

describe('openAppDatabase', () => {
	it('creates the file and its directory, and applies every migration', () => {
		const file = scratch();
		const db = openAppDatabase(file, ['CREATE TABLE a (x)', 'ALTER TABLE a ADD COLUMN y']);
		expect(db.pragma('user_version', { simple: true })).toBe(2);
		db.prepare('INSERT INTO a (x, y) VALUES (1, 2)').run();
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		db.close();
	});

	it('applies only the migrations a file has not had, and keeps its data', () => {
		const file = scratch();
		const first = openAppDatabase(file, ['CREATE TABLE a (x)']);
		first.prepare('INSERT INTO a VALUES (1)').run();
		first.close();

		const again = openAppDatabase(file, ['CREATE TABLE a (x)', 'CREATE TABLE b (y)']);
		expect(again.pragma('user_version', { simple: true })).toBe(2);
		expect(again.prepare('SELECT x FROM a').all()).toEqual([{ x: 1 }]);
		again.prepare('INSERT INTO b VALUES (2)').run();
		again.close();

		// Opening it once more runs nothing: CREATE TABLE a would fail if it did.
		openAppDatabase(file, ['CREATE TABLE a (x)', 'CREATE TABLE b (y)']).close();
	});

	it('leaves a file as it was when a migration fails', () => {
		const file = scratch();
		openAppDatabase(file, ['CREATE TABLE a (x)']).close();
		expect(() =>
			openAppDatabase(file, ['CREATE TABLE a (x)', 'CREATE TABLE b (y); nonsense'])
		).toThrow();
		const db = openAppDatabase(file, ['CREATE TABLE a (x)']);
		expect(db.pragma('user_version', { simple: true })).toBe(1);
		expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeUndefined();
		db.close();
	});

	it('refuses a file from newer code', () => {
		const file = scratch();
		openAppDatabase(file, ['CREATE TABLE a (x)', 'CREATE TABLE b (y)']).close();
		expect(() => openAppDatabase(file, ['CREATE TABLE a (x)'])).toThrow(/newer than this code/);
	});
});

describe('current', () => {
	/** The same store as a hot reload makes it: a class of the same shape, loaded again. */
	const storeClass = () =>
		class {
			constructor(readonly file: string) {}
		};

	it('keeps a store of the class loaded now', () => {
		const Store = storeClass();
		const kept = new Store('a.db');
		expect(current(kept, Store, 'a.db')).toBe(kept);
	});

	it('opens a store again when its class was reloaded, or none is kept yet', () => {
		const Old = storeClass();
		const New = storeClass();
		const again = current(new Old('a.db'), New, 'a.db');
		expect(again).toBeInstanceOf(New);
		expect(again.file).toBe('a.db');
		expect(current(undefined, New, 'b.db')).toBeInstanceOf(New);
	});
});
