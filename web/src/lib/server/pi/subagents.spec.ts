import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import type { GuardQuestion } from './guard';
import {
	Child,
	ChildTimer,
	childGuardHost,
	workerBriefing,
	WORKER_BRIEFING,
	type ChildSpec,
	type ParentChat
} from './subagents';

const question: GuardQuestion = {
	title: 'Run a command?',
	message: 'rm old',
	check: { tool: 'bash', action: 'rm old', reasons: [{ code: 'deletes' }], sources: [] },
	toolCallId: 'C'
};

describe('a child’s briefing', () => {
	it('tells it that a skill is a script to run with bash', () => {
		expect(workerBriefing([])).toContain('A skill is not a tool');
		expect(workerBriefing([])).toContain(
			'read its SKILL.md and run its script with bash at the absolute path'
		);
	});

	it('lists the tools the child really has', () => {
		const briefing = workerBriefing(['read', 'bash', 'artifact_check']);
		expect(briefing.startsWith(WORKER_BRIEFING)).toBe(true);
		expect(briefing).toContain('Your tools are: read, bash, artifact_check.');
	});
});

describe('a child’s time limits', () => {
	it('waits for the first output without counting it as work', async () => {
		const fired: boolean[] = [];
		const timer = new ChildTimer(30, 10_000, (waitingForOutput) => fired.push(waitingForOutput));
		timer.start();
		await new Promise((resolve) => setTimeout(resolve, 80));
		// The generous first-output backstop has not fired, and no work is counted yet.
		expect(fired).toEqual([]);
		expect(timer.workingMs()).toBe(0);
		timer.stop();
	});

	it('counts the time it worked once the first output starts the clock', async () => {
		const fired: boolean[] = [];
		const timer = new ChildTimer(30, 10_000, (waitingForOutput) => fired.push(waitingForOutput));
		timer.start();
		timer.startWork();
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(fired).toEqual([false]);
		expect(timer.workingMs()).toBeGreaterThanOrEqual(25);
	});

	it('fires the first-output backstop when nothing arrives', async () => {
		const fired: boolean[] = [];
		const timer = new ChildTimer(10_000, 30, (waitingForOutput) => fired.push(waitingForOutput));
		timer.start();
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(fired).toEqual([true]);
	});
});

describe('a child’s guard question', () => {
	it('names the child and ties it to the parent’s start call', async () => {
		const asked: GuardQuestion[] = [];
		const parent: ParentChat = {
			ask: async (q) => {
				asked.push(q);
				return 'no';
			},
			attended: () => true,
			locale: () => 'en',
			userMessages: () => []
		};
		const spec = { id: 's1', title: 'Read docs', parentToolCallId: 'C' } as unknown as ChildSpec;
		const ask = childGuardHost(parent, spec).ask!(undefined as unknown as ExtensionContext);
		expect(ask).toBeDefined();
		await ask!(question);
		expect(asked[0]).toMatchObject({ subagentId: 's1', toolCallId: 'C' });
		expect(asked[0].title).toContain('s1');
		expect(asked[0].title).toContain('Read docs');
	});
});

describe('a child’s info for the panel', () => {
	it('carries the fields the panel and the offline copy need', () => {
		const child = new Child(
			{
				id: 's1',
				title: 'Read docs',
				task: 'Read.',
				modelLabel: 'llama-swap/gemma',
				thinkingLevel: 'medium',
				parentToolCallId: 'C',
				taint: [],
				sessionId: 'child-1',
				status: 'done',
				startedAt: 10,
				endedAt: 20
			},
			() => {}
		);
		child.turns = 2;
		child.currentTool = 'read';
		child.activity.push('→ read x');
		expect(child.info()).toMatchObject({
			id: 's1',
			title: 'Read docs',
			task: 'Read.',
			model: 'llama-swap/gemma',
			thinking: 'medium',
			status: 'done',
			startedAt: 10,
			endedAt: 20,
			turns: 2,
			currentTool: 'read',
			activity: ['→ read x']
		});
		expect(child.info().workingMs).toBe(0);
	});
});
