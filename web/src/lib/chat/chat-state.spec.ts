import { describe, expect, it } from 'vitest';
import type { UiRequest } from '#lib/pi/types';
import { ChatState } from './chat-state.svelte';

const confirm = (id: string): UiRequest => ({
	id,
	method: 'confirm',
	title: 'Run a command?',
	message: 'ls'
});

function chatWith(...requests: UiRequest[]) {
	const chat = new ChatState('00000000-0000-0000-0000-000000000000');
	chat.uiRequests = requests;
	return chat;
}

describe('ChatState.answer', () => {
	it('hides the question once the answer gets through', async () => {
		const chat = chatWith(confirm('a'), confirm('b'));
		await chat.answer(confirm('a'), async () => true);

		expect(chat.uiRequests.map((r) => r.id)).toEqual(['b']);
		expect(chat.toasts).toEqual([]);
	});

	it('hides the question before the answer arrives', async () => {
		const chat = chatWith(confirm('a'));
		let seen: string[] = [];
		await chat.answer(confirm('a'), async () => {
			seen = chat.uiRequests.map((r) => r.id);
			return true;
		});

		expect(seen).toEqual([]);
	});

	it('says so when the question had already closed', async () => {
		const chat = chatWith(confirm('a'));
		await chat.answer(confirm('a'), async () => false);

		expect(chat.uiRequests).toEqual([]);
		expect(chat.toasts.map((t) => t.level)).toEqual(['info']);
	});

	it('shows the question again, first, when the answer does not get through', async () => {
		const chat = chatWith(confirm('a'), confirm('b'));
		await chat.answer(confirm('a'), async () => {
			throw new Error('offline');
		});

		expect(chat.uiRequests.map((r) => r.id)).toEqual(['a', 'b']);
		expect(chat.toasts.map((t) => [t.message, t.level])).toEqual([['offline', 'error']]);
	});

	it('does not show it twice when a snapshot brought it back meanwhile', async () => {
		const chat = chatWith(confirm('a'));
		await chat.answer(confirm('a'), async () => {
			chat.uiRequests = [confirm('a')];
			throw new Error('offline');
		});

		expect(chat.uiRequests.map((r) => r.id)).toEqual(['a']);
	});
});
