import * as v from 'valibot';
import { ChatName, rename, SessionId } from '#lib/server/api/chat';
import { body, noContent, orConflict, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/**
 * `{ name, base? }`; an empty name goes back to the first message as the
 * title. `base` is the name a device saw when renaming offline: renamed
 * elsewhere since, it is a 409 (a conflict).
 */
export const PUT: RequestHandler = ({ params, request }) =>
	orConflict(async () => {
		const { name, base } = await body(
			request,
			v.object({ name: ChatName, base: v.optional(ChatName) })
		);
		await rename(param(params.id, SessionId), name, base);
		return noContent();
	});
