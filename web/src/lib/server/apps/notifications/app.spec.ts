import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '#lib/notifications';
import { recordOwnPush } from '#lib/server/own-pushes';
import { ReminderStore } from '../reminders/store';
import { notificationsApp, SETTLE_MS, sweepSessions, type NotificationsDeps } from '.';
import { KEEP_DAYS, type Posted } from './store';
import type { TriageAgentInput } from './triage';

const MIN = 60_000;
const HOUR = 60 * MIN;

let cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups) cleanup();
	cleanups = [];
	vi.useRealTimers();
});

const message = (text: string, at: number): Posted => ({
	type: 'posted',
	key: 'wa|mama',
	package: 'com.whatsapp',
	app: 'WhatsApp',
	title: 'Mama',
	postedAt: at,
	messages: [{ sender: 'Mama', text, at }]
});

/** A model that proposes a reminder in an hour for every new notification it is shown. */
function proposingAgent(textFor = (text: string) => `Reminder: ${text}`) {
	return vi.fn(async ({ prompt, extension }: TriageAgentInput) => {
		let tool: ToolDefinition | undefined;
		extension({
			registerTool: (t: ToolDefinition) => (tool = t),
			on: () => () => {}
		} as unknown as ExtensionAPI);
		for (const [, id, text] of prompt.matchAll(/^\[(\d+)\] \d\d:\d\d Mama: (.*)$/gm))
			await tool!.execute(
				'call',
				{ text: textFor(text), at: '+60m', notifications: [Number(id)] } as never,
				undefined,
				undefined,
				{} as never
			);
		return {};
	});
}

/**
 * The notifications app in a scratch dir, with a scripted model, a
 * reminders store for its suggestions and pushes recorded (in English).
 */
function app(deps: NotificationsDeps = {}, agent = proposingAgent()) {
	const pushes: PushMessage[] = [];
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-apps-'));
	const reminders = new ReminderStore(path.join(dir, 'reminders.db'));
	const notifications = notificationsApp(dir, {
		triageAgent: agent,
		suggestions: () => reminders,
		push: async (message) => void pushes.push(message('en')),
		...deps
	});
	cleanups.push(() => {
		notifications.store().close();
		reminders.close();
	});
	return { notifications, pushes, agent, store: notifications.store(), reminders };
}

describe('the triage run of the app', () => {
	it('tells the user about new suggestions, and only then', async () => {
		const { notifications, pushes, agent, store, reminders } = app(
			{ name: () => 'Ada' },
			proposingAgent(() => 'Cumpără lapte')
		);
		store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		await notifications.triageNow();
		expect(pushes).toEqual([
			{
				title: 'Ada suggests reminders',
				body: 'Cumpără lapte',
				url: 'reminders',
				tag: 'reminders:suggested'
			}
		]);
		expect(reminders.list().suggested.map((r) => r.text)).toEqual(['Cumpără lapte']);

		store.ingest('pixel', [message('Laptele, te rog!', Date.now())]);
		await notifications.triageNow();
		expect(agent).toHaveBeenCalledTimes(2);
		expect((agent.mock.calls as unknown[][]).map((call) => call[2])).toEqual(['triage', 'triage']);
		// The same proposal again: nothing new to tell.
		expect(pushes).toHaveLength(1);
	});

	it('does not run when turned off, or without a model', async () => {
		const off = app();
		off.store.triage.setEnabled(false);
		off.store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		await off.notifications.triageNow();
		expect(off.agent).not.toHaveBeenCalled();
		expect(off.store.triage.untriaged()).toHaveLength(1);

		const none = app({ triageAgent: undefined });
		none.store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		await none.notifications.triageNow();
		expect(none.store.triage.untriaged()).toHaveLength(1);

		const nowhere = app({ suggestions: undefined });
		nowhere.store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		await nowhere.notifications.triageNow();
		expect(nowhere.agent).not.toHaveBeenCalled();
	});

	it('runs once at a time', async () => {
		const { notifications, agent, store } = app();
		store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		const [a, b] = [notifications.triageNow(), notifications.triageNow()];
		expect(a).toBe(b);
		await a;
		expect(agent).toHaveBeenCalledTimes(1);
	});

	it('does not latch on a model that never answers, so the next run is made', async () => {
		const hangs = vi.fn(() => new Promise<{ session?: string; error?: string }>(() => {}));
		const { notifications, store } = app({ triageAgent: hangs, timeoutMs: 20 });
		store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		await notifications.triageNow();
		expect(hangs).toHaveBeenCalledTimes(1);
		// `running` cleared, so a second call reaches the model instead of the dead one.
		await notifications.triageNow();
		expect(hangs).toHaveBeenCalledTimes(2);
		expect(store.triage.untriaged()).toHaveLength(1);
	});

	it('starts once new notifications settle, however many come', async () => {
		vi.useFakeTimers();
		const { notifications, agent, store } = app();
		for (const text of ['Nu uita', 'laptele', 'de la Lidl']) {
			store.ingest('pixel', [message(text, Date.now())]);
			notifications.kickTriage();
			await vi.advanceTimersByTimeAsync(20_000);
		}
		expect(agent).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(agent).toHaveBeenCalledTimes(1);
		expect(store.triage.untriaged()).toEqual([]);
	});

	it('tries again later after a failed run, waiting longer each time', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const agent = vi.fn(async () => ({ error: 'llama-swap is down' }));
		const { notifications, store } = app({ triageAgent: agent });
		store.ingest('pixel', [message('Nu uita laptele', Date.now())]);
		await notifications.triageNow();
		expect(agent).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(agent).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(9 * MIN);
		expect(agent).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1 * MIN);
		expect(agent).toHaveBeenCalledTimes(3);
	});
});

