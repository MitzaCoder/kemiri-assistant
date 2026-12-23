import { json } from '@sveltejs/kit';
import { listNotes } from '#lib/server/notes/vault';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => json(await listNotes());
