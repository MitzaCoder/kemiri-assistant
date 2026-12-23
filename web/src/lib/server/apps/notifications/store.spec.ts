import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as v from 'valibot';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { openAppDatabase } from '../sqlite';
import {
	entriesOf,
	KEEP_DAYS,
	MIGRATIONS,
	NotificationEvent,
	NotificationStore,
	OWN_PUSH_MS,
	type NotificationEvent as Event,
	type Posted
} from './store';

const NOW = Date.UTC(2026, 8, 27, 12, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const scratch = () =>
	path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-notif-')), 'n.db');

let stores: NotificationStore[] = [];
afterEach(() => {
	for (const s of stores) s.close();
	stores = [];
});

/** A store for one test, closed after it. */
function open(file = scratch()) {
	const store = new NotificationStore(file);
	stores.push(store);
	return store;
}

const posted = (fields: Partial<Posted> = {}): Posted => ({
	type: 'posted',
	key: '0|com.whatsapp|1|ana|10001',
	package: 'com.whatsapp',
	app: 'WhatsApp',
	postedAt: NOW - 10 * MIN,
	...fields
});

const courier = (text: string, at = NOW - 5 * MIN) =>
	posted({
		key: '0|ro.fancourier|7|null|1',
		package: 'ro.fancourier',
		app: 'FAN Courier',
		title: 'Coletul tău',
		text,
		postedAt: at
	});

const chat = (...messages: [string, string, number][]) =>
	posted({
		title: 'Ana',
		messages: messages.map(([sender, text, at]) => ({ sender, text, at }))
	});

describe('entriesOf', () => {
	it('makes one entry of a plain notification, preferring its expanded text', () => {
		const [entry, ...rest] = entriesOf(courier('Livrare azi', NOW));
		expect(rest).toEqual([]);
		expect(entry).toMatchObject({ app: 'FAN Courier', title: 'Coletul tău', text: 'Livrare azi' });
		expect(
			entriesOf(posted({ title: 'Mail', text: 'short', bigText: 'the whole mail' }))[0].text
		).toBe('the whole mail');
	});

	it('makes one entry per message of a conversation', () => {
		const entries = entriesOf(
			chat(['Ana', 'hi', NOW - 3 * MIN], ['Ana', 'dinner at 8?', NOW - 2 * MIN])
		);
		expect(entries.map((e) => [e.conversation, e.sender, e.text, e.postedAt])).toEqual([
			['Ana', 'Ana', 'hi', NOW - 3 * MIN],
			['Ana', 'Ana', 'dinner at 8?', NOW - 2 * MIN]
		]);
	});

	it("names a group's conversation after the group, not the title", () => {
		const [entry] = entriesOf(
			posted({
				title: 'Familia: Ana',
				conversation: 'Familia',
				messages: [{ sender: 'Ana', text: 'hi', at: NOW }]
			})
		);
		expect(entry).toMatchObject({ conversation: 'Familia', sender: 'Ana', title: 'Familia: Ana' });
	});

	it('skips empty messages and empty notifications, and dates undated messages by the post', () => {
		expect(entriesOf(posted({ title: ' ', text: '' }))).toEqual([]);
		const entries = entriesOf(
			posted({
				postedAt: NOW,
				messages: [
					{ text: '  ', at: 1 },
					{ sender: null, text: 'x', at: 0 }
				]
			})
		);
		expect(entries.map((e) => [e.text, e.postedAt])).toEqual([['x', NOW]]);
	});

	it('falls back to the package when the app has no name', () => {
		expect(entriesOf(posted({ app: '', text: 'x' }))[0].app).toBe('com.whatsapp');
	});
});

describe('NotificationStore.ingest', () => {
	it('stores new notifications and ignores ones it already has', () => {
		const store = open();
		expect(store.ingest('pixel', [courier('Livrare azi')], NOW)).toEqual({
			added: 1,
			seen: 0,
			removed: 0
		});
		expect(store.ingest('pixel', [courier('Livrare azi')], NOW)).toEqual({
			added: 0,
			seen: 1,
			removed: 0
		});
		expect(store.search()).toHaveLength(1);
	});

	it('stores only the new messages when a conversation is posted again', () => {
		const store = open();
		store.ingest('pixel', [chat(['Ana', 'hi', NOW - 3 * MIN])], NOW);
		const result = store.ingest(
			'pixel',
			[chat(['Ana', 'hi', NOW - 3 * MIN], ['Ana', 'dinner at 8?', NOW - 2 * MIN])],
			NOW
		);
		expect(result).toEqual({ added: 1, seen: 1, removed: 0 });
		expect(store.search().map((n) => n.text)).toEqual(['dinner at 8?', 'hi']);
	});

	it('does not store a conversation again when the app re-dates its messages', () => {
		// The shell's `cmd notification post` does; so may other apps.
		const store = open();
		store.ingest(
			'pixel',
			[chat(['Ana', 'hi', NOW - 3 * MIN], ['Ion', 'bread?', NOW - 3 * MIN])],
			NOW
		);
		const result = store.ingest(
			'pixel',
			[chat(['Ana', 'hi', NOW - MIN], ['Ion', 'bread?', NOW - MIN], ['Ana', 'yes', NOW - MIN])],
			NOW
		);
		expect(result).toEqual({ added: 1, seen: 2, removed: 0 });
		expect(store.search().map((n) => [n.sender, n.text, n.postedAt])).toEqual([
			['Ana', 'yes', NOW - MIN],
			['Ion', 'bread?', NOW - 3 * MIN],
			['Ana', 'hi', NOW - 3 * MIN]
		]);
	});

	it('stores the same words again once the notification is gone', () => {
		const store = open();
		store.ingest('pixel', [chat(['Ana', 'ok', NOW - 30 * MIN])], NOW);
		store.ingest(
			'pixel',
			[{ type: 'removed', key: posted().key, at: NOW - 20 * MIN, removal: 'opened' }],
			NOW
		);
		store.ingest('pixel', [chat(['Ana', 'ok', NOW - 10 * MIN])], NOW);
		expect(store.search().map((n) => [n.text, n.removal])).toEqual([
			['ok', null],
			['ok', 'opened']
		]);
	});

	it('stores a daily reminder each day', () => {
		const store = open();
		const pills = (at: number) =>
			posted({
				key: 'pills',
				package: 'com.medisafe',
				app: 'Medisafe',
				title: 'Pastile',
				text: 'Ia pastila',
				postedAt: at
			});
		store.ingest(
			'pixel',
			[
				pills(NOW - DAY),
				{ type: 'removed', key: 'pills', at: NOW - DAY + MIN, removal: 'dismissed' }
			],
			NOW
		);
		store.ingest('pixel', [pills(NOW - 5 * MIN)], NOW);
		// Posted again while still showing, it is the same one.
		store.ingest('pixel', [pills(NOW - MIN)], NOW);
		expect(store.search().map((n) => [n.postedAt, n.removal])).toEqual([
			[NOW - 5 * MIN, null],
			[NOW - DAY, 'dismissed']
		]);
	});

	it('does not store anything twice when the phone sends a batch again', () => {
		// The response to the first send was lost, so the phone retries it whole.
		const store = open();
		const batch: Event[] = [
			chat(['Ana', 'hi', NOW - 3 * MIN]),
			courier('Livrat'),
			{ type: 'removed', key: posted().key, at: NOW - MIN, removal: 'opened' },
			{ type: 'removed', key: courier('').key, at: NOW - MIN, removal: 'dismissed' }
		];
		store.ingest('pixel', batch, NOW);
		expect(store.ingest('pixel', batch, NOW)).toEqual({ added: 0, seen: 2, removed: 0 });
		expect(store.search()).toHaveLength(2);
	});

	it('keeps each version of a notification whose content changes', () => {
		const store = open();
		store.ingest(
			'pixel',
			[courier('În drum spre tine', NOW - 20 * MIN), courier('Livrat', NOW - 2 * MIN)],
			NOW
		);
		expect(store.search().map((n) => n.text)).toEqual(['Livrat', 'În drum spre tine']);
	});

	it("never stores Kemiri Assistant's own notifications", () => {
		const store = open();
		store.ingest(
			'pixel',
			[posted({ package: 'dev.kemiri.assistant', app: 'Kemiri Assistant', text: 'Reply ready' })],
			NOW
		);
		expect(store.search()).toEqual([]);
	});

	it("keeps the phone's copy of a push Kemiri Assistant sent out of triage", () => {
		const store = open();
		store.recordPush(
			{ title: 'Caută curele de ceas', body: 'Reminder, from WhatsApp · Mama' },
			NOW
		);
		store.ingest(
			'pixel',
			[
				posted({
					key: '0|org.chromium.webapk.abc|1|reminder:7|10001',
					package: 'org.chromium.webapk.abc',
					app: 'Kemiri Assistant',
					title: 'Caută curele de ceas',
					text: 'Reminder, from WhatsApp · Mama',
					postedAt: NOW - MIN
				})
			],
			NOW
		);
		expect(store.search()).toMatchObject([{ own: true, app: 'Kemiri Assistant' }]);
		expect(store.triage.untriaged()).toEqual([]);
	});

	it("keeps calendars' notifications out of triage: their events are in the calendar", () => {
		const store = open();
		store.ingest(
			'pixel',
			[
				posted({
					key: '0|com.coloros.calendar|1|null|10001',
					package: 'com.coloros.calendar',
					app: 'Calendar',
					title: '[PT MVP] Daily Scrum'
				}),
				posted({
					key: '0|com.microsoft.office.outlook|2|null|10001',
					package: 'com.microsoft.office.outlook',
					app: 'Outlook',
					category: 'event',
					title: 'Cross team coordination meeting'
				}),
				posted({
					key: '0|com.google.android.gm|3|null|10001',
					package: 'com.google.android.gm',
					app: 'Gmail',
					category: 'email',
					title: 'Maria Popescu',
					text: 'Updated invitation: Quarterly budget review @ Wed Nov 25, 2026 2pm - 2:30pm (EET) (Ion Popescu)\nQuarterly budget review\nJoin with Google Meet'
				}),
				posted({
					key: '0|com.google.android.gm|4|null|10001',
					package: 'com.google.android.gm',
					app: 'Gmail',
					category: 'email',
					title: 'Ana',
					text: 'Re: cina @ Ana (sâmbătă)\nVenim la 8?'
				}),
				courier('Livrare azi')
			],
			NOW
		);
		expect(store.search()).toHaveLength(5);
		expect(store.triage.untriaged()).toMatchObject([{ title: 'Ana' }, { text: 'Livrare azi' }]);
	});

	it('matches a push whatever case or spacing the phone gives it', () => {
		const store = open();
		store.recordPush({ title: '  Caută   curele ', body: 'Reminder, from WhatsApp · Mama' }, NOW);
		store.ingest(
			'pixel',
			[posted({ title: 'cauta curele', text: 'REMINDER, from WhatsApp · Mama' })],
			NOW
		);
		expect(store.search()[0].own).toBe(true);
	});

	it('does not take a push older than the window', () => {
		const store = open();
		store.recordPush({ title: 'Caută curele', body: 'Reminder, from WhatsApp · Mama' }, NOW);
		store.ingest(
			'pixel',
			[posted({ title: 'Caută curele', text: 'Reminder, from WhatsApp · Mama' })],
			NOW + OWN_PUSH_MS + 1
		);
		expect(store.search()[0].own).toBe(false);
		expect(store.triage.untriaged()).toHaveLength(1);
	});

	it('does not take a different notification for a push', () => {
		const store = open();
		store.recordPush({ title: 'Caută curele', body: 'Reminder, from WhatsApp · Mama' }, NOW);
		store.ingest('pixel', [posted({ title: 'Caută curele', text: 'Livrare azi' })], NOW);
		expect(store.search()[0].own).toBe(false);
	});

	it('marks the notifications of a key as removed, with how', () => {
		const store = open();
		store.ingest('pixel', [chat(['Ana', 'hi', NOW - 3 * MIN]), courier('Livrat')], NOW);
		const removed: Event = { type: 'removed', key: posted().key, at: NOW - MIN, removal: 'opened' };
		expect(store.ingest('pixel', [removed], NOW).removed).toBe(1);
		const byText = (text: string) => store.search().find((n) => n.text === text);
		expect(byText('hi')).toMatchObject({ text: 'hi', removedAt: NOW - MIN, removal: 'opened' });
		expect(byText('Livrat')).toMatchObject({ text: 'Livrat', removedAt: null, removal: null });
		// Sent again, it changes nothing.
		expect(store.ingest('pixel', [removed], NOW).removed).toBe(0);
	});

	it('does not mark messages that came after the removal', () => {
		const store = open();
		store.ingest('pixel', [chat(['Ana', 'later', NOW - MIN])], NOW);
		store.ingest(
			'pixel',
			[{ type: 'removed', key: posted().key, at: NOW - 5 * MIN, removal: 'dismissed' }],
			NOW
		);
		expect(store.search()[0].removedAt).toBeNull();
	});

	it('keeps devices apart', () => {
		const store = open();
		store.ingest('pixel', [courier('Livrat')], NOW);
		store.ingest('tablet', [courier('Livrat')], NOW);
		store.ingest(
			'tablet',
			[{ type: 'removed', key: courier('').key, at: NOW, removal: 'dismissed' }],
			NOW
		);
		expect(
			store
				.search()
				.map((n) => n.removal)
				.sort()
		).toEqual(['dismissed', null]);
	});

	it('does not believe a clock ahead of the server', () => {
		const store = open();
		store.ingest('pixel', [courier('from the future', NOW + DAY)], NOW);
		expect(store.search()[0].postedAt).toBe(NOW);
	});

	it('stores all of a batch or none of it', () => {
		const store = open();
		const bad = { ...courier('x'), key: null } as unknown as Posted;
		expect(() => store.ingest('pixel', [courier('first'), bad], NOW)).toThrow();
		expect(store.search()).toEqual([]);
	});

	it('upgrades a database from the first schema, keeping its rows', () => {
		const file = scratch();
		const v1 = openAppDatabase(file, MIGRATIONS.slice(0, 1));
		v1.prepare(
			`INSERT INTO notification (device, key, identity, package, app, text, posted_at, received_at, updated_at)
			VALUES ('pixel', 'k', 'old', 'com.whatsapp', 'WhatsApp', 'from before', ${NOW - MIN}, ${NOW}, ${NOW})`
		).run();
		v1.close();
		const store = open(file);
		expect(store.db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		store.ingest('pixel', [courier('Livrat')], NOW);
		expect(store.search().map((n) => n.text)).toEqual(['from before', 'Livrat']);
	});

	it('keeps what it stored across restarts', () => {
		const file = scratch();
		open(file).ingest('pixel', [courier('Livrat')], NOW);
		expect(
			open(file)
				.search()
				.map((n) => n.text)
		).toEqual(['Livrat']);
	});
});

describe('NotificationStore.search', () => {
	const store = new NotificationStore(scratch());
	afterAll(() => store.close());
	store.ingest(
		'pixel',
		[
			chat(['Ana', 'Mâncăm la 8?', NOW - 50 * MIN], ['Ana', 'Aduc vinul', NOW - 40 * MIN]),
			posted({
				key: 'k-group',
				title: 'Familia: Ion',
				conversation: 'Familia',
				messages: [{ sender: 'Ion', text: 'Am ajuns acasă', at: NOW - 30 * MIN }]
			}),
			courier('Livrare între 10:00 și 13:00', NOW - 20 * MIN),
			posted({
				key: 'k-rev',
				package: 'com.revolut.revolut',
				app: 'Revolut',
				title: 'Plată',
				text: '100% cashback_x',
				postedAt: NOW - 10 * MIN
			})
		],
		NOW
	);
	const texts = (query: Parameters<NotificationStore['search']>[0]) =>
		store.search(query).map((n) => n.text);

	it('lists everything newest first', () => {
		expect(texts({})).toEqual([
			'100% cashback_x',
			'Livrare între 10:00 și 13:00',
			'Am ajuns acasă',
			'Aduc vinul',
			'Mâncăm la 8?'
		]);
	});

	it('narrows by time', () => {
		expect(texts({ since: NOW - 25 * MIN })).toEqual([
			'100% cashback_x',
			'Livrare între 10:00 și 13:00'
		]);
		expect(texts({ before: NOW - 35 * MIN })).toEqual(['Aduc vinul', 'Mâncăm la 8?']);
	});

	it('narrows by app, by name or package, whatever the case', () => {
		expect(texts({ app: 'whatsapp' })).toHaveLength(3);
		expect(texts({ app: 'ro.fancourier' })).toEqual(['Livrare între 10:00 și 13:00']);
		expect(texts({ app: 'FAN' })).toEqual(['Livrare între 10:00 și 13:00']);
	});

	it('narrows by who wrote it: sender, conversation or title', () => {
		expect(texts({ from: 'ana' })).toEqual(['Aduc vinul', 'Mâncăm la 8?']);
		expect(texts({ from: 'familia' })).toEqual(['Am ajuns acasă']);
		expect(texts({ from: 'ion' })).toEqual(['Am ajuns acasă']);
	});

	it('finds words anywhere, all of them, without diacritics', () => {
		expect(texts({ text: 'mancam' })).toEqual(['Mâncăm la 8?']);
		expect(texts({ text: 'livrare 13' })).toEqual(['Livrare între 10:00 și 13:00']);
		expect(texts({ text: 'livrare vinul' })).toEqual([]);
		expect(texts({ text: 'familia' })).toEqual(['Am ajuns acasă']);
	});

	it('takes % and _ literally', () => {
		expect(texts({ text: '100%' })).toEqual(['100% cashback_x']);
		expect(texts({ text: '%' })).toEqual(['100% cashback_x']);
		expect(texts({ text: 'k_x' })).toEqual(['100% cashback_x']);
		expect(texts({ text: '_' })).toEqual(['100% cashback_x']);
	});

	it('limits how many it returns', () => {
		expect(texts({ limit: 2 })).toHaveLength(2);
		expect(texts({ limit: 0 })).toHaveLength(1);
		expect(texts({ limit: 10_000 })).toHaveLength(5);
	});

	it('counts the apps', () => {
		expect(store.apps()).toEqual([
			{ app: 'WhatsApp', package: 'com.whatsapp', count: 3 },
			{ app: 'FAN Courier', package: 'ro.fancourier', count: 1 },
			{ app: 'Revolut', package: 'com.revolut.revolut', count: 1 }
		]);
	});
});

describe('NotificationStore.sweep', () => {
	it(`deletes what is older than ${KEEP_DAYS} days`, () => {
		const store = open();
		store.ingest(
			'pixel',
			[courier('old', NOW - (KEEP_DAYS + 1) * DAY), courier('recent', NOW - (KEEP_DAYS - 1) * DAY)],
			NOW
		);
		expect(store.sweep(NOW)).toBe(1);
		expect(store.search().map((n) => n.text)).toEqual(['recent']);
	});

	it(`forgets phones not seen for ${KEEP_DAYS} days`, () => {
		const store = open();
		store.report('old', 'connected', NOW - (KEEP_DAYS + 1) * DAY);
		store.report('recent', 'connected', NOW - DAY);
		store.sweep(NOW);
		expect(store.devices().map((d) => d.id)).toEqual(['recent']);
	});
});

describe('NotificationStore.report', () => {
	it('keeps when each phone last checked in, last seen first', () => {
		const store = open();
		store.report('pixel', 'connected', NOW - 10 * MIN);
		store.report('oneplus', 'connected', NOW - 5 * MIN);
		store.report('pixel', 'connected', NOW);
		expect(store.devices()).toEqual([
			{ id: 'pixel', seenAt: NOW, listener: 'connected', listenerSince: NOW - 10 * MIN },
			{ id: 'oneplus', seenAt: NOW - 5 * MIN, listener: 'connected', listenerSince: NOW - 5 * MIN }
		]);
	});

	it('moves listenerSince only when the state changes', () => {
		const store = open();
		store.report('pixel', 'connected', NOW - 30 * MIN);
		store.report('pixel', 'disconnected', NOW - 20 * MIN);
		store.report('pixel', 'disconnected', NOW - 10 * MIN);
		expect(store.devices()[0]).toMatchObject({
			listener: 'disconnected',
			listenerSince: NOW - 20 * MIN,
			seenAt: NOW - 10 * MIN
		});
		store.report('pixel', 'connected', NOW);
		expect(store.devices()[0]).toMatchObject({ listener: 'connected', listenerSince: NOW });
	});

	it('keeps the last state when a phone does not say it', () => {
		const store = open();
		store.report('old-app', undefined, NOW - 10 * MIN);
		expect(store.devices()[0]).toEqual({
			id: 'old-app',
			seenAt: NOW - 10 * MIN,
			listener: null,
			listenerSince: null
		});
		store.report('pixel', 'no-access', NOW - 10 * MIN);
		store.report('pixel', undefined, NOW);
		expect(store.devices()[0]).toMatchObject({
			id: 'pixel',
			seenAt: NOW,
			listener: 'no-access',
			listenerSince: NOW - 10 * MIN
		});
	});

	it('never moves seenAt back for a batch that arrives late', () => {
		const store = open();
		store.report('pixel', 'connected', NOW);
		store.report('pixel', 'connected', NOW - 10 * MIN);
		expect(store.devices()[0].seenAt).toBe(NOW);
	});

	it('lists the phones with the notifications', () => {
		const store = open();
		store.report('pixel', 'connected', NOW);
		expect(store.list().devices.map((d) => d.id)).toEqual(['pixel']);
	});
});

describe('NotificationStore.changedSince', () => {
	it('gives every row at first, then only those added or removed since', () => {
		const store = open();
		expect(store.changeCount()).toBe(0);
		store.ingest('pixel', [chat(['Ana', 'hi', NOW - 3 * MIN]), courier('Livrat')], NOW);
		const first = store.changeCount();
		expect(store.changedSince().map((n) => n.text)).toEqual(['hi', 'Livrat']);
		expect(store.changedSince(first)).toEqual([]);

		// Seen again: nothing a device shows changed.
		store.ingest('pixel', [courier('Livrat')], NOW);
		expect(store.changedSince(first)).toEqual([]);

		store.ingest('pixel', [
			{ type: 'removed', key: posted().key, at: NOW - MIN, removal: 'opened' },
			courier('Predat')
		]);
		expect(store.changedSince(first)).toMatchObject([
			{ text: 'hi', removal: 'opened' },
			{ text: 'Predat', removedAt: null }
		]);
		expect(store.changeCount()).toBeGreaterThan(first);
	});

	it('counts the rows of a database from before the counter', () => {
		const file = scratch();
		// The last three migrations are the `changed` column, its counter, and
		// Kemiri Assistant's own pushes; the row must go in before the first of them.
		const old = openAppDatabase(file, MIGRATIONS.slice(0, MIGRATIONS.length - 3));
		old
			.prepare(
				`INSERT INTO notification (device, key, identity, package, app, text, posted_at, received_at, updated_at)
			VALUES ('pixel', 'k', 'old', 'com.whatsapp', 'WhatsApp', 'from before', ${NOW - MIN}, ${NOW}, ${NOW})`
			)
			.run();
		old.close();
		const store = open(file);
		const before = store.changeCount();
		expect(before).toBeGreaterThan(0);
		store.ingest('pixel', [courier('Livrat')], NOW);
		expect(store.changedSince(before).map((n) => n.text)).toEqual(['Livrat']);
	});
	// The counter lived over the rows' live `changed` max before, so the sweep
	// deleting the row that held it let a later row take that number again.
	it('never gives a changed number twice, not even when the sweep takes its row away', () => {
		const store = open();
		store.ingest('pixel', [courier('Livrat', NOW - KEEP_DAYS * DAY - MIN)], NOW);
		const before = store.changeCount();
		expect(store.sweep(NOW)).toBe(1);
		expect(store.changeCount()).toBe(before);

		store.ingest('pixel', [courier('Predat')], NOW);
		const after = store.changeCount();
		expect(after).toBeGreaterThan(before);

		// A device that had fetched as far as `before` gets the new row once,
		// not a row whose number some deleted row held before: a given number
		// never comes round again.
		const coming = store.changedSince(before);
		expect(coming.map((n) => n.text)).toEqual(['Predat']);
		expect(coming.every((n) => n.id !== undefined)).toBe(true);
	});
});

describe('NotificationEvent', () => {
	it('accepts what the phone sends', () => {
		expect(v.safeParse(NotificationEvent, chat(['Ana', 'hi', NOW])).success).toBe(true);
		expect(
			v.safeParse(NotificationEvent, { type: 'removed', key: 'k', at: NOW, removal: 'dismissed' })
				.success
		).toBe(true);
	});

	it('refuses what it does not know or cannot bound', () => {
		for (const event of [
			{ ...courier('x'), type: 'deleted' },
			{ ...courier('x'), postedAt: -1 },
			{ ...courier('x'), text: 'x'.repeat(20_001) },
			{ ...chat(), messages: Array.from({ length: 201 }, () => ({ text: 'x', at: 1 })) },
			{ type: 'removed', key: 'k', at: NOW, removal: 'exploded' },
			{ type: 'removed', key: 'k' }
		])
			expect(
				v.safeParse(NotificationEvent, event).success,
				JSON.stringify(event).slice(0, 80)
			).toBe(false);
	});
});