describe('what devices keep', () => {
	it('is every notification at first, then only what changed since the version they have', async () => {
		const { notifications, store } = app();
		const offline = notifications.offline!;
		const now = Date.now();
		store.ingest('pixel', [message('Vii la masă?', now - 2 * MIN)], now);
		const first = await offline.version();
		expect(await offline.read()).toMatchObject({
			full: true,
			notifications: [{ text: 'Vii la masă?' }]
		});

		store.ingest('pixel', [message('Adu pâine', now - MIN)], now);
		const second = await offline.version();
		expect(second).not.toBe(first);
		expect(await offline.read(first)).toMatchObject({
			full: false,
			notifications: [{ text: 'Adu pâine' }]
		});
		expect(await offline.read(second)).toMatchObject({ full: false, notifications: [] });
		// A version from another database, ahead of this one: everything again.
		expect(await offline.read('999999.x')).toMatchObject({ full: true });
	});

	it('does not change when the phone only checks in', async () => {
		const { notifications, store } = app();
		store.report('pixel', 'connected', 1000);
		const before = await notifications.offline!.version();
		store.report('pixel', 'connected', 2000);
		expect(await notifications.offline!.version()).toBe(before);
		store.report('pixel', 'disconnected', 3000);
		expect(await notifications.offline!.version()).not.toBe(before);
	});
});

describe('the pushes Kemiri sends', () => {
	it('are remembered, so the phone sending one back is its own', () => {
		const { notifications, store } = app();
		const stop = notifications.start!();
		try {
			recordOwnPush((locale) => ({
				title: 'Cumpără lapte',
				body: `Reminder (${locale})`,
				url: 'reminders',
				tag: 'reminder:1'
			}));
		} finally {
			stop();
		}
		const push: Posted = {
			type: 'posted',
			key: '0|org.chromium.webapk.abc|1|reminder:1|10001',
			package: 'org.chromium.webapk.abc',
			app: 'Kemiri Assistant',
			title: 'Cumpără lapte',
			text: 'Reminder (ro)',
			postedAt: Date.now()
		};
		store.ingest('pixel', [push], Date.now());
		expect(store.search()[0]).toMatchObject({ own: true });
		expect(store.triage.untriaged()).toEqual([]);
	});
});

describe('drafts', () => {
	it('ask their model even with triage off, keeping their session with the triage runs', async () => {
		const agent = vi.fn(async ({ extension, name }: TriageAgentInput, sessionDir: string, use) => {
			let tool: ToolDefinition | undefined;
			extension({
				registerTool: (t: ToolDefinition) => (tool = t),
				on: () => () => {}
			} as unknown as ExtensionAPI);
			await tool!.execute(
				'call',
				{ text: 'Cumpără lapte', at: '+2h' } as never,
				undefined,
				undefined,
				{} as never
			);
			expect(name).toMatch(/^Reminder draft /);
			expect(use).toBe('drafts');
			expect(sessionDir).toMatch(/notifications[/\\]triage$/);
			return {};
		});
		const { notifications, store, reminders } = app({}, agent as never);
		store.triage.setEnabled(false);
		store.ingest('pixel', [message('Nu uita laptele', Date.now() - MIN)]);
		const [source] = store.search();
		const draft = await notifications.draft({ notifications: [source.id] });
		expect(draft).toMatchObject({ text: 'Cumpără lapte', drafted: true });
		expect(agent).toHaveBeenCalledTimes(1);
		// Nothing is stored: the user sets it or not.
		expect(reminders.list().suggested).toEqual([]);
	});
});

describe('sweepSessions', () => {
	it('deletes triage sessions older than the notifications are kept', () => {
		const dir = path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-triage-s-')), 'triage');
		mkdirSync(dir);
		const now = Date.now();
		for (const [name, age] of [
			['old.jsonl', KEEP_DAYS + 1],
			['new.jsonl', 1],
			['other.txt', KEEP_DAYS + 1]
		] as const) {
			const file = path.join(dir, name);
			writeFileSync(file, '');
			const at = (now - age * 24 * HOUR) / 1000;
			utimesSync(file, at, at);
		}
		sweepSessions(dir, now);
		expect(readdirSync(dir).sort()).toEqual(['new.jsonl', 'other.txt']);
		// No directory yet: nothing to do.
		expect(() => sweepSessions(path.join(dir, 'missing'), now)).not.toThrow();
	});
});
