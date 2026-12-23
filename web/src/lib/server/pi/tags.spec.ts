import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TagStore, tagStore } from './tags';

let stores: TagStore[] = [];
afterEach(() => {
	for (const store of stores) store.close();
	stores = [];
});

function open() {
	const store = new TagStore(':memory:');
	stores.push(store);
	return store;
}

describe('chat tags', () => {
	it('are set, added to and forgotten per chat, normalized and sorted', () => {
		const store = open();
		expect(store.set('a', ['Work', 'check-in', 'work'])).toEqual(['check-in', 'work']);
		expect(store.add('a', ['#Home', 'work'])).toEqual(['check-in', 'home', 'work']);
		store.set('b', ['task']);
		expect(store.all()).toEqual(
			new Map([
				['a', ['check-in', 'home', 'work']],
				['b', ['task']]
			])
		);
		expect(store.set('a', [])).toEqual([]);
		store.forget('b');
		expect(store.all()).toEqual(new Map());
	});

	it('open once per directory, in its tags.db', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-chats-'));
		const store = tagStore(dir);
		expect(tagStore(dir)).toBe(store);
		store.set('x', ['one']);
		expect(new TagStore(path.join(dir, 'tags.db')).of('x')).toEqual(['one']);
	});
});
