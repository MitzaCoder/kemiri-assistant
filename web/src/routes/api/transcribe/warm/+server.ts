import { error } from '@sveltejs/kit';
import { DEFAULT_ENGINE, findEngine } from '#lib/asr/engines';
import { warmEngine } from '#lib/server/asr/transcribe';
import type { RequestHandler } from './$types';

/**
 * Asks llama-swap to start the speech model a voice message will transcribe
 * with, so the first word does not wait for it to load. `engine` is one of
 * `GET /api/transcribe`'s; optional, the default when absent.
 *
 * The caller fires this and forgets it: the response comes at once and the
 * load runs in the background, so a warm-up neither delays nor fails the
 * recording.
 */
export const POST: RequestHandler = ({ url }) => {
	const wanted = url.searchParams.get('engine');
	const engine = findEngine(wanted ?? DEFAULT_ENGINE);
	if (!engine) error(404, `Unknown speech model: ${wanted}`);
	warmEngine(engine);
	return new Response(null, { status: 204 });
};
