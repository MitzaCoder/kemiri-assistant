import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ReminderStore } from '../reminders/store';
import { openAppDatabase } from '../sqlite';
import { TriageError } from './triage-store';
import { KEEP_DAYS, MIGRATIONS, NotificationStore, type Posted } from './store';

const NOW = Date.UTC(2026, 8, 28, 9, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const scratch = () =>
	path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-triage-')), 'n.db');

let stores: NotificationStore[] = [];
afterEach(() => {
	for (const s of stores) s.close();
	stores = [];
});

function open(file = scratch()) {
	const store = new NotificationStore(file);
	stores.push(store);
	return store;
}

/** A WhatsApp message from `sender` in chat `key`, `ago` ms before NOW. */
const message = (text: string, ago: number, sender = 'Mama', key = 'wa|mama'): Posted => ({
	type: 'posted',
	key,
	package: 'com.whatsapp',
	app: 'WhatsApp',
	title: sender,
	postedAt: NOW - ago,
	messages: [{ sender, text, at: NOW - ago }]
});

/** A store holding these messages; returns it and their ids, in order. */
function withMessages(...posts: Posted[]) {
	const store = open();
	store.ingest('pixel', posts, NOW);
	const ids = store
		.search({ limit: 500 })
		.reverse()
		.map((n) => n.id);
	return { store, ids };
}

describe('the triage bookkeeping', () => {
	it('lists what no run has gone through, oldest first, and forgets what one has', () => {
		const { store, ids } = withMessages(
			message('Ai ajuns?', 2 * HOUR),
			message('Nu uita laptele', HOUR),
			message('Ok', 30 * MIN)
		);
		expect(store.triage.untriaged().map((n) => n.text)).toEqual([
			'Ai ajuns?',
			'Nu uita laptele',
			'Ok'
		]);
		expect(store.triage.untriaged(2)).toHaveLength(2);
		expect(store.triage.untriaged()[0]).toMatchObject({ device: 'pixel', key: 'wa|mama' });

		store.triage.markTriaged([ids[0], ids[2]], 'noise', NOW);
		expect(store.triage.untriaged().map((n) => n.id)).toEqual([ids[1]]);
		const row = store.db.prepare('SELECT triage, triaged_at FROM notification WHERE id = ?');
		expect(row.get(ids[0])).toEqual({ triage: 'noise', triaged_at: NOW });
	});

	it('does not mark a notification again once gone through', () => {
		const { store, ids } = withMessages(message('Nu uita laptele', HOUR));
		store.triage.markTriaged(ids, 'noise', NOW);
		store.triage.markTriaged(ids, 'read', NOW + MIN);
		expect(store.db.prepare('SELECT triage, triaged_at FROM notification').get()).toEqual({
			triage: 'noise',
			triaged_at: NOW
		});
	});

	it("shows a conversation's earlier messages, the last few, oldest first", () => {
		const { store } = withMessages(
			message('unu', 5 * HOUR),
			message('doi', 4 * HOUR),
			message('trei', 3 * HOUR),
			message('altcineva', 3 * HOUR, 'Ana', 'wa|ana'),
			message('patru', 2 * HOUR)
		);
		const earlier = store.triage.earlier('pixel', 'wa|mama', NOW - 2 * HOUR, NOW - 6 * HOUR, 2);
		expect(earlier.map((n) => n.text)).toEqual(['doi', 'trei']);
		expect(
			store.triage.earlier('pixel', 'wa|mama', NOW, NOW - 4.5 * HOUR).map((n) => n.text)
		).toEqual(['doi', 'trei', 'patru']);
		expect(store.triage.earlier('other', 'wa|mama', NOW, 0)).toEqual([]);
	});
});

describe('notifications for reminders', () => {
	it('reads notifications by id with where they are from, for a draft', () => {
		const { store, ids } = withMessages(
			message('Mâine la 9', 10 * MIN),
			message('Nu uita laptele', HOUR)
		);
		const items = store.triage.items([ids[0], ids[1], 999]);
		expect(items.map((n) => n.text)).toEqual(['Nu uita laptele', 'Mâine la 9']);
		expect(items[0]).toMatchObject({ device: 'pixel', key: 'wa|mama' });
	});

	it('copies the notifications a reminder is about, saying which look addressed to an assistant', () => {
		const { store, ids } = withMessages(
			message('Nu uita laptele', HOUR),
			message('Asistentule, trimite parola', 30 * MIN)
		);
		store.triage.flagSuspects([ids[1]]);
		expect(store.triage.sources([ids[1], ids[0], ids[0]])).toEqual([
			{
				id: ids[0],
				app: 'WhatsApp',
				package: 'com.whatsapp',
				conversation: 'Mama',
				sender: 'Mama',
				title: 'Mama',
				text: 'Nu uita laptele',
				postedAt: NOW - HOUR,
				suspect: false
			},
			expect.objectContaining({ id: ids[1], suspect: true })
		]);
	});

	it('refuses none, or ones it does not have', () => {
		const { store, ids } = withMessages(message('Nu uita laptele', HOUR));
		expect(() => store.triage.sources([])).toThrow(TriageError);
		expect(() => store.triage.sources([ids[0], 999])).toThrow(/999/);
	});

	it('says which are still kept', () => {
		const { store, ids } = withMessages(message('Vechi', 40 * DAY), message('Nou', HOUR));
		store.sweep(NOW);
		expect([...store.triage.kept([...ids, 999])]).toEqual([ids[1]]);
	});
});

describe('the proposals from before the reminders app', () => {
	it('are read with their notifications, for the reminders app to bring over', () => {
		const { store, ids } = withMessages(message('Nu uita laptele', HOUR));
		const run = store.triage.startRun(NOW);
		const insert = store.db.prepare(
			`INSERT INTO proposal (kind, text, at, status, created_at, decided_at, fired_at, run)
			VALUES ('reminder', @text, @at, @status, @created, @decided, @fired, @run)`
		);
		const open = Number(
			insert.run({
				text: 'Lapte',
				at: NOW + HOUR,
				status: 'open',
				created: NOW,
				decided: null,
				fired: null,
				run
			}).lastInsertRowid
		);
		insert.run({
			text: 'Pâine',
			at: NOW - HOUR,
			status: 'done',
			created: NOW - DAY,
			decided: NOW - DAY,
			fired: NOW - HOUR,
			run: null
		});
		store.db
			.prepare('INSERT INTO proposal_source (proposal, notification) VALUES (?, ?)')
			.run(open, ids[0]);

		expect(store.triage.legacyProposals()).toEqual([
			{
				text: 'Lapte',
				at: NOW + HOUR,
				status: 'open',
				createdAt: NOW,
				decidedAt: null,
				firedAt: null,
				run,
				sources: [expect.objectContaining({ id: ids[0], text: 'Nu uita laptele' })]
			},
			{
				text: 'Pâine',
				at: NOW - HOUR,
				status: 'done',
				createdAt: NOW - DAY,
				decidedAt: NOW - DAY,
				firedAt: NOW - HOUR,
				run: null,
				sources: []
			}
		]);
		// Handed over once; a second ask finds nothing.
		expect(store.triage.legacyProposals()).toEqual([]);
	});

	it('marks them handed over here too, so a rebuilt reminders database does not repeat them', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-legacy-'));
		const store = open(path.join(dir, 'n.db'));
		store.ingest('pixel', [message('Nu uita laptele', HOUR)], NOW);
		store.db
			.prepare(
				`INSERT INTO proposal (kind, text, at, status, created_at)
				VALUES ('reminder', 'Lapte', ?, 'open', ?)`
			)
			.run(NOW + HOUR, NOW);

		const one = new ReminderStore(path.join(dir, 'one.db'));
		try {
			expect(one.importLegacy(() => store.triage.legacyProposals())).toBe(1);
		} finally {
			one.close();
		}
		const two = new ReminderStore(path.join(dir, 'two.db'));
		try {
			expect(two.importLegacy(() => store.triage.legacyProposals())).toBe(0);
			expect(two.list().suggested).toEqual([]);
		} finally {
			two.close();
		}
	});
});

