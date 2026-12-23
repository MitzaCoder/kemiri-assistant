import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { ClientId } from '#lib/server/api/chat';
import { body } from '#lib/server/api/http';
import { listTasks, saveTask, TaskInput } from '#lib/server/api/tasks';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(listTasks());

/** Creates a task: `{ task, clientId? }` → `{ id }`; one made offline carries a `clientId`, so it is made once. */
export const POST: RequestHandler = async ({ request }) => {
	const { task, clientId } = await body(
		request,
		v.object({ task: TaskInput, clientId: v.optional(ClientId) })
	);
	return json({ id: await saveTask(undefined, task, { clientId }) }, { status: 201 });
};
