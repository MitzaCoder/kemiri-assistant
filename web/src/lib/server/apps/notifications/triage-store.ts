import type Database from 'better-sqlite3';
import type { PhoneNotification, TriageState } from '#lib/apps/notifications/types';
import type { LegacyProposal, NewSource } from '../reminders/store';
import { toNotification, type Row } from './rows';

/**
 * What the triage run (`triage.ts`) keeps: which notifications it went
 * through, its runs, and whether it is on. The tables are in the
 * notifications file (`store.ts`, `MIGRATIONS`). What it suggests goes to
 * the reminders app (`apps/reminders`), with copies of the notifications.
 */

/** A notification the triage run or a draft can't use as asked; the message is meant for the model or the user. */
export class TriageError extends Error {}

/** A notification as the triage run reads it: which phone and conversation it is from. */
export interface TriageItem extends PhoneNotification {
	device: string;
	key: string;
}

/**
 * `user` when the user made a reminder from it themselves; `own` when the assistant
 * pushed it; `calendar` when a calendar showed it (`isCalendar`).
 */
export type Triage = 'noise' | 'read' | 'old' | 'user' | 'own' | 'calendar';

export interface RunRecord {
	setAside: number;
	read: number;
	proposals: number;
	session?: string;
	error?: string;
}

const COLUMNS = `n.id, n.app, n.package, n.conversation, n.sender, n.title, n.text, n.posted_at,
	n.removed_at, n.removal`;

export class TriageStore {
	constructor(private readonly db: Database.Database) {}

	/** Notifications the triage run has not been through, oldest first. */
	untriaged(limit = 200): TriageItem[] {
		const rows = this.db
			.prepare(
				`SELECT ${COLUMNS}, n.device, n.key FROM notification n
				WHERE triaged_at IS NULL ORDER BY posted_at, id LIMIT ?`
			)
			.all(limit) as (Row & { device: string; key: string })[];
		return rows.map((row) => ({ ...toNotification(row), device: row.device, key: row.key }));
	}

	/** What a conversation said before `before`, since `since`: the last `limit`, oldest first. */
	earlier(device: string, key: string, before: number, since: number, limit = 6): TriageItem[] {
		const rows = this.db
			.prepare(
				`SELECT ${COLUMNS}, n.device, n.key FROM notification n
				WHERE device = ? AND key = ? AND posted_at < ? AND posted_at >= ?
				ORDER BY posted_at DESC, id DESC LIMIT ?`
			)
			.all(device, key, before, since, limit) as (Row & { device: string; key: string })[];
		return rows
			.reverse()
			.map((row) => ({ ...toNotification(row), device: row.device, key: row.key }));
	}

	/** Records that a run went through these. */
	markTriaged(ids: number[], triage: Triage, now = Date.now()) {
		const mark = this.db.prepare(
			`UPDATE notification SET triaged_at = @now, triage = @triage
			WHERE id = @id AND triaged_at IS NULL`
		);
		this.db.transaction(() => {
			for (const id of ids) mark.run({ id, now, triage });
		})();
	}

	/** Marks these as looking addressed to an assistant, which reminders about them then say. */
	flagSuspects(ids: number[]) {
		const flag = this.db.prepare('UPDATE notification SET suspect = 1 WHERE id = ?');
		this.db.transaction(() => {
			for (const id of ids) flag.run(id);
		})();
	}

	/** Notifications by id, as the triage run reads them, oldest first; unknown ids are left out. */
	items(ids: number[]): TriageItem[] {
		const rows = this.db
			.prepare(
				`SELECT ${COLUMNS}, n.device, n.key FROM notification n
				WHERE id IN (SELECT value FROM json_each(?)) ORDER BY posted_at, id`
			)
			.all(JSON.stringify(ids)) as (Row & { device: string; key: string })[];
		return rows.map((row) => ({ ...toNotification(row), device: row.device, key: row.key }));
	}

	/**
	 * The notifications a reminder is about, to copy into it, oldest first;
	 * throws when there are none or one is unknown.
	 */
	sources(ids: number[]): NewSource[] {
		const wanted = [...new Set(ids)];
		if (wanted.length === 0)
			throw new TriageError('Say which notifications it comes from (their ids).');
		const rows = this.db
			.prepare(
				`SELECT ${COLUMNS}, n.suspect FROM notification n
				WHERE id IN (SELECT value FROM json_each(?)) ORDER BY posted_at, id`
			)
			.all(JSON.stringify(wanted)) as (Row & { suspect: number })[];
		const found = new Set(rows.map((row) => row.id));
		const unknown = wanted.filter((id) => !found.has(id));
		if (unknown.length) throw new TriageError(`No notifications with ids ${unknown.join(', ')}.`);
		return rows.map((row) => sourceOf(row));
	}

