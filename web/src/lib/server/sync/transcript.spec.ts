import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import type { ImageContent, TextContent } from '#lib/pi/types';
import { MediaStore } from '#lib/server/media';
import { SUBAGENTS_ENTRY } from '#lib/pi/subagents';
import { readTranscript, childSessionFile, readSubagentTranscript } from './transcript';
import { fileRevision } from './version';

// One transparent pixel.
const PNG =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const usage = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
};

/** A chat on disk: a question with a photo, its answer, and a name. */
function chat() {
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-transcript-'));
	const manager = SessionManager.create(dir, path.join(dir, 'sessions'));
	manager.appendModelChange('llama-swap', 'gemma');
	manager.appendMessage({
		role: 'user',
		content: [
			{ type: 'text', text: 'Ce e în poză?' },
			{ type: 'image', mimeType: 'image/png', data: PNG }
		],
		timestamp: 1000
	});
	manager.appendMessage({
		role: 'assistant',
		content: [{ type: 'text', text: 'Un pixel.' }],
		api: 'openai-completions',
		provider: 'llama-swap',
		model: 'gemma',
		usage,
		stopReason: 'stop',
		timestamp: 2000
	});
	manager.appendSessionInfo('Poza');
	const media = new MediaStore(path.join(dir, 'chats'));
	const deps = { media, notes: ['/home/me/Notes'], thinkingLevels: async () => ['off' as const] };
	return { file: manager.getSessionFile()!, id: manager.getSessionId(), media, deps };
}

