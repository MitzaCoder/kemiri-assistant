import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import * as v from 'valibot';
import type {
	ListenerState,
	NotificationApp,
	NotificationList,
	PhoneDevice,
	PhoneNotification
} from '#lib/apps/notifications/types';
import { addFold, like, openAppDatabase } from '../sqlite';
import { TriageStore } from './triage-store';
import { fold, toNotification, type Row } from './rows';

export { fold };

/**
 * The phone's notifications, as the Android app's listener sends them
 * (`android/…/phone/NotificationListener.kt`), in their own SQLite
 * file. Others wrote them, so the guard treats reading them as untrusted.
 */

export const MIGRATIONS = [
	`CREATE TABLE notification (
		id INTEGER PRIMARY KEY,
		device TEXT NOT NULL,
		-- Android's key for the notification: a conversation keeps one across its messages.
		key TEXT NOT NULL,
		-- What makes this row one thing the phone showed (identityOf), so resending is harmless.
		identity TEXT NOT NULL,
		package TEXT NOT NULL,
		app TEXT NOT NULL,
		category TEXT,
		channel TEXT,
		conversation TEXT,
		sender TEXT,
		title TEXT,
		text TEXT,
		posted_at INTEGER NOT NULL,
		received_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		removed_at INTEGER,
		removal TEXT,
		-- When the triage run (to come) went through it.
		triaged_at INTEGER,
		UNIQUE (device, identity)
	);
	CREATE INDEX notification_posted ON notification (posted_at);
	CREATE INDEX notification_key ON notification (device, key);
	CREATE INDEX notification_untriaged ON notification (posted_at) WHERE triaged_at IS NULL;`,
	// What a row says, without when (sameOf): apps may re-date a conversation's
	// messages each time they post it again.
	`ALTER TABLE notification ADD COLUMN same TEXT;
	CREATE INDEX notification_same ON notification (device, key, same) WHERE removed_at IS NULL;`,
	// The phones, so the page can tell when one stopped sending (deviceWarning).
	`CREATE TABLE device (
		id TEXT PRIMARY KEY,
		-- When it last sent anything: events, or only how its listener is.
		seen_at INTEGER NOT NULL,
		-- A ListenerState; null until the phone says.
		listener TEXT,
		listener_since INTEGER
	);`,
	// The triage run and what it proposes (triage-store.ts, triage.ts). Proposals moved
	// to the reminders app, which brought these tables' rows over once; they are no
	// longer written.
	`-- What the triage run made of it: 'noise' when the pre-filter set it aside, 'read' when
	-- the model read it, 'old' when it came in too long after it was posted.
	ALTER TABLE notification ADD COLUMN triage TEXT;
	-- The pre-filter thought it addresses an assistant rather than the user.
	ALTER TABLE notification ADD COLUMN suspect INTEGER NOT NULL DEFAULT 0;
	CREATE TABLE triage_run (
		id INTEGER PRIMARY KEY,
		started_at INTEGER NOT NULL,
		finished_at INTEGER,
		-- Notifications set aside by the pre-filter, and given to the model.
		set_aside INTEGER NOT NULL DEFAULT 0,
		read INTEGER NOT NULL DEFAULT 0,
		proposals INTEGER NOT NULL DEFAULT 0,
		-- The model's session file, to see why it proposed what it did.
		session TEXT,
		error TEXT
	);
	CREATE TABLE proposal (
		id INTEGER PRIMARY KEY,
		kind TEXT NOT NULL,
		text TEXT NOT NULL,
		at INTEGER NOT NULL,
		status TEXT NOT NULL DEFAULT 'open',
		created_at INTEGER NOT NULL,
		decided_at INTEGER,
		fired_at INTEGER,
		run INTEGER REFERENCES triage_run (id) ON DELETE SET NULL
	);
	CREATE INDEX proposal_status ON proposal (status, at);
	CREATE TABLE proposal_source (
		proposal INTEGER NOT NULL REFERENCES proposal (id) ON DELETE CASCADE,
		notification INTEGER NOT NULL REFERENCES notification (id) ON DELETE CASCADE,
		PRIMARY KEY (proposal, notification)
	);
	CREATE INDEX proposal_source_notification ON proposal_source (notification);
	CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
	// A counter each row takes when added or removed from the phone, so devices keeping the
	// notifications offline fetch only what changed since they last did (`changedSince`).
	`ALTER TABLE notification ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;
	UPDATE notification SET changed = id;
	CREATE INDEX notification_changed ON notification (changed);`,
	// The `changed` counter, taken out of the rows: the sweep deletes rows, and a
	// next value taken over the live ones (`max(changed) + 1`) would reuse a number
	// once the sweep deleted the row that held it, and a device that had fetched as
	// far as it misses every row given it for good. `changedSince` knows where a
	// device got to by this counter alone. Databases from before take the rows' own
	// max into it, so they carry on where they were.
	`CREATE TABLE change_counter (
		one INTEGER PRIMARY KEY CHECK (one = 1),
		value INTEGER NOT NULL
	);
	INSERT INTO change_counter (one, value) SELECT 1, coalesce(max(changed), 0) FROM notification;
	-- Keeps value at the greatest change ever given, when a row takes a new one.
	CREATE TRIGGER notification_change_added AFTER INSERT ON notification
	WHEN NEW.changed > (SELECT value FROM change_counter WHERE one = 1)
	BEGIN
		UPDATE change_counter SET value = NEW.changed WHERE one = 1;
	END;
	CREATE TRIGGER notification_change_changed AFTER UPDATE OF changed ON notification
	WHEN NEW.changed > (SELECT value FROM change_counter WHERE one = 1)
	BEGIN
		UPDATE change_counter SET value = NEW.changed WHERE one = 1;
	END;`,
	// What the assistant itself pushed: a phone shows a notification for each, and its listener
	// sends that back like any other. Matching one here (`ingest`) keeps it out of triage,
	// and `own` on the row it made says from the page that it is the assistant's own.
	`ALTER TABLE notification ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
	CREATE TABLE own_push (
		id INTEGER PRIMARY KEY,
		title TEXT NOT NULL,
		text TEXT NOT NULL,
		sent_at INTEGER NOT NULL
	);
	CREATE INDEX own_push_sent ON own_push (sent_at);`
];

/**
 * The next value of the `changed` counter, in SQL. It lives in
 * `change_counter`, which the sweep never empties, so a number is never
 * given twice; the triggers on `notification` keep it at the greatest
 * change there is. A database from before the counter (no migration yet)
 * gets it as it opens, so a store is never asked for it without the row.
 */
const NEXT_CHANGE = '(SELECT value + 1 FROM change_counter WHERE one = 1)';

/** Kept this long, then deleted. */
export const KEEP_DAYS = 30;

/**
 * How long after sending a push still counts as the assistant's own: a push the
 * service does not deliver within its TTL is dropped (`TTL_SECONDS` in
 * `#lib/server/push`), so nothing older can come back from it.
 */
export const OWN_PUSH_MS = 24 * 60 * 60_000;

/** Never stored, whatever a phone sends: the assistant's own notifications. */
export const IGNORED_PACKAGES: ReadonlySet<string> = new Set(['dev.kemiri.assistant']);

/**
 * A calendar invitation's subject, as Google Calendar writes it in any
 * language: "Updated invitation: Customer Implementations @ Wed Oct 7, 2026
 * 2pm - 3pm (EEST) (Ion Popescu)".
 */
const INVITATION = /^[^:\n]{1,60}: .+ @ .+ \([^()\n]+\) \([^()\n]+\)\s*$/;

/**
 * A calendar's notification: its event is in the calendar already, so triage
 * leaves it alone. Told by the package (`com.google.android.calendar`,
 * `com.coloros.calendar`), by Android's category for a calendar event,
 * which apps like Outlook give theirs, or by an invitation's subject, as
 * Gmail shows the emails that add the user to an event.
 */
export function isCalendar(event: {
	package: string;
	category?: string | null;
	text?: string | null;
	bigText?: string | null;
}) {
	if (/calendar/i.test(event.package) || event.category === 'event') return true;
	return [event.text, event.bigText].some((text) => INVITATION.test(text?.split('\n', 1)[0] ?? ''));
}

const Str = (max: number) => v.pipe(v.string(), v.maxLength(max));
const Time = v.pipe(v.number(), v.integer(), v.minValue(0));

export const Posted = v.object({
	type: v.literal('posted'),
	key: Str(500),
	package: Str(200),
	app: Str(200),
	postedAt: Time,
	category: v.optional(v.nullable(Str(100))),
	channel: v.optional(v.nullable(Str(200))),
	title: v.optional(v.nullable(Str(1000))),
	text: v.optional(v.nullable(Str(20_000))),
	/** The expanded text, when longer than `text`. */
	bigText: v.optional(v.nullable(Str(20_000))),
	/** A conversation's name: a group's, or unset in a one-to-one chat. */
	conversation: v.optional(v.nullable(Str(500))),
	/** A conversation's messages, as far back as the notification carries them. */
	messages: v.optional(
		v.pipe(
			v.array(
				v.object({
					sender: v.optional(v.nullable(Str(500))),
					text: Str(20_000),
					at: Time
				})
			),
			v.maxLength(200)
		)
	)
});

export const Removed = v.object({
	type: v.literal('removed'),
	key: Str(500),
	at: Time,
	removal: v.picklist(['opened', 'dismissed', 'app', 'other'])
});

export const NotificationEvent = v.variant('type', [Posted, Removed]);

export type Posted = v.InferOutput<typeof Posted>;
export type NotificationEvent = v.InferOutput<typeof NotificationEvent>;

export interface Query {
	/** Posted at or after, in ms. */
	since?: number;
	/** Posted before, in ms; also pages back through a list. */
	before?: number;
	/** An app's name or package. */
	app?: string;
	/** The conversation, sender or title. */
	from?: string;
	/** Words anywhere in it. */
	text?: string;
	/** At most this many, newest first (default 50, at most 500). */
	limit?: number;
}

/** A row to store: the columns that come from one thing the phone showed. */
interface Entry {
	key: string;
	package: string;
	app: string;
	category: string | null;
	channel: string | null;
	conversation: string | null;
	sender: string | null;
	title: string | null;
	text: string | null;
	postedAt: number;
	identity: string;
	same: string;
}

const clean = (value: string | null | undefined) => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
};

