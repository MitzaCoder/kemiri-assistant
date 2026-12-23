import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { isRunning, runTask } from '#lib/server/tasks/scheduler';
import * as store from '#lib/server/tasks/store';
import type { TaskInfo } from '#lib/tasks/types';
import { once } from '#lib/server/sync/changes';
import { Conflict } from '#lib/server/sync/conflict';
import { merge3, same } from '#lib/sync/merge';
import { ModelRef, ThinkingLevel } from './chat';

/**
 * Scheduled-task actions shared by the browser's remote functions
 * (`#lib/tasks.remote`) and the JSON API (`src/routes/api/tasks`).
 */

export const TaskId = v.pipe(v.string(), v.uuid());

export const TaskInput = v.object({
	title: v.pipe(v.string(), v.maxLength(200)),
	prompt: v.pipe(v.string(), v.maxLength(20_000)),
	schedule: v.variant('kind', [
		v.object({ kind: v.literal('once'), at: v.string() }),
		v.object({ kind: v.literal('cron'), cron: v.pipe(v.string(), v.maxLength(200)) })
	]),
	sessionId: v.nullable(v.pipe(v.string(), v.uuid())),
	model: v.optional(ModelRef),
	thinkingLevel: v.optional(ThinkingLevel),
	enabled: v.optional(v.boolean())
});

/** Turns a validation problem into a 400 whose message the client shows. */
async function check<T>(fn: () => T | Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof store.TaskError) error(400, err.message);
		throw err;
	}
}

/**
 * What a device saw of a task when the user changed it offline: the
 * fields it takes, as `TaskInput` has them. The change is merged into the
 * task as it is now, field by field (`#lib/sync/merge`).
 */
export const TaskBase = v.partial(TaskInput);

type Input = v.InferOutput<typeof TaskInput>;

export function listTasks(): TaskInfo[] {
	return store.listTasks().map((row) => store.toInfo(row, isRunning(row.id)));
}

function infoOf(id: string): TaskInfo | undefined {
	const row = store.getTask(id);
	return row && store.toInfo(row, isRunning(row.id));
}

/**
 * The task as a change made offline on `base` would leave it: the fields
 * it changed over what the task is now. Both changed one, each its own
 * way: a `Conflict`.
 */
function merged(id: string, base: Partial<Input>, mine: Partial<Input>): Input {
	const row = store.getTask(id);
	if (!row) error(404, 'Not found');
	const current = store.inputOf(row) as Input;
	const { merged, conflicts } = merge3<Input>(base, mine, current);
	if (conflicts.length)
		throw new Conflict('The task was changed elsewhere.', infoOf(id), conflicts as string[]);
	return merged;
}

/**
 * Creates a task, or replaces task `id`; returns its id. `base`, from a
 * device that changed it offline, keeps what changed elsewhere meanwhile;
 * `clientId` creates one made offline once.
 */
export async function saveTask(
	id: string | undefined,
	task: Input,
	opts: { base?: Partial<Input>; clientId?: string } = {}
) {
	if (!id)
		return once(opts.clientId, 'task', async () => (await check(() => store.createTask(task))).id);
	const input = opts.base ? merged(id, opts.base, task) : task;
	return (await check(() => store.updateTask(id, input))).id;
}

export async function setTaskEnabled(id: string, enabled: boolean, base?: Partial<Input>) {
	if (base) {
		const input = merged(id, base, { enabled });
		await check(() => store.updateTask(id, input));
	} else await check(() => store.setTaskEnabled(id, enabled));
}

/** Deletes a task; with `base`, one changed elsewhere since is a `Conflict`, for the user to decide. */
export async function deleteTask(id: string, base?: Partial<Input>) {
	if (base) {
		const row = store.getTask(id);
		// Deleted already: what was asked is done.
		if (!row) return;
		const current = store.inputOf(row) as unknown as Record<string, unknown>;
		const changed = Object.keys(base).filter((k) => !same(current[k], base[k as keyof Input]));
		if (changed.length) throw new Conflict('The task was changed elsewhere.', infoOf(id), changed);
	}
	await check(() => store.deleteTask(id));
}

/** Starts a run now, besides the schedule, and returns its chat. */
export async function runTaskNow(id: string): Promise<string> {
	return check(() => runTask(id));
}
