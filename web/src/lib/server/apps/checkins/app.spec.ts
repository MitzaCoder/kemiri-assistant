import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCheckinPrompt } from '#lib/apps/checkins/prompt';
import type { NotificationActivity } from '../notifications/store';
import { BUSY_MS, checkinsApp, type CheckinsDeps } from '.';
import { at, LATE_MS } from './plan';
import { FINISH_TOOL, type CheckinChat } from './prompt';
import { NOT_YET } from './tools';

const DAY = '2026-09-28';
const MIN = 60_000;

let cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups) cleanup();
	cleanups = [];
});

/** The check-ins app in a scratch dir, on a clock the test sets, with chats recorded. */
function app(deps: Partial<CheckinsDeps> = {}) {
	const root = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-checkins-'));
	const vault = path.join(root, 'Notes');
	const cwd = path.join(root, 'workspace');
	mkdirSync(path.join(vault, 'Journal'), { recursive: true });
	mkdirSync(cwd);
	const clock = { now: at(DAY, '09:00') };
	const started: { id: string; title: string; prompt: string }[] = [];
	const activity: NotificationActivity[] = [];
	const chats: (CheckinChat & { id: string })[] = [];
	const checkins = checkinsApp(path.join(root, 'apps'), {
		vault,
		cwd,
		now: () => clock.now,
		activity: (since, before) =>
			activity.filter(
				(n) =>
					(n.postedAt >= since && n.postedAt < before) ||
					(n.removedAt !== null && n.removedAt >= since && n.removedAt < before)
			),
		chats: async () => chats,
		startChat: vi.fn(async ({ title, prompt, created }) => {
			const id = `chat-${started.length + 1}`;
			created(id);
			started.push({ id, title, prompt });
			return id;
		}),
		...deps
	});
	cleanups.push(() => checkins.store().close());
	const set = (time: string) => (clock.now = at(DAY, time));
	const tickAt = async (time: string) => {
		set(time);
		await checkins.tick();
	};
	return {
		checkins,
		store: checkins.store(),
		clock,
		set,
		tickAt,
		started,
		activity,
		chats,
		vault,
		cwd
	};
}

const posted = (time: string, app = 'WhatsApp'): NotificationActivity => ({
	app,
	package: `pkg.${app}`,
	postedAt: at(DAY, time),
	removedAt: null,
	removal: null
});

const opened = (time: string): NotificationActivity => ({
	...posted('08:00'),
	removedAt: at(DAY, time),
	removal: 'opened'
});

/** The app's extension: its tool, and its tool_result handler. */
function extensionOf(checkins: ReturnType<typeof app>['checkins']) {
	let tool: ToolDefinition | undefined;
	const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
	checkins.extension!({
		registerTool: (t: ToolDefinition) => (tool = t),
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
			handlers[name] = handler;
			return () => {};
		}
	} as unknown as ExtensionAPI);
	const ctx = (sessionId: string) => ({ sessionManager: { getSessionId: () => sessionId } });
	return {
		tool: tool!,
		finish: (sessionId: string) =>
			tool!.execute('call', {} as never, undefined, undefined, ctx(sessionId) as never),
		call: (sessionId: string, toolName: string) =>
			handlers.tool_call(
				{ type: 'tool_call', toolCallId: 'c', toolName, input: {} },
				ctx(sessionId)
			),
		result: (sessionId: string, event: Record<string, unknown>) =>
			handlers.tool_result(
				{ type: 'tool_result', isError: false, content: [], ...event },
				ctx(sessionId)
			)
	};
}

