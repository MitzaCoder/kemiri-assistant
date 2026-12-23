import { describe, expect, it } from 'vitest';
import type { PhoneNotification } from '#lib/apps/notifications/types';
import { MAX_HISTORY, type Reminder } from '#lib/apps/reminders/types';
import type { CheckinOverview } from '#lib/apps/checkins/types';
import type { ModelCatalog, ModelInfo, SessionSummary } from '#lib/pi/types';
import { settingsBase } from '#lib/pi/uses';
import type { TaskInfo } from '#lib/tasks/types';
import { dueReminders, rangKey } from './alarms';
import {
	emptyQueue,
	reminderKey,
	renamed,
	resolved,
	type Change,
	type ReminderChange,
	type TaskChange
} from './changes';
import { classify, HttpError, parked, sent } from './sender';
import {
	catalogWith,
	chatsToFetch,
	chatsToKeep,
	chatsWith,
	checkinsWith,
	inputOf,
	mediaIn,
	mergeNotifications,
	mergeReminders,
	capReminders,
	notificationList,
	reassignVoice,
	reminderList,
	remindersEmpty,
	remindersWith,
	searchChats,
	searchText,
	snoozeTime,
	tasksWith,
	triageWith
} from './views';

const NOW = Date.UTC(2026, 9, 1, 9, 0);
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const reminder = (
	id: number,
	text: string,
	status: Reminder['status'],
	extra: Partial<Reminder> = {}
): Reminder => ({
	id,
	text,
	at: NOW + HOUR,
	status,
	by: 'user',
	createdAt: NOW,
	updatedAt: NOW,
	editedAt: NOW,
	closedAt: null,
	notifications: [],
	chat: null,
	suspect: false,
	...extra
});

const chat = (
	id: string,
	modified: number,
	extra: Partial<SessionSummary> = {}
): SessionSummary => ({
	id,
	title: id,
	created: modified,
	modified,
	messageCount: 1,
	streaming: false,
	tags: [],
	revision: `r-${id}`,
	...extra
});

