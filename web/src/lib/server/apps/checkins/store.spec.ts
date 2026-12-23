import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKIN_SETTINGS } from '#lib/apps/checkins/types';
import { at } from './plan';
import { CheckinStore, KEEP_DAYS } from './store';

const DAY = '2026-09-28';
const MIN = 60_000;

let stores: CheckinStore[] = [];
afterEach(() => {
	for (const store of stores) store.close();
	stores = [];
});

function open(file = ':memory:') {
	const store = new CheckinStore(file);
	stores.push(store);
	return store;
}

const entry = (slot = '13:00', kind: 'time' | 'evening' | 'manual' = 'time') => ({
	day: DAY,
	slot,
	kind,
	plannedAt: at(DAY, slot),
	coversFrom: at(DAY, '08:00')
});

describe('the settings', () => {
	it('start as the defaults, off', () => {
		expect(open().settings()).toEqual(DEFAULT_CHECKIN_SETTINGS);
		expect(DEFAULT_CHECKIN_SETTINGS.enabled).toBe(false);
	});

	it('change as patched, with the times sorted and without repeats, and stay', () => {
		const file = path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-checkins-')), 'c.db');
		const store = open(file);
		const saved = store.updateSettings({ enabled: true, times: ['18:00', '09:30', '18:00'] });
		expect(saved).toMatchObject({ enabled: true, times: ['09:30', '18:00'], window: 45 });
		store.close();
		stores = [];
		expect(open(file).settings()).toEqual(saved);
	});

	it('refuse what is not a setting', () => {
		const store = open();
		expect(() => store.updateSettings({ times: ['25:00'] })).toThrow();
		expect(() => store.updateSettings({ window: 500 })).toThrow();
		expect(() => store.updateSettings({ language: 'fr' as never })).toThrow();
		expect(() => store.updateSettings({ times: Array(9).fill('10:00') })).toThrow();
		expect(store.settings()).toEqual(DEFAULT_CHECKIN_SETTINGS);
	});

	it('fill in fields saved settings do not have yet', () => {
		const store = open();
		store.db
			.prepare('INSERT INTO settings (id, value) VALUES (1, ?)')
			.run(JSON.stringify({ enabled: true, times: ['10:00'] }));
		expect(store.settings()).toEqual({
			...DEFAULT_CHECKIN_SETTINGS,
			enabled: true,
			times: ['10:00']
		});
	});
});

describe('check-ins', () => {
	it('are claimed once a day for each slot', () => {
		const store = open();
		const first = store.claim(entry(), 'phone', at(DAY, '12:40'));
		expect(first).toMatchObject({ status: 'sending', reason: 'phone', sentAt: at(DAY, '12:40') });
		expect(store.claim(entry(), 'window', at(DAY, '13:45'))).toBeUndefined();
		// The evening at the same time is another.
		expect(store.claim(entry('13:00', 'evening'), 'window', at(DAY, '13:45'))).toBeDefined();
		store.skip(entry(), 'busy');
		expect(store.day(DAY).filter((c) => c.slot === '13:00' && c.kind === 'time')).toHaveLength(1);
	});

	it('go from sent to answered to finished with the chat', () => {
		const store = open();
		const { id } = store.claim(entry(), 'window', at(DAY, '13:00'))!;
		store.sent(id, 'chat-1');
		expect(store.bySession('chat-1')).toMatchObject({ id, status: 'pending' });
		expect(store.message('other-chat', at(DAY, '13:05'))).toBeUndefined();

		store.message('chat-1', at(DAY, '13:10'));
		store.message('chat-1', at(DAY, '13:20'));
		expect(store.get(id)).toMatchObject({
			status: 'answered',
			answeredAt: at(DAY, '13:10'),
			lastMessageAt: at(DAY, '13:20')
		});
		store.finish(id, at(DAY, '13:25'));
		store.message('chat-1', at(DAY, '13:30'));
		expect(store.get(id)).toMatchObject({ status: 'finished', finishedAt: at(DAY, '13:25') });
	});

	it('are let go when stale, and answered all the same if the user comes back', () => {
		const store = open();
		const a = store.claim(entry('10:00'), 'window', at(DAY, '10:00'))!;
		const b = store.claim(entry('13:00'), 'window', at(DAY, '13:00'))!;
		store.sent(a.id, 'a');
		store.sent(b.id, 'b');
		store.ignoreStale(at(DAY, '13:00'), b.id);
		expect(store.get(a.id)!.status).toBe('ignored');
		expect(store.get(b.id)!.status).toBe('pending');

		store.message('a', at(DAY, '14:00'));
		expect(store.get(a.id)!.status).toBe('answered');
	});

	it('do not finish when they never went out', () => {
		const store = open();
		const { id } = store.claim(entry(), 'window', at(DAY, '13:00'))!;
		store.failed(id, 'no model');
		store.finish(id, at(DAY, '13:05'));
		expect(store.get(id)).toMatchObject({ status: 'failed', error: 'no model', finishedAt: null });
	});

	it('keep the notes their chat wrote, once each, in order', () => {
		const store = open();
		const { id } = store.claim(entry(), 'window', at(DAY, '13:00'))!;
		store.wrote(id, 'Journal/2026-09-28.md', at(DAY, '13:10'));
		store.wrote(id, 'Facts/Car.md', at(DAY, '13:11'));
		store.wrote(id, 'Journal/2026-09-28.md', at(DAY, '13:12'));
		expect(store.get(id)!.writes).toEqual(['Journal/2026-09-28.md', 'Facts/Car.md']);
		expect(store.day(DAY)[0].writes).toEqual(['Journal/2026-09-28.md', 'Facts/Car.md']);
	});

	it('are read back by day, by slot history and the last sent', () => {
		const store = open();
		store.claim(entry('18:00'), 'window', at(DAY, '18:00'));
		store.claim(entry('13:00'), 'window', at(DAY, '13:00'));
		store.skip(entry('10:00'), 'missed');
		expect(store.day(DAY).map((c) => c.slot)).toEqual(['10:00', '13:00', '18:00']);
		expect(store.lastSent()!.slot).toBe('18:00');
		expect(
			store.history('time', '13:00', at(DAY, '00:00'), at(DAY, '23:59')).map((c) => c.slot)
		).toEqual(['13:00']);
		expect(store.history('time', '13:00', at(DAY, '14:00'), at(DAY, '23:59'))).toEqual([]);
	});

	it(`are deleted after ${KEEP_DAYS} days, with their notes`, () => {
		const store = open();
		const { id } = store.claim(entry(), 'window', at(DAY, '13:00'))!;
		store.wrote(id, 'Journal/x.md', at(DAY, '13:00'));
		store.sweep(at(DAY, '13:00') + KEEP_DAYS * 24 * 60 * MIN - MIN);
		expect(store.get(id)).toBeDefined();
		store.sweep(at(DAY, '13:00') + KEEP_DAYS * 24 * 60 * MIN + MIN);
		expect(store.get(id)).toBeUndefined();
		expect(store.db.prepare('SELECT count(*) AS n FROM checkin_write').get()).toEqual({ n: 0 });
	});
});
