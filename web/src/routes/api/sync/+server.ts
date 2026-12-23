import { json } from '@sveltejs/kit';
import { versions } from '#lib/server/sync';
import type { RequestHandler } from './$types';

/**
 * The version of every dataset devices keep offline (`#lib/sync/types`):
 * a device fetches `/api/sync/<name>` for those that changed.
 */
export const GET: RequestHandler = async () =>
	json(await versions(), { headers: { 'cache-control': 'no-store' } });
