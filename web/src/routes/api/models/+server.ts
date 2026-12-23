import { json } from '@sveltejs/kit';
import { getModelCatalog } from '#lib/server/pi/runtime';
import type { RequestHandler } from './$types';

/** The models the box allows, and the default for new chats. */
export const GET: RequestHandler = async () => json(await getModelCatalog());
