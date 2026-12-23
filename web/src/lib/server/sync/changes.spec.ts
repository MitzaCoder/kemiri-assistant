import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { once, syncStore } from './changes';

// The box's directories: a scratch dir, so the store never opens the real
// sync.db. (changes.ts imports pi/box, which reads $app/env/private.) Hoisted
// factories touch no top-level variable: the scratch dir is made inside.
vi.mock('$app/env/private', () => ({ KEMIRI_ASSISTANT_AGENT_DIR: undefined, PI_CWD: undefined }));
vi.mock('#lib/server/pi/box', () => ({
	syncDir: path.join(mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-once-')), 'sync')
}));

describe('a change made offline', () => {
	it('runs once, whatever it made kept by its id and kind', async () => {
		let runs = 0;
		const run = () => {
			runs += 1;
			return 'made';
		};
		expect(await once('client-1', 'reminder', run)).toBe('made');
		expect(await once('client-1', 'reminder', run)).toBe('made');
		expect(runs).toBe(1);
		// Same id, other kind and other id, same kind: different changes.
		await expect(once('client-1', 'task', run)).resolves.toBe('made');
		await expect(once('client-2', 'reminder', run)).resolves.toBe('made');
		expect(runs).toBe(3);
		// Without an id, every send runs.
		await expect(once(undefined, 'reminder', run)).resolves.toBe('made');
		expect(runs).toBe(4);
	});

	it('keeps what it made so a retry gets it, alone in its db', async () => {
		await once('client-3', 'reminder', () => 'made');
		expect(syncStore().applied('client-3', 'reminder')).toBe('made');
	});

	// The bug `once()` had: it checked the id, then awaited, then recorded,
	// so two sends that arrived together both ran.
	it('claimed before it runs: sent twice at once, the second waits for the first', async () => {
		let runs = 0;
		let releaseFirst: (made: string) => void;
		const first = once('client-4', 'reminder', async () => {
			runs += 1;
			return new Promise<string>((resolve) => (releaseFirst = resolve));
		});
		await new Promise((resolve) => setTimeout(resolve));
		const second = once('client-4', 'reminder', () => {
			runs += 1;
			return 'made again';
		});
		releaseFirst!('made first');
		expect(await first).toBe('made first');
		expect(await second).toBe('made first');
		expect(runs).toBe(1);
	});

	it('known applied at the end of its run: an error leaves nothing, so a retry runs again', async () => {
		let runs = 0;
		const broken = () => {
			runs += 1;
			throw new Error('broken');
		};
		const works = () => {
			runs += 1;
			return 'made';
		};
		await expect(once('client-5', 'reminder', broken)).rejects.toThrow('broken');
		await expect(once('client-5', 'reminder', works)).resolves.toBe('made');
		expect(runs).toBe(2);
	});
});
