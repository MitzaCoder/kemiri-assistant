import path from 'node:path';
import type Database from 'better-sqlite3';
import { normalizeTags } from '#lib/chat/tags';
import { current, openAppDatabase } from '#lib/server/apps/sqlite';

/**
 * Chat tags, in a SQLite file of their own next to the box's chats (pi's
 * session files have no place for them).
 */

export const MIGRATIONS = [
	`CREATE TABLE chat_tag (
		session TEXT NOT NULL,
		tag TEXT NOT NULL,
		PRIMARY KEY (session, tag)
	);
	CREATE INDEX chat_tag_tag ON chat_tag (tag);`
];

export class TagStore {
	readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
	}

	close() {
		this.db.close();
	}

	/** Every tagged chat's tags, sorted. */
	all(): Map<string, string[]> {
		const rows = this.db.prepare('SELECT session, tag FROM chat_tag ORDER BY tag').all() as {
			session: string;
			tag: string;
		}[];
		const tags = new Map<string, string[]>();
		for (const { session, tag } of rows) tags.set(session, [...(tags.get(session) ?? []), tag]);
		return tags;
	}

	of(session: string): string[] {
		return (
			this.db.prepare('SELECT tag FROM chat_tag WHERE session = ? ORDER BY tag').all(session) as {
				tag: string;
			}[]
		).map((row) => row.tag);
	}

	/** Replaces a chat's tags; returns them as stored. */
	set(session: string, tags: readonly string[]): string[] {
		const normalized = normalizeTags(tags);
		this.db.transaction(() => {
			this.db.prepare('DELETE FROM chat_tag WHERE session = ?').run(session);
			const insert = this.db.prepare('INSERT INTO chat_tag (session, tag) VALUES (?, ?)');
			for (const tag of normalized) insert.run(session, tag);
		})();
		return this.of(session);
	}

	/** Adds tags to a chat, keeping those it has. */
	add(session: string, tags: readonly string[]): string[] {
		return this.set(session, [...this.of(session), ...tags]);
	}

	forget(session: string) {
		this.db.prepare('DELETE FROM chat_tag WHERE session = ?').run(session);
	}
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const global = globalThis as typeof globalThis & {
	__kemiriAssistantTags?: Record<string, TagStore>;
};

/** The store of the chats in `dir` (the box's `chats/`), opened once. */
export function tagStore(dir: string): TagStore {
	const file = path.join(dir, 'tags.db');
	const stores = (global.__kemiriAssistantTags ??= {});
	return (stores[file] = current(stores[file], TagStore, file));
}
