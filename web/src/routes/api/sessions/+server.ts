import { json } from '@sveltejs/kit';
import { NewChat } from '#lib/server/api/chat';
import { body } from '#lib/server/api/http';
import { createSession, listSessions } from '#lib/server/pi/sessions';
import { once } from '#lib/server/sync/changes';
import type { RequestHandler } from './$types';

/**
 * The JSON API for native clients (the Android app), next to the browser's
 * remote functions. Chats are streamed from `[id]/events` like in the browser.
 */
export const GET: RequestHandler = async () => json(await listSessions());

/**
 * Creates a chat: `{ model, thinkingLevel, clientId? }` → `{ id }`. A chat
 * started offline carries a `clientId`: sent again, it gives the same chat.
 */
export const POST: RequestHandler = async ({ request }) => {
	const { model, thinkingLevel, clientId } = await body(request, NewChat);
	const id = await once(
		clientId,
		'chat',
		async () => (await createSession(model, thinkingLevel)).id
	);
	return json({ id }, { status: 201 });
};
