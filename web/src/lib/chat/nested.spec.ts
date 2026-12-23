import { describe, expect, it } from 'vitest';
import type { NestedCall } from '#lib/pi/types';
import { historyNestedCalls, liveNestedCalls } from './nested';

const call = (over: Partial<NestedCall> = {}): NestedCall => ({
	id: 'C/1',
	name: 'bash',
	args: { command: 'ls' },
	parentToolCallId: 'C',
	status: 'running',
	...over
});

describe("a script's calls for the chat", () => {
	it('shows the live calls under their card, indented by their parent, waiting ones marked', () => {
		const views = liveNestedCalls(
			[
				call(),
				call({ id: 'C/1/1', parentToolCallId: 'C/1', name: 'grep', args: { pattern: 'x' } })
			],
			'C',
			undefined,
			new Set(['C/1'])
		);
		expect(views.map((v) => [v.id, v.status, v.depth, v.summary])).toEqual([
			['C/1', 'waiting', 0, 'ls'],
			['C/1/1', 'running', 1, 'x']
		]);
	});

	it('ignores a call that belongs to another card', () => {
		expect(liveNestedCalls([call({ id: 'D/1', parentToolCallId: 'D' })], 'C')).toEqual([]);
	});

	it('reads a finished script from its record, keeping the omitted-argument size', () => {
		const views = historyNestedCalls(
			{
				calls: [
					{ id: 'C/1', name: 'bash', arguments: { command: 'ls' }, status: 'ok', durationMs: 12 },
					{ id: 'C/1/2', name: 'write', argumentsBytes: 9000, status: 'unfinished' },
					{ id: 'C/1/3', name: 'bash', status: 'error', error: 'boom' }
				],
				complete: false
			},
			'C'
		);
		expect(views.map((v) => [v.id, v.status, v.depth, v.error])).toEqual([
			['C/1', 'done', 0, undefined],
			['C/1/2', 'unfinished', 1, undefined],
			['C/1/3', 'error', 1, 'boom']
		]);
		expect(views[1].summary).toContain('9000');
	});
});
