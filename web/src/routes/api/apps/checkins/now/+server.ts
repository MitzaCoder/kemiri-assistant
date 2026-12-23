import { json } from '@sveltejs/kit';
import { checkInNow } from '#lib/server/api/checkins';
import type { RequestHandler } from './$types';

/** Sends a check-in now, whatever the plan: `{ sessionId }` of its chat. */
export const POST: RequestHandler = async () => json(await checkInNow(), { status: 201 });
