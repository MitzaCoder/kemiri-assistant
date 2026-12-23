import * as v from 'valibot';
import { body, noContent, orConflict, param } from '#lib/server/api/http';
import { setTaskEnabled, TaskBase, TaskId } from '#lib/server/api/tasks';
import type { RequestHandler } from './$types';

/** Pauses or resumes the task: `{ enabled, base? }` (`base` as for `PUT ..`). */
export const PUT: RequestHandler = ({ params, request }) =>
	orConflict(async () => {
		const { enabled, base } = await body(
			request,
			v.object({ enabled: v.boolean(), base: v.optional(TaskBase) })
		);
		await setTaskEnabled(param(params.id, TaskId), enabled, base);
		return noContent();
	});
