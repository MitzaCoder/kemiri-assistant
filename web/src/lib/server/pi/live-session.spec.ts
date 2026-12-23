import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '#lib/notifications';
import type { SubagentInfo, WireEvent } from '#lib/pi/types';

type Send = (message: (locale: 'en' | 'ro') => PushMessage) => Promise<void>;
const pushToAll = vi.fn<Send>(async () => {});
const clearPhones = vi.fn<Send>(async () => {});
vi.mock('#lib/server/push', () => ({ pushToAll, clearPhones }));

vi.mock('#lib/server/notes/vault', () => ({ vaultRoots: () => [] }));
vi.mock('./runtime', () => ({ thinkingLevelsOf: () => [], toModelRef: () => undefined }));

const { LiveSession } = await import('./live-session');

let n = 0;
const live = () =>
	new LiveSession({
		sessionId: `chat-${++n}`,
		sessionName: 'Morning',
		messages: [],
		subscribe: () => () => {}
	} as unknown as AgentSession);

/** A session whose events can be fed in, and whose snapshot fields are enough to read. */
function streamingLive() {
	type Event = Parameters<Parameters<AgentSession['subscribe']>[0]>[0];
	let listener: ((event: Event) => void) | undefined;
	const session = {
		sessionId: `chat-${++n}`,
		sessionName: 'Morning',
		messages: [],
		state: {},
		sessionManager: { getCwd: () => '/tmp', getBranch: () => [] },
		thinkingLevel: 'medium',
		model: undefined,
		isStreaming: false,
		isCompacting: false,
		getSteeringMessages: () => [],
		getFollowUpMessages: () => [],
		getContextUsage: () => undefined,
		subscribe: (l: (event: Event) => void) => {
			listener = l;
			return () => {};
		}
	};
	const chat = new LiveSession(session as unknown as AgentSession);
	return { chat, fire: (event: Event) => listener?.(event) };
}

const question = {
	title: 'Run a command?',
	message: 'rm old',
	check: { tool: 'bash', action: 'rm old', reasons: [{ code: 'deletes' as const }], sources: [] }
};

const childInfo: SubagentInfo = {
	id: 's1',
	title: 'Read the docs',
	task: 'Read them.',
	model: 'llama-swap/gemma',
	thinking: 'medium',
	status: 'running',
	startedAt: 1,
	workingMs: 1200,
	turns: 1,
	currentTool: 'read',
	activity: ['→ read docs.md']
};

beforeEach(() => {
	pushToAll.mockClear();
	clearPhones.mockClear();
});

describe('a question nobody is looking at', () => {
	it('is pushed, and its notification goes from the phones once it closes', async () => {
		const chat = live();
		const answer = chat.ui.ask(question);
		expect(pushToAll).toHaveBeenCalledTimes(1);
		const [id] = chat.ui.requests.map((r) => r.id);
		chat.ui.respond(id, { confirmed: false });
		expect(await answer).toBe('no');
		expect(clearPhones).toHaveBeenCalledTimes(1);
	});

	it('is neither pushed nor cleared while someone looks at the chat', async () => {
		const chat = live();
		chat.attend('viewer', true);
		const answer = chat.ui.ask(question);
		chat.ui.respond(chat.ui.requests[0].id, { confirmed: true });
		expect(await answer).toBe('once');
		expect(pushToAll).not.toHaveBeenCalled();
		expect(clearPhones).not.toHaveBeenCalled();
	});
});

describe("a chat's subagents", () => {
	it('are kept for the snapshot and streamed as one coalesced event', async () => {
		const { chat } = streamingLive();
		const seen: WireEvent[] = [];
		const stop = chat.watch((event) => seen.push(event));
		chat.setSubagents([childInfo]);
		expect(chat.snapshot().subagents).toEqual([childInfo]);
		await new Promise((resolve) => setTimeout(resolve, 120));
		expect(seen.filter((event) => event.type === 'subagents')).toMatchObject([
			{ type: 'subagents', subagents: [childInfo] }
		]);
		stop();
	});

	it('passes the child a guard question is about onto the request', async () => {
		const chat = live();
		const answer = chat.ui.ask({ ...question, subagentId: 's1' });
		const [request] = chat.ui.requests;
		expect(request).toMatchObject({ method: 'confirm', subagentId: 's1' });
		chat.ui.respond(request.id, { confirmed: true });
		expect(await answer).toBe('once');
	});
});

describe("a codemode script's calls", () => {
	it('are kept live with their status, and shown in the snapshot', () => {
		const { chat, fire } = streamingLive();
		fire({ type: 'tool_execution_start', toolCallId: 'C', toolName: 'codemode', args: {} });
		fire({
			type: 'tool_execution_start',
			toolCallId: 'C/1',
			toolName: 'bash',
			args: { command: 'ls' },
			parentToolCallId: 'C'
		});
		expect(chat.snapshot().nestedCalls).toMatchObject([
			{ id: 'C/1', name: 'bash', args: { command: 'ls' }, status: 'running' }
		]);

		fire({
			type: 'tool_execution_end',
			toolCallId: 'C/1',
			toolName: 'bash',
			result: { content: [{ type: 'text', text: 'ok' }] },
			isError: false,
			parentToolCallId: 'C'
		});
		expect(chat.snapshot().nestedCalls).toMatchObject([{ id: 'C/1', status: 'done' }]);
	});

	it('passes the call a guard question is about onto the request', async () => {
		const chat = live();
		const answer = chat.ui.ask({ ...question, toolCallId: 'C/1' });
		const [request] = chat.ui.requests;
		expect(request).toMatchObject({ method: 'confirm', toolCallId: 'C/1' });
		chat.ui.respond(request.id, { confirmed: true });
		expect(await answer).toBe('once');
	});
});
