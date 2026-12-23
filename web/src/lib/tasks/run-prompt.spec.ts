import { describe, expect, it } from 'vitest';
import { parseTaskRun, taskRunPrompt } from './run-prompt';

const task = {
	id: '131de982-511a-4a99-bc10-984725a23a2d',
	title: 'Check "the" train [IR 16595]',
	prompt: '## Steps\n\n1. Check\n2. Report'
};

describe('parseTaskRun', () => {
	it('reads back what taskRunPrompt writes', () => {
		for (const scheduledFor of [Date.parse('2026-09-25T05:00:00Z'), undefined]) {
			const run = parseTaskRun(taskRunPrompt(task, scheduledFor));
			expect(run).toMatchObject({ id: task.id, title: task.title, prompt: task.prompt });
			expect(run?.header).toMatch(/^\[Scheduled task .*\]$/s);
		}
	});

	it('ignores ordinary messages', () => {
		expect(parseTaskRun('[Scheduled task "x"] hello')).toBeUndefined();
		expect(parseTaskRun('Schedule a task for 8:00')).toBeUndefined();
	});
});