describe('the check-ins app', () => {
	it('sends nothing while off', async () => {
		const { checkins, tickAt, started } = app();
		await tickAt('13:45');
		expect(started).toEqual([]);
		expect(checkins.overview().upcoming).toEqual([]);
	});

	it('sends a check-in at the end of its window when no good moment came', async () => {
		const { checkins, store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		expect(checkins.overview().upcoming.map((w) => w.slot)).toEqual(['13:00', '18:00', '21:30']);
		await tickAt('12:30');
		expect(started).toEqual([]);
		await tickAt('13:45');
		expect(started).toHaveLength(1);
		expect(started[0].title).toBe('Check-in 13:00');
		expect(parseCheckinPrompt(started[0].prompt)).toMatchObject({ kind: 'time', slot: '13:00' });
		expect(store.day(DAY)).toMatchObject([
			{ slot: '13:00', status: 'pending', reason: 'window', sessionId: 'chat-1' }
		]);
		expect(checkins.overview().upcoming.map((w) => w.slot)).toEqual(['18:00', '21:30']);
		// Once is enough.
		await tickAt('13:46');
		expect(started).toHaveLength(1);
	});

	it('sends at the first good moment within the window', async () => {
		const { store, tickAt, started, activity } = app();
		store.updateSettings({ enabled: true });
		activity.push(opened('12:20'));
		await tickAt('12:21');
		expect(store.day(DAY)[0]).toMatchObject({ reason: 'phone', sentAt: at(DAY, '12:21') });
		expect(started).toHaveLength(1);
	});

	it('does not send while the user chats with Kemiri', async () => {
		const { checkins, store, tickAt, started, activity } = app();
		store.updateSettings({ enabled: true });
		checkins.onUserMessage!('some-chat', at(DAY, '13:40'));
		activity.push(opened('13:41'));
		await tickAt('13:42');
		await tickAt('13:45');
		expect(started).toEqual([]);
		await tickAt(`13:${40 + BUSY_MS / MIN}`);
		expect(started).toHaveLength(1);
	});

	it('skips a check-in the user chatted through, and one the server missed', async () => {
		const { checkins, store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		// The window ends at 13:45; the user writes every few minutes until past the grace.
		expect(LATE_MS).toBe(30 * MIN);
		for (const time of ['13:45', '13:52', '13:59', '14:06', '14:13', '14:16']) {
			checkins.onUserMessage!('some-chat', at(DAY, time));
			await tickAt(time);
		}
		expect(started).toEqual([]);
		expect(store.day(DAY)).toMatchObject([{ slot: '13:00', status: 'skipped', reason: 'busy' }]);
	});

	it('leaves out windows that ended long before it started', async () => {
		const { store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		await tickAt('17:00');
		expect(started).toEqual([]);
		expect(store.day(DAY)).toEqual([]);
	});

	it('takes the first message in its chat as the answer', async () => {
		const { checkins, store, tickAt } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		checkins.onUserMessage!('chat-1', at(DAY, '13:50'));
		expect(store.bySession('chat-1')).toMatchObject({
			status: 'answered',
			answeredAt: at(DAY, '13:50')
		});
	});

	it('carries an unanswered check-in into the next one', async () => {
		const { store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		await tickAt('18:45');
		expect(store.day(DAY).map((c) => c.status)).toEqual(['ignored', 'pending']);
		expect(started[1].prompt).toContain('since 08:00');
		expect(started[1].prompt).toContain('did not answer the 13:45 check-in');
	});

	it('asks about the time since the last answer', async () => {
		const { checkins, store, tickAt, started, activity, chats } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		checkins.onUserMessage!('chat-1', at(DAY, '14:00'));
		activity.push(posted('11:00', 'Old'), posted('15:00', 'Revolut'));
		chats.push(
			{
				id: 'chat-1',
				title: 'Check-in 13:00',
				created: at(DAY, '13:45'),
				modified: at(DAY, '14:00'),
				tags: []
			},
			{
				id: 'c2',
				title: 'Carburanți',
				created: at(DAY, '16:00'),
				modified: at(DAY, '16:05'),
				tags: []
			}
		);
		await tickAt('18:45');
		const prompt = started[1].prompt;
		expect(prompt).toContain('since 14:00');
		expect(prompt).toContain('15:00–16:00: Revolut 1');
		expect(prompt).not.toContain('Old');
		expect(prompt).toContain('"Carburanți"');
		// Check-ins are not chats the user had.
		expect(prompt).not.toContain('"Check-in 13:00"');
	});

	it("puts today's journal in the prompt, without its frontmatter", async () => {
		const { store, tickAt, started, vault } = app();
		store.updateSettings({ enabled: true });
		writeFileSync(
			path.join(vault, 'Journal', `${DAY}.md`),
			'---\ncreated: 2026-09-28\ntags: [journal]\n---\n- Alimentare 24 l\n'
		);
		await tickAt('13:45');
		expect(started[0].prompt).toContain('````markdown\n- Alimentare 24 l\n````');
		expect(started[0].prompt).not.toContain('tags: [journal]');
	});

	it('skips the evening when nothing happened since the last answer', async () => {
		const { checkins, store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		await tickAt('18:45');
		checkins.onUserMessage!('chat-1', at(DAY, '18:50'));
		await tickAt('21:00');
		await tickAt('22:00');
		expect(started).toHaveLength(1);
		expect(store.day(DAY).at(-1)).toMatchObject({
			kind: 'evening',
			status: 'skipped',
			reason: 'nothing-new'
		});
	});

	it('sends the evening summary over the whole day when something happened', async () => {
		const { checkins, store, tickAt, started, activity } = app();
		store.updateSettings({ enabled: true, language: 'ro' });
		await tickAt('18:45');
		checkins.onUserMessage!('chat-1', at(DAY, '18:50'));
		activity.push(posted('20:30', 'Gmail'), posted('09:10', 'Slack'));
		await tickAt('22:00');
		expect(started).toHaveLength(2);
		expect(started[1].title).toBe('Rezumatul serii');
		expect(started[1].prompt).toContain('It is the evening summary');
		expect(started[1].prompt).toContain('09:00–10:00: Slack 1');
	});

	it('brings the evening forward after a day of no answers', async () => {
		const { checkins, store, tickAt, started } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		await tickAt('18:45');
		expect(checkins.overview().upcoming).toMatchObject([{ kind: 'evening', shift: -60 }]);
		await tickAt('21:00');
		expect(started.map((s) => s.title)).toEqual([
			'Check-in 13:00',
			'Check-in 18:00',
			'Rezumatul serii'
		]);
	});

	it('moves a time toward when the user answers it', async () => {
		const { checkins, store, set } = app();
		store.updateSettings({ enabled: true });
		for (const day of ['2026-09-25', '2026-09-26', '2026-09-27']) {
			const entry = {
				day,
				slot: '13:00',
				kind: 'time' as const,
				plannedAt: at(day, '13:00'),
				coversFrom: at(day, '08:00')
			};
			const c = store.claim(entry, 'window', at(day, '13:45'))!;
			store.sent(c.id, `old-${day}`);
			store.message(`old-${day}`, at(day, '13:40'));
		}
		set('09:00');
		const overview = checkins.overview();
		expect(overview.shifts).toEqual({ '13:00': 40, '18:00': 0 });
		expect(overview.upcoming[0]).toMatchObject({
			slot: '13:00',
			shift: 40,
			from: at(DAY, '12:55'),
			to: at(DAY, '14:25')
		});
		store.updateSettings({ adaptive: false });
		expect(checkins.overview().upcoming[0].shift).toBe(0);
	});

	it('checks in by hand, even while off', async () => {
		const { checkins, store, set, started } = app();
		set('10:17');
		expect(await checkins.checkInNow()).toBe('chat-1');
		expect(store.day(DAY)).toMatchObject([{ kind: 'manual', slot: '10:17', reason: 'manual' }]);
		expect(started[0].title).toBe('Check-in 10:17');
		await expect(checkins.checkInNow()).rejects.toThrow('went out already');
	});

	it('records a chat that failed to start, and goes on', async () => {
		const { store, tickAt } = app({
			startChat: async () => {
				throw new Error('no model');
			}
		});
		store.updateSettings({ enabled: true });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await tickAt('13:45');
		expect(store.day(DAY)).toMatchObject([{ status: 'failed', error: 'no model' }]);
	});

	it('records a prompt that could not be built, and does not leave it pending', async () => {
		const { checkins, store } = app({
			activity: () => {
				throw new Error('no notifications');
			}
		});
		await expect(checkins.checkInNow()).rejects.toThrow('no notifications');
		expect(store.day(DAY)).toMatchObject([{ status: 'failed', error: 'no notifications' }]);
	});

	it('records a first message that failed after the chat started, and does not leave it pending', async () => {
		const { store, tickAt } = app({
			startChat: async ({ created, failed }) => {
				created('chat-1');
				failed('the model went away');
				return 'chat-1';
			}
		});
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		expect(store.day(DAY)).toMatchObject([
			{ status: 'failed', error: 'the model went away', sessionId: 'chat-1' }
		]);
	});

	it('does not tick twice at once', async () => {
		let release!: () => void;
		const { store, clock, checkins, started } = app({
			startChat: vi.fn(
				({ created }) =>
					new Promise<string>((resolve) => {
						release = () => {
							created('slow');
							resolve('slow');
						};
					})
			)
		});
		store.updateSettings({ enabled: true });
		clock.now = at(DAY, '13:45');
		const first = checkins.tick();
		const second = checkins.tick();
		expect(second).toBe(first);
		await vi.waitFor(() => expect(release).toBeDefined());
		release();
		await first;
		expect(started).toEqual([]);
		expect(store.day(DAY)).toMatchObject([{ status: 'pending', sessionId: 'slow' }]);
	});
});

describe('the check-ins tools', () => {
	it('block every tool in a check-in until the user answers, and none elsewhere', async () => {
		const { checkins, store, tickAt } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		const ext = extensionOf(checkins);
		for (const tool of ['phone_notifications', 'bash', 'read', FINISH_TOOL])
			expect(ext.call('chat-1', tool)).toEqual({ block: true, reason: NOT_YET });
		expect(ext.call('another-chat', 'phone_notifications')).toBeUndefined();
		checkins.onUserMessage!('chat-1', at(DAY, '13:50'));
		expect(ext.call('chat-1', 'phone_notifications')).toBeUndefined();
	});

	it('finish a check-in when the user says they are done, and only in its chat', async () => {
		const { checkins, store, tickAt } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		const ext = extensionOf(checkins);
		expect(ext.tool.name).toBe(FINISH_TOOL);
		await expect(ext.finish('another-chat')).rejects.toThrow('not a check-in');
		await ext.finish('chat-1');
		expect(store.bySession('chat-1')).toMatchObject({
			status: 'finished',
			finishedAt: at(DAY, '13:45')
		});
	});

	it("note what a check-in's chat writes in the vault", async () => {
		const { checkins, store, tickAt, set, vault, cwd } = app();
		store.updateSettings({ enabled: true });
		await tickAt('13:45');
		const ext = extensionOf(checkins);
		ext.result('chat-1', {
			toolName: 'edit',
			input: { path: path.join(vault, 'Journal', `${DAY}.md`) }
		});
		set('13:50');
		ext.result('chat-1', {
			toolName: 'write',
			input: { path: path.relative(cwd, path.join(vault, 'Facts/Car.md')) }
		});
		ext.result('chat-1', { toolName: 'write', input: { path: path.join(cwd, 'scratch.md') } });
		ext.result('chat-1', { toolName: 'write', input: { path: path.join(vault, '..', 'x.md') } });
		ext.result('chat-1', { toolName: 'read', input: { path: path.join(vault, 'Facts/Home.md') } });
		ext.result('chat-1', {
			toolName: 'edit',
			isError: true,
			input: { path: path.join(vault, 'Facts/Home.md') }
		});
		ext.result('other-chat', {
			toolName: 'edit',
			input: { path: path.join(vault, 'Facts/Bank.md') }
		});
		expect(store.bySession('chat-1')!.writes).toEqual([`Journal/${DAY}.md`, 'Facts/Car.md']);
	});
});
