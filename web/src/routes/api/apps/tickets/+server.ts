import { json } from '@sveltejs/kit';
import { tickets } from '#lib/server/apps';
import type { RequestHandler } from './$types';

/**
 * The tickets still to travel on, and those whose last train arrived less
 * than a day ago, the next first: `{ tickets: Ticket[] }` (`#lib/apps/tickets/types`).
 */
export const GET: RequestHandler = async () => json({ tickets: tickets.store().upcoming() });