/** On one line, so a phone that collapses whitespace in a notification still matches. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

function identityOf(parts: unknown[]) {
	return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * The rows a posted notification stands for. With messages (a
 * conversation), one per message: each post of a conversation repeats
 * the earlier ones, and those are already stored. Otherwise one for its
 * content: posted again unchanged, it is the same row; changed, a new one.
 *
 * `identity` is the row exactly, time included: the same event sent again
 * (a retry) is always the same row. `same` leaves the time out: while the
 * notification is still on the phone, a message or content it already
 * showed is the same row however the app dates it. Once it is gone, the
 * same words are new ones ("ok" tomorrow, a daily reminder).
 */
export function entriesOf(event: Posted): Entry[] {
	const common = {
		key: event.key,
		package: event.package,
		app: clean(event.app) ?? event.package,
		category: clean(event.category),
		channel: clean(event.channel),
		title: clean(event.title)
	};
	const messages = (event.messages ?? []).filter((m) => clean(m.text));
	if (messages.length) {
		// In a one-to-one chat the title is the other person.
		const conversation = clean(event.conversation) ?? common.title;
		return messages.map((m) => {
			const sender = clean(m.sender);
			const text = clean(m.text);
			const at = m.at || event.postedAt;
			return {
				...common,
				conversation,
				sender,
				text,
				postedAt: at,
				identity: identityOf(['message', event.key, at, sender, text]),
				same: identityOf(['message', sender, text])
			};
		});
	}
	const text = clean(event.bigText) ?? clean(event.text);
	if (!text && !common.title) return [];
	return [
		{
			...common,
			conversation: null,
			sender: null,
			text,
			postedAt: event.postedAt,
			identity: identityOf(['content', event.key, event.postedAt, common.title, text]),
			same: identityOf(['content', common.title, text])
		}
	];
}

