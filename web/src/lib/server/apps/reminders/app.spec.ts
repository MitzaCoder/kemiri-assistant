import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '#lib/notifications';
import type { RemindersData } from '#lib/sync/types';
import { remindersApp, type RemindersDeps } from '.';
import { MAX_HISTORY, type NewSource } from './store';

const MIN = 60_000;
const HOUR = 60 * MIN;

let cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups) cleanup();
	cleanups = [];
	vi.useRealTimers();
});

/** The reminders app in a scratch dir, with pushes recorded (in English). */
function app(deps: RemindersDeps = {}) {
	const pushes: PushMessage[] = [];
	const reminders = remindersApp(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-apps-')), {
		push: async (message) => void pushes.push(message('en')),
		...deps
	});
	cleanups.push(() => reminders.store().close());
	return { reminders, pushes, store: reminders.store() };
}

const mama = (): NewSource => ({
	id: 1,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: 'Mama',
	sender: 'Mama',
	title: 'Mama',
	text: 'Nu uita laptele',
	postedAt: Date.now() - MIN
});

describe('reminders going off', () => {
	it('push once, when their time comes, saying where they came from, to snooze or mark done', async () => {
		vi.useFakeTimers();
		const { reminders, pushes, store } = app();
		const r = store.create({
			text: 'Cumpără lapte',
			at: Date.now() + HOUR,
			by: 'user',
			notifications: [mama()]
		});
		cleanups.push(reminders.start!());

		await vi.advanceTimersByTimeAsync(HOUR - MIN);
		expect(pushes).toEqual([]);
		await vi.advanceTimersByTimeAsync(2 * MIN);
		expect(pushes).toEqual([
			{
				title: 'Cumpără lapte',
				body: 'Reminder, from WhatsApp · Mama',
				url: `reminders?id=${r.id}`,
				tag: `reminder:${r.id}`,
				reminder: String(r.id),
				// The time it was for: the phone, which rings it too, shows it once.
				at: String(r.at),
				actions: [
					{ action: 'snooze', title: 'Snooze 1 h' },
					{ action: 'done', title: 'Done' }
				]
			}
		]);
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(pushes).toHaveLength(1);
		expect(store.get(r.id)!.status).toBe('fired');
	});

	it('name the chat one was set in, or nothing for one of the user’s own', async () => {
		vi.useFakeTimers();
		const { reminders, pushes, store } = app();
		store.create({
			text: 'Ia pastilele',
			at: Date.now() + MIN,
			by: 'chat',
			chat: { id: 'c1', title: 'Sănătate' }
		});
		store.create({ text: 'Sună-o pe Ana', at: Date.now() + MIN, by: 'user' });
		cleanups.push(reminders.start!());
		await vi.advanceTimersByTimeAsync(2 * MIN);
		expect(pushes.map((p) => [p.title, p.body])).toEqual([
			['Ia pastilele', 'Reminder, from Sănătate'],
			['Sună-o pe Ana', 'Reminder']
		]);
	});

	it('do not go off while only suggested', async () => {
		vi.useFakeTimers();
		const { reminders, pushes, store } = app();
		store.suggest({ text: 'Cumpără lapte', at: Date.now() + MIN, notifications: [mama()] });
		cleanups.push(reminders.start!());
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(pushes).toEqual([]);
	});
});

describe('what devices keep', () => {
	it('is the newest history only, so the dataset does not grow without bound', async () => {
		const { reminders, store } = app();
		const now = Date.now();
		const insert = store.db.prepare(
			`INSERT INTO reminder (text, at, status, by, created_at, updated_at, closed_at)
			VALUES (?, ?, 'fired', 'user', ?, ?, ?)`
		);
		store.db.transaction(() => {
			for (let i = 0; i <= MAX_HISTORY; i++) insert.run(`Istoric ${i}`, now, now, now, now + i);
		})();
		const data = (await reminders.offline!.read()) as RemindersData;
		expect(data.reminders).toHaveLength(MAX_HISTORY);
		expect(data.reminders[0].text).toBe(`Istoric ${MAX_HISTORY}`);
	});

	it('sends a whole snapshot when the device has none or an unknown version', async () => {
		const { reminders, store } = app();
		store.create({ text: 'Lapte', at: Date.now() + HOUR, by: 'user' });
		const full = (await reminders.offline!.read()) as RemindersData;
		expect(full).toMatchObject({ full: true, deleted: [] });
		expect(full.reminders.map((r) => r.text)).toEqual(['Lapte']);
		const unknown = (await reminders.offline!.read(
			String(store.changeCount() + 1)
		)) as RemindersData;
		expect(unknown.full).toBe(true);
		expect(unknown.reminders.map((r) => r.text)).toEqual(['Lapte']);
	});

	it('sends the capped whole of it when the device is far behind', async () => {
		const { reminders, store } = app();
		store.create({ text: 'Lapte', at: Date.now() + HOUR, by: 'user' });
		// One change: near enough for only that row.
		const near = (await reminders.offline!.read('0')) as RemindersData;
		expect(near.full).toBe(false);
		// As if more than the history a device keeps had changed since its version.
		store.db.prepare('UPDATE change_counter SET value = ? WHERE one = 1').run(MAX_HISTORY + 1);
		const far = (await reminders.offline!.read('0')) as RemindersData;
		expect(far.full).toBe(true);
		expect(far.reminders.map((r) => r.text)).toEqual(['Lapte']);
	});

	it('sends only what changed and what was deleted since the device’s version', async () => {
		const { reminders, store } = app();
		const first = store.create({ text: 'Lapte', at: Date.now() + HOUR, by: 'user' });
		const version = await reminders.offline!.version();
		store.create({ text: 'Pâine', at: Date.now() + HOUR, by: 'user' });
		const change = (await reminders.offline!.read(version)) as RemindersData;
		expect(change.full).toBe(false);
		expect(change.reminders.map((r) => r.text)).toEqual(['Pâine']);
		expect(change.deleted).toEqual([]);

		// A deletion since goes as an id, and the row itself is not among the changed.
		store.done(first.id, Date.now());
		store.remove(first.id);
		const afterDelete = (await reminders.offline!.read(version)) as RemindersData;
		expect(afterDelete.reminders.map((r) => r.id)).not.toContain(first.id);
		expect(afterDelete.deleted).toEqual([first.id]);

		// The version the device now has gives nothing new.
		const upTo = await reminders.offline!.version();
		expect(await reminders.offline!.read(upTo)).toEqual({
			full: false,
			reminders: [],
			deleted: []
		});
	});
});

describe('starting', () => {
	it('brings over what notifications.db kept, once', () => {
		const legacy = vi.fn(() => [
			{
				text: 'Lapte',
				at: Date.now() + HOUR,
				status: 'accepted' as const,
				createdAt: Date.now() - HOUR,
				decidedAt: Date.now() - HOUR,
				firedAt: null,
				run: null,
				sources: [mama()]
			}
		]);
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { reminders, store } = app({ legacy });
		cleanups.push(reminders.start!());
		cleanups.push(reminders.start!());
		expect(legacy).toHaveBeenCalledTimes(1);
		expect(store.list().upcoming.map((r) => r.text)).toEqual(['Lapte']);
	});
});
