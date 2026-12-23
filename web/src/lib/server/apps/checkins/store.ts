import type Database from 'better-sqlite3';
import * as v from 'valibot';
import {
	CHECKIN_LANGUAGES,
	CLOCK_TIME,
	DEFAULT_CHECKIN_SETTINGS,
	MAX_TIMES,
	MAX_WINDOW,
	MIN_WINDOW,
	minutesOf,
	type Checkin,
	type CheckinKind,
	type CheckinReason,
	type CheckinSettings,
	type CheckinStatus
} from '#lib/apps/checkins/types';
import { openAppDatabase } from '../sqlite';

/**
 * The check-ins: the settings, and a row per check-in of each day, sent or
 * skipped, with its chat and the notes it wrote to. The journal holds what
 * the user said; this holds how asking went, which the next check-in, the
 * evening summary and the adaptive timing read.
 */

export const MIGRATIONS = [
	`CREATE TABLE settings (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		value TEXT NOT NULL
	);
	CREATE TABLE checkin (
		id INTEGER PRIMARY KEY,
		-- The local date, YYYY-MM-DD, and the planned HH:MM: one check-in each a day.
		day TEXT NOT NULL,
		slot TEXT NOT NULL,
		kind TEXT NOT NULL,
		status TEXT NOT NULL,
		reason TEXT,
		-- The slot's time that day, before any adaptive shift, in ms.
		planned_at INTEGER NOT NULL,
		covers_from INTEGER NOT NULL,
		sent_at INTEGER,
		session_id TEXT,
		answered_at INTEGER,
		last_message_at INTEGER,
		finished_at INTEGER,
		error TEXT,
		UNIQUE (day, slot, kind)
	);
	CREATE INDEX checkin_session ON checkin (session_id);
	CREATE INDEX checkin_planned ON checkin (planned_at);
	CREATE TABLE checkin_write (
		checkin INTEGER NOT NULL REFERENCES checkin (id) ON DELETE CASCADE,
		-- Vault-relative, e.g. Journal/2026-09-28.md.
		path TEXT NOT NULL,
		at INTEGER NOT NULL,
		PRIMARY KEY (checkin, path)
	);`
];

/** What check-ins keep: rows older than this go. */
export const KEEP_DAYS = 90;

const Time = v.pipe(v.string(), v.regex(CLOCK_TIME, 'Write times as HH:MM.'));

/** Settings as the API takes them; times are sorted and deduplicated on the way in. */
export const CheckinSettingsSchema = v.object({
	enabled: v.boolean(),
	times: v.pipe(
		v.array(Time),
		v.maxLength(MAX_TIMES),
		v.transform((times) => [...new Set(times)].sort((a, b) => minutesOf(a) - minutesOf(b)))
	),
	window: v.pipe(v.number(), v.integer(), v.minValue(MIN_WINDOW), v.maxValue(MAX_WINDOW)),
	adaptive: v.boolean(),
	evening: v.object({ enabled: v.boolean(), at: Time }),
	quiet: v.object({ from: Time, to: Time }),
	language: v.picklist(CHECKIN_LANGUAGES)
});

export const CheckinSettingsPatch = v.partial(CheckinSettingsSchema);

interface Row {
	id: number;
	day: string;
	slot: string;
	kind: CheckinKind;
	status: CheckinStatus;
	reason: CheckinReason | null;
	planned_at: number;
	covers_from: number;
	sent_at: number | null;
	session_id: string | null;
	answered_at: number | null;
	last_message_at: number | null;
	finished_at: number | null;
	error: string | null;
	writes: string | null;
}

export interface StoredCheckin extends Checkin {
	plannedAt: number;
}

function toCheckin(row: Row): StoredCheckin {
	return {
		id: row.id,
		day: row.day,
		kind: row.kind,
		slot: row.slot,
		status: row.status,
		reason: row.reason,
		plannedAt: row.planned_at,
		coversFrom: row.covers_from,
		sentAt: row.sent_at,
		sessionId: row.session_id,
		answeredAt: row.answered_at,
		lastMessageAt: row.last_message_at,
		finishedAt: row.finished_at,
		writes: row.writes ? (JSON.parse(row.writes) as string[]) : [],
		error: row.error
	};
}

const SELECT = `SELECT c.*, (SELECT json_group_array(path) FROM
	(SELECT path FROM checkin_write w WHERE w.checkin = c.id ORDER BY at, path)) AS writes
	FROM checkin c`;

