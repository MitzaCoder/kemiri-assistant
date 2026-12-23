import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artifactEvents } from './events';
import { ArtifactStore } from './store';

let agentDir: string;
let store: ArtifactStore;

beforeEach(() => {
	agentDir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-events-'));
	store = new ArtifactStore(agentDir);
	store.scaffold('a', { title: 'A' });
});

afterEach(() => {
	store.close();
	vi.useRealTimers();
});

const state = (key: string, value: unknown) => ({ artifact: 'a', key, value, version: 'v' });

describe('artifact events', () => {
	it('streams a state event', async () => {
		const controller = new AbortController();
		const stream = artifactEvents(store, 'a', controller.signal);
		const reader = stream.getReader();
		store.events.emit('state', state('done', true));
		const first = await reader.read();
		expect(new TextDecoder().decode(first.value)).toContain('event: state');
		await reader.cancel();
	});

	it('does not write into a closed controller when the heartbeat fires', async () => {
		vi.useFakeTimers();
		const controller = new AbortController();
		const stream = artifactEvents(store, 'a', controller.signal);
		const reader = stream.getReader();
		store.events.emit('state', state('done', true));
		await reader.read();
		await reader.cancel();
		expect(store.events.listenerCount('state')).toBe(0);
		// The old bug: the 20 s heartbeat then enqueued into the closed controller
		// and took the whole server down with ERR_INVALID_STATE.
		expect(() => vi.advanceTimersByTime(60_000)).not.toThrow();
		expect(() => store.events.emit('state', state('done', false))).not.toThrow();
	});

	it('drops the listeners and the heartbeat when the request aborts', () => {
		vi.useFakeTimers();
		const controller = new AbortController();
		artifactEvents(store, 'a', controller.signal);
		expect(store.events.listenerCount('state')).toBeGreaterThan(0);
		controller.abort();
		expect(store.events.listenerCount('state')).toBe(0);
		expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
	});
});
