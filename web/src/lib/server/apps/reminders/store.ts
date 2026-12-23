import type Database from 'better-sqlite3';
import { MAX_HISTORY } from '#lib/apps/reminders/types';
import type {
	Reminder,
	ReminderList,
	ReminderMaker,
	ReminderSource,
	ReminderStatus,
	ReminderSummary
} from '#lib/apps/reminders/types';
import { addFold, fold, like, openAppDatabase } from '../sqlite';

/**
 * Every reminder, wherever it came from (`types.ts`): what the triage run
 * suggests from notifications, what the user sets, from a notification or
 * not, and what the assistant sets in a chat. They are kept after they go off, as
 * the user's history, to look back through and set again.
 */

export const MIGRATIONS = [
	`CREATE TABLE reminder (
		id INTEGER PRIMARY KEY,
		text TEXT NOT NULL,
		at INTEGER NOT NULL,
		-- A ReminderStatus.
		status TEXT NOT NULL,
		-- A ReminderMaker.
		by TEXT NOT NULL,
		-- The chat it was set in, and its name then.
		chat TEXT,
		chat_title TEXT,
		-- One of its notifications looked addressed to an assistant.
		suspect INTEGER NOT NULL DEFAULT 0,
		-- The triage run that suggested it (triage_run in notifications.db).
		run INTEGER,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		fired_at INTEGER,
		-- When it left the pending ones.
		closed_at INTEGER
	);
	CREATE INDEX reminder_pending ON reminder (status, at);
	CREATE INDEX reminder_closed ON reminder (closed_at) WHERE closed_at IS NOT NULL;
	-- The notifications a reminder is about, copied: they are deleted after 30 days.
	CREATE TABLE reminder_notification (
		reminder INTEGER NOT NULL REFERENCES reminder (id) ON DELETE CASCADE,
		-- Its id in notifications.db.
		notification INTEGER NOT NULL,
		app TEXT NOT NULL,
		package TEXT NOT NULL,
		conversation TEXT,
		sender TEXT,
		title TEXT,
		text TEXT,
		posted_at INTEGER NOT NULL,
		PRIMARY KEY (reminder, notification)
	);
	CREATE INDEX reminder_notification_id ON reminder_notification (notification);
	CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
	// When the user (or a chat) last changed it, which going off is not: a change made offline on
	// what it was then meets one made elsewhere since (`#lib/sync`).
	`ALTER TABLE reminder ADD COLUMN edited_at INTEGER;
	UPDATE reminder SET edited_at = coalesce(closed_at, updated_at) WHERE status != 'fired';
	UPDATE reminder SET edited_at = created_at WHERE status = 'fired';`,
	// A counter each row takes when it changes, and a tombstone each deleted id takes, so
	// devices keeping reminders offline fetch only what changed since they last did
	// (`changesSince`). The counter lives in its own table, which deletions never empty, so
	// a number is never given twice; the triggers keep it at the greatest change there is.
	`ALTER TABLE reminder ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;
	UPDATE reminder SET changed = id;
	CREATE INDEX reminder_changed ON reminder (changed);
	CREATE TABLE reminder_deleted (
		id INTEGER PRIMARY KEY,
		changed INTEGER NOT NULL
	);
	CREATE INDEX reminder_deleted_changed ON reminder_deleted (changed);
	CREATE TABLE change_counter (
		one INTEGER PRIMARY KEY CHECK (one = 1),
		value INTEGER NOT NULL
	);
	INSERT INTO change_counter (one, value) SELECT 1, coalesce(max(changed), 0) FROM reminder;
	CREATE TRIGGER reminder_change_added AFTER INSERT ON reminder
	WHEN NEW.changed > (SELECT value FROM change_counter WHERE one = 1)
	BEGIN
		UPDATE change_counter SET value = NEW.changed WHERE one = 1;
	END;
	CREATE TRIGGER reminder_change_changed AFTER UPDATE OF changed ON reminder
	WHEN NEW.changed > (SELECT value FROM change_counter WHERE one = 1)
	BEGIN
		UPDATE change_counter SET value = NEW.changed WHERE one = 1;
	END;
	CREATE TRIGGER reminder_deleted_added AFTER INSERT ON reminder_deleted
	WHEN NEW.changed > (SELECT value FROM change_counter WHERE one = 1)
	BEGIN
		UPDATE change_counter SET value = NEW.changed WHERE one = 1;
	END;`
];