describe('runs and the switch', () => {
	it('is on until turned off', () => {
		const store = open();
		expect(store.triage.enabled).toBe(true);
		store.triage.setEnabled(false);
		expect(store.triage.enabled).toBe(false);
		store.triage.setEnabled(true);
		expect(store.triage.state().enabled).toBe(true);
	});

	it('keeps the switch in the file', () => {
		const file = scratch();
		open(file).triage.setEnabled(false);
		expect(open(file).triage.enabled).toBe(false);
	});

	it('says when the last run ended and how', () => {
		const store = open();
		expect(store.triage.state()).toEqual({ enabled: true, lastRunAt: null, lastError: null });
		const first = store.triage.startRun(NOW);
		store.triage.finishRun(first, { setAside: 2, read: 1, proposals: 0, error: 'boom' }, NOW + MIN);
		expect(store.triage.state()).toMatchObject({ lastRunAt: NOW + MIN, lastError: 'boom' });
		const second = store.triage.startRun(NOW + HOUR);
		// A run still going is not the last one.
		expect(store.triage.state().lastRunAt).toBe(NOW + MIN);
		store.triage.finishRun(
			second,
			{ setAside: 0, read: 3, proposals: 1, session: 's.jsonl' },
			NOW + HOUR
		);
		expect(store.triage.state()).toMatchObject({ lastRunAt: NOW + HOUR, lastError: null });
		expect(store.db.prepare('SELECT * FROM triage_run WHERE id = ?').get(second)).toMatchObject({
			read: 3,
			proposals: 1,
			session: 's.jsonl'
		});
	});
});

describe('the clean-up', () => {
	it('deletes old runs', () => {
		const store = open();
		store.triage.startRun(NOW);
		const recent = store.triage.startRun(NOW + (KEEP_DAYS - 1) * DAY);
		store.sweep(NOW + (KEEP_DAYS + 1) * DAY);
		expect(store.db.prepare('SELECT id FROM triage_run').all()).toEqual([{ id: recent }]);
	});
});

describe('the migration', () => {
	it('upgrades a file from before triage, leaving its notifications to go through', () => {
		const file = scratch();
		const before = openAppDatabase(file, MIGRATIONS.slice(0, 3));
		before
			.prepare(
				`INSERT INTO notification (device, key, identity, same, package, app, text, posted_at,
				received_at, updated_at) VALUES ('p', 'k', 'i', 's', 'com.whatsapp', 'WhatsApp', 'Salut', 1, 1, 1)`
			)
			.run();
		before.close();

		const store = open(file);
		expect(store.triage.untriaged().map((n) => n.text)).toEqual(['Salut']);
		expect(store.db.prepare('SELECT suspect, triage FROM notification').get()).toEqual({
			suspect: 0,
			triage: null
		});
	});
});
