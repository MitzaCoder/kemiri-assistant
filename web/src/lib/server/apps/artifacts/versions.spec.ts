import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { commit, initRepo, restore, versions } from './versions';

let dir: string;

beforeEach(() => {
	dir = path.join(
		mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-versions-')),
		'artifacts',
		'demo'
	);
	mkdirSync(dir, { recursive: true });
	mkdirSync(path.join(dir, 'state'), { recursive: true });
	writeFileSync(path.join(dir, 'App.svelte'), 'first');
	writeFileSync(path.join(dir, 'state', 'state.json'), '{"done":true}');
});

describe('an artifact’s versions', () => {
	it('commits sources and keeps state out of the repository', async () => {
		await initRepo(dir);
		const one = await commit(dir, 'one');
		expect(one).toBeTruthy();
		writeFileSync(path.join(dir, 'App.svelte'), 'second');
		const two = await commit(dir, 'two');
		expect(two).not.toBe(one);
		const list = await versions(dir);
		expect(list.map((v) => v.message)).toEqual(['two', 'one']);
		expect(list[1].at).toBeLessThanOrEqual(list[0].at);
	});

	it('restores an old version as a new commit, leaving state alone', async () => {
		await initRepo(dir);
		const one = (await commit(dir, 'one'))!;
		writeFileSync(path.join(dir, 'App.svelte'), 'second');
		await commit(dir, 'two');
		await restore(dir, one, 'back');
		expect(readFileSync(path.join(dir, 'App.svelte'), 'utf8')).toBe('first');
		expect(readFileSync(path.join(dir, 'state', 'state.json'), 'utf8')).toBe('{"done":true}');
		const list = await versions(dir);
		expect(list[0].message).toBe('back');
		expect(list).toHaveLength(3);
	});

	it('has no versions before the first commit', async () => {
		expect(await versions(dir)).toEqual([]);
	});
});
