import { json } from '@sveltejs/kit';
import { body } from '#lib/server/api/http';
import { createReminder, listReminders, NewReminder, queryOf } from '#lib/server/api/reminders';
import type { RequestHandler } from './$types';

/**
 * Every reminder: suggestions and reminders set, soonest first, and the
 * history, e.g. `?text=lapte&history=100`.
 */
export const GET: RequestHandler = async ({ url }) =>
	json(await listReminders(queryOf(url.searchParams)));

/** Sets a reminder the user wrote: `{ text, at, notifications? }` → the reminder. */
export const POST: RequestHandler = async ({ request }) =>
	json(await createReminder(await body(request, NewReminder)), { status: 201 });