describe('what the browser shows offline', () => {
	const reminders = [
		reminder(1, 'Cumpără lapte', 'set', { at: NOW + 2 * HOUR }),
		reminder(2, 'Sună la bancă', 'suggested'),
		reminder(3, 'Mâncare pentru pisică', 'set'),
		reminder(4, 'Plătește factura', 'done', { closedAt: NOW - DAY }),
		reminder(5, 'Du gunoiul', 'fired', {
			closedAt: NOW - 2 * DAY,
			notifications: [
				{
					id: 9,
					app: 'WhatsApp',
					package: 'com.whatsapp',
					conversation: null,
					sender: 'Mama',
					title: null,
					text: 'Nu uita pâinea',
					postedAt: NOW,
					kept: true
				}
			]
		})
	];

	it('lists reminders as the server does, searching without diacritics', () => {
		const list = reminderList(reminders, undefined, 1);
		expect(list.suggested.map((r) => r.id)).toEqual([2]);
		expect(list.upcoming.map((r) => r.id)).toEqual([3, 1]);
		expect(list.history.map((r) => r.id)).toEqual([4]);
		expect(list.historyCount).toBe(2);
		// The whole history, the last closed first.
		expect(reminderList(reminders, undefined).history.map((r) => r.id)).toEqual([4, 5]);
		expect(reminderList(reminders, 'mancare').upcoming.map((r) => r.id)).toEqual([3]);
		expect(reminderList(reminders, 'painea mama').history.map((r) => r.id)).toEqual([5]);
	});

	it('says when there is nothing at all or a search found nothing', () => {
		expect(remindersEmpty(reminderList(reminders, 'nimic'))).toBe(true);
		expect(remindersEmpty(reminderList(reminders, 'lapte'))).toBe(false);
		expect(remindersEmpty(reminderList([], undefined))).toBe(true);
	});

	it('lists notifications newest first, narrowed, with the reminders about them', () => {
		const all: PhoneNotification[] = [
			{
				id: 9,
				app: 'WhatsApp',
				package: 'com.whatsapp',
				conversation: null,
				sender: 'Mama',
				title: null,
				text: 'Nu uita pâinea',
				postedAt: NOW - 1000,
				removedAt: null,
				removal: null
			},
			{
				id: 10,
				app: 'WhatsApp',
				package: 'com.whatsapp',
				conversation: null,
				sender: 'Ana',
				title: null,
				text: 'Vii?',
				postedAt: NOW,
				removedAt: null,
				removal: null
			},
			{
				id: 11,
				app: 'FAN Courier',
				package: 'ro.fancourier',
				conversation: null,
				sender: null,
				title: 'Coletul',
				text: 'Livrat',
				postedAt: NOW - 500,
				removedAt: null,
				removal: null
			}
		];
		const pending = [
			...reminders,
			reminder(7, 'Pâine', 'set', { notifications: reminders[4].notifications })
		];
		const list = notificationList(all, pending, {});
		expect(list.notifications.map((n) => n.id)).toEqual([10, 11, 9]);
		expect(list.apps.map((a) => [a.package, a.count])).toEqual([
			['com.whatsapp', 2],
			['ro.fancourier', 1]
		]);
		expect(list.reminders.map((r) => r.id)).toEqual([7]);
		expect(
			notificationList(all, pending, { text: 'PAINEA' }).notifications.map((n) => n.id)
		).toEqual([9]);
		expect(notificationList(all, pending, { app: 'fan' }).notifications.map((n) => n.id)).toEqual([
			11
		]);
	});

	it('merges notifications that changed into those kept, dropping the old', () => {
		const n = (id: number, postedAt: number, text = `t${id}`): PhoneNotification => ({
			id,
			app: 'A',
			package: 'a',
			conversation: null,
			sender: null,
			title: null,
			text,
			postedAt,
			removedAt: null,
			removal: null
		});
		const merged = mergeNotifications(
			[n(1, NOW - DAY), n(2, NOW - 2 * DAY), n(3, NOW - 31 * DAY)],
			[n(2, NOW - 2 * DAY, 'gone'), n(4, NOW)],
			false,
			NOW
		);
		expect(merged.map((x) => x.id)).toEqual([4, 1, 2]);
		expect(merged[2].text).toBe('gone');
		expect(mergeNotifications([n(1, NOW)], [n(4, NOW)], true, NOW).map((x) => x.id)).toEqual([4]);
	});

	it('merges what changed into the reminders kept, deleted ids first, then the cap', () => {
		const kept = [
			reminder(1, 'Lapte', 'set'),
			reminder(2, 'Pâine', 'fired', { closedAt: NOW - DAY })
		];
		const merged = mergeReminders(
			kept,
			[reminder(2, 'Pâine', 'done', { closedAt: NOW }), reminder(3, 'Apă', 'suggested')],
			[1],
			false
		);
		expect(merged.map((r) => [r.id, r.text, r.status])).toEqual([
			[3, 'Apă', 'suggested'],
			[2, 'Pâine', 'done']
		]);
		// A full snapshot replaces what was kept.
		expect(mergeReminders(kept, [reminder(9, 'Nou', 'set')], [], true).map((r) => r.id)).toEqual([
			9
		]);
	});

	it('keeps every pending reminder and only the newest 500 of the history', () => {
		const all = [
			...Array.from({ length: 3 }, (_, i) =>
				reminder(100 + i, `Deschis ${i}`, 'suggested', { at: NOW + (3 - i) * HOUR })
			),
			...Array.from({ length: MAX_HISTORY + 5 }, (_, i) =>
				reminder(i + 1, `Istoric ${i}`, 'fired', { closedAt: NOW + i })
			)
		];
		const capped = capReminders(all);
		expect(capped.filter((r) => r.status === 'suggested').map((r) => r.id)).toEqual([
			102, 101, 100
		]);
		expect(capped).toHaveLength(3 + MAX_HISTORY);
		expect(
			capped.filter((r) => r.status !== 'suggested' && r.status !== 'set').map((r) => r.id)
		).toEqual(Array.from({ length: MAX_HISTORY }, (_, i) => MAX_HISTORY + 5 - i));
	});

	it('keeps the last month of chats and older ones opened here, fetching those changed', () => {
		const chats = [
			chat('new', NOW - DAY),
			chat('old', NOW - 40 * DAY),
			chat('reopened', NOW - 90 * DAY)
		];
		const kept = { reopened: { revision: 'stale', openedAt: NOW - 2 * DAY, media: [] } };
		const keep = chatsToKeep(chats, kept, NOW);
		expect([...keep]).toEqual(['new', 'reopened']);
		expect(chatsToFetch(chats, keep, kept)).toEqual(['new', 'reopened']);
	});

	it('finds the media images and cards name', () => {
		const a = '0123456789abcdef0123456789abcdef';
		const b = 'fedcba9876543210fedcba9876543210';
		expect([
			...mediaIn({
				messages: [
					{ content: [{ type: 'image', mimeType: 'image/png', data: '', media: a }] },
					{ details: { widgets: [{ pdf: { media: b, mime: 'application/pdf' } }] } }
				]
			})
		]).toEqual([a, b]);
	});

	it('searches chats by name or what was written, with the line', () => {
		const text = searchText([
			{ role: 'user', content: 'Ce vreme e mâine?', timestamp: 1 },
			{
				role: 'toolResult',
				toolCallId: 't',
				toolName: 'bash',
				content: [{ type: 'text', text: 'tool output' }],
				isError: false,
				timestamp: 2
			}
		]);
		expect(text).toBe('Ce vreme e mâine?');
		const chats = [chat('Benzină ieftină', NOW), chat('Vremea', NOW - 1)];
		expect(
			searchChats(chats, { Vremea: 'Mâine plouă la Sinaia.\nIa umbrela.' }, 'UMBRELA')
		).toEqual([{ chat: chats[1], snippet: 'Ia umbrela.' }]);
		expect(searchChats(chats, {}, 'benzina').map((h) => h.snippet)).toEqual([undefined]);
	});
});

