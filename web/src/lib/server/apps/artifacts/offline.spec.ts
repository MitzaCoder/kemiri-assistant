import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ArtifactsData } from '#lib/sync/types';
import { artifactsApp } from './index';

let agentDir: string;

beforeEach(() => {
	agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-artifacts-offline-'));
});

describe('the artifacts offline dataset', () => {
	it('lists each artifact with what to prefetch, without the page itself', async () => {
		const app = artifactsApp(agentDir);
		const store = app.store();
		store.scaffold('prague', { title: 'Prague' });
		writeFileSync(path.join(store.folder('prague'), 'data', 'places.json'), '[]');
		writeFileSync(path.join(store.folder('prague'), 'public', 'map.png'), 'x');
		store.setState('prague', 'done', true, 'phone');

		const data = (await app.offline!.read!()) as ArtifactsData;
		expect(data.artifacts).toHaveLength(1);
		const entry = data.artifacts[0];
		expect(entry.id).toBe('prague');
		expect(entry.title).toBe('Prague');
		expect(entry.data).toEqual([{ name: 'places', version: expect.stringMatching(/^\d+-\d+$/) }]);
		expect(entry.stateVersion).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(entry.public).toEqual([
			{ path: 'map.png', version: expect.stringMatching(/^\d+-\d+$/) }
		]);
		expect(entry.build).toBeNull();
	});
});
