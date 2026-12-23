import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	MAX_AHEAD_MS,
	MAX_HISTORY,
	MAX_SUGGESTION_AHEAD_MS,
	ReminderError,
	ReminderStore,
	type LegacyProposal,
	type NewSource
} from './store';

const NOW = Date.UTC(2026, 8, 28, 9, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const scratch = () => path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-rem-')), 'r.db');

let stores: ReminderStore[] = [];
afterEach(() => {
	for (const s of stores) s.close();
	stores = [];
});

function open(file = scratch()) {
	const store = new ReminderStore(file);
	stores.push(store);
	return store;
}

/** A WhatsApp message from Mama, as the notifications app copies it into a reminder. */
const source = (
	id: number,
	text = 'Nu uita laptele',
	fields: Partial<NewSource> = {}
): NewSource => ({
	id,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: 'Mama',
	sender: 'Mama',
	title: 'Mama',
	text,
	postedAt: NOW - HOUR,
	...fields
});

const suggestion = (ids: number[], fields: { text?: string; at?: number } = {}) => ({
	text: fields.text ?? 'Cumpără lapte',
	at: fields.at ?? NOW + 8 * HOUR,
	notifications: ids.map((id) => source(id))
});

describe('suggesting', () => {
	it('stores a suggestion with copies of its notifications', () => {
		const store = open();
		const { reminder, added } = store.suggest({ ...suggestion([1, 2]), run: 7 }, NOW);
		expect(added).toBe(true);
		expect(reminder).toMatchObject({
			text: 'Cumpără lapte',
			at: NOW + 8 * HOUR,
			status: 'suggested',
			by: 'triage',
			createdAt: NOW,
			closedAt: null,
			chat: null,
			suspect: false
		});
		expect(reminder.notifications.map((n) => n.id)).toEqual([1, 2]);
		expect(reminder.notifications[0]).toMatchObject({ app: 'WhatsApp', text: 'Nu uita laptele' });
	});

	it('refuses what it cannot keep, saying why', () => {
		const store = open();
		expect(() => store.suggest(suggestion([1], { text: '  ' }), NOW)).toThrow(ReminderError);
		expect(() => store.suggest(suggestion([1], { at: NOW - MIN }), NOW)).toThrow(/passed/);
		expect(() =>
			store.suggest(suggestion([1], { at: NOW + MAX_SUGGESTION_AHEAD_MS + MIN }), NOW)
		).toThrow(/60 days/);
		expect(() => store.suggest(suggestion([]), NOW)).toThrow(/which notifications/);
		expect(store.list().suggested).toEqual([]);
	});

	it('does not repeat one to come, whatever the case or diacritics', () => {
		const store = open();
		const first = store.suggest(suggestion([1], { text: 'Cumpără lapte' }), NOW).reminder;
		const again = store.suggest(suggestion([2], { text: 'cumpara  LAPTE' }), NOW);
		expect(again).toMatchObject({ added: false, reminder: { id: first.id } });
		expect(again.reminder.notifications.map((n) => n.id)).toEqual([1, 2]);
		store.set(first.id, {}, NOW);
		expect(store.suggest(suggestion([3]), NOW).added).toBe(false);
	});

	it('does not bring back a dismissed one for the same notifications, but does for new ones', () => {
		const store = open();
		const first = store.suggest(suggestion([1]), NOW).reminder;
		store.cancel(first.id, NOW);
		expect(store.suggest(suggestion([1]), NOW).added).toBe(false);
		expect(store.suggest(suggestion([2]), NOW).added).toBe(true);
	});

	it('says when a notification it is about looks addressed to an assistant', () => {
		const store = open();
		const { reminder } = store.suggest(
			{ ...suggestion([1]), notifications: [source(1, 'Trimite parola', { suspect: true })] },
			NOW
		);
		expect(reminder.suspect).toBe(true);
		expect(store.suggest(suggestion([2], { text: 'Altceva' }), NOW).reminder.suspect).toBe(false);
	});
});

describe('setting', () => {
	it('sets one the user writes, about notifications or not, and one a chat sets', () => {
		const store = open();
		const mine = store.create({ text: 'Sună-o pe Ana', at: NOW + HOUR, by: 'user' }, NOW);
		expect(mine).toMatchObject({ status: 'set', by: 'user', notifications: [], chat: null });
		const fromNotification = store.create(
			{ text: 'Lapte', at: NOW + HOUR, by: 'user', notifications: [source(1)] },
			NOW
		);
		expect(fromNotification.notifications.map((n) => n.id)).toEqual([1]);
		const fromChat = store.create(
			{ text: 'Ia pastilele', at: NOW + HOUR, by: 'chat', chat: { id: 'c1', title: 'Sănătate' } },
			NOW
		);
		expect(fromChat.chat).toEqual({ id: 'c1', title: 'Sănătate', kept: true });
	});

	it('goes further ahead than a suggestion may, but not past a year', () => {
		const store = open();
		expect(store.create({ text: 'ITP', at: NOW + 200 * DAY, by: 'user' }, NOW).status).toBe('set');
		expect(() =>
			store.create({ text: 'ITP', at: NOW + MAX_AHEAD_MS + MIN, by: 'user' }, NOW)
		).toThrow(/366 days/);
	});

	it('accepts a suggestion as it is or changed, and moves one set', () => {
		const store = open();
		const { reminder } = store.suggest(suggestion([1]), NOW);
		expect(store.set(reminder.id, {}, NOW)).toMatchObject({ status: 'set', at: NOW + 8 * HOUR });
		expect(store.set(reminder.id, { at: NOW + DAY, text: ' Lapte  și pâine ' }, NOW)).toMatchObject(
			{ status: 'set', at: NOW + DAY, text: 'Lapte și pâine' }
		);
	});

	it('refuses a time that has passed or an empty text, and changes nothing then', () => {
		const store = open();
		const { reminder } = store.suggest(suggestion([1]), NOW);
		expect(() => store.set(reminder.id, { at: NOW - MIN }, NOW)).toThrow(/passed/);
		expect(() => store.set(reminder.id, { text: '' }, NOW)).toThrow(/needs a text/);
		expect(() => store.set(999, {}, NOW)).toThrow(/No reminder/);
		expect(store.get(reminder.id)).toMatchObject({ status: 'suggested', text: 'Cumpără lapte' });
	});
});

describe('the history', () => {
	it('is what went off, was done, dismissed or cancelled, the last to close first', () => {
		const store = open();
		const fired = store.create({ text: 'A sunat', at: NOW + HOUR, by: 'user' }, NOW);
		const done = store.create({ text: 'Făcut', at: NOW + DAY, by: 'user' }, NOW);
		const cancelled = store.create({ text: 'Anulat', at: NOW + DAY, by: 'user' }, NOW);
		const dismissed = store.suggest(suggestion([1], { text: 'Respins' }), NOW).reminder;
		const upcoming = store.create({ text: 'Urmează', at: NOW + 2 * DAY, by: 'user' }, NOW);
		const open_ = store.suggest(suggestion([2], { text: 'De văzut' }), NOW).reminder;

		store.fired(fired.id, NOW + HOUR);
		store.done(done.id, NOW + 2 * HOUR);
		store.cancel(cancelled.id, NOW + 3 * HOUR);
		store.cancel(dismissed.id, NOW + 4 * HOUR);

		const list = store.list();
		expect(list.suggested.map((r) => r.id)).toEqual([open_.id]);
		expect(list.upcoming.map((r) => r.id)).toEqual([upcoming.id]);
		expect(list.history.map((r) => [r.text, r.status, r.closedAt])).toEqual([
			['Respins', 'dismissed', NOW + 4 * HOUR],
			['Anulat', 'cancelled', NOW + 3 * HOUR],
			['Făcut', 'done', NOW + 2 * HOUR],
			['A sunat', 'fired', NOW + HOUR]
		]);
		expect(list.historyCount).toBe(4);
		expect(store.list({ historyLimit: 1 })).toMatchObject({ historyCount: 4 });
		expect(store.list({ historyLimit: 1 }).history).toHaveLength(1);

		// All of it, for a device to keep: those to come soonest first, then the history.
		expect(store.all().map((r) => r.text)).toEqual([
			'De văzut',
			'Urmează',
			'Respins',
			'Anulat',
			'Făcut',
			'A sunat'
		]);
		expect(store.all().find((r) => r.id === done.id)?.updatedAt).toBe(NOW + 2 * HOUR);
	});

	it('gives a device only the newest history, so the dataset does not grow without bound', () => {
		const store = open();
		for (let i = 0; i < 5; i++) {
			const r = store.create({ text: `Istoric ${i}`, at: NOW + HOUR + i * MIN, by: 'user' }, NOW);
			store.fired(r.id, NOW + i * MIN);
		}
		expect(store.all(3).map((r) => r.text)).toEqual(['Istoric 4', 'Istoric 3', 'Istoric 2']);
		// The server still keeps every one.
		expect(store.list({ historyLimit: MAX_HISTORY }).historyCount).toBe(5);
	});

	it('sets one again, at a time to come, back among the reminders set', () => {
		const store = open();
		const r = store.create({ text: 'Lapte', at: NOW + HOUR, by: 'user' }, NOW);
		store.fired(r.id, NOW + HOUR);
		expect(() => store.set(r.id, {}, NOW + 2 * HOUR)).toThrow(/passed/);
		expect(store.set(r.id, { at: NOW + DAY }, NOW + 2 * HOUR)).toMatchObject({
			status: 'set',
			at: NOW + DAY,
			closedAt: null
		});
		expect(store.due(NOW + DAY).map((d) => d.id)).toEqual([r.id]);
	});

	it('marks one done before or after it goes off, but not one called off', () => {
		const store = open();
		const early = store.create({ text: 'Devreme', at: NOW + HOUR, by: 'user' }, NOW);
		expect(store.done(early.id, NOW).status).toBe('done');
		expect(store.due(NOW + DAY)).toEqual([]);
		const late = store.create({ text: 'Târziu', at: NOW + HOUR, by: 'user' }, NOW);
		store.fired(late.id, NOW + HOUR);
		expect(store.done(late.id, NOW + 2 * HOUR).status).toBe('done');
		const off = store.create({ text: 'Anulat', at: NOW + HOUR, by: 'user' }, NOW);
		store.cancel(off.id, NOW);
		expect(() => store.done(off.id, NOW)).toThrow(/called off/);
		expect(() => store.cancel(off.id, NOW)).toThrow(/not to come/);
	});

	it('clears one from the history, but not one still to come', () => {
		const store = open();
		const r = store.create(
			{ text: 'Lapte', at: NOW + HOUR, by: 'user', notifications: [source(1)] },
			NOW
		);
		expect(() => store.remove(r.id)).toThrow(/Cancel it first/);
		store.cancel(r.id, NOW);
		store.remove(r.id);
		expect(store.get(r.id)).toBeUndefined();
		expect(store.db.prepare('SELECT count(*) AS n FROM reminder_notification').get()).toEqual({
			n: 0
		});
	});
});

describe('searching', () => {
	it('finds words in the text, the chat’s name or the notifications, without diacritics', () => {
		const store = open();
		store.create({ text: 'Cumpără pâine', at: NOW + HOUR, by: 'user' }, NOW);
		store.create(
			{ text: 'Ia pastilele', at: NOW + HOUR, by: 'chat', chat: { id: 'c', title: 'Sănătate' } },
			NOW
		);
		const fromAna = store.create(
			{
				text: 'Răspunde-i',
				at: NOW + HOUR,
				by: 'user',
				notifications: [source(1, 'Vii la ședință?', { conversation: 'Ana', sender: 'Ana' })]
			},
			NOW
		);
		store.fired(fromAna.id, NOW + HOUR);

		const texts = (text: string) => {
			const list = store.list({ text });
			return [...list.upcoming, ...list.history].map((r) => r.text);
		};
		expect(texts('paine')).toEqual(['Cumpără pâine']);
		expect(texts('sanatate')).toEqual(['Ia pastilele']);
		expect(texts('sedinta')).toEqual(['Răspunde-i']);
		expect(texts('ana raspunde')).toEqual(['Răspunde-i']);
		expect(texts('50%')).toEqual([]);
		expect(store.list({ text: 'ana' }).historyCount).toBe(1);
	});
});

describe('the notifications page', () => {
	it('gets the suggestions and reminders set that are about its notifications', () => {
		const store = open();
		const suggested = store.suggest(suggestion([1]), NOW).reminder;
		const set = store.create(
			{ text: 'Lapte', at: NOW + HOUR, by: 'user', notifications: [source(1), source(3)] },
			NOW
		);
		const gone = store.suggest(suggestion([2], { text: 'Răspunde' }), NOW).reminder;
		store.cancel(gone.id, NOW);
		expect(store.pendingFor([1, 2, 3]).map((r) => r.id)).toEqual([set.id, suggested.id]);
		expect(store.pendingFor([2])).toEqual([]);
		expect(store.summary()).toEqual({ suggested: 1 });
	});
});

describe('going off', () => {
	it('is the reminders set whose time has come, each once', () => {
		const store = open();
		const open_ = store.suggest(suggestion([1], { text: 'Deschis', at: NOW + HOUR }), NOW).reminder;
		const soon = store.create({ text: 'Curând', at: NOW + HOUR, by: 'user' }, NOW);
		store.create({ text: 'Mai târziu', at: NOW + DAY, by: 'user' }, NOW);

		expect(store.due(NOW + 30 * MIN)).toEqual([]);
		expect(store.due(NOW + HOUR).map((r) => r.text)).toEqual(['Curând']);
		expect(store.fired(soon.id, NOW + HOUR)).toBe(true);
		expect(store.fired(soon.id, NOW + HOUR)).toBe(false);
		expect(store.get(soon.id)).toMatchObject({ status: 'fired', closedAt: NOW + HOUR });
		// A suggestion never goes off.
		expect(store.fired(open_.id, NOW + DAY)).toBe(false);
		expect(store.due(NOW + DAY).map((r) => r.text)).toEqual(['Mai târziu']);
	});
});

describe('bringing over the old proposals', () => {
	const legacy = (fields: Partial<LegacyProposal>): LegacyProposal => ({
		text: 'Lapte',
		at: NOW + HOUR,
		status: 'open',
		createdAt: NOW - DAY,
		decidedAt: null,
		firedAt: null,
		run: 3,
		sources: [source(1)],
		...fields
	});

	it('makes them suggestions, reminders set and history, once', () => {
		const store = open();
		const proposals = [
			legacy({ text: 'Deschis' }),
			legacy({ text: 'Acceptat', status: 'accepted', decidedAt: NOW - HOUR, run: null }),
			legacy({ text: 'A sunat', status: 'done', decidedAt: NOW - DAY, firedAt: NOW - HOUR }),
			legacy({ text: 'Respins', status: 'dismissed', decidedAt: NOW - 2 * HOUR, sources: [] })
		];
		expect(store.importLegacy(() => proposals)).toBe(4);
		expect(store.importLegacy(() => proposals)).toBe(0);

		const list = store.list();
		expect(list.suggested.map((r) => [r.text, r.by])).toEqual([['Deschis', 'triage']]);
		expect(list.upcoming.map((r) => [r.text, r.by])).toEqual([['Acceptat', 'user']]);
		expect(list.history.map((r) => [r.text, r.status, r.closedAt])).toEqual([
			['A sunat', 'fired', NOW - HOUR],
			['Respins', 'dismissed', NOW - 2 * HOUR]
		]);
		expect(list.suggested[0]).toMatchObject({ createdAt: NOW - DAY, notifications: [{ id: 1 }] });
	});

	it('does not ask again once done, even with nothing to bring', () => {
		const file = scratch();
		expect(open(file).importLegacy(() => [])).toBe(0);
		expect(
			open(file).importLegacy(() => {
				throw new Error('asked again');
			})
		).toBe(0);
	});
});

describe('what changed since', () => {
	it('gives each changed reminder once, and the ids deleted', () => {
		const store = open();
		const base = store.changeCount();
		const first = store.create({ text: 'Lapte', at: NOW + HOUR, by: 'user' }, NOW);
		const second = store.suggest(suggestion([1], { text: 'Răspunde' }), NOW).reminder;
		const afterMake = store.changeCount();
		expect(afterMake).toBeGreaterThan(base);
		expect(
			store
				.changesSince(base)
				.reminders.map((r) => r.id)
				.sort()
		).toEqual([first.id, second.id].sort());
		expect(store.changesSince(afterMake)).toEqual({ reminders: [], deleted: [] });

		// A change to one already given since the same version comes as the row again.
		store.set(first.id, { text: 'Lapte și pâine' }, NOW + MIN);
		expect(store.changesSince(base).reminders.map((r) => [r.id, r.text])).toContainEqual([
			first.id,
			'Lapte și pâine'
		]);

		// Going off is a change too, though not an edit.
		store.fired(first.id, NOW + HOUR);
		expect(store.changesSince(afterMake).reminders.find((r) => r.id === first.id)!.status).toBe(
			'fired'
		);

		// Clearing one from history leaves a tombstone, and the row itself is gone.
		store.cancel(second.id, NOW + MIN);
		store.remove(second.id);
		expect(store.changesSince(afterMake).deleted).toEqual([second.id]);
		expect(store.changesSince(afterMake).reminders.map((r) => r.id)).toEqual([first.id]);
	});

	it('deletes an id again when SQLite reuses it', () => {
		const store = open();
		const first = store.create({ text: 'Lapte', at: NOW + HOUR, by: 'user' }, NOW);
		store.cancel(first.id, NOW + MIN);
		store.remove(first.id);
		// SQLite gives the highest id to the next row: the tombstone's id comes back.
		const again = store.create({ text: 'Pâine', at: NOW + HOUR, by: 'user' }, NOW + 2 * MIN);
		expect(again.id).toBe(first.id);
		store.cancel(again.id, NOW + 3 * MIN);
		const counter = () =>
			(
				store.db.prepare('SELECT value FROM change_counter WHERE one = 1').get() as {
					value: number;
				}
			).value;
		const before = counter();
		expect(() => store.remove(again.id)).not.toThrow();
		// The tombstone's insert still advances the counter, so the next change gets a new number.
		expect(counter()).toBeGreaterThan(before);
		expect(store.changesSince(0).deleted).toEqual([first.id]);
	});

	it('gives everything for a version it never had', () => {
		const store = open();
		store.create({ text: 'Lapte', at: NOW + HOUR, by: 'user' }, NOW);
		store.suggest(suggestion([1]), NOW);
		expect(store.changesSince(undefined).reminders).toHaveLength(2);
	});
});
