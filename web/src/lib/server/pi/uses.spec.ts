import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelUseStore } from './uses';

let stores: ModelUseStore[] = [];
afterEach(() => {
	for (const store of stores) store.close();
	stores = [];
});

function open(file = ':memory:') {
	const store = new ModelUseStore(file);
	stores.push(store);
	return store;
}

const none = { model: null, thinkingLevel: null };
const qwen = { provider: 'llama-swap', id: 'qwen' };

describe('model uses', () => {
	it('follow the chats until something is picked', () => {
		expect(open().all()).toEqual({
			tasks: none,
			checkins: none,
			triage: none,
			drafts: none,
			guard: none,
			speech: none,
			subagents: none
		});
	});

	it('change only what the patch names, and go back to following on null', () => {
		const store = open();
		store.set('triage', { model: qwen });
		store.set('triage', { thinkingLevel: 'minimal' });
		expect(store.all().triage).toEqual({ model: qwen, thinkingLevel: 'minimal' });
		expect(store.all().drafts).toEqual(none);

		store.set('triage', { model: null });
		expect(store.all().triage).toEqual({ model: null, thinkingLevel: 'minimal' });
	});

	it('are kept in their file', () => {
		const file = path.join(
			mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-uses-')),
			'model-uses.db'
		);
		open(file).set('tasks', { model: qwen, thinkingLevel: 'high' });
		expect(open(file).all().tasks).toEqual({ model: qwen, thinkingLevel: 'high' });
	});
});
