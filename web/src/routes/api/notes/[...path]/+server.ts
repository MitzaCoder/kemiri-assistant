import { json } from '@sveltejs/kit';
import { param } from '#lib/server/api/http';
import { NotePath, readNote } from '#lib/server/notes/vault';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) =>
	json(await readNote(param(params.path, NotePath)));