describe("a chat's copy for offline", () => {
	it('has what the snapshot shows, from the session file alone', async () => {
		const { file, id, deps } = chat();
		const copy = await readTranscript(file, deps);
		expect(copy).toMatchObject({
			id,
			name: 'Poza',
			notes: ['/home/me/Notes'],
			model: { provider: 'llama-swap', id: 'gemma' },
			thinkingLevels: ['off'],
			revision: await fileRevision(file)
		});
		expect(copy.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
		// The answer's end, from its entry, as snapshots carry it.
		expect(copy.messages[1]).toMatchObject({ role: 'assistant', endedAt: expect.any(Number) });
	});

	it('keeps images in the media store for the chat, leaving their ids', async () => {
		const { file, id, media, deps } = chat();
		const copy = await readTranscript(file, deps);
		const [text, image] = (copy.messages[0] as { content: (TextContent | ImageContent)[] }).content;
		expect(text).toEqual({ type: 'text', text: 'Ce e în poză?' });
		expect(image).toMatchObject({ type: 'image', mimeType: 'image/png', data: '' });
		const kept = (image as ImageContent).media!;
		expect(copy.media).toEqual([kept]);
		expect(media.get(kept)).toMatchObject({ mime: 'image/png', width: 1, height: 1 });
		// Deleting the chat lets go of it.
		await media.release(`chat:${id}`);
		expect(media.get(kept)).toBeUndefined();
	});

	it('names the same image the same way when read again', async () => {
		const { file, deps } = chat();
		const first = await readTranscript(file, deps);
		const again = await readTranscript(file, deps);
		expect(again.media).toEqual(first.media);
	});

	it("carries a codemode script's nested calls, and not their results", async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-transcript-'));
		const manager = SessionManager.create(dir, path.join(dir, 'sessions'));
		manager.appendMessage({
			role: 'assistant',
			content: [{ type: 'toolCall', id: 'C', name: 'codemode', arguments: {} }],
			api: 'openai-completions',
			provider: 'llama-swap',
			model: 'gemma',
			usage,
			stopReason: 'toolUse',
			timestamp: 2000
		});
		manager.appendMessage({
			role: 'toolResult',
			toolCallId: 'C',
			toolName: 'codemode',
			content: [{ type: 'text', text: 'Script completed' }],
			nestedCalls: {
				calls: [
					{ id: 'C/1', name: 'bash', arguments: { command: 'ls' }, status: 'ok', durationMs: 12 }
				],
				complete: true
			},
			isError: false,
			timestamp: 3000
		});
		const media = new MediaStore(path.join(dir, 'chats'));
		const copy = await readTranscript(manager.getSessionFile()!, {
			media,
			notes: [],
			thinkingLevels: async () => ['off']
		});
		expect(copy.messages.find((m) => m.role === 'toolResult')).toMatchObject({
			nestedCalls: {
				complete: true,
				calls: [{ id: 'C/1', name: 'bash', status: 'ok', durationMs: 12 }]
			}
		});
	});

	it('keeps each child\u2019s last record, so the panel draws them offline', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-transcript-'));
		const manager = SessionManager.create(dir, path.join(dir, 'sessions'));
		manager.appendMessage({ role: 'user', content: 'Start', timestamp: 0 });
		const record = (over: Record<string, unknown>) => ({
			id: 's1',
			title: 'Read docs',
			task: 'Read the docs.',
			model: 'llama-swap/gemma',
			thinking: 'medium',
			status: 'running',
			startedAt: 1,
			workingMs: 0,
			turns: 0,
			activity: [],
			parentToolCallId: 'C',
			sessionId: 'child-session',
			...over
		});
		manager.appendCustomEntry(SUBAGENTS_ENTRY, record({}));
		manager.appendCustomEntry(
			SUBAGENTS_ENTRY,
			record({
				status: 'done',
				endedAt: 2,
				workingMs: 900,
				turns: 1,
				activity: ['→ read x'],
				result: 'Done.'
			})
		);
		manager.appendCustomEntry(SUBAGENTS_ENTRY, record({ id: 's2', title: 'Write docs' }));
		const media = new MediaStore(path.join(dir, 'chats'));
		const copy = await readTranscript(manager.getSessionFile()!, {
			media,
			notes: [],
			thinkingLevels: async () => ['off']
		});
		expect(copy.subagents.map((s) => [s.id, s.status, s.result])).toEqual([
			['s1', 'done', 'Done.'],
			['s2', 'running', undefined]
		]);
	});

	it('finds a child\u2019s session from its parent record and reads it as it is', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-transcript-'));
		const parent = SessionManager.create(dir, path.join(dir, 'sessions'));
		parent.appendMessage({ role: 'user', content: 'Start', timestamp: 0 });
		const childrenDir = path.join(dir, 'subagents');
		const child = SessionManager.create(path.join(dir, 'workspace'), childrenDir);
		child.appendModelChange('llama-swap', 'gemma');
		child.appendMessage({ role: 'user', content: 'Read x', timestamp: 1000 });
		child.appendMessage({
			role: 'assistant',
			content: [{ type: 'text', text: 'Done.' }],
			api: 'openai-completions',
			provider: 'llama-swap',
			model: 'gemma',
			usage,
			stopReason: 'stop',
			timestamp: 2000
		});
		parent.appendCustomEntry(SUBAGENTS_ENTRY, {
			id: 's1',
			sessionId: child.getSessionId()
		});
		const file = childSessionFile(parent.getSessionFile()!, 's1', childrenDir, child.getCwd());
		expect(file).toBe(child.getSessionFile());
		expect(
			childSessionFile(parent.getSessionFile()!, 's9', childrenDir, child.getCwd())
		).toBeUndefined();
		const transcript = await readSubagentTranscript(file!);
		expect(transcript).toMatchObject({
			model: { provider: 'llama-swap', id: 'gemma' },
			thinkingLevel: 'off'
		});
		expect(transcript.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	});
});

describe("a tool result's widget cards in the offline copy", () => {
	it('keeps weather and artifact cards, like the snapshot shows them', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-transcript-'));
		const manager = SessionManager.create(dir, path.join(dir, 'sessions'));
		manager.appendMessage({
			role: 'assistant',
			content: [{ type: 'toolCall', id: 'C', name: 'artifact_check', arguments: { id: 'trip' } }],
			api: 'openai-completions',
			provider: 'llama-swap',
			model: 'gemma',
			usage,
			stopReason: 'toolUse',
			timestamp: 2000
		});
		manager.appendMessage({
			role: 'toolResult',
			toolCallId: 'C',
			toolName: 'artifact_check',
			content: [{ type: 'text', text: 'Build ok.' }],
			details: {
				widgets: [
					{ type: 'weather.now', temperature: 21 },
					{ type: 'artifact', id: 'trip', title: 'Trip', build: { id: 'b1', ok: true }, errors: 0 }
				]
			},
			isError: false,
			timestamp: 3000
		});
		const media = new MediaStore(path.join(dir, 'chats'));
		const copy = await readTranscript(manager.getSessionFile()!, {
			media,
			notes: [],
			thinkingLevels: async () => ['off']
		});
		const result = copy.messages.find((m) => m.role === 'toolResult') as {
			details?: { widgets?: { type: string }[] };
		};
		expect(result.details?.widgets?.map((w) => w.type)).toEqual(['weather.now', 'artifact']);
	});
});
