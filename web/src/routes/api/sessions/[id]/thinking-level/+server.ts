import * as v from 'valibot';
import { changeThinkingLevel, SessionId, ThinkingLevel } from '#lib/server/api/chat';
import { body, noContent, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/** `{ level }`; the change arrives over the event stream too. */
export const PUT: RequestHandler = async ({ params, request }) => {
	const { level } = await body(request, v.object({ level: ThinkingLevel }));
	await changeThinkingLevel(param(params.id, SessionId), level);
	return noContent();
};