describe('changes waiting to be sent', () => {
	const queued: Change[] = [
		{
			kind: 'chat',
			id: '1',
			madeAt: NOW,
			chat: 'local-x',
			model: { provider: 'p', id: 'm' },
			thinkingLevel: 'low'
		},
		{ kind: 'message', id: '2', madeAt: NOW, chat: 'local-x', text: 'Salut din tren' },
		{ kind: 'message', id: '3', madeAt: NOW + 1, chat: 'b', text: 'Și diesel?' },
		{ kind: 'tags', id: '4', madeAt: NOW, chat: 'a', tags: ['drum', 'munte'], base: ['drum'] },
		{ kind: 'reminder', id: '5', madeAt: NOW, reminder: 1, action: 'done', base: NOW },
		{
			kind: 'reminder',
			id: '6',
			madeAt: NOW,
			reminder: -7,
			action: 'create',
			text: 'Pâine',
			at: NOW + HOUR
		}
	];

	it('show as done: chats started offline, moved up, retagged; reminders done and set', () => {
		const chats = chatsWith(
			[chat('a', NOW - HOUR, { tags: ['drum'] }), chat('b', NOW - 2 * HOUR)],
			queued
		);
		expect(chats.map((c) => c.id)).toEqual(['b', 'local-x', 'a']);
		expect(chats[1].title).toBe('Salut din tren');
		expect(chats[2].tags).toEqual(['drum', 'munte']);
		const shown = remindersWith([reminder(1, 'Lapte', 'set')], queued);
		expect(shown.map((r) => [r.id, r.status])).toEqual([
			[1, 'done'],
			[-7, 'set']
		]);
	});

	it('snooze to the next five minutes after an hour, as the server does', () => {
		const at = NOW + 2 * 60_000;
		expect(snoozeTime(at)).toBe(NOW + HOUR + 5 * 60_000);
	});

	it('take the server’s ids once it made what the browser made', () => {
		let state = { ...emptyQueue(), changes: queued };
		state = sent(state, queued[0], 'server-chat');
		expect(state.changes[0]).toMatchObject({ kind: 'message', chat: 'server-chat' });
		state = resolved(state, reminderKey(-7), '42');
		expect(state.changes.find((c) => c.id === '6')).toMatchObject({ reminder: 42 });
		// A reminder change sent moves the base of the ones after it on.
		const done = queued[4] as ReminderChange;
		const after = sent(
			{ ...emptyQueue(), changes: [done, { ...done, id: '7', action: 'cancel' }] },
			queued[4],
			reminder(1, 'Lapte', 'done', { editedAt: NOW + 5 })
		);
		expect(after.changes).toMatchObject([{ id: '7', base: NOW + 5 }]);
	});

	it('wait for the user when they meet another change, are gone, or refused', () => {
		const state = parked({ ...emptyQueue(), changes: queued }, queued[4], {
			kind: 'conflict',
			message: 'The reminder was changed elsewhere.',
			current: { id: 1 },
			fields: []
		});
		expect(state.changes.map((c) => c.id)).toEqual(['1', '2', '3', '4', '6']);
		expect(state.needsYou).toMatchObject([
			{ kind: 'conflict', change: { id: '5' }, current: { id: 1 } }
		]);
		expect(classify(queued[4], new TypeError('Failed to fetch'))).toMatchObject({
			kind: 'unreachable'
		});
	});
});

