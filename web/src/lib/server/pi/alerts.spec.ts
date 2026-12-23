import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '#lib/notifications';

type Send = (message: (locale: 'en' | 'ro') => PushMessage) => Promise<void>;
const pushToAll = vi.fn<Send>(async () => {});
const clearPhones = vi.fn<Send>(async () => {});
vi.mock('#lib/server/push', () => ({ pushToAll, clearPhones }));

const { announceSettled, announceUiRequest, clearChatNotification, clearQuestionNotification } =
	await import('./alerts');

let n = 0;
function session(reply: string, stopReason = 'stop'): AgentSession {
	return {
		sessionId: `chat-${++n}`,
		sessionName: 'Check-in 13:00',
		messages: [
			{ role: 'user', content: 'x', timestamp: 1 },
			{ role: 'assistant', content: [{ type: 'text', text: reply }], stopReason, timestamp: 2 }
		]
	} as unknown as AgentSession;
}

const sent = (fn: typeof pushToAll) => fn.mock.calls.map(([message]) => message('en'));

beforeEach(() => {
	pushToAll.mockClear();
	clearPhones.mockClear();
});

describe('pushes for a chat', () => {
	it('let a finished reply be answered from the notification, in full up to a length', () => {
		const long = `Ce-ai făcut azi? ${'a'.repeat(1000)}`;
		const chat = session(long);
		announceSettled(chat);
		const [message] = sent(pushToAll);
		expect(message).toMatchObject({
			title: 'Check-in 13:00',
			url: `c/${chat.sessionId}`,
			tag: `chat:${chat.sessionId}`,
			chat: chat.sessionId
		});
		expect(message.body.length).toBe(600);
	});

	it('do not offer a reply to a failed run or a question from an extension', () => {
		announceSettled(session('', 'error'));
		const asking = session('');
		announceUiRequest(asking, { id: 'q', method: 'confirm', title: 'Run it?', message: '' });
		for (const message of sent(pushToAll)) expect(message.chat).toBeUndefined();
	});

	it('go from the phones once the user writes in the chat elsewhere, once', () => {
		const chat = session('Ce-ai făcut?');
		clearChatNotification(chat);
		expect(clearPhones).not.toHaveBeenCalled();

		announceSettled(chat);
		clearChatNotification(chat);
		clearChatNotification(chat);
		expect(clearPhones).toHaveBeenCalledTimes(1);
		// Apps too old to take it away show it instead, replacing the question.
		expect(sent(clearPhones)[0]).toEqual({
			title: 'Check-in 13:00',
			body: 'Answered on another device',
			url: `c/${chat.sessionId}`,
			tag: `chat:${chat.sessionId}`
		});
	});

	it('are not cleared once the push service has dropped them', () => {
		vi.useFakeTimers();
		try {
			const chat = session('Ce-ai făcut?');
			announceSettled(chat);
			vi.advanceTimersByTime(6 * 3600_000 + 1);
			clearChatNotification(chat);
			expect(clearPhones).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("the guard's questions", () => {
	const check = {
		tool: 'bash',
		action: `rm *.log ${'x'.repeat(400)}`,
		explanation: 'Șterge fișierele de jurnal din folder.',
		reasons: [
			{ code: 'deletes' as const },
			{ code: 'checker' as const, text: 'Nu ai cerut asta.' }
		],
		sources: ['web.page']
	};

	it('say what the call does and why they ask, with the call cut short, in each language', () => {
		const chat = session('');
		announceUiRequest(chat, {
			id: 'q1',
			method: 'confirm',
			title: 'Run a command?',
			message: '',
			check
		});
		const [make] = pushToAll.mock.calls[0];
		const en = make('en');
		const [title, explanation, reason, action] = en.body.split('\n');
		expect([title, explanation, reason]).toEqual([
			'Run a command?',
			'Șterge fișierele de jurnal din folder.',
			'⚠ It deletes files or data.'
		]);
		// The command as it is, globs and all, up to a length.
		expect(action.startsWith('rm *.log xxx')).toBe(true);
		expect(action.length).toBe(240);
		expect(make('ro').body.split('\n').slice(0, 1)).toEqual(['Rulezi o comandă?']);
	});

	it('can be answered from the notification', () => {
		const chat = session('');
		announceUiRequest(chat, {
			id: 'q2',
			method: 'confirm',
			title: 'Run a command?',
			message: '',
			check
		});
		expect(sent(pushToAll)[0]).toMatchObject({
			url: `c/${chat.sessionId}`,
			tag: `chat:${chat.sessionId}:q:q2`,
			chat: chat.sessionId,
			question: 'q2',
			actions: [
				{ action: 'deny', title: "Don't allow" },
				{ action: 'allow', title: 'Allow' }
			]
		});
		expect(pushToAll.mock.calls[0][0]('ro').actions?.map((a) => a.title)).toEqual([
			'Nu permite',
			'Permite'
		]);
	});

	it('are cleared from the phones like other pushes of the chat', () => {
		const chat = session('');
		announceUiRequest(chat, {
			id: 'q3',
			method: 'confirm',
			title: 'Run a command?',
			message: '',
			check
		});
		clearChatNotification(chat);
		expect(clearPhones).toHaveBeenCalledTimes(1);
	});

	it('get one notification each, so several pending ones do not replace each other', () => {
		const chat = session('');
		for (const id of ['q4', 'q5'])
			announceUiRequest(chat, {
				id,
				method: 'confirm',
				title: 'Run a command?',
				message: '',
				check
			});
		expect(sent(pushToAll).map((m) => [m.tag, m.question])).toEqual([
			[`chat:${chat.sessionId}:q:q4`, 'q4'],
			[`chat:${chat.sessionId}:q:q5`, 'q5']
		]);
	});

	it('take only the answered question off the phones', () => {
		const chat = session('');
		for (const id of ['q6', 'q7'])
			announceUiRequest(chat, {
				id,
				method: 'confirm',
				title: 'Run a command?',
				message: '',
				check
			});
		clearQuestionNotification(chat, 'q6');
		expect(sent(clearPhones).map((m) => m.tag)).toEqual([`chat:${chat.sessionId}:q:q6`]);
		clearChatNotification(chat);
		expect(sent(clearPhones).map((m) => m.tag)).toEqual([
			`chat:${chat.sessionId}:q:q6`,
			`chat:${chat.sessionId}:q:q7`
		]);
	});
});
