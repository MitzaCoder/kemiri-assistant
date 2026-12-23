import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BuildModule } from './build-api';
import {
	classify,
	handleChange,
	ignored,
	needsBuild,
	rebuild,
	reconcile,
	silent,
	watchArtifacts
} from './rebuild';
import { ArtifactStore } from './store';

const mockBuild: BuildModule = {
	async buildFrame({ artifactDir }) {
		return {
			ok: true,
			html: `<h1>${path.basename(artifactDir)}</h1>`,
			diagnostics: [],
			durationMs: 0
		};
	},
	async buildExport() {
		return { ok: true, html: '<html></html>', diagnostics: [], durationMs: 0 };
	}
};

describe('what the watcher makes of a change', () => {
	it('only ignores the version history, keeping an artifact’s own build/ and state/ sources', () => {
		expect(ignored('trip/.git/HEAD')).toBe(true);
		expect(ignored('trip/.git')).toBe(true);
		expect(ignored('trip/build/App.svelte')).toBe(false);
		expect(ignored('trip/state/done.json')).toBe(false);
	});

	it('classifies data, state, manifest and source changes', () => {
		expect(classify('trip/data/places.json')).toEqual({
			id: 'trip',
			change: { kind: 'data', name: 'places' }
		});
		expect(classify('trip/state/done.json')).toEqual({
			id: 'trip',
			change: { kind: 'state', key: 'done' }
		});
		expect(classify('trip/artifact.json')).toEqual({ id: 'trip', change: { kind: 'manifest' } });
		expect(classify('trip/App.svelte')).toEqual({ id: 'trip', change: { kind: 'build' } });
		expect(classify('trip/build/output.js')).toEqual({ id: 'trip', change: { kind: 'build' } });
		expect(classify('trip/public/x.png')).toBeUndefined();
	});

	it('does not classify anything under state/, data/, scripts/ or public/', () => {
		for (const path of [
			'trip/state/done.json.tmp-123',
			'trip/state/nested/done.json',
			'trip/state/notes.txt',
			'trip/data/places.json.tmp-123',
			'trip/data/nested/places.json',
			'trip/scripts/refresh.py',
			'trip/scripts/refresh.py.tmp-123',
			'trip/public/img.png',
			'trip/public/sub/img.png'
		])
			expect(classify(path), path).toBeUndefined();
	});

	it('leaves the version history and an atomic write alone', () => {
		expect(silent('trip/.git/info/exclude')).toBe(true);
		expect(silent('trip/.git/index')).toBe(true);
		expect(silent('trip/state/done.json.tmp-123')).toBe(true);
		expect(silent('trip/data/places.json.tmp-123')).toBe(true);
		expect(silent('trip/App.svelte')).toBe(false);
		expect(silent('trip/scripts/refresh.py')).toBe(false);
	});
});

describe('what the watcher does with a path', () => {
	it('does not schedule a rebuild for the version history, temp files, scripts or public files', () => {
		const agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-watch-'));
		const store = new ArtifactStore(agentDir);
		store.scaffold('trip', { title: 'Trip' });
		const scheduled: string[] = [];
		const schedule = (id: string) => scheduled.push(id);
		for (const relative of [
			'trip/.git/info/exclude',
			'trip/.git/index',
			'trip/.git/HEAD',
			'trip/state/filters.json.tmp-123',
			'trip/data/listings.json.tmp-123',
			'trip/scripts/raw/search.json',
			'trip/public/ticket.pdf'
		])
			handleChange(store, relative, schedule);
		expect(scheduled).toEqual([]);
		handleChange(store, 'trip/App.svelte', schedule);
		expect(scheduled).toEqual(['trip']);
		handleChange(store, 'trip', schedule);
		expect(scheduled).toEqual(['trip', 'trip']);
	});
});

describe('the startup reconciliation', () => {
	let agentDir: string;
	let store: ArtifactStore;
	beforeEach(() => {
		agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-reconcile-'));
		store = new ArtifactStore(agentDir);
	});

	it('builds an artifact that was never built, then leaves it alone', async () => {
		store.scaffold('a', { title: 'A' });
		expect(needsBuild(store, 'a')).toBe(true);
		expect(await reconcile(store, mockBuild)).toEqual(['a']);
		expect(store.build('a')?.ok).toBe(true);
		expect(needsBuild(store, 'a')).toBe(false);
		expect(await reconcile(store, mockBuild)).toEqual([]);
	});

	it('rebuilds when a source changed, but not when only data did', async () => {
		store.scaffold('a', { title: 'A' });
		writeFileSync(path.join(store.folder('a'), 'data', 'places.json'), '[]');
		await reconcile(store, mockBuild);
		const future = (Date.now() + 5000) / 1000;
		utimesSync(path.join(store.folder('a'), 'data', 'places.json'), future, future);
		expect(needsBuild(store, 'a')).toBe(false);
		utimesSync(path.join(store.folder('a'), 'App.svelte'), future, future);
		expect(needsBuild(store, 'a')).toBe(true);
		expect(await reconcile(store, mockBuild)).toEqual(['a']);
	});

	it('picks up an artifact created after the store was made', async () => {
		expect(store.list()).toEqual([]);
		store.scaffold('later', { title: 'Later' });
		expect(await reconcile(store, mockBuild)).toEqual(['later']);
		expect(store.build('later')?.ok).toBe(true);
	});

	it('creates the root before watching it', () => {
		rmSync(store.root, { recursive: true, force: true });
		expect(existsSync(store.root)).toBe(false);
		const watch = watchArtifacts(store, mockBuild);
		expect(existsSync(store.root)).toBe(true);
		watch.stop();
	});
});

describe('the runtime, kit and pipeline revision', () => {
	let agentDir: string;
	let store: ArtifactStore;
	beforeEach(() => {
		agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-pipeline-'));
		store = new ArtifactStore(agentDir);
	});

	it('records the pipeline revision with each build', async () => {
		store.scaffold('a', { title: 'A' });
		await rebuild(store, 'a', mockBuild, 'rev-1');
		expect(store.buildPipeline('a')).toBe('rev-1');
	});

	it('needs a build when the stored revision is older, not when it matches', async () => {
		store.scaffold('a', { title: 'A' });
		await rebuild(store, 'a', mockBuild, 'rev-1');
		expect(needsBuild(store, 'a', 'rev-1')).toBe(false);
		expect(needsBuild(store, 'a', 'rev-2')).toBe(true);
	});

	it('rebuilds an artifact built by an older pipeline, once, without a source change', async () => {
		store.scaffold('a', { title: 'A' });
		expect(await reconcile(store, mockBuild)).toEqual(['a']);
		expect(needsBuild(store, 'a')).toBe(false);
		// Pretend the last build came from an older runtime/kit/build pipeline.
		store.setBuild('a', { id: store.build('a')!.id, ok: true, errors: [], pipeline: 'older' });
		expect(needsBuild(store, 'a')).toBe(true);
		expect(await reconcile(store, mockBuild)).toEqual(['a']);
		expect(needsBuild(store, 'a')).toBe(false);
		expect(await reconcile(store, mockBuild)).toEqual([]);
	});
});
