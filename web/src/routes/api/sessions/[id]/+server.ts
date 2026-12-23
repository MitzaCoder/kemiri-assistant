import { deleteChat, SessionId } from '#lib/server/api/chat';
import { noContent, orConflict, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/**
 * Deletes the chat for good; whoever has it open gets `session_deleted`.
 * `?base=<revision>`, from a device that deleted it offline: a chat that
 * changed since is a 409 (a conflict) instead.
 */
export const DELETE: RequestHandler = ({ params, url }) =>
	orConflict(async () => {
		await deleteChat(param(params.id, SessionId), url.searchParams.get('base') ?? undefined);
		return noContent();
	});
