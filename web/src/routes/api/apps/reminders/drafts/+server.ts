import { json } from '@sveltejs/kit';
import { body } from '#lib/server/api/http';
import { DraftRequest, draftReminder } from '#lib/server/api/reminders';
import type { RequestHandler } from './$types';

/**
 * Has the assistant draft a reminder, storing nothing:
 * `{ notifications, current?: { text, at }, instruction? }` → `{ text, at, drafted, error? }`.
 */
export const POST: RequestHandler = async ({ request }) =>
	json(await draftReminder(await body(request, DraftRequest)));
