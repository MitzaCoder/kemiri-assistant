import { json } from '@sveltejs/kit';
import { abort, SessionId } from '#lib/server/api/chat';
import { param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/** Stops the run: `{ restored }` are the queued messages, for the client to put back in its input. */
export const POST: RequestHandler = async ({ params }) =>
	json({ restored: await abort(param(params.id, SessionId)) });
