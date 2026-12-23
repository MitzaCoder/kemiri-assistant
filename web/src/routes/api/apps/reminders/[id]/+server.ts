import { json } from '@sveltejs/kit';
import { body, noContent, orConflict, param } from '#lib/server/api/http';
import {
	actOnReminder,
	deleteReminder,
	ReminderAction,
	ReminderId
} from '#lib/server/api/reminders';
import type { RequestHandler } from './$types';

/**
 * Acts on a reminder: `{ action: 'set', at?, text? }`, `{ action: 'snooze', minutes? }`,
 * `{ action: 'done' }` or `{ action: 'cancel' }` → the reminder. A change made
 * offline adds `base` (the `editedAt` it was made on) and `madeAt`; changed
 * elsewhere since, it is a 409 (a conflict) with the reminder as it is.
 */
export const POST: RequestHandler = ({ params, request }) =>
	orConflict(async () =>
		json(await actOnReminder(param(params.id, ReminderId), await body(request, ReminderAction)))
	);

/** Deletes a reminder from the history. */
export const DELETE: RequestHandler = ({ params }) => {
	deleteReminder(param(params.id, ReminderId));
	return noContent();
};
