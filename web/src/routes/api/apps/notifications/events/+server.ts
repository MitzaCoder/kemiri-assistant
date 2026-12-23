import { json } from '@sveltejs/kit';
import { body } from '#lib/server/api/http';
import { ingestNotifications, NotificationBatch } from '#lib/server/api/notifications';
import type { RequestHandler } from './$types';

/** What the phone's notifications did, and how its listener is: `{ device, events, listener? }` → `{ added, seen, removed }`. */
export const POST: RequestHandler = async ({ request }) =>
	json(ingestNotifications(await body(request, NotificationBatch)));
