import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { scheduledTask } from '#lib/server/db/schema';
import type { ThinkingLevel } from '#lib/pi/types';
import { fromLocalTime, nextCronRun, parseCron, TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
import type { TaskInfo, TaskInput, TaskSchedule, TaskStatus } from '#lib/tasks/types';

export type TaskRow = typeof scheduledTask.$inferSelect;

/** A task that can't be saved or run as asked; the message is meant for the user or the agent. */
export class TaskError extends Error {}

function scheduleOf(row: TaskRow): TaskSchedule {
	return row.cron
		? { kind: 'cron', cron: row.cron }
		: { kind: 'once', at: row.runAt ? toLocalTime(row.runAt.getTime()) : '' };
}

/** The stored schedule columns, and the first run from `now` on (none when disabled). */
function planRuns(schedule: TaskSchedule, enabled: boolean, now: number) {
	if (schedule.kind === 'cron') {
		const cron = schedule.cron.trim();
		try {
			parseCron(cron);
		} catch (err) {
			throw new TaskError(`Invalid cron pattern "${cron}": ${(err as Error).message}`);
		}
		const next = nextCronRun(cron, now);
		if (enabled && !next) throw new TaskError(`The cron pattern "${cron}" never runs again.`);
		return { runAt: null, cron, nextRunAt: enabled && next ? new Date(next) : null };
	}

	const at = fromLocalTime(schedule.at);
	if (at === undefined)
		throw new TaskError(`"${schedule.at}" is not a time; use YYYY-MM-DDTHH:MM (${TIME_ZONE}).`);
	if (enabled && at <= now) throw new TaskError(`${schedule.at} (${TIME_ZONE}) is in the past.`);
	return { runAt: new Date(at), cron: null, nextRunAt: enabled ? new Date(at) : null };
}

function columns(input: TaskInput, now: number) {
	const title = input.title.trim();
	const prompt = input.prompt.trim();
	if (!title) throw new TaskError('A task needs a title.');
	if (!prompt) throw new TaskError('A task needs a prompt.');
	const enabled = input.enabled ?? true;
	return {
		title,
		prompt,
		...planRuns(input.schedule, enabled, now),
		enabled,
		sessionId: input.sessionId,
		modelProvider: input.model?.provider ?? null,
		modelId: input.model?.id ?? null,
		thinkingLevel: input.thinkingLevel ?? null
	};
}

export function listTasks(): TaskRow[] {
	const rows = db.select().from(scheduledTask).all();
	// Upcoming runs first, soonest first; then the rest, most recently run first.
	return rows.sort(
		(a, b) =>
			(a.nextRunAt?.getTime() ?? Infinity) - (b.nextRunAt?.getTime() ?? Infinity) ||
			(b.lastRunAt?.getTime() ?? 0) - (a.lastRunAt?.getTime() ?? 0) ||
			b.createdAt.getTime() - a.createdAt.getTime()
	);
}

export function getTask(id: string): TaskRow | undefined {
	return db.select().from(scheduledTask).where(eq(scheduledTask.id, id)).get();
}

function mustGet(id: string): TaskRow {
	const row = getTask(id);
	if (!row) throw new TaskError(`No task with id ${id}.`);
	return row;
}

export function createTask(input: TaskInput): TaskRow {
	return db.insert(scheduledTask).values(columns(input, Date.now())).returning().get();
}

/** Replaces everything the user can edit, and plans the next run again. */
export function updateTask(id: string, input: TaskInput): TaskRow {
	mustGet(id);
	return db
		.update(scheduledTask)
		.set(columns(input, Date.now()))
		.where(eq(scheduledTask.id, id))
		.returning()
		.get();
}

/** The task's current settings in the form {@link updateTask} takes, for partial changes. */
export function inputOf(row: TaskRow): TaskInput {
	return {
		title: row.title,
		prompt: row.prompt,
		schedule: scheduleOf(row),
		sessionId: row.sessionId,
		model:
			row.modelProvider && row.modelId
				? { provider: row.modelProvider, id: row.modelId }
				: undefined,
		thinkingLevel: (row.thinkingLevel as ThinkingLevel | null) ?? undefined,
		enabled: row.enabled
	};
}

export function setTaskEnabled(id: string, enabled: boolean): TaskRow {
	return updateTask(id, { ...inputOf(mustGet(id)), enabled });
}

export function deleteTask(id: string) {
	mustGet(id);
	db.delete(scheduledTask).where(eq(scheduledTask.id, id)).run();
}

export function dueTasks(now: number): TaskRow[] {
	return db
		.select()
		.from(scheduledTask)
		.where(
			and(
				eq(scheduledTask.enabled, true),
				isNotNull(scheduledTask.nextRunAt),
				lte(scheduledTask.nextRunAt, new Date(now))
			)
		)
		.all();
}

/** Moves a due task past `now`: to the next cron time, or done for a one-time task. */
export function advance(row: TaskRow, now: number) {
	const next = row.cron ? nextCronRun(row.cron, now) : undefined;
	db.update(scheduledTask)
		.set({ nextRunAt: next ? new Date(next) : null, enabled: next !== undefined })
		.where(eq(scheduledTask.id, row.id))
		.run();
}

export function recordRun(
	id: string,
	run: {
		lastRunAt?: Date;
		lastSessionId?: string;
		lastStatus: TaskStatus;
		lastError?: string | null;
	}
) {
	db.update(scheduledTask).set(run).where(eq(scheduledTask.id, id)).run();
}

export function toInfo(row: TaskRow, running: boolean): TaskInfo {
	const input = inputOf(row);
	return {
		id: row.id,
		title: row.title,
		prompt: row.prompt,
		schedule: input.schedule,
		sessionId: row.sessionId ?? undefined,
		model: input.model,
		thinkingLevel: input.thinkingLevel,
		enabled: row.enabled,
		nextRunAt: row.nextRunAt?.getTime(),
		lastRunAt: row.lastRunAt?.getTime(),
		lastSessionId: row.lastSessionId ?? undefined,
		lastStatus: row.lastStatus ?? undefined,
		lastError: row.lastError ?? undefined,
		running
	};
}
