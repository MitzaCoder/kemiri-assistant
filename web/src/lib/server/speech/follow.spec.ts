import { describe, expect, it } from 'vitest';
import type { AgentMessage, AssistantMessage } from '#lib/pi/types';
import { replyState } from './follow';

const user = (text: string, timestamp: number): AgentMessage => ({
	role: 'user',
	content: text,
	timestamp
});

const assistant = (timestamp: number, ...content: AssistantMessage['content']): AssistantMessage =>
	({ role: 'assistant', content, timestamp, stopReason: 'stop' }) as AssistantMessage;

const text = (t: string) => ({ type: 'text' as const, text: t });
const call = (id: string) => ({ type: 'toolCall' as const, id, name: 'bash', arguments: {} });

describe('replyState', () => {
	const messages: AgentMessage[] = [
		user('vremea?', 1),
		assistant(2, text('Mă uit.'), call('a')),
		{
			role: 'toolResult',
			toolCallId: 'a',
			toolName: 'bash',
			content: [],
			isError: false,
			timestamp: 3
		},
		assistant(4, text('E soare.')),
		user('mersi', 5),
		assistant(6, text('Cu plăcere.'))
	];

	it('gives a finished reply’s text blocks, all final', () => {
		expect(replyState(messages, undefined, false, 2)).toEqual({
			text: 'Mă uit.\n\nE soare.',
			final: 'Mă uit.\n\nE soare.'.length,
			done: true
		});
	});

	it('is undefined for a reply the chat does not have', () => {
		expect(replyState(messages, undefined, false, 4)).toBeUndefined();
	});

	it('counts an earlier reply done while a later one is written', () => {
		expect(replyState(messages, undefined, true, 2)?.done).toBe(true);
		expect(replyState(messages, undefined, true, 6)?.done).toBe(false);
	});

	it('keeps the streaming block open, and the blocks the model moved on from final', () => {
		const head = messages.slice(0, 1);
		const streaming = assistant(2, text('Mă uit.'), call('a'));
		expect(replyState(head, streaming, true, 2)).toEqual({
			text: 'Mă uit.',
			final: 7,
			done: false
		});
		const writing = assistant(2, text('Mă u'));
		expect(replyState(head, writing, true, 2)).toEqual({ text: 'Mă u', final: 0, done: false });
	});
});