	/** Which of these notifications are still kept. */
	kept(ids: number[]): Set<number> {
		const rows = this.db
			.prepare('SELECT id FROM notification WHERE id IN (SELECT value FROM json_each(?))')
			.all(JSON.stringify(ids)) as { id: number }[];
		return new Set(rows.map((row) => row.id));
	}

	/**
	 * The proposals this file held before the reminders app, with their
	 * notifications, for it to bring over once (`ReminderStore.importLegacy`).
	 * They are marked handed over here too, so a reminders database built
	 * again does not bring them over a second time.
	 */
	legacyProposals(): LegacyProposal[] {
		const handed = this.db.prepare(`SELECT 1 FROM setting WHERE key = 'legacy-exported'`).get();
		if (handed) return [];
		return this.db.transaction(() => {
			const proposals = this.db
				.prepare(
					`SELECT id, text, at, status, created_at, decided_at, fired_at, run FROM proposal ORDER BY id`
				)
				.all() as {
				id: number;
				text: string;
				at: number;
				status: LegacyProposal['status'];
				created_at: number;
				decided_at: number | null;
				fired_at: number | null;
				run: number | null;
			}[];
			const sources = this.db.prepare(
				`SELECT ${COLUMNS}, n.suspect FROM proposal_source s JOIN notification n ON n.id = s.notification
				WHERE s.proposal = ? ORDER BY n.posted_at, n.id`
			);
			const all = proposals.map((p) => ({
				text: p.text,
				at: p.at,
				status: p.status,
				createdAt: p.created_at,
				decidedAt: p.decided_at,
				firedAt: p.fired_at,
				run: p.run,
				sources: (sources.all(p.id) as (Row & { suspect: number })[]).map(sourceOf)
			}));
			this.db
				.prepare(
					`INSERT INTO setting (key, value) VALUES ('legacy-exported', ?)
					ON CONFLICT (key) DO UPDATE SET value = excluded.value`
				)
				.run(String(all.length));
			return all;
		})();
	}

	startRun(now = Date.now()): number {
		return Number(
			this.db.prepare('INSERT INTO triage_run (started_at) VALUES (?)').run(now).lastInsertRowid
		);
	}

	finishRun(id: number, record: RunRecord, now = Date.now()) {
		this.db
			.prepare(
				`UPDATE triage_run SET finished_at = @now, set_aside = @setAside, read = @read,
				proposals = @proposals, session = @session, error = @error WHERE id = @id`
			)
			.run({ id, now, session: null, error: null, ...record });
	}

	get enabled(): boolean {
		const row = this.db.prepare(`SELECT value FROM setting WHERE key = 'triage'`).get() as
			{ value: string } | undefined;
		return row?.value !== 'off';
	}

	setEnabled(enabled: boolean) {
		this.db
			.prepare(
				`INSERT INTO setting (key, value) VALUES ('triage', ?)
				ON CONFLICT (key) DO UPDATE SET value = excluded.value`
			)
			.run(enabled ? 'on' : 'off');
	}

	state(): TriageState {
		const last = this.db
			.prepare(
				`SELECT finished_at, error FROM triage_run WHERE finished_at IS NOT NULL
				ORDER BY finished_at DESC, id DESC LIMIT 1`
			)
			.get() as { finished_at: number; error: string | null } | undefined;
		return {
			enabled: this.enabled,
			lastRunAt: last?.finished_at ?? null,
			lastError: last?.error ?? null
		};
	}

	/** Deletes runs from before `cutoff`. */
	sweep(cutoff: number) {
		this.db.prepare('DELETE FROM triage_run WHERE started_at < ?').run(cutoff);
	}
}

function sourceOf(row: Row & { suspect: number }): NewSource {
	const n = toNotification(row);
	return {
		id: n.id,
		app: n.app,
		package: n.package,
		conversation: n.conversation,
		sender: n.sender,
		title: n.title,
		text: n.text,
		postedAt: n.postedAt,
		suspect: row.suspect === 1
	};
}
