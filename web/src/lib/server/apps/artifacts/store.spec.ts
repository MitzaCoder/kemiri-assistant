import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore, refreshHash } from './store';

let agentDir: string;
let store: ArtifactStore;

beforeEach(() => {
	agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-artifacts-'));
	store = new ArtifactStore(agentDir);
});

afterEach(() => store.close());

describe('ArtifactStore', () => {
	it('scaffolds, lists and details an artifact', async () => {
		store.scaffold('prague', { title: 'Prague', description: '3–5 May', icon: 'plane' });
		expect(store.exists('prague')).toBe(true);
		const summary = store.summary('prague')!;
		expect(summary.title).toBe('Prague');
		expect(summary.build).toBeNull();
		expect(summary.offline).toBe(true);
		const detail = await store.detail('prague');
		expect(detail?.connect).toEqual([]);
		expect(detail?.errors).toEqual([]);
	});

	it('refuses ids that could escape the folder', () => {
		for (const id of ['../x', 'a/b', 'UPPER', '', 'x'.repeat(49)])
			expect(store.exists(id)).toBe(false);
		expect(() => store.scaffold('../evil', { title: 'x' })).toThrow();
	});

	it('keeps state server-owned and versions it', () => {
		store.scaffold('a', { title: 'A' });
		const empty = store.readState('a');
		const set = store.setState('a', 'done', ['x'], 'phone');
		expect(set.values).toEqual({ done: ['x'] });
		expect(set.version).not.toBe(empty.version);
		expect(store.readState('a').values).toEqual({ done: ['x'] });
		const cleared = store.setState('a', 'done', null);
		expect(cleared.values).toEqual({});
	});

	it('reads data files with a content version', async () => {
		store.scaffold('a', { title: 'A' });
		writeFileSync(path.join(store.folder('a'), 'data', 'places.json'), '{"n":1}');
		expect(store.dataNames('a')).toEqual(['places']);
		const data = await store.readData('a', 'places');
		expect(data?.value).toEqual({ n: 1 });
		expect(typeof data?.version).toBe('string');
	});

	it('records approvals per host and clears them', () => {
		store.scaffold('a', { title: 'A' });
		writeManifest(store, 'a', { title: 'A', connect: ['api.example.com', 'other.example.com'] });
		expect(store.pending('a').connect).toEqual(['api.example.com', 'other.example.com']);
		store.approve('a', 'connect', 'api.example.com', true);
		expect(store.isApproved('a', 'connect', 'api.example.com')).toBe(true);
		expect(store.pending('a').connect).toEqual(['other.example.com']);
		store.approve('a', 'connect', 'api.example.com', false);
		expect(store.isApproved('a', 'connect', 'api.example.com')).toBe(false);
		expect(store.approvedLinkHosts('a')).toEqual([]);
		store.approve('a', 'link', 'news.example.com', true);
		expect(store.approvedLinkHosts('a')).toEqual(['news.example.com']);
	});

	it('ties a refresh approval to the schedule, script content and prompt', () => {
		store.scaffold('a', { title: 'A' });
		writeManifest(store, 'a', {
			title: 'A',
			refresh: { schedule: '0 7 * * *', script: 'scripts/refresh.py', prompt: 'Refresh it.' }
		});
		writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'print(1)\n');
		const manifest = store.manifest('a').manifest!;
		const hash = refreshHash(store.folder('a'), manifest);
		expect(store.refreshApproved('a', hash)).toBe(false);
		store.approveRefresh('a', hash);
		expect(store.refreshApproved('a', hash)).toBe(true);
		expect(store.pending('a').refresh).toBe(false);

		// Changing the script's content invalidates the approval.
		writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'print(2)\n');
		const changed = refreshHash(store.folder('a'), store.manifest('a').manifest!);
		expect(changed).not.toBe(hash);
		expect(store.refreshApproved('a', changed)).toBe(false);
		expect(store.pending('a').refresh).toBe(true);
	});

	it('keeps runtime errors bounded and newest first', () => {
		store.scaffold('a', { title: 'A' });
		for (let i = 0; i < 25; i++) store.addRuntimeError('a', `error ${i}`, 'stack');
		const errors = store.runtimeErrors('a');
		expect(errors).toHaveLength(20);
		expect(errors[0].message).toBe('error 24');
	});

	it('ties each runtime error to the build it came from', () => {
		store.scaffold('a', { title: 'A' });
		store.setBuild('a', { id: 'b1', ok: true, errors: [] });
		store.addRuntimeError('a', 'stale');
		// A newer build: the old build's error is not reported against it.
		store.setBuild('a', { id: 'b2', ok: true, errors: [] });
		expect(store.runtimeErrors('a')).toEqual([]);
		store.addRuntimeError('a', 'fresh');
		expect(store.runtimeErrors('a').map((e) => e.message)).toEqual(['fresh']);
		// A page that names its build is tied there even if the build has moved on.
		store.addRuntimeError('a', 'named', undefined, 'b1');
		expect(store.runtimeErrors('a').map((e) => e.message)).toEqual(['fresh']);
		expect(store.runtimeErrors('a', 'b1').map((e) => e.message)).toEqual(['named', 'stale']);
	});

	it('records builds and their errors', () => {
		store.scaffold('a', { title: 'A' });
		store.setBuild('a', {
			id: 'b1',
			ok: false,
			errors: [{ file: 'App.svelte', line: 1, column: 2, message: 'bad' }]
		});
		expect(store.build('a')).toEqual({ id: 'b1', ok: false, at: expect.any(Number) });
		expect(store.buildErrors('a')[0].message).toBe('bad');
		expect(store.buildVersion('a')).toBe('b1');
	});

	it('records the runtime/kit/pipeline revision a build used', () => {
		store.scaffold('a', { title: 'A' });
		expect(store.buildPipeline('a')).toBeNull();
		store.setBuild('a', { id: 'b1', ok: true, errors: [], pipeline: 'rev-1' });
		expect(store.buildPipeline('a')).toBe('rev-1');
		store.setBuild('a', { id: 'b2', ok: true, errors: [], pipeline: 'rev-2' });
		expect(store.buildPipeline('a')).toBe('rev-2');
	});

	it('moves a deleted artifact to the trash', () => {
		store.scaffold('a', { title: 'A' });
		store.moveToTrash('a');
		expect(store.exists('a')).toBe(false);
		expect(store.list()).toEqual([]);
	});

	it('links the chats that worked on an artifact, newest first', () => {
		store.scaffold('a', { title: 'A' });
		store.recordChat('a', 'chat-1', 1);
		store.recordChat('a', 'chat-2', 2);
		expect(store.chatsOf('a').map((c) => c.id)).toEqual(['chat-2', 'chat-1']);
		store.forgetChat('chat-2');
		expect(store.chatsOf('a').map((c) => c.id)).toEqual(['chat-1']);
	});

	it('gives the refresh script’s source for the approval dialog, truncating a long one', async () => {
		store.scaffold('a', { title: 'A' });
		writeManifest(store, 'a', {
			title: 'A',
			refresh: { schedule: '0 7 * * *', script: 'scripts/refresh.py', prompt: 'Refresh it.' }
		});
		writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'print(1)\n');
		let detail = await store.detail('a');
		expect(detail?.refresh?.scriptSource).toBe('print(1)\n');
		expect(detail?.refresh?.scriptTruncated).toBe(false);

		writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'x'.repeat(25 * 1024));
		detail = await store.detail('a');
		expect(detail?.refresh?.scriptSource).toHaveLength(20 * 1024);
		expect(detail?.refresh?.scriptTruncated).toBe(true);
	});

	it('never reads a refresh script whose path escapes scripts/', async () => {
		store.scaffold('a', { title: 'A' });
		writeManifest(store, 'a', {
			title: 'A',
			refresh: { schedule: '0 7 * * *', script: '../../secret.txt', prompt: 'x' }
		});
		writeFileSync(path.join(agentDir, 'secret.txt'), 'top secret');
		const detail = await store.detail('a');
		expect(detail?.refresh?.scriptSource).toBeNull();
		expect(detail?.refresh?.scriptTruncated).toBe(false);
	});

	it('announces a state file Kemiri edited, but not the server’s own write', () => {
		store.scaffold('a', { title: 'A' });
		const events: { key: string; value: unknown; by?: string }[] = [];
		store.events.on('state', (event) => events.push(event));
		store.setState('a', 'done', true, 'phone');
		expect(events).toEqual([
			{ artifact: 'a', key: 'done', value: true, version: expect.any(String), by: 'phone' }
		]);
		// The watcher sees the server's own write; it must not echo it.
		store.externalStateChange('a', 'done');
		expect(events).toHaveLength(1);
		// the assistant editing state with its tools is announced, with no `by`.
		writeFileSync(path.join(store.folder('a'), 'state', 'done.json'), 'false\n');
		store.externalStateChange('a', 'done');
		expect(events).toHaveLength(2);
		expect(events[1]).toMatchObject({ artifact: 'a', key: 'done', value: false });
		expect(events[1].by).toBeUndefined();
		expect(store.readState('a').values).toEqual({ done: false });
	});

	it('lists data and public files with versions for offline prefetch', () => {
		store.scaffold('a', { title: 'A' });
		writeFileSync(path.join(store.folder('a'), 'data', 'places.json'), '[]');
		writeFileSync(path.join(store.folder('a'), 'public', 'img.png'), 'x');
		mkdirSync(path.join(store.folder('a'), 'public', 'sub'), { recursive: true });
		writeFileSync(path.join(store.folder('a'), 'public', 'sub', 'p.pdf'), 'y');
		expect(store.dataVersionSync('a', 'places')).toMatch(/^\d+-\d+$/);
		expect(store.dataVersionSync('a', 'missing')).toBeUndefined();
		expect(store.publicFiles('a').map((file) => file.path)).toEqual(['img.png', 'sub/p.pdf']);
		expect(store.publicFiles('a')[0].version).toMatch(/^\d+-\d+$/);
	});
});

function writeManifest(store: ArtifactStore, id: string, value: unknown) {
	mkdirSync(store.folder(id), { recursive: true });
	writeFileSync(path.join(store.folder(id), 'artifact.json'), JSON.stringify(value));
}
