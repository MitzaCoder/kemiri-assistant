import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import * as v from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifications, reminders } from '#lib/server/apps';
import {
	actOnReminder,
	createReminder,
	deleteReminder,
	DraftRequest,
	draftReminder,
	listReminders,
	NewReminder,
	queryOf,
	ReminderAction,
	ReminderId,
	reminderSummary
} from './reminders';

// The apps in a scratch dir, never the box's own data.
vi.mock('#lib/server/apps', async () => {
	const { notificationsApp } = await import('#lib/server/apps/notifications');
	const { remindersApp } = await import('#lib/server/apps/reminders');
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-api-'));
	const reminders = remindersApp(dir);
	const app = notificationsApp(dir, { suggestions: () => reminders.store() });
	return { notifications: { ...app, kickTriage: vi.fn() }, reminders, apps: [reminders, app] };
});

// Changes sent again, remembered in memory rather than the box's sync.db.
vi.mock('#lib/server/sync/changes', async () => {
	const { SyncStore } = await import('#lib/server/sync/store');
	const store = new SyncStore(':memory:');
	return {
		syncStore: () => store,
		async once(id: string | undefined, kind: string, run: () => Promise<string> | string) {
			if (!id) return run();
			const done = store.applied(id, kind);
			if (done !== undefined) return done;
			const result = await run();
			store.record(id, kind, result);
			return result;
		}
	};
});

// The chats a reminder can be set in: one that still exists, by its name now.
vi.mock('#lib/server/pi/sessions', () => ({
	listSessions: async () => [{ id: 'kept', title: 'Sănătate' }]
}));

const HOUR = 60 * 60_000;

/** The HTTP status a call fails with. */
async function status(fn: () => unknown) {
	try {
		await fn();
	} catch (err) {
		if (isHttpError(err)) return err.status;
		throw err;
	}
	return 200;
}

