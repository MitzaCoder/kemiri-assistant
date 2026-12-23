import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insideScripts, interpreterFor, refreshPrompt, runRefresh, runScript } from './refresh';
import { ArtifactStore, refreshHash } from './store';

let agentDir: string;
let store: ArtifactStore;

beforeEach(() => {
	agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-refresh-'));
	store = new ArtifactStore(agentDir);
	store.scaffold('a', { title: 'A' });
	writeFileSync(
		path.join(store.folder('a'), 'artifact.json'),
		JSON.stringify({
			title: 'A',
			refresh: { schedule: '0 7 * * *', script: 'scripts/refresh.py', prompt: 'Rebuild it.' }
		})
	);
	writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'print(1)\n');
});

afterEach(() => store.close());

const approvedHash = () => refreshHash(store.folder('a'), store.manifest('a').manifest!);

describe('refresh', () => {
	it('tells the interpreter by the script’s extension', () => {
		expect(interpreterFor('scripts/refresh.py')).toBe('python3');
		expect(interpreterFor('scripts/x.sh')).toBe('bash');
		expect(interpreterFor('scripts/x.mjs')).toBe('node');
		expect(() => interpreterFor('scripts/refresh.rb')).toThrow();
	});

	it('refuses to run before the user approves exactly this config', async () => {
		let ran = false;
		const outcome = await runRefresh(store, 'a', {
			runScript: async () => {
				ran = true;
				return { ok: true, output: 'done' };
			}
		});
		expect(outcome.ok).toBe(false);
		expect(outcome.summary).toMatch(/approve/i);
		expect(ran).toBe(false);
		expect(store.lastRefresh('a')?.ok).toBe(false);
	});

	it('runs the approved script and passes its output into the agent prompt', async () => {
		store.approveRefresh('a', approvedHash());
		let scriptOutput = '';
		const outcome = await runRefresh(store, 'a', {
			runScript: async () => ({ ok: true, output: 'made 3 rows' }),
			startAgent: async (input) => {
				scriptOutput = input.scriptOutput;
				return 'chat-1';
			}
		});
		expect(outcome.ok).toBe(true);
		expect(outcome.summary).toContain('chat-1');
		expect(scriptOutput).toContain('made 3 rows');
		expect(refreshPrompt('a', 'A', 'Rebuild it.', scriptOutput)).toContain('made 3 rows');
		expect(store.lastRefresh('a')).toMatchObject({ ok: true });
		expect(store.chatsOf('a')).toEqual([]);
	});

	it('a changed script needs a new approval', async () => {
		store.approveRefresh('a', approvedHash());
		writeFileSync(path.join(store.folder('a'), 'scripts', 'refresh.py'), 'print(2)\n');
		const outcome = await runRefresh(store, 'a', {
			runScript: async () => ({ ok: true, output: 'x' })
		});
		expect(outcome.ok).toBe(false);
	});

	it('records a failed script and does not start the agent', async () => {
		store.approveRefresh('a', approvedHash());
		let started = false;
		const outcome = await runRefresh(store, 'a', {
			runScript: async () => ({ ok: false, output: 'boom' }),
			startAgent: async () => {
				started = true;
				return 'chat-1';
			}
		});
		expect(outcome.ok).toBe(false);
		expect(outcome.summary).toContain('boom');
		expect(started).toBe(false);
	});

	it('refuses a script that escapes scripts/', () => {
		expect(insideScripts(store.folder('a'), 'scripts/refresh.py')).toBeTruthy();
		expect(insideScripts(store.folder('a'), '../evil.py')).toBeUndefined();
		expect(insideScripts(store.folder('a'), '/etc/passwd')).toBeUndefined();
		expect(insideScripts(store.folder('a'), 'App.svelte')).toBeUndefined();
	});
});

it.skipIf(process.platform !== 'linux' || spawnSync('bwrap', ['--version']).status !== 0)(
	'cannot see a server secret from an approved refresh',
	async () => {
		const secret = path.join(agentDir, 'secret');
		writeFileSync(secret, 'fake-secret');
		const dir = store.folder('a');
		writeFileSync(
			path.join(dir, 'scripts', 'probe.sh'),
			`test ! -e '${secret}' && test -z "$FAKE_SECRET" && echo isolated`
		);
		const previous = process.env.FAKE_SECRET;
		process.env.FAKE_SECRET = 'fake-secret';
		try {
			expect(await runScript(dir, 'scripts/probe.sh')).toEqual({ ok: true, output: 'isolated' });
		} finally {
			if (previous === undefined) delete process.env.FAKE_SECRET;
			else process.env.FAKE_SECRET = previous;
		}
	}
);
