import { Message, send, SessionId } from '#lib/server/api/chat';
import { body, noContent, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/** Sends `{ text, images?, behavior? }`; while a run goes, it steers (default) or queues a follow-up. */
export const POST: RequestHandler = async ({ params, request }) => {
	await send(param(params.id, SessionId), await body(request, Message));
	return noContent();
};
