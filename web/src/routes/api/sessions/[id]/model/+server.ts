import * as v from 'valibot';
import { changeModel, ModelRef, SessionId } from '#lib/server/api/chat';
import { body, noContent, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/** `{ model: { provider, id } }`; the change arrives over the event stream too. */
export const PUT: RequestHandler = async ({ params, request }) => {
	const { model } = await body(request, v.object({ model: ModelRef }));
	await changeModel(param(params.id, SessionId), model);
	return noContent();
};
