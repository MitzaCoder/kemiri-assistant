import * as v from 'valibot';
import { body, noContent, orConflict, param } from '#lib/server/api/http';
import { deleteTask, saveTask, TaskBase, TaskId, TaskInput } from '#lib/server/api/tasks';
import type { RequestHandler } from './$types';

/**
 * Replaces the task with `{ task, base? }`. `base` is what a device saw
 * when the user changed it offline: fields changed elsewhere meanwhile
 * are kept, and one both changed is a 409 (a conflict).
 */
export const PUT: RequestHandler = ({ params, request }) =>
	orConflict(async () => {
		const { task, base } = await body(
			request,
			v.object({ task: TaskInput, base: v.optional(TaskBase) })
		);
		await saveTask(param(params.id, TaskId), task, { base });
		return noContent();
	});

/** Deletes the task; `{ base }` from a device that deleted it offline makes one changed since a 409. */
export const DELETE: RequestHandler = ({ params, request }) =>
	orConflict(async () => {
		const base = await request
			.json()
			.then((json: { base?: unknown }) => json?.base)
			.catch(() => undefined);
		const parsed = base === undefined ? undefined : v.parse(TaskBase, base);
		await deleteTask(param(params.id, TaskId), parsed);
		return noContent();
	});
