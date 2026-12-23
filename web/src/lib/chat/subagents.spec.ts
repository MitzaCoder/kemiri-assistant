import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import SubagentsPanel from '#lib/components/chat/SubagentsPanel.svelte';
import type { SubagentInfo, UiRequest } from '#lib/pi/types';
import { subagentViews, waitingSubagents } from './subagents';

const child = (over: Partial<SubagentInfo> = {}): SubagentInfo => ({
	id: 's1',
	title: 'Read the docs',
	task: 'Read the pi docs and summarize the extension API.',
	model: 'llama-swap/gemma',
	thinking: 'medium',
	status: 'running',
	startedAt: 1000,
	workingMs: 1500,
	turns: 2,
	currentTool: 'read',
	activity: ['→ read docs/extensions.md', '“The API binds an ExtensionAPI.”'],
	...over
});

describe('the panel’s view of a chat’s subagents', () => {
	it('formats working time and marks the child a question waits on', () => {
		const views = subagentViews(
			[child(), child({ id: 's2', status: 'done', workingMs: 80_000 })],
			new Set(['s1'])
		);
		expect(views.map((v) => [v.id, v.waiting, v.workingTime])).toEqual([
			['s1', true, '1.5s'],
			['s2', false, '1m 20s']
		]);
	});

	it('leaves every child unmarked when nothing waits', () => {
		expect(subagentViews([child()]).map((v) => v.waiting)).toEqual([false]);
	});

	it('reads the waiting child from the chat’s open questions', () => {
		const requests: UiRequest[] = [
			{ id: 'q1', method: 'confirm', title: 'Run?', message: 'rm', subagentId: 's1' },
			{ id: 'q2', method: 'confirm', title: 'Run?', message: 'ls' },
			{ id: 'q3', method: 'select', title: 'Pick', options: ['a'] }
		];
		expect([...waitingSubagents(requests)]).toEqual(['s1']);
	});

	it('draws the child’s title, model, current tool and working time, expanded', () => {
		const { body } = render(SubagentsPanel, {
			props: {
				subagents: [child()],
				waiting: new Set(['s1']),
				modelName: () => 'Gemma 4',
				online: true,
				initialExpanded: 's1'
			}
		});
		expect(body).toContain('Read the docs');
		expect(body).toContain('Gemma 4');
		expect(body).toContain('1.5s');
		expect(body).toContain('read');
		expect(body).toContain('Waiting for you');
		expect(body).toContain('Read the pi docs');
	});
});
