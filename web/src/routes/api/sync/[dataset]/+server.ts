import { error, json } from '@sveltejs/kit';
import { datasets, isDataset, payload } from '#lib/server/sync';
import type { RequestHandler } from './$types';

/**
 * A dataset devices keep offline: `{ version, data }` (`DatasetPayload`).
 * `?since=<version>` lets notifications send only what changed since; a
 * 304 when `If-None-Match` has the version already.
 */
export const GET: RequestHandler = async ({ params, url, request }) => {
	if (!isDataset(params.dataset)) error(404, 'No such dataset');
	const since = url.searchParams.get('since') ?? undefined;
	const known = request.headers.get('if-none-match');
	if (known && known === `"${await datasets()[params.dataset].version()}"`)
		return new Response(null, { status: 304, headers: { etag: known } });
	const body = await payload(params.dataset, since);
	return json(body, {
		headers: { etag: `"${body.version}"`, 'cache-control': 'private, no-cache' }
	});
};