export class CheckinStore {
	readonly db: Database.Database;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
	}

	close() {
		this.db.close();
	}

	settings(): CheckinSettings {
		const row = this.db.prepare('SELECT value FROM settings WHERE id = 1').get() as
			{ value: string } | undefined;
		if (!row) return structuredClone(DEFAULT_CHECKIN_SETTINGS);
		// Settings saved before a field existed get its default.
		const saved = JSON.parse(row.value) as Partial<CheckinSettings>;
		const merged = { ...DEFAULT_CHECKIN_SETTINGS, ...saved };
		const parsed = v.safeParse(CheckinSettingsSchema, merged);
		return parsed.success ? parsed.output : structuredClone(DEFAULT_CHECKIN_SETTINGS);
	}

	/** Changes the settings the patch names; returns them all. */
	updateSettings(patch: v.InferInput<typeof CheckinSettingsPatch>): CheckinSettings {
		const settings = v.parse(CheckinSettingsSchema, { ...this.settings(), ...patch });
		this.db
			.prepare(
				`INSERT INTO settings (id, value) VALUES (1, @value)
				ON CONFLICT (id) DO UPDATE SET value = @value`
			)
			.run({ value: JSON.stringify(settings) });
		return settings;
	}

	get(id: number): StoredCheckin | undefined {
		const row = this.db.prepare(`${SELECT} WHERE c.id = ?`).get(id) as Row | undefined;
		return row && toCheckin(row);
	}

	/** The check-in whose chat this is. */
	bySession(sessionId: string): StoredCheckin | undefined {
		const row = this.db
			.prepare(`${SELECT} WHERE c.session_id = ? ORDER BY c.id DESC LIMIT 1`)
			.get(sessionId) as Row | undefined;
		return row && toCheckin(row);
	}

	/** A day's check-ins, oldest first. */
	day(day: string): StoredCheckin[] {
		return (
			this.db
				.prepare(`${SELECT} WHERE c.day = ? ORDER BY coalesce(c.sent_at, c.planned_at), c.id`)
				.all(day) as Row[]
		).map(toCheckin);
	}

	/** Check-ins of a slot planned in `[since, before)`, for the adaptive timing. */
	history(kind: CheckinKind, slot: string, since: number, before: number): StoredCheckin[] {
		return (
			this.db
				.prepare(
					`${SELECT} WHERE c.kind = @kind AND c.slot = @slot
					AND c.planned_at >= @since AND c.planned_at < @before ORDER BY c.planned_at`
				)
				.all({ kind, slot, since, before }) as Row[]
		).map(toCheckin);
	}

	/** The last check-in sent, of any day. */
	lastSent(): StoredCheckin | undefined {
		const row = this.db
			.prepare(`${SELECT} WHERE c.sent_at IS NOT NULL ORDER BY c.sent_at DESC, c.id DESC LIMIT 1`)
			.get() as Row | undefined;
		return row && toCheckin(row);
	}

	/**
	 * Claims a check-in before its chat starts: false when that day's slot
	 * already has one, so two ticks can never send it twice.
	 */
	claim(
		entry: { day: string; slot: string; kind: CheckinKind; plannedAt: number; coversFrom: number },
		reason: CheckinReason,
		now: number
	): StoredCheckin | undefined {
		const result = this.db
			.prepare(
				`INSERT INTO checkin (day, slot, kind, status, reason, planned_at, covers_from, sent_at)
				VALUES (@day, @slot, @kind, 'sending', @reason, @plannedAt, @coversFrom, @now)
				ON CONFLICT DO NOTHING`
			)
			.run({ ...entry, reason, now });
		return result.changes ? this.get(Number(result.lastInsertRowid)) : undefined;
	}

	/** Records a check-in that did not go out, and why. */
	skip(
		entry: { day: string; slot: string; kind: CheckinKind; plannedAt: number; coversFrom: number },
		reason: CheckinReason
	) {
		this.db
			.prepare(
				`INSERT INTO checkin (day, slot, kind, status, reason, planned_at, covers_from)
				VALUES (@day, @slot, @kind, 'skipped', @reason, @plannedAt, @coversFrom)
				ON CONFLICT DO NOTHING`
			)
			.run({ ...entry, reason });
	}

	/** Its chat started. */
	sent(id: number, sessionId: string) {
		this.db
			.prepare(`UPDATE checkin SET status = 'pending', session_id = ? WHERE id = ?`)
			.run(sessionId, id);
	}

	failed(id: number, error: string) {
		this.db.prepare(`UPDATE checkin SET status = 'failed', error = ? WHERE id = ?`).run(error, id);
	}

	/**
	 * The user wrote in a check-in's chat: the first message answers it,
	 * even one that was taken as ignored. Returns the check-in, if the chat
	 * is one.
	 */
	message(sessionId: string, at: number): StoredCheckin | undefined {
		const checkin = this.bySession(sessionId);
		if (!checkin) return undefined;
		this.db
			.prepare(
				`UPDATE checkin SET
					answered_at = coalesce(answered_at, @at),
					last_message_at = max(coalesce(last_message_at, 0), @at),
					status = CASE WHEN status IN ('pending', 'ignored') THEN 'answered' ELSE status END
				WHERE id = @id`
			)
			.run({ id: checkin.id, at });
		return this.get(checkin.id);
	}

	/** The user said they were done. */
	finish(id: number, at: number) {
		this.db
			.prepare(
				`UPDATE checkin SET status = 'finished', finished_at = coalesce(finished_at, @at),
				answered_at = coalesce(answered_at, @at)
				WHERE id = @id AND status IN ('pending', 'answered', 'ignored')`
			)
			.run({ id, at });
	}

	/** A check-in that went unanswered past `before`, or before the one sent after it, was let go. */
	ignoreStale(before: number, except?: number) {
		this.db
			.prepare(
				`UPDATE checkin SET status = 'ignored'
				WHERE status = 'pending' AND sent_at < @before AND id IS NOT @except`
			)
			.run({ before, except: except ?? null });
	}

	/** Its chat wrote to a note. */
	wrote(id: number, notePath: string, at: number) {
		this.db
			.prepare(
				`INSERT INTO checkin_write (checkin, path, at) VALUES (?, ?, ?)
				ON CONFLICT DO NOTHING`
			)
			.run(id, notePath, at);
	}

	/** Deletes check-ins older than `KEEP_DAYS`. */
	sweep(now = Date.now()) {
		this.db
			.prepare('DELETE FROM checkin WHERE planned_at < ?')
			.run(now - KEEP_DAYS * 24 * 60 * 60_000);
	}
}