export interface IngestResult {
	/** Rows stored for the first time. */
	added: number;
	/** Rows the phone had sent before. */
	seen: number;
	/** Rows marked as gone from the phone. */
	removed: number;
}

/** A notification without its content (`NotificationStore.activity`). */
export interface NotificationActivity {
	app: string;
	package: string;
	postedAt: number;
	removedAt: number | null;
	removal: PhoneNotification['removal'];
}

interface DeviceRow {
	id: string;
	seen_at: number;
	listener: ListenerState | null;
	listener_since: number | null;
}

export class NotificationStore {
	readonly db: Database.Database;
	/** What the triage run keeps, in the same file: which notifications it went through. */
	readonly triage: TriageStore;

	constructor(file: string) {
		this.db = openAppDatabase(file, MIGRATIONS);
		addFold(this.db);
		this.triage = new TriageStore(this.db);
	}

	close() {
		this.db.close();
	}

	/**
	 * Stores what a phone sent, in order. Sending the same events again
	 * changes nothing, so the phone can retry until it hears back.
	 */
	ingest(device: string, events: NotificationEvent[], now = Date.now()): IngestResult {
		const insert = this.db.prepare(
			`INSERT INTO notification (device, key, identity, same, package, app, category, channel,
				conversation, sender, title, text, posted_at, received_at, updated_at, changed,
				own, triaged_at, triage)
			VALUES (@device, @key, @identity, @same, @package, @app, @category, @channel,
				@conversation, @sender, @title, @text, @postedAt, @now, @now, ${NEXT_CHANGE},
				@own, @triagedAt, @triage)`
		);
		const exact = this.db.prepare(
			'SELECT id FROM notification WHERE device = @device AND identity = @identity'
		);
		const showing = this.db.prepare(
			`SELECT id FROM notification
			WHERE device = @device AND key = @key AND same = @same AND removed_at IS NULL`
		);
		const touch = this.db.prepare('UPDATE notification SET updated_at = @now WHERE id = @id');
		const remove = this.db.prepare(
			`UPDATE notification SET removed_at = @at, removal = @removal, changed = ${NEXT_CHANGE}
			WHERE device = @device AND key = @key AND removed_at IS NULL AND posted_at <= @at`
		);
		const result: IngestResult = { added: 0, seen: 0, removed: 0 };
		this.db.transaction(() => {
			for (const event of events) {
				if (event.type === 'removed') {
					// A clock ahead of the server's must not make a removal look later than it is.
					const at = Math.min(event.at, now);
					result.removed += remove.run({ ...event, at, device }).changes;
					continue;
				}
				if (IGNORED_PACKAGES.has(event.package)) continue;
				// the assistant's own push: a WebAPK (or a browser) has a package of its own,
				// so tell it by what it says and leave it out of triage for good.
				const own = this.pushed(event.title, event.bigText ?? event.text, now);
				const triage = own ? 'own' : isCalendar(event) ? 'calendar' : null;
				for (const entry of entriesOf(event)) {
					const row = {
						...entry,
						postedAt: Math.min(entry.postedAt, now),
						device,
						now,
						own: own ? 1 : 0,
						triagedAt: triage ? now : null,
						triage
					};
					const known = (exact.get(row) ?? showing.get(row)) as { id: number } | undefined;
					if (known) {
						touch.run({ id: known.id, now });
						result.seen++;
					} else {
						insert.run(row);
						result.added++;
					}
				}
			}
		})();
		return result;
	}

