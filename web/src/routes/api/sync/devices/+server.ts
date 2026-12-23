import * as v from 'valibot';
import { body, noContent } from '#lib/server/api/http';
import { syncStore } from '#lib/server/sync';
import type { RequestHandler } from './$types';

const Token = v.object({ token: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)) });

/**
 * An app install that syncs in the background registers its FCM token, and
 * gets a nudge that shows nothing when data changes; `DELETE` stops them.
 */
export const POST: RequestHandler = async ({ request }) => {
	syncStore().add((await body(request, Token)).token);
	return noContent();
};

export const DELETE: RequestHandler = async ({ request }) => {
	syncStore().remove((await body(request, Token)).token);
	return noContent();
};