describe('reminders through the API', () => {
	const store = () => reminders.store();

	beforeEach(() => {
		store().db.exec('DELETE FROM reminder;');
		notifications.store().db.exec('DELETE FROM notification;');
	});

	/** A notification from Mama; returns its id. */
	function notification() {
		notifications.store().ingest('pixel', [
			{
				type: 'posted',
				key: 'wa',
				package: 'com.whatsapp',
				app: 'WhatsApp',
				title: 'Mama',
				text: 'Nu uita laptele',
				postedAt: Date.now() - 60_000
			}
		]);
		return notifications.store().search()[0].id;
	}

	it('sets one the user writes, about a notification or not, which triage then skips', async () => {
		const id = notification();
		const at = Date.now() + HOUR;
		const made = await createReminder({ text: 'Lapte', at, notifications: [id] });
		expect(made).toMatchObject({ status: 'set', by: 'user', text: 'Lapte', at });
		expect(made.notifications).toEqual([expect.objectContaining({ id, kept: true })]);
		expect(notifications.store().triage.untriaged()).toEqual([]);
		expect(await createReminder({ text: 'Sună-o pe Ana', at })).toMatchObject({
			notifications: [],
			chat: null
		});
		expect(await status(() => createReminder({ text: 'x', at: Date.now() - 1 }))).toBe(400);
		expect(await status(() => createReminder({ text: 'x', at, notifications: [999_999] }))).toBe(
			400
		);
	});

	it('lists them, saying which notifications are gone and which chats are kept', async () => {
		const id = notification();
		const at = Date.now() + HOUR;
		store().create({
			text: 'Lapte',
			at,
			by: 'user',
			notifications: notifications.store().triage.sources([id])
		});
		store().create({ text: 'Pastile', at, by: 'chat', chat: { id: 'kept', title: 'Chat nou' } });
		store().create({ text: 'Vechi', at, by: 'chat', chat: { id: 'gone', title: 'Șters' } });
		notifications.store().db.exec('DELETE FROM notification;');

		const { upcoming } = await listReminders();
		expect(upcoming.map((r) => [r.text, r.notifications[0]?.kept, r.chat])).toEqual([
			['Lapte', false, null],
			['Pastile', undefined, { id: 'kept', title: 'Sănătate', kept: true }],
			['Vechi', undefined, { id: 'gone', title: 'Șters', kept: false }]
		]);
	});

	it('accepts, snoozes, marks done, cancels, sets again and clears', async () => {
		const { reminder } = store().suggest({
			text: 'Lapte',
			at: Date.now() + HOUR,
			notifications: [
				{
					id: 1,
					app: 'WhatsApp',
					package: 'w',
					conversation: null,
					sender: null,
					title: 'Mama',
					text: 'x',
					postedAt: 1
				}
			]
		});
		expect(reminderSummary()).toEqual({ suggested: 1 });
		expect((await actOnReminder(reminder.id, { action: 'set' })).status).toBe('set');
		expect(reminderSummary()).toEqual({ suggested: 0 });

		const snoozed = await actOnReminder(reminder.id, { action: 'snooze', minutes: 30 });
		expect(snoozed.at).toBeGreaterThan(Date.now() + 29 * 60_000);
		expect(snoozed.at).toBeLessThanOrEqual(Date.now() + 35 * 60_000);
		expect(snoozed.at % (5 * 60_000)).toBe(0);

		expect((await actOnReminder(reminder.id, { action: 'done' })).status).toBe('done');
		const later = Date.now() + 2 * HOUR;
		expect(await actOnReminder(reminder.id, { action: 'set', at: later })).toMatchObject({
			status: 'set',
			at: later
		});
		expect((await actOnReminder(reminder.id, { action: 'cancel' })).status).toBe('cancelled');
		expect((await listReminders()).history.map((r) => r.id)).toEqual([reminder.id]);
		deleteReminder(reminder.id);
		expect((await listReminders()).historyCount).toBe(0);
	});

	it('sets one made offline once, however often it is sent', async () => {
		const at = Date.now() + HOUR;
		const first = await createReminder({ text: 'Pâine', at, clientId: 'phone-change-1' });
		const again = await createReminder({ text: 'Pâine', at, clientId: 'phone-change-1' });
		expect(again.id).toBe(first.id);
		expect(store().all()).toHaveLength(1);
	});

	it('judges a time made offline as of when the user made it, and rings it at once if past', async () => {
		const madeAt = Date.now() - 2 * HOUR;
		const at = Date.now() - HOUR;
		expect(await status(() => createReminder({ text: 'Tren', at }))).toBe(400);
		const made = await createReminder({ text: 'Tren', at, madeAt, clientId: 'phone-change-2' });
		expect(made).toMatchObject({ status: 'set', at, createdAt: madeAt });
		expect(
			store()
				.due()
				.map((r) => r.id)
		).toEqual([made.id]);
		// A snooze made offline an hour ago, for an hour after then.
		const snoozed = await actOnReminder(made.id, {
			action: 'snooze',
			minutes: 60,
			madeAt: Date.now() - HOUR,
			base: made.editedAt
		});
		expect(snoozed.at).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
	});

	it('asks about a change made offline when the reminder was changed elsewhere since', async () => {
		const made = await createReminder({ text: 'Lapte', at: Date.now() + HOUR });
		const base = made.editedAt;
		// Elsewhere, meanwhile: moved to tomorrow.
		await new Promise((r) => setTimeout(r, 2));
		await actOnReminder(made.id, { action: 'set', at: Date.now() + 24 * HOUR });
		await expect(actOnReminder(made.id, { action: 'done', base })).rejects.toMatchObject({
			message: 'The reminder was changed elsewhere.',
			current: expect.objectContaining({ id: made.id, status: 'set' })
		});
		// The same change made on both sides is no conflict.
		const now = store().get(made.id)!;
		expect(await actOnReminder(made.id, { action: 'set', at: now.at, base })).toMatchObject({
			status: 'set',
			at: now.at
		});
	});

	it('does not count going off as a change: done offline on one that went off meanwhile', async () => {
		const made = await createReminder({ text: 'Gunoiul', at: Date.now() + HOUR });
		store().fired(made.id, Date.now() + HOUR);
		expect(store().get(made.id)!.editedAt).toBe(made.editedAt);
		expect((await actOnReminder(made.id, { action: 'done', base: made.editedAt })).status).toBe(
			'done'
		);
		// Sent again: already so, nothing to do.
		expect((await actOnReminder(made.id, { action: 'done', base: made.editedAt })).status).toBe(
			'done'
		);
	});

	it('answers 404 for no such reminder, and 400 with the reason for what it cannot do', async () => {
		const r = store().create({ text: 'Lapte', at: Date.now() + HOUR, by: 'user' });
		expect(await status(() => actOnReminder(r.id + 1, { action: 'done' }))).toBe(404);
		expect(await status(() => deleteReminder(r.id + 1))).toBe(404);
		expect(await status(() => deleteReminder(r.id))).toBe(400);
		expect(await status(() => actOnReminder(r.id, { action: 'set', at: 1 }))).toBe(400);
		expect(await status(() => actOnReminder(r.id, { action: 'set', text: ' ' }))).toBe(400);
		await actOnReminder(r.id, { action: 'cancel' });
		expect(await status(() => actOnReminder(r.id, { action: 'done' }))).toBe(400);
	});

	it('searches, and pages through the history', async () => {
		for (const text of ['Lapte', 'Pâine', 'Ouă']) {
			const r = store().create({ text, at: Date.now() + HOUR, by: 'user' });
			store().cancel(r.id);
		}
		expect((await listReminders({ text: 'paine' })).history.map((r) => r.text)).toEqual(['Pâine']);
		expect(await listReminders({ history: 2 })).toMatchObject({ historyCount: 3 });
		expect((await listReminders({ history: 2 })).history).toHaveLength(2);
	});

	it('drafts one, from a notification or from the user’s words, and 400 for one gone', async () => {
		const id = notification();
		expect(await draftReminder({ notifications: [id] })).toMatchObject({
			text: 'Mama: Nu uita laptele',
			drafted: false
		});
		expect(await draftReminder({ notifications: [], instruction: 'Sună-o pe Ana' })).toMatchObject({
			text: 'Sună-o pe Ana',
			drafted: false
		});
		await expect(draftReminder({ notifications: [999_999] })).rejects.toMatchObject({
			status: 400
		});
		await expect(draftReminder({ notifications: [] })).rejects.toMatchObject({ status: 400 });
	});
});