	/**
	 * Remembers what the assistant just pushed, in the language it went out in, so a
	 * phone's copy of it is recognized (`ingest`) instead of read as new.
	 */
	recordPush(message: { title: string; body: string }, now = Date.now()) {
		this.db
			.prepare('INSERT INTO own_push (title, text, sent_at) VALUES (@title, @text, @sentAt)')
			.run({ title: oneLine(message.title), text: oneLine(message.body), sentAt: now });
		// Keep only what could still be shown: the table stays small without a sweep.
		this.db.prepare('DELETE FROM own_push WHERE sent_at < ?').run(now - OWN_PUSH_MS);
	}

	/**
	 * Whether the assistant pushed this not long before `now`. The title and text are
	 * matched folded, so a phone that changes their case or diacritics still
	 * matches; an empty text is never a push.
	 */
	private pushed(
		title: string | null | undefined,
		text: string | null | undefined,
		now: number
	): boolean {
		const body = oneLine(text ?? '');
		if (!body) return false;
		const found = this.db
			.prepare(
				`SELECT 1 FROM own_push WHERE sent_at >= @since AND fold(title) = fold(@title)
				AND fold(text) = fold(@text) LIMIT 1`
			)
			.get({ since: now - OWN_PUSH_MS, title: oneLine(title ?? ''), text: body });
		return found !== undefined;
	}

	/** Notifications matching a query, newest first. */
	search(query: Query = {}): PhoneNotification[] {
		const where: string[] = [];
		const params: Record<string, unknown> = {};
		if (query.since !== undefined) {
			where.push('posted_at >= @since');
			params.since = query.since;
		}
		if (query.before !== undefined) {
			where.push('posted_at < @before');
			params.before = query.before;
		}
		if (query.app?.trim()) {
			where.push(`(fold(app) LIKE @app ESCAPE '\\' OR fold(package) LIKE @app ESCAPE '\\')`);
			params.app = like(query.app.trim());
		}
		if (query.from?.trim()) {
			where.push(
				`(fold(conversation) LIKE @from ESCAPE '\\' OR fold(sender) LIKE @from ESCAPE '\\'
				OR fold(title) LIKE @from ESCAPE '\\')`
			);
			params.from = like(query.from.trim());
		}
		const words = fold(query.text ?? '')
			.split(/\s+/)
			.filter(Boolean);
		words.forEach((word, i) => {
			where.push(
				`(fold(coalesce(title, '') || ' ' || coalesce(text, '') || ' ' || coalesce(sender, '')
				|| ' ' || coalesce(conversation, '')) LIKE @w${i} ESCAPE '\\')`
			);
			params[`w${i}`] = like(word);
		});
		params.limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
		const rows = this.db
			.prepare(
				`SELECT id, app, package, conversation, sender, title, text, posted_at, removed_at, removal, own
				FROM notification ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
				ORDER BY posted_at DESC, id DESC LIMIT @limit`
			)
			.all(params) as Row[];
		return rows.map(toNotification);
	}

