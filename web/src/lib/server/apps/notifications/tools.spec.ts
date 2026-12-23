import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { afterAll, describe, expect, it } from 'vitest';
import type { PhoneNotification } from '#lib/apps/notifications/types';
import { fromLocalTime } from '#lib/tasks/schedule';
import { NotificationStore } from './store';
import { formatNotifications, notificationsExtension, parseTime, TOOL } from './tools';

// 14:00 in Bucharest.
const NOW = fromLocalTime('2026-09-27T14:00')!;
const MIN = 60_000;

describe('parseTime', () => {
	it('reads times ago', () => {
		expect(parseTime('30m', NOW)).toBe(NOW - 30 * MIN);
		expect(parseTime('45 min', NOW)).toBe(NOW - 45 * MIN);
		expect(parseTime('2h', NOW)).toBe(NOW - 120 * MIN);
		expect(parseTime('3D', NOW)).toBe(NOW - 3 * 24 * 60 * MIN);
	});

	it('reads days and times in Bucharest', () => {
		expect(parseTime('today', NOW)).toBe(fromLocalTime('2026-09-27T00:00'));
		expect(parseTime('Yesterday', NOW)).toBe(fromLocalTime('2026-09-26T00:00'));
		expect(parseTime('2026-09-01', NOW)).toBe(fromLocalTime('2026-09-01T00:00'));
		expect(parseTime('2026-09-01 08:30', NOW)).toBe(fromLocalTime('2026-09-01T08:30'));
	});

	it('refuses what it cannot read', () => {
		for (const text of ['', 'soon', '-2h', '2 weeks', '2026-13-01', '1/9/2026'])
			expect(parseTime(text, NOW), text).toBeUndefined();
	});
});

const note = (fields: Partial<PhoneNotification>): PhoneNotification => ({
	id: 1,
	app: 'WhatsApp',
	package: 'com.whatsapp',
	conversation: null,
	sender: null,
	title: null,
	text: null,
	postedAt: NOW - 5 * MIN,
	removedAt: null,
	removal: null,
	...fields
});

describe('formatNotifications', () => {
	it('writes one line each, oldest first, with the date only for other days', () => {
		const text = formatNotifications(
			[
				note({ conversation: 'Ana', sender: 'Ana', text: 'dinner at 8?', postedAt: NOW - 5 * MIN }),
				note({
					app: 'FAN Courier',
					title: 'Coletul tău',
					text: 'Livrare\nazi',
					postedAt: fromLocalTime('2026-09-26T09:15')!,
					removal: 'dismissed'
				})
			],
			NOW
		);
		expect(text.split('\n')).toEqual([
			'2026-09-26 09:15 FAN Courier · Coletul tău: Livrare / azi (dismissed)',
			'13:55 WhatsApp · Ana: dinner at 8?'
		]);
	});

	it('names the sender and the group', () => {
		expect(
			formatNotifications(
				[note({ conversation: 'Familia', sender: 'Ion', title: 'Familia: Ion', text: 'hi' })],
				NOW
			)
		).toBe('13:55 WhatsApp · Ion in Familia: Familia: Ion: hi');
	});
});

describe(`the ${TOOL} tool`, () => {
	const store = new NotificationStore(
		path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-tool-')), 'n.db')
	);
	afterAll(() => store.close());
	const now = Date.now();
	store.ingest('pixel', [
		...Array.from({ length: 5 }, (_, i) => ({
			type: 'posted' as const,
			key: `k${i}`,
			package: 'com.whatsapp',
			app: 'WhatsApp',
			title: 'Ana',
			text: `message ${i}`,
			postedAt: now - (10 - i) * MIN
		})),
		{
			type: 'posted',
			key: 'r',
			package: 'com.revolut.revolut',
			app: 'Revolut',
			title: 'Plată',
			text: '12 lei',
			postedAt: now - 2 * MIN
		}
	]);

	type Tool = {
		execute: (
			id: string,
			params: Record<string, unknown>
		) => Promise<{ content: { text: string }[] }>;
	};
	let tool: Tool | undefined;
	notificationsExtension(() => store)({
		registerTool: (t: Tool) => (tool = t)
	} as unknown as ExtensionAPI);
	const run = async (params: Record<string, unknown>) =>
		(await tool!.execute('call', params)).content[0].text;

	it('lists notifications, oldest first', async () => {
		const text = await run({ app: 'whatsapp' });
		expect(text).toMatch(/^5 notifications, oldest first, times in Europe\/Bucharest:\n/);
		expect(
			text
				.split('\n')
				.slice(1)
				.map((l) => l.replace(/^(?:\d{4}-\d\d-\d\d )?\d\d:\d\d /, ''))
		).toEqual([
			'WhatsApp · Ana: message 0',
			'WhatsApp · Ana: message 1',
			'WhatsApp · Ana: message 2',
			'WhatsApp · Ana: message 3',
			'WhatsApp · Ana: message 4'
		]);
	});

	it('keeps the newest when there are more than asked for, and says so', async () => {
		const text = await run({ app: 'WhatsApp', limit: 2 });
		expect(text).toContain('more match');
		expect(text).toContain('message 4');
		expect(text).toContain('message 3');
		expect(text).not.toContain('message 2');
	});

	it('filters by time, sender and words', async () => {
		expect(await run({ since: '3m' })).toContain('Revolut · Plată: 12 lei');
		expect(await run({ since: '3m' })).not.toContain('WhatsApp');
		expect(await run({ from: 'ana', text: 'message 3' })).toMatch(/^1 notifications/);
	});

	it('says when nothing matches', async () => {
		expect(await run({ app: 'Signal' })).toBe('No notifications match.');
	});

	it('explains a time it cannot read', async () => {
		await expect(run({ since: 'last week' })).rejects.toThrow(
			`Can't read the time "last week" (since).`
		);
	});
});
