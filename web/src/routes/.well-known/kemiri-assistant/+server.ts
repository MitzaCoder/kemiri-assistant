import { json } from '@sveltejs/kit';
import { serverDescription } from '#lib/server/pairing';
import type { RequestHandler } from './$types';

/**
 * The server's public description (AUTH.md): its stable id, its name, its
 * version, and the URLs it answers on. Public on purpose — a client reads the
 * id here and refuses to send a token or a session to a route that answers
 * with another one. It names no data.
 */
export const GET: RequestHandler = () =>
	json(serverDescription(), { headers: { 'cache-control': 'no-store' } });
