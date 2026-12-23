import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { artifactsApp, misplacedFiles } from './index';

let agentDir: string;

beforeEach(() => {
	agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-artifact-paths-'));
});

describe('misplaced artifact files', () => {
	it('warns about a write under the workspace and a nested id folder', () => {
		const app = artifactsApp(agentDir);
		const store = app.store();
		store.scaffold('demo', { title: 'Demo' });
		const cwd = path.join(agentDir, 'workspace');
		expect(misplacedFiles(store, cwd, 'demo')).toEqual([]);

		mkdirSync(path.join(cwd, 'agent', 'artifacts', 'demo'), { recursive: true });
		const stray = misplacedFiles(store, cwd, 'demo');
		expect(stray).toHaveLength(1);
		expect(stray[0]).toContain(path.join(cwd, 'agent', 'artifacts', 'demo'));

		mkdirSync(path.join(store.folder('demo'), 'demo'), { recursive: true });
		expect(misplacedFiles(store, cwd, 'demo')).toHaveLength(2);
	});
});
