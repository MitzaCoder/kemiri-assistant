import { json } from '@sveltejs/kit';
import { checkinOverview } from '#lib/server/api/checkins';
import type { RequestHandler } from './$types';

/** The check-ins' settings, today's check-ins and the windows still to come. */
export const GET: RequestHandler = () => json(checkinOverview());