describe('the API’s shapes', () => {
	it('take ids from a route', () => {
		expect(v.parse(ReminderId, '42')).toBe(42);
		for (const id of ['', 'x', '-1', '1.5', '1'.repeat(16)])
			expect(v.safeParse(ReminderId, id).success, id).toBe(false);
	});

	it('take what the user does', () => {
		for (const action of [
			{ action: 'set' },
			{ action: 'set', at: 5, text: 'Lapte' },
			{ action: 'snooze' },
			{ action: 'snooze', minutes: 60 },
			{ action: 'done' },
			{ action: 'cancel' }
		])
			expect(v.safeParse(ReminderAction, action).success, JSON.stringify(action)).toBe(true);
		for (const action of [
			{ action: 'send' },
			{ action: 'set', at: -1 },
			{ action: 'snooze', minutes: 1 },
			{ action: 'snooze', minutes: 2000 },
			{}
		])
			expect(v.safeParse(ReminderAction, action).success, JSON.stringify(action)).toBe(false);
	});

	it('take a reminder the user writes, about notifications or not', () => {
		for (const reminder of [
			{ text: 'x', at: 5 },
			{ text: 'x', at: 5, notifications: [] },
			{ text: 'x', at: 5, notifications: [1] }
		])
			expect(v.safeParse(NewReminder, reminder).success).toBe(true);
		for (const reminder of [
			{ text: 'x', at: 5, notifications: [0] },
			{ text: 'x', at: 5, notifications: Array.from({ length: 21 }, (_, i) => i + 1) },
			{ text: 'x'.repeat(1001), at: 5 },
			{ text: 'x' }
		])
			expect(v.safeParse(NewReminder, reminder).success).toBe(false);
	});

	it('take what to draft from, the reminder so far and what the user asks', () => {
		for (const request of [
			{ notifications: [1] },
			{ notifications: [], instruction: 'mâine la 8' },
			{ notifications: [1, 2], current: { text: 'x', at: 5 }, instruction: 'mâine la 8' }
		])
			expect(v.safeParse(DraftRequest, request).success).toBe(true);
		for (const request of [
			{ notifications: [1], instruction: 'x'.repeat(501) },
			{ notifications: [1], current: { text: 'x' } }
		])
			expect(v.safeParse(DraftRequest, request).success).toBe(false);
	});

	it('read a list query from search params', () => {
		expect(queryOf(new URLSearchParams('text=lapte&history=100'))).toEqual({
			text: 'lapte',
			history: 100
		});
		expect(queryOf(new URLSearchParams('history='))).toEqual({});
	});
});
