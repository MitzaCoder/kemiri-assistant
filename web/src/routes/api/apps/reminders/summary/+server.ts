import { json } from '@sveltejs/kit';
import { reminderSummary } from '#lib/server/api/reminders';
import type { RequestHandler } from './$types';

/** What the sidebar shows next to Reminders: `{ suggested }`. */
export const GET: RequestHandler = () => json(reminderSummary());
