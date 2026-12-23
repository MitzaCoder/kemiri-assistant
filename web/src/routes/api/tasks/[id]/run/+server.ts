import { json } from '@sveltejs/kit';
import { param } from '#lib/server/api/http';
import { runTaskNow, TaskId } from '#lib/server/api/tasks';
import type { RequestHandler } from './$types';

/** Starts a run now, besides the schedule: `{ sessionId }` is its chat. */
export const POST: RequestHandler = async ({ params }) =>
	json({ sessionId: await runTaskNow(param(params.id, TaskId)) });