describe('tasks and settings changed offline', () => {
	const task = (id: string, extra: Partial<TaskInfo> = {}): TaskInfo => ({
		id,
		title: id,
		prompt: 'Ce vreme e mâine?',
		schedule: { kind: 'cron', cron: '0 8 * * *' },
		enabled: true,
		running: false,
		...extra
	});
	const input = (title: string) => ({ ...inputOf(task('x')), title });

	it('show tasks made, changed, paused and deleted', () => {
		const changes: TaskChange[] = [
			{
				kind: 'task',
				id: '1',
				madeAt: NOW,
				task: 'local-t',
				action: 'create',
				input: input('Nou')
			},
			{ kind: 'task', id: '2', madeAt: NOW, task: 'a', action: 'save', input: input('Vremea') },
			{ kind: 'task', id: '3', madeAt: NOW, task: 'b', action: 'enabled', enabled: false },
			{ kind: 'task', id: '4', madeAt: NOW, task: 'c', action: 'delete' }
		];
		const shown = tasksWith([task('a'), task('b'), task('c')], changes, () => NOW + DAY);
		expect(shown.map((t) => [t.id, t.title, t.enabled, t.nextRunAt])).toEqual([
			['a', 'Vremea', true, NOW + DAY],
			['b', 'b', false, undefined],
			['local-t', 'Nou', true, NOW + DAY]
		]);
		// What a change says it was made on: the task's fields, a chat of its own or none.
		expect(inputOf(task('a'))).toMatchObject({ title: 'a', sessionId: null, enabled: true });
	});

	it('take the server’s id for a task made offline, and for a chat’s model', () => {
		const made: TaskChange = {
			kind: 'task',
			id: '1',
			madeAt: NOW,
			task: 'local-t',
			action: 'create',
			input: input('Nou')
		};
		const paused: TaskChange = { ...made, id: '2', action: 'enabled', enabled: false };
		const state = sent({ ...emptyQueue(), changes: [made, paused] }, made, 'server-task');
		expect(state.changes).toMatchObject([{ id: '2', task: 'server-task' }]);
		expect(state.ids).toEqual({ 'local-t': 'server-task' });
		expect(
			renamed(
				{ kind: 'chat-model', id: '3', madeAt: NOW, chat: 'local-c', thinkingLevel: 'high' },
				'local-c',
				'c'
			)
		).toMatchObject({ chat: 'c' });
		// Deleting a task already gone elsewhere is done.
		expect(
			classify({ ...made, task: 't', action: 'delete' }, new HttpError(404, 'Not found'))
		).toEqual({
			kind: 'ok'
		});
	});

	it('show Settings → Models changed, with what each part runs, and name what they changed from', () => {
		const model = (id: string, thinkingLevels: ModelInfo['thinkingLevels']): ModelInfo => ({
			provider: 'p',
			id,
			name: id,
			reasoning: true,
			input: ['text'],
			contextWindow: 1000,
			thinkingLevels,
			favorite: false
		});
		const runs = { model: { provider: 'p', id: 'a' }, thinkingLevel: 'medium' as const };
		const use = { model: null, thinkingLevel: null, runs, unavailable: false };
		const catalog: ModelCatalog = {
			defaultModel: { provider: 'p', id: 'a' },
			defaultThinkingLevel: 'medium',
			uses: {
				tasks: use,
				checkins: use,
				triage: use,
				drafts: use,
				guard: use,
				speech: use,
				subagents: use
			},
			models: [model('a', ['off', 'medium', 'high']), model('b', ['off', 'low'])],
			timeZone: 'Europe/Bucharest'
		};
		const patch = { uses: { tasks: { model: { provider: 'p', id: 'b' } } } };
		const shown = catalogWith(catalog, [
			{ kind: 'settings', id: '1', madeAt: NOW, patch, base: settingsBase(patch, catalog) },
			{ kind: 'settings', id: '2', madeAt: NOW, patch: { defaultThinkingLevel: 'high' }, base: {} }
		]);
		expect(shown.defaultThinkingLevel).toBe('high');
		// The tasks' model has no medium: it runs with the nearest level up it has.
		expect(shown.uses.tasks).toMatchObject({
			model: { id: 'b' },
			runs: { model: { id: 'b' }, thinkingLevel: 'low' }
		});
		expect(settingsBase(patch, catalog)).toEqual({ uses: { tasks: { model: null } } });
		expect(settingsBase({ defaultModel: { provider: 'p', id: 'b' } }, catalog)).toEqual({
			defaultModel: { provider: 'p', id: 'a' }
		});
	});

	it('show check-ins and triage as the last change left them', () => {
		const overview = {
			settings: { enabled: true, times: ['09:00'], window: 30 },
			today: [],
			upcoming: [],
			shifts: {}
		} as unknown as CheckinOverview;
		const shown = checkinsWith(overview, [
			{ kind: 'checkins', id: '1', madeAt: NOW, patch: { window: 45 }, base: { window: 30 } },
			{ kind: 'checkins', id: '2', madeAt: NOW, patch: { enabled: false }, base: { enabled: true } }
		]);
		expect(shown.settings).toMatchObject({ enabled: false, times: ['09:00'], window: 45 });
		const triage = { enabled: true, lastRunAt: NOW, lastError: null };
		expect(
			triageWith(triage, [{ kind: 'triage', id: '1', madeAt: NOW, enabled: false, base: true }])
		).toEqual({ ...triage, enabled: false });
		expect(triageWith(triage, [])).toBe(triage);
	});
});

