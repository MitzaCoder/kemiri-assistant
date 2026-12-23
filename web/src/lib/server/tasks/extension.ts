import { StringEnum, Type } from '@earendil-works/pi-ai';
import {
	defineTool,
	type ExtensionAPI,
	type ExtensionContext
} from '@earendil-works/pi-coding-agent';
import type { ThinkingLevel } from '#lib/pi/types';
import { formatRunTime, parseRunTime, TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
import type { TaskInput, TaskSchedule } from '#lib/tasks/types';
import {
	createTask,
	deleteTask,
	getTask,
	inputOf,
	listTasks,
	TaskError,
	updateTask,
	type TaskRow
} from './store';

const WHEN = {
	at: Type.Optional(
		Type.String({
			description: `Run once: "YYYY-MM-DD HH:MM", "today HH:MM", "tomorrow HH:MM" (${TIME_ZONE}), or "+30m" / "+2h".`
		})
	),
	cron: Type.Optional(
		Type.String({
			description: `Run repeatedly: a 5-field cron pattern in ${TIME_ZONE}, e.g. "0 8 * * 1-5" = weekdays at 08:00.`
		})
	)
};

const CHAT = Type.Optional(
	StringEnum(['this', 'new'] as const, {
		description:
			'"this": runs continue this chat and see this conversation (default for one-time tasks). ' +
			'"new": every run starts a fresh chat (default for repeating tasks).'
	})
);

function text(value: string) {
	return { content: [{ type: 'text' as const, text: value }], details: undefined };
}

function scheduleFrom(at: string | undefined, cron: string | undefined): TaskSchedule | undefined {
	if (at && cron) throw new TaskError('Give either "at" or "cron", not both.');
	if (cron) return { kind: 'cron', cron };
	if (!at) return undefined;
	const ms = parseRunTime(at);
	if (ms === undefined) throw new TaskError(`Can't read the time "${at}".`);
	return { kind: 'once', at: toLocalTime(ms) };
}

function describe(row: TaskRow): string {
	const when = row.cron
		? `cron "${row.cron}"`
		: `once at ${toLocalTime(row.runAt!.getTime()).replace('T', ' ')}`;
	const next = row.nextRunAt
		? `next run ${formatRunTime(row.nextRunAt.getTime(), 'en-GB')}`
		: 'no runs left';
	const last = row.lastStatus
		? `, last run ${row.lastStatus}${row.lastError ? ` (${row.lastError})` : ''}`
		: '';
	const chat = row.sessionId ? 'continues one chat' : 'new chat per run';
	return `- ${row.title} [id ${row.id}]: ${when}, ${row.enabled ? next : 'disabled'}${last}; ${chat}.`;
}

/**
 * Lets the agent schedule prompts for itself: the scheduler
 * (`./scheduler`) sends each one to a chat at its time. Only the web app
 * runs the scheduler, so terminal pi sessions don't get these tools.
 */
export function tasksExtension(pi: ExtensionAPI) {
	const where = (ctx: ExtensionContext, chat: 'this' | 'new' | undefined, repeating: boolean) =>
		(chat ?? (repeating ? 'new' : 'this')) === 'this' ? ctx.sessionManager.getSessionId() : null;

	pi.registerTool(
		defineTool({
			name: 'schedule_task',
			label: 'Schedule task',
			description:
				'Schedule a prompt for yourself to run later, once or repeatedly, e.g. "check X at 08:00 and ' +
				'act on it", daily reports. The user sees and edits tasks on the Tasks page and gets a ' +
				'notification when a run ends. For a plain reminder, with nothing to do but tell the user, ' +
				'use set_reminder. Give exactly one of "at" and "cron".',
			promptSnippet: 'Schedule a prompt to run later, once or on a cron pattern',
			promptGuidelines: [
				'In schedule_task, write "prompt" as complete instructions for your future self: what to check, the limits or rules agreed with the user, and what to do in each case. A run in a new chat sees nothing of this conversation.'
			],
			parameters: Type.Object({
				title: Type.String({ description: 'Short name shown in the task list and notifications.' }),
				prompt: Type.String({ description: 'The instructions to run.' }),
				...WHEN,
				chat: CHAT
			}),
			async execute(_id, params, _signal, _onUpdate, ctx) {
				const schedule = scheduleFrom(params.at, params.cron);
				if (!schedule) throw new TaskError('Give "at" (once) or "cron" (repeating).');
				const model = ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined;
				const row = createTask({
					title: params.title,
					prompt: params.prompt,
					schedule,
					sessionId: where(ctx, params.chat, schedule.kind === 'cron'),
					model,
					thinkingLevel: ctx.thinkingLevel as ThinkingLevel | undefined
				});
				return text(`Scheduled.\n${describe(row)}`);
			}
		})
	);

	pi.registerTool(
		defineTool({
			name: 'list_tasks',
			label: 'List tasks',
			description: 'List scheduled tasks with their ids, schedules, next and last runs.',
			parameters: Type.Object({}),
			async execute() {
				const rows = listTasks();
				const now = `Now: ${formatRunTime(Date.now(), 'en-GB')} (${TIME_ZONE}).`;
				return text(rows.length ? `${now}\n${rows.map(describe).join('\n')}` : `${now} No tasks.`);
			}
		})
	);

	pi.registerTool(
		defineTool({
			name: 'update_task',
			label: 'Update task',
			description:
				'Change a scheduled task: only the fields given change. Use "enabled": false to pause it.',
			parameters: Type.Object({
				id: Type.String(),
				title: Type.Optional(Type.String()),
				prompt: Type.Optional(Type.String()),
				...WHEN,
				chat: CHAT,
				enabled: Type.Optional(Type.Boolean())
			}),
			async execute(_id, params, _signal, _onUpdate, ctx) {
				const row = getTask(params.id);
				if (!row) throw new TaskError(`No task with id ${params.id}.`);
				const current = inputOf(row);
				const schedule = scheduleFrom(params.at, params.cron) ?? current.schedule;
				const input: TaskInput = {
					...current,
					title: params.title ?? current.title,
					prompt: params.prompt ?? current.prompt,
					schedule,
					sessionId: params.chat
						? where(ctx, params.chat, schedule.kind === 'cron')
						: current.sessionId,
					enabled: params.enabled ?? current.enabled
				};
				return text(`Updated.\n${describe(updateTask(row.id, input))}`);
			}
		})
	);

	pi.registerTool(
		defineTool({
			name: 'delete_task',
			label: 'Delete task',
			description:
				'Delete a scheduled task for good. To pause it, use update_task with enabled false.',
			parameters: Type.Object({ id: Type.String() }),
			async execute(_id, params) {
				deleteTask(params.id);
				return text('Deleted.');
			}
		})
	);

	pi.registerTool(
		defineTool({
			name: 'run_task',
			label: 'Run task',
			description:
				'Run a scheduled task now, in addition to its schedule. If it continues this chat, it starts after your current reply.',
			parameters: Type.Object({ id: Type.String() }),
			async execute(_id, params) {
				// Imported here: the scheduler loads sessions, which load this extension.
				const { runTask } = await import('./scheduler');
				return text(`Started in chat ${await runTask(params.id)}.`);
			}
		})
	);
}
