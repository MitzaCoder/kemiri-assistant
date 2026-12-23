import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { AssistantMessage, ToolResultMessage } from '#lib/pi/types';
import AssistantTurn from './AssistantTurn.svelte';

const usage = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
};

const message: AssistantMessage = {
	role: 'assistant',
	content: [{ type: 'toolCall', id: 'C', name: 'codemode', arguments: {} }],
	api: 'openai-completions',
	provider: 'llama-swap',
	model: 'gemma',
	usage,
	stopReason: 'toolUse',
	timestamp: 1
};

/** A codemode result with a card and a nested call, as the guard's parallel change keeps them. */
const result: ToolResultMessage = {
	role: 'toolResult',
	toolCallId: 'C',
	toolName: 'codemode',
	content: [{ type: 'text', text: 'Script completed' }],
	details: {
		widgets: [
			{
				type: 'image',
				image: { media: 'a'.repeat(32), mime: 'image/png', size: 1, name: 'shot.png' }
			}
		]
	},
	nestedCalls: {
		calls: [{ id: 'C/1', name: 'bash', arguments: { command: 'ls' }, status: 'ok', durationMs: 5 }],
		complete: true
	},
	isError: false,
	timestamp: 2
};

describe('AssistantTurn', () => {
	it('keeps the stopped provider response in closed details', () => {
		const { body } = render(AssistantTurn, {
			props: {
				messages: [
					{ ...message, content: [], stopReason: 'error', errorMessage: '{"code":"ECONNREFUSED"}' }
				],
				streaming: false,
				results: new Map(),
				runningTools: {},
				modelName: () => 'test',
				cwd: '/tmp',
				notes: []
			}
		});
		expect(body).toContain('Cannot reach the model server');
		expect(body).toMatch(/<details(?![^>]*open)[^>]*>.*ECONNREFUSED.*<\/details>/s);
		expect(body.split('<details')[0]).not.toContain('ECONNREFUSED');
	});

	it("draws a non-bash tool result's cards and its script's calls", () => {
		const { body } = render(AssistantTurn, {
			props: {
				messages: [message],
				streaming: false,
				results: new Map([['C', result]]),
				runningTools: {},
				modelName: () => 'test',
				cwd: '/tmp',
				notes: []
			}
		});

		expect(body).toContain('image-card');
		expect(body).toContain('Script calls');
		expect(body).toContain('ls');
	});
});

describe('AssistantTurn history', () => {
	it('draws a past artifact card as a tile', () => {
		const artifactCall: AssistantMessage = {
			...message,
			content: [{ type: 'toolCall', id: 'A', name: 'artifact_check', arguments: { id: 'trip' } }]
		};
		const artifactResult: ToolResultMessage = {
			role: 'toolResult',
			toolCallId: 'A',
			toolName: 'artifact_check',
			content: [{ type: 'text', text: 'Build ok.' }],
			details: {
				widgets: [
					{
						type: 'artifact',
						id: 'trip',
						title: 'Prague trip',
						build: { id: 'b1', ok: true },
						errors: 0
					}
				]
			},
			isError: false,
			timestamp: 4
		};
		const { body } = render(AssistantTurn, {
			props: {
				messages: [artifactCall],
				streaming: false,
				results: new Map([['A', artifactResult]]),
				runningTools: {},
				modelName: () => 'test',
				latest: false
			}
		});
		expect(body).toContain('Prague trip');
	});
});