/** A reminder that can't be made or changed as asked; the message is meant for the model or the user. */
export class ReminderError extends Error {}

const DAY_MS = 24 * 60 * 60_000;
/** Suggestions go off at most this far ahead: what a planted notification can ask for stays near. */
export const MAX_SUGGESTION_AHEAD_MS = 60 * DAY_MS;
/** Reminders the user or a chat sets go off at most this far ahead. */
export const MAX_AHEAD_MS = 366 * DAY_MS;
/** At most this long, once trimmed. */
export const MAX_TEXT = 300;
export { MAX_HISTORY };

/**
 * The next value of the `changed` counter, in SQL. It lives in
 * `change_counter`, which deletions never empty, so a number is never given
 * twice; the triggers on `reminder` and `reminder_deleted` keep it at the
 * greatest change there is. A database from before the counter (no migration
 * yet) gets it as it opens, so a store is never asked for it without the row.
 */
const NEXT_CHANGE = '(SELECT value + 1 FROM change_counter WHERE one = 1)';

/** A notification a reminder is about, as the notifications app has it. */
export type NewSource = Omit<ReminderSource, 'kept'> & { suspect?: boolean };

export interface NewSuggestion {
	text: string;
	at: number;
	notifications: NewSource[];
	run?: number;
}

export interface NewReminder {
	text: string;
	at: number;
	by: Exclude<ReminderMaker, 'triage'>;
	notifications?: NewSource[];
	chat?: { id: string; title?: string | null };
}

export interface ReminderChange {
	text?: string;
	at?: number;
}

export interface ReminderQuery {
	/** Words anywhere in it: its text, its chat's name, or its notifications. */
	text?: string;
	/** At most this many of the history (default 50). */
	historyLimit?: number;
}

/** A proposal as the notifications app kept them before this app, to bring over once. */
export interface LegacyProposal {
	text: string;
	at: number;
	status: 'open' | 'accepted' | 'done' | 'dismissed';
	createdAt: number;
	decidedAt: number | null;
	firedAt: number | null;
	run: number | null;
	sources: NewSource[];
}

interface ReminderRow {
	id: number;
	text: string;
	at: number;
	status: ReminderStatus;
	by: ReminderMaker;
	chat: string | null;
	chat_title: string | null;
	suspect: number;
	created_at: number;
	updated_at: number;
	edited_at: number | null;
	closed_at: number | null;
}

interface SourceRow {
	notification: number;
	app: string;
	package: string;
	conversation: string | null;
	sender: string | null;
	title: string | null;
	text: string | null;
	posted_at: number;
}

const PENDING_SQL = `status IN ('suggested', 'set')`;

/** Words that match a reminder: in its text, its chat's name, or what its notifications say. */
const SEARCH_SQL = `fold(r.text || ' ' || coalesce(r.chat_title, '')) LIKE @w ESCAPE '\\'
	OR EXISTS (SELECT 1 FROM reminder_notification s WHERE s.reminder = r.id AND fold(
		s.app || ' ' || coalesce(s.conversation, '') || ' ' || coalesce(s.sender, '') || ' ' ||
		coalesce(s.title, '') || ' ' || coalesce(s.text, '')) LIKE @w ESCAPE '\\')`;