describe('dictation kept offline', () => {
	it('moves what the start page kept to the chat the user started', () => {
		const notes = [
			{ id: 'a', chat: 'new', madeAt: NOW },
			{ id: 'b', chat: 'other', madeAt: NOW }
		];
		expect(reassignVoice(notes, 'new', 'local-1')).toEqual([
			{ id: 'a', chat: 'local-1', madeAt: NOW },
			{ id: 'b', chat: 'other', madeAt: NOW }
		]);
		expect(reassignVoice(notes, 'absent', 'local-1')).toEqual(notes);
	});
});

describe('reminders going off from the browser', () => {
	it('ring those due since the last sync, once for each time they are set for', () => {
		const reminders = [
			reminder(1, 'Due, not heard of', 'set', { at: NOW - 60_000 }),
			reminder(2, 'Due before the last sync', 'set', { at: NOW - 2 * HOUR }),
			reminder(3, 'Not yet', 'set', { at: NOW + 60_000 }),
			reminder(4, 'Done', 'done', { at: NOW - 60_000 }),
			reminder(5, 'Rung already', 'set', { at: NOW - 60_000 }),
			reminder(6, 'Rung, then snoozed', 'set', { at: NOW - 30_000 })
		];
		const rang = {
			[rangKey(5, NOW - 60_000)]: { acted: false },
			[rangKey(6, NOW - HOUR)]: { acted: true }
		};
		const due = dueReminders(reminders, rang, NOW - HOUR, NOW);
		expect(due.map((r) => r.id)).toEqual([1, 6]);
		// A day late is too late: the server's push says it when back.
		expect(dueReminders([reminder(7, 'Old', 'set', { at: NOW - 2 * DAY })], {}, 0, NOW)).toEqual(
			[]
		);
	});
});
