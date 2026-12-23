import { error, json } from '@sveltejs/kit';
import { SessionId } from '#lib/server/api/chat';
import { param } from '#lib/server/api/http';
import { chatFile, transcript } from '#lib/server/sync';
import { fileRevision } from '#lib/server/sync/version';
import type { RequestHandler } from './$types';

/**
 * A chat's copy for offline (`ChatTranscript` in `#lib/sync/types`), from
 * its session file without loading the chat; its images are `/api/media`
 * ids. A 304 when `If-None-Match` has its revision already.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	const file = chatFile(param(params.id, SessionId));
	const revision = file && (await fileRevision(file));
	if (!file || !revision) error(404, 'Chat not found');
	const etag = `"${revision}"`;
	const headers = { etag, 'cache-control': 'private, no-cache' };
	if (request.headers.get('if-none-match') === etag)
		return new Response(null, { status: 304, headers });
	const copy = await transcript(file);
	return json(copy, { headers: { ...headers, etag: `"${copy.revision}"` } });
};
