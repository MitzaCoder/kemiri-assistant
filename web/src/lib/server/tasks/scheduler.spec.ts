import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveSession } from '#lib/server/pi/live-session';

// The tasks live in a scratch in-memory database, never the box's own. The
// table is what `drizzle-kit push` builds from `#lib/server/db/schema`.
vi.mock('#lib/server/db', async () => {
	const { scheduledTask } = await import('#lib/server/db/schema');
	const Database = (await import('better-sqlite3')).default;
	const { drizzle } = await import('drizzle-orm/better-sqlite3');
	const client = new Database(':memory:');
	client.exec(`create table scheduled_task (
		id text primary key,
		title text not null,
		prompt text not null,
		run_at integer,
		cron text,
		session_id text,
		model_provider text,
		model_id text,
		thinking_level text,
		enabled integer default 1 not null,
		next_run_at integer,
		last_run_at integer,
		last_session_id text,
		last_status text,
		last_error text,
		created_at integer not null
	)`);
	return { db: drizzle(client, { schema: { scheduledTask } }) };
});

// The chats and notifications a run touches, without a real session.
const mocks = vi.hoisted(() => ({
	createSession: vi.fn(),
	prompt: vi.fn(),
	/** What `recordRun` throws on: the statuses whose recording fails. */
	failOn: new Set<string>(),
	error: undefined as Error | undefined
}));
vi.mock('#lib/server/pi/sessions', () => ({
	createSession: mocks.createSession,
	addChatTags: vi.fn(),
	getSession: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('#lib/server/pi/runtime', () => ({
	findModel: vi.fn().mockResolvedValue(true),
	getSettings: vi
		.fn()
		.mockResolvedValue({ uses: { tasks: { runs: { model: {}, thinkingLevel: 'off' } } } })
}));
vi.mock('#lib/server/pi/alerts', () => ({ announceTaskProblem: vi.fn() }));
// `recordRun` throwing is the point of these tests.
vi.mock('#lib/server/tasks/store', async (importOriginal) => ({
	...(await importOriginal<typeof import('./store')>()),
	recordRun: vi.fn().mockImplementation((...args: unknown[]) => {
		const run = args[1] as { lastStatus?: string } | undefined;
		if (mocks.error && mocks.failOn.has(run?.lastStatus ?? '')) throw mocks.error;
	})
}));

import { createTask } from './store';
import { isRunning, runTask } from './scheduler';

function fakeLive(): LiveSession {
	return {
		id: 'chat-1',
		session: { isStreaming: false, setSessionName: vi.fn(), prompt: mocks.prompt },
		emit: vi.fn()
	} as unknown as LiveSession;
}

describe('runTask', () => {
	beforeEach(() => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mocks.error = undefined;
		mocks.failOn.clear();
		mocks.prompt.mockResolvedValue(undefined);
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('survives a throw in recordRun once the run settled', async () => {
		vi.useFakeTimers();
		try {
			const task = createTask({
				title: 'T',
				prompt: 'P',
				sessionId: null,
				schedule: { kind: 'once', at: '2046-01-01T00:00' }
			});
			const live = fakeLive();
			mocks.createSession.mockResolvedValue(live);
			mocks.error = new Error('disk full');
			mocks.failOn.add('done');

			await runTask(task.id);
			await vi.runAllTimersAsync();

			// The chain had thrown, the error was logged rather than left
			// unhandled, and the task is not stuck as running.
			expect(console.error).toHaveBeenCalledWith(
				expect.stringContaining('Task'),
				expect.any(Error)
			);
			expect(isRunning(task.id)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});
