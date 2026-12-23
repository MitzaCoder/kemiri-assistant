import { error } from '@sveltejs/kit';
import { answerUi, SessionId, UiAnswer } from '#lib/server/api/chat';
import { body, noContent, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/**
 * Answers an extension's question: `{ value }`, `{ confirmed }` (with
 * `forChat: true` for a guard question's "Allow for this chat") or
 * `{ cancelled: true }`. A 409 when it is no longer open.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const sessionId = param(params.id, SessionId);
	if (!(await answerUi(sessionId, params.requestId, await body(request, UiAnswer))))
		error(409, 'This question is no longer open');
	return noContent();
};
