import { query } from '$app/server';
import { tickets } from '#lib/server/apps';

/** The tickets still to travel on (see the tickets app). */
export const getTickets = query(() => tickets.store().upcoming());