/** The text as stored: trimmed, on one line; throws when it is empty or too long. */
export function cleanText(text: string): string {
	const clean = text.trim().replace(/\s+/g, ' ');
	if (!clean) throw new ReminderError('A reminder needs a text.');
	if (clean.length > MAX_TEXT)
		throw new ReminderError(`Keep the text under ${MAX_TEXT} characters.`);
	return clean;
}

/** Throws unless `at` is to come, at most `max` ahead. */
export function checkTime(at: number, now: number, max = MAX_AHEAD_MS) {
	if (at <= now) throw new ReminderError('That time has passed; pick one to come.');
	if (at > now + max)
		throw new ReminderError(
			`That is too far ahead; pick a time within ${Math.round(max / DAY_MS)} days.`
		);
}

export class ReminderStore {
	readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
		addFold(this.db);
	}

	close() {
		this.db.close();
	}

	/**
	 * Stores what the triage run suggests, unless it repeats one: the same
	 * text as one still to come, or as one the user dismissed that is about
	 * the same notifications. A repeat gains the new notifications instead.
	 */
	suggest(suggestion: NewSuggestion, now = Date.now()): { reminder: Reminder; added: boolean } {
		const text = cleanText(suggestion.text);
		checkTime(suggestion.at, now, MAX_SUGGESTION_AHEAD_MS);
		const sources = unique(suggestion.notifications);
		if (sources.length === 0)
			throw new ReminderError('Say which notifications it comes from (their ids).');
		return this.db.transaction(() => {
			const same = this.db
				.prepare(
					`SELECT r.id FROM reminder r WHERE fold(r.text) = @folded AND (
						r.${PENDING_SQL}
						OR (r.status = 'dismissed' AND EXISTS (
							SELECT 1 FROM reminder_notification s
							WHERE s.reminder = r.id AND s.notification IN (SELECT value FROM json_each(@ids))
						))
					) ORDER BY r.id LIMIT 1`
				)
				.get({ folded: fold(text), ids: JSON.stringify(sources.map((s) => s.id)) }) as
				{ id: number } | undefined;
			if (same) {
				if (this.link(same.id, sources)) this.touch(same.id);
				return { reminder: this.get(same.id)!, added: false };
			}
			const id = this.insert({
				text,
				at: suggestion.at,
				status: 'suggested',
				by: 'triage',
				sources,
				run: suggestion.run,
				now
			});
			return { reminder: this.get(id)!, added: true };
		})();
	}

	/** Sets a reminder the user wrote, or the assistant in a chat, straight away. */
	create(reminder: NewReminder, now = Date.now()): Reminder {
		const text = cleanText(reminder.text);
		checkTime(reminder.at, now);
		const id = this.db.transaction(() =>
			this.insert({
				text,
				at: reminder.at,
				status: 'set',
				by: reminder.by,
				sources: unique(reminder.notifications ?? []),
				chat: reminder.chat,
				now
			})
		)();
		return this.get(id)!;
	}

	/**
	 * Sets a reminder to go off, with the user's text or time: accepts a
	 * suggestion, changes one set, snoozes one that went off, or sets one
	 * from the history again. The time must be to come.
	 */
	set(id: number, change: ReminderChange = {}, now = Date.now()): Reminder {
		const reminder = this.mustGet(id);
		const at = change.at ?? reminder.at;
		checkTime(at, now);
		const text = change.text === undefined ? reminder.text : cleanText(change.text);
		this.db
			.prepare(
				`UPDATE reminder SET status = 'set', text = @text, at = @at, updated_at = @now, edited_at = @now,
				closed_at = NULL, changed = ${NEXT_CHANGE} WHERE id = @id`
			)
			.run({ id, text, at, now });
		return this.get(id)!;
	}

	/** The user marks a reminder done, before it goes off or after. */
	done(id: number, now = Date.now()): Reminder {
		const reminder = this.mustGet(id);
		if (reminder.status === 'done') return reminder;
		if (reminder.status === 'dismissed' || reminder.status === 'cancelled')
			throw new ReminderError('This reminder was called off; set it again first.');
		return this.closeAs(id, 'done', now);
	}

	/** The user dismisses a suggestion, or cancels a reminder set. */
	cancel(id: number, now = Date.now()): Reminder {
		const reminder = this.mustGet(id);
		if (reminder.status === 'suggested') return this.closeAs(id, 'dismissed', now);
		if (reminder.status === 'set') return this.closeAs(id, 'cancelled', now);
		throw new ReminderError('This reminder is not to come any more.');
	}

	/** Deletes a reminder from the history for good. */
	remove(id: number) {
		const reminder = this.mustGet(id);
		if (reminder.status === 'suggested' || reminder.status === 'set')
			throw new ReminderError('Cancel it first: only the history can be cleared.');
		this.db.transaction(() => {
			this.db.prepare('DELETE FROM reminder WHERE id = ?').run(id);
			// OR REPLACE: SQLite gives the highest id back to a later row, so an id can be
			// deleted again; the tombstone is then updated, and the insert still runs the
			// counter trigger (an upsert's update would not).
			this.db
				.prepare(`INSERT OR REPLACE INTO reminder_deleted (id, changed) VALUES (?, ${NEXT_CHANGE})`)
				.run(id);
		})();
	}

	get(id: number): Reminder | undefined {
		const row = this.db.prepare('SELECT * FROM reminder WHERE id = ?').get(id) as
			ReminderRow | undefined;
		return row && this.toReminder(row);
	}

	/** Suggestions and reminders set, soonest first, and the history, last closed first. */
	list(query: ReminderQuery = {}): ReminderList {
		const words = fold(query.text ?? '')
			.split(/\s+/)
			.filter(Boolean);
		const where = words.map((_, i) => `(${SEARCH_SQL.replaceAll('@w', `@w${i}`)})`);
		const params = Object.fromEntries(words.map((word, i) => [`w${i}`, like(word)]));
		const and = where.length ? ` AND ${where.join(' AND ')}` : '';
		const pending = this.db
			.prepare(`SELECT r.* FROM reminder r WHERE r.${PENDING_SQL}${and} ORDER BY r.at, r.id`)
			.all(params) as ReminderRow[];
		const limit = Math.min(Math.max(query.historyLimit ?? 50, 0), MAX_HISTORY);
		const history = this.db
			.prepare(
				`SELECT r.* FROM reminder r WHERE NOT r.${PENDING_SQL}${and}
				ORDER BY r.closed_at DESC, r.id DESC LIMIT @limit`
			)
			.all({ ...params, limit }) as ReminderRow[];
		const { count } = this.db
			.prepare(`SELECT count(*) AS count FROM reminder r WHERE NOT r.${PENDING_SQL}${and}`)
			.get(params) as { count: number };
		const reminders = pending.map((row) => this.toReminder(row));
		return {
			suggested: reminders.filter((r) => r.status === 'suggested'),
			upcoming: reminders.filter((r) => r.status === 'set'),
			history: history.map((row) => this.toReminder(row)),
			historyCount: count
		};
	}

	/**
	 * The reminders for devices to keep (`#lib/sync`): those to come soonest
	 * first, then at most `historyLimit` of the history, last closed first.
	 * The rest of the history stays on the server, so the dataset devices
	 * fetch does not grow without bound.
	 */
	all(historyLimit = MAX_HISTORY): Reminder[] {
		const pending = this.db
			.prepare(`SELECT * FROM reminder WHERE ${PENDING_SQL} ORDER BY at, id`)
			.all() as ReminderRow[];
		const history = this.db
			.prepare(
				`SELECT * FROM reminder WHERE NOT ${PENDING_SQL}
				ORDER BY closed_at DESC, id DESC LIMIT ?`
			)
			.all(historyLimit) as ReminderRow[];
		return [...pending, ...history].map((row) => this.toReminder(row));
	}

	/** The last value of the `changed` counter: a version devices can fetch changes since. */
	changeCount(): number {
		const { last } = this.db
			.prepare(
				`SELECT max(value, (SELECT coalesce(max(changed), 0) FROM reminder)) AS last
				FROM change_counter WHERE one = 1`
			)
			.get() as { last: number };
		return last;
	}

	/**
	 * The reminders changed and the ids deleted after change `since`, oldest
	 * change first; all of them without `since`. Ids come before the rows, so a
	 * deleted id a later insert reused (SQLite reuses the highest) is the new
	 * row, not a tombstone.
	 */
	changesSince(since?: number): { reminders: Reminder[]; deleted: number[] } {
		const rows = this.db
			.prepare(`SELECT * FROM reminder WHERE changed > ? ORDER BY changed, id`)
			.all(since ?? -1) as ReminderRow[];
		const deleted = this.db
			.prepare(`SELECT id FROM reminder_deleted WHERE changed > ? ORDER BY changed, id`)
			.all(since ?? -1) as { id: number }[];
		return {
			reminders: rows.map((row) => this.toReminder(row)),
			deleted: deleted.map((row) => row.id)
		};
	}

	/** Suggestions and reminders set that are about any of these notifications, soonest first. */
	pendingFor(notifications: number[]): Reminder[] {
		const rows = this.db
			.prepare(
				`SELECT r.* FROM reminder r WHERE r.${PENDING_SQL} AND EXISTS (
					SELECT 1 FROM reminder_notification s
					WHERE s.reminder = r.id AND s.notification IN (SELECT value FROM json_each(?))
				) ORDER BY r.at, r.id`
			)
			.all(JSON.stringify(notifications)) as ReminderRow[];
		return rows.map((row) => this.toReminder(row));
	}

	summary(): ReminderSummary {
		const { count } = this.db
			.prepare(`SELECT count(*) AS count FROM reminder WHERE status = 'suggested'`)
			.get() as { count: number };
		return { suggested: count };
	}

	/** Reminders set whose time has come. */
	due(now = Date.now()): Reminder[] {
		const rows = this.db
			.prepare(`SELECT * FROM reminder WHERE status = 'set' AND at <= ? ORDER BY at, id`)
			.all(now) as ReminderRow[];
		return rows.map((row) => this.toReminder(row));
	}

	/** A reminder went off; true when this call is the one that marked it. */
	fired(id: number, now = Date.now()): boolean {
		return (
			this.db
				.prepare(
					`UPDATE reminder SET status = 'fired', fired_at = @now, closed_at = @now, updated_at = @now,
					changed = ${NEXT_CHANGE}
					WHERE id = @id AND status = 'set'`
				)
				.run({ id, now }).changes > 0
		);
	}

	/**
	 * Brings over what the notifications app kept before this app, once:
	 * open proposals become suggestions, accepted ones reminders set, and
	 * the rest history. Later calls do nothing; returns how many came.
	 */
	importLegacy(proposals: () => LegacyProposal[]): number {
		const done = this.db.prepare(`SELECT 1 FROM setting WHERE key = 'legacy-import'`).get();
		if (done) return 0;
		const STATUS = {
			open: 'suggested',
			accepted: 'set',
			done: 'fired',
			dismissed: 'dismissed'
		} as const;
		return this.db.transaction(() => {
			const all = proposals();
			for (const p of all) {
				const status = STATUS[p.status];
				const pending = status === 'suggested' || status === 'set';
				const id = this.insert({
					text: p.text,
					at: p.at,
					status,
					by: p.run === null ? 'user' : 'triage',
					sources: unique(p.sources),
					run: p.run ?? undefined,
					now: p.createdAt
				});
				this.db
					.prepare(
						`UPDATE reminder SET updated_at = @updated, fired_at = @fired, closed_at = @closed
						WHERE id = @id`
					)
					.run({
						id,
						updated: p.decidedAt ?? p.createdAt,
						fired: p.firedAt,
						closed: pending ? null : (p.firedAt ?? p.decidedAt ?? p.createdAt)
					});
			}
			this.db
				.prepare(`INSERT INTO setting (key, value) VALUES ('legacy-import', ?)`)
				.run(String(all.length));
			return all.length;
		})();
	}

	private insert(fields: {
		text: string;
		at: number;
		status: ReminderStatus;
		by: ReminderMaker;
		sources: NewSource[];
		chat?: { id: string; title?: string | null };
		run?: number;
		now: number;
	}): number {
		const { lastInsertRowid } = this.db
			.prepare(
				`INSERT INTO reminder (text, at, status, by, chat, chat_title, run, created_at, updated_at, edited_at)
				VALUES (@text, @at, @status, @by, @chat, @chatTitle, @run, @now, @now, @now)`
			)
			.run({
				text: fields.text,
				at: fields.at,
				status: fields.status,
				by: fields.by,
				chat: fields.chat?.id ?? null,
				chatTitle: fields.chat?.title?.trim() || null,
				run: fields.run ?? null,
				now: fields.now
			});
		const id = Number(lastInsertRowid);
		this.link(id, fields.sources);
		// A row with no sources still changed.
		this.touch(id);
		return id;
	}

	/** Gives a reminder a fresh `changed`, so a device fetching since picks it up. */
	private touch(id: number) {
		this.db.prepare(`UPDATE reminder SET changed = ${NEXT_CHANGE} WHERE id = ?`).run(id);
	}

	/** Adds notifications to a reminder; says whether it changed (a new source, or newly suspect). */
	private link(id: number, sources: NewSource[]): boolean {
		const insert = this.db.prepare(
			`INSERT OR IGNORE INTO reminder_notification
				(reminder, notification, app, package, conversation, sender, title, text, posted_at)
			VALUES (@reminder, @id, @app, @package, @conversation, @sender, @title, @text, @postedAt)`
		);
		let changed = false;
		for (const source of sources)
			changed = insert.run({ ...source, reminder: id }).changes > 0 || changed;
		if (sources.some((s) => s.suspect))
			changed =
				this.db.prepare('UPDATE reminder SET suspect = 1 WHERE id = ? AND suspect = 0').run(id)
					.changes > 0 || changed;
		return changed;
	}

	private closeAs(id: number, status: ReminderStatus, now: number): Reminder {
		this.db
			.prepare(
				`UPDATE reminder SET status = @status, closed_at = @now, updated_at = @now, edited_at = @now,
				changed = ${NEXT_CHANGE}
				WHERE id = @id`
			)
			.run({ id, status, now });
		return this.get(id)!;
	}

	private mustGet(id: number): Reminder {
		const reminder = this.get(id);
		if (!reminder) throw new ReminderError(`No reminder with id ${id}.`);
		return reminder;
	}

	private toReminder(row: ReminderRow): Reminder {
		const sources = this.db
			.prepare(
				`SELECT * FROM reminder_notification WHERE reminder = ? ORDER BY posted_at, notification`
			)
			.all(row.id) as SourceRow[];
		return {
			id: row.id,
			text: row.text,
			at: row.at,
			status: row.status,
			by: row.by,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
			editedAt: row.edited_at ?? row.updated_at,
			closedAt: row.closed_at,
			notifications: sources.map((s) => ({
				id: s.notification,
				app: s.app,
				package: s.package,
				conversation: s.conversation,
				sender: s.sender,
				title: s.title,
				text: s.text,
				postedAt: s.posted_at,
				// The notifications app says whether it still has them (`ReminderDeps.kept`).
				kept: true
			})),
			chat: row.chat ? { id: row.chat, title: row.chat_title, kept: true } : null,
			suspect: row.suspect === 1
		};
	}
}

/** The notifications without repeats, in the order given. */
function unique(sources: NewSource[]): NewSource[] {
	const seen = new Set<number>();
	return sources.filter((s) => !seen.has(s.id) && seen.add(s.id));
}
