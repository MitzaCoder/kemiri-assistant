import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBuild, revisionOfDirs, type ArtifactBuildResult } from './build-api';

describe('the runtime, kit and build pipeline revision', () => {
	it('changes with the content under the directories it hashes', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-revision-'));
		writeFileSync(path.join(dir, 'runtime.ts'), 'one\n');
		const first = revisionOfDirs([dir]);
		expect(revisionOfDirs([dir])).toBe(first);
		writeFileSync(path.join(dir, 'runtime.ts'), 'two\n');
		expect(revisionOfDirs([dir])).not.toBe(first);
		writeFileSync(path.join(dir, 'extra.ts'), 'one\n');
		expect(revisionOfDirs([dir])).not.toBe(first);
	});

	it('leaves test files out, so editing one does not force a rebuild', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-revision-test-'));
		writeFileSync(path.join(dir, 'runtime.ts'), 'one\n');
		const first = revisionOfDirs([dir]);
		writeFileSync(path.join(dir, 'runtime.spec.ts'), 'test\n');
		expect(revisionOfDirs([dir])).toBe(first);
	});
});

// The real child-process build: a `node` worker with Vite and Tailwind.
describe('the child-process build', () => {
	it('builds an artifact through the worker', async () => {
		const agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-build-api-'));
		const dir = path.join(agentDir, 'artifacts', 'demo');
		mkdirSync(path.join(dir, 'data'), { recursive: true });
		writeFileSync(path.join(dir, 'artifact.json'), '{"title":"Demo","offline":true}\n');
		writeFileSync(path.join(dir, 'App.svelte'), '<h1>worker demo</h1>\n');
		writeFileSync(path.join(dir, 'data', 'places.json'), '[]\n');

		const build = await loadBuild();
		expect(build).toBeDefined();
		// The built server may be started from any directory (a service starts it
		// from `/`), so the worker must resolve from this module and run in the
		// checkout, not in whatever cwd the server got.
		const original = process.cwd();
		const away = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-build-api-cwd-'));
		let result: ArtifactBuildResult;
		try {
			process.chdir(away);
			result = await build!.buildFrame({ artifactDir: dir });
		} finally {
			process.chdir(original);
		}
		expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
		expect(result.ok).toBe(true);
		expect(result.html).toContain('worker demo');
	}, 180_000);
});
