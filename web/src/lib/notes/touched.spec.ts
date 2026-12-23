import { describe, expect, it } from 'vitest';
import type { AssistantMessage, ToolResultMessage } from '#lib/pi/types';
import { touchedNotes } from './touched';

const roots = ['/home/me/Notes', '~/Notes'];

const call = (id: string, name: string, path: string) =>
	({ type: 'toolCall', id, name, arguments: { path } }) as const;

const message = (...content: AssistantMessage['content']) => ({ content }) as AssistantMessage;

const results = (...done: [string, boolean?][]) =>
	new Map(
		done.map(([id, isError]) => [id, { toolCallId: id, isError: !!isError } as ToolResultMessage])
	);

describe('touchedNotes', () => {
	it('keeps the most done to each note, changes first', () => {
		const messages = [
			message(
				call('1', 'read', '/home/me/Notes/Facts/Car.md'),
				call('2', 'read', '/home/me/Notes/Journal/2026-09-26.md')
			),
			message(
				{ type: 'text', text: 'Saving.' },
				call('3', 'edit', '/home/me/Notes/Journal/2026-09-26.md'),
				call('4', 'write', '/home/me/Notes/Facts/New.md')
			)
		];
		expect(touchedNotes(messages, results(['1'], ['2'], ['3'], ['4']), roots)).toEqual([
			{ path: 'Facts/New', action: 'written' },
			{ path: 'Journal/2026-09-26', action: 'edited' },
			{ path: 'Facts/Car', action: 'read' }
		]);
	});

	it('skips failed and unfinished calls, other tools and other files', () => {
		const messages = [
			message(
				call('1', 'edit', '/home/me/Notes/Facts/Car.md'),
				call('2', 'write', '/home/me/Notes/Facts/Home.md'),
				call('3', 'bash', '/home/me/Notes/Facts/Car.md'),
				call('4', 'read', '/home/me/Projects/README.md')
			)
		];
		expect(touchedNotes(messages, results(['1', true], ['3'], ['4']), roots)).toEqual([]);
	});
});
