import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as v from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifications, reminders } from '#lib/server/apps';
import {
	ingestNotifications,
	listNotifications,
	NotificationBatch,
	queryOf,
	setTriageEnabled,
	triageState
} from './notifications';

// The apps in a scratch dir, never the box's own data.
vi.mock('#lib/server/apps', async () => {
	const { notificationsApp } = await import('#lib/server/apps/notifications');
	const { remindersApp } = await import('#lib/server/apps/reminders');
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-api-'));
	const reminders = remindersApp(dir);
	const app = notificationsApp(dir, { suggestions: () => reminders.store() });
	return { notifications: { ...app, kickTriage: vi.fn() }, reminders, apps: [reminders, app] };
});

describe('queryOf', () => {
	it('reads a list query from search params', () => {
		expect(
			queryOf(new URLSearchParams('app=WhatsApp&from=Ana&text=cina&since=10&before=20&limit=100'))
		).toEqual({
			app: 'WhatsApp',
			from: 'Ana',
			text: 'cina',
			since: 10,
			before: 20,
			limit: 100
		});
	});

	it('leaves out what is missing or empty', () => {
		expect(queryOf(new URLSearchParams('since=&limit='))).toEqual({});
	});

	it('refuses what is not a query', () => {
		for (const search of [
			'limit=0',
			'limit=501',
			'limit=2.5',
			'since=-1',
			'before=soon',
			`app=${'x'.repeat(201)}`
		])
			expect(() => queryOf(new URLSearchParams(search)), search).toThrow(v.ValiError);
	});
});

describe('NotificationBatch', () => {
	const event = { type: 'removed', key: 'k', at: 1, removal: 'opened' };

	it('takes a device and its events', () => {
		expect(v.safeParse(NotificationBatch, { device: 'pixel-1', events: [event] }).success).toBe(
			true
		);
		expect(v.safeParse(NotificationBatch, { device: 'pixel-1', events: [] }).success).toBe(true);
	});

	it('takes how the listener is, which older phones leave out', () => {
		for (const listener of ['connected', 'disconnected', 'no-access', 'off'])
			expect(
				v.safeParse(NotificationBatch, { device: 'p', events: [], listener }).success,
				listener
			).toBe(true);
		expect(
			v.safeParse(NotificationBatch, { device: 'p', events: [], listener: 'asleep' }).success
		).toBe(false);
	});

	it('needs a device, and at most 500 events', () => {
		expect(v.safeParse(NotificationBatch, { device: '', events: [event] }).success).toBe(false);
		expect(v.safeParse(NotificationBatch, { events: [event] }).success).toBe(false);
		expect(
			v.safeParse(NotificationBatch, {
				device: 'p',
				events: Array.from({ length: 501 }, () => event)
			}).success
		).toBe(false);
	});
});

describe('notifications through the API', () => {
	const store = () => notifications.store();

	beforeEach(() => {
		store().db.exec('DELETE FROM notification; DELETE FROM setting;');
		reminders.store().db.exec('DELETE FROM reminder;');
		vi.mocked(notifications.kickTriage).mockClear();
	});

	const posted = (text: string, key = 'wa') => ({
		type: 'posted' as const,
		key,
		package: 'com.whatsapp',
		app: 'WhatsApp',
		title: 'Mama',
		text,
		postedAt: Date.now() - 60_000
	});

	it('lists them with the suggestions and reminders set about them', () => {
		store().ingest('pixel', [posted('Nu uita laptele'), posted('Ai ajuns?', 'wa2')]);
		const [asked, milk] = store().search();
		const sources = store().triage.sources([milk.id]);
		const at = Date.now() + 60 * 60_000;
		const suggested = reminders.store().suggest({ text: 'Lapte', at, notifications: sources });
		const set = reminders
			.store()
			.create({ text: 'Pâine', at: at + 1, by: 'user', notifications: sources });
		const list = listNotifications();
		expect(list.notifications.map((n) => n.id)).toEqual([asked.id, milk.id]);
		expect(list.reminders.map((r) => r.id)).toEqual([suggested.reminder.id, set.id]);
		expect(listNotifications({ app: 'Gmail' }).reminders).toEqual([]);
	});

	it('turns triage off and on, going through what came when turned on', () => {
		expect(triageState()).toEqual({ enabled: true, lastRunAt: null, lastError: null });
		expect(setTriageEnabled(false).enabled).toBe(false);
		expect(triageState().enabled).toBe(false);
		expect(notifications.kickTriage).not.toHaveBeenCalled();
		expect(setTriageEnabled(true).enabled).toBe(true);
		expect(notifications.kickTriage).toHaveBeenCalledTimes(1);
	});

	it('starts triage when a phone sends new notifications, not when it only checks in', () => {
		const event = { ...posted('Nu uita laptele'), postedAt: Date.now() };
		ingestNotifications({ device: 'pixel', events: [], listener: 'connected' });
		expect(notifications.kickTriage).not.toHaveBeenCalled();
		ingestNotifications({ device: 'pixel', events: [event] });
		expect(notifications.kickTriage).toHaveBeenCalledTimes(1);
		// Sent again, it is nothing new.
		ingestNotifications({ device: 'pixel', events: [event] });
		expect(notifications.kickTriage).toHaveBeenCalledTimes(1);
	});
});