	/** The last value of the `changed` counter: a version devices can fetch changes since. */
	changeCount(): number {
		const { last } = this.db
			.prepare(
				`SELECT max(value, (SELECT coalesce(max(changed), 0) FROM notification)) AS last
				FROM change_counter WHERE one = 1`
			)
			.get() as { last: number };
		return last;
	}

	/**
	 * The notifications added or removed after change `since`, oldest change
	 * first; all of them without `since`. Rows deleted after `KEEP_DAYS` are
	 * not told: devices drop those themselves.
	 */
	changedSince(since?: number): PhoneNotification[] {
		const rows = this.db
			.prepare(
				`SELECT id, app, package, conversation, sender, title, text, posted_at, removed_at, removal, own
				FROM notification WHERE changed > ? ORDER BY changed, id`
			)
			.all(since ?? -1) as Row[];
		return rows.map(toNotification);
	}

	/** Every app with notifications kept, most first. */
	apps(): NotificationApp[] {
		return this.db
			.prepare(
				`SELECT app, package, count(*) AS count FROM notification
				GROUP BY package ORDER BY count DESC, app`
			)
			.all() as NotificationApp[];
	}

	/** Notifications matching a query, with every app and phone; the API adds their reminders. */
	list(query: Query = {}): Omit<NotificationList, 'reminders'> {
		return { notifications: this.search(query), apps: this.apps(), devices: this.devices() };
	}

	/**
	 * A phone checked in, saying how its listener is, or not (an app too
	 * old to, or a batch that leaves it out): `listener_since` moves only
	 * when the state changes.
	 */
	report(device: string, listener?: ListenerState, now = Date.now()) {
		this.db
			.prepare(
				`INSERT INTO device (id, seen_at, listener, listener_since)
				VALUES (@device, @now, @listener, CASE WHEN @listener IS NULL THEN NULL ELSE @now END)
				ON CONFLICT (id) DO UPDATE SET
					seen_at = max(seen_at, @now),
					listener_since = CASE
						WHEN @listener IS NULL OR @listener IS listener THEN listener_since ELSE @now END,
					listener = coalesce(@listener, listener)`
			)
			.run({ device, listener: listener ?? null, now });
	}

	/** The phones, last seen first. */
	devices(): PhoneDevice[] {
		const rows = this.db
			.prepare('SELECT * FROM device ORDER BY seen_at DESC, id')
			.all() as DeviceRow[];
		return rows.map((row) => ({
			id: row.id,
			seenAt: row.seen_at,
			listener: row.listener,
			listenerSince: row.listener_since
		}));
	}

	/**
	 * What happened on the phone in `[since, before)`, without what any
	 * notification said: the app and when it came and left, for check-ins
	 * (`apps/checkins`), which must not read text others wrote. Posted or
	 * removed in the range, oldest posted first.
	 */
	activity(since: number, before: number): NotificationActivity[] {
		return this.db
			.prepare(
				`SELECT app, package, posted_at AS postedAt, removed_at AS removedAt, removal
				FROM notification
				WHERE (posted_at >= @since AND posted_at < @before)
					OR (removed_at >= @since AND removed_at < @before)
				ORDER BY posted_at, id`
			)
			.all({ since, before }) as NotificationActivity[];
	}

	/**
	 * Deletes what is older than `KEEP_DAYS`: notifications, phones not
	 * seen for as long, and triage runs; returns how many notifications
	 * went. Reminders keep copies of theirs (`apps/reminders`).
	 */
	sweep(now = Date.now()): number {
		const cutoff = now - KEEP_DAYS * 24 * 60 * 60_000;
		this.db.prepare('DELETE FROM device WHERE seen_at < ?').run(cutoff);
		this.db.prepare('DELETE FROM own_push WHERE sent_at < ?').run(now - OWN_PUSH_MS);
		this.triage.sweep(cutoff);
		return this.db.prepare('DELETE FROM notification WHERE posted_at < ?').run(cutoff).changes;
	}
}
