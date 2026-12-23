import { error } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId, isDataName } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/** The JSON at `data/<name>.json`, with its version as the ETag. */
export const GET: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id) || !isDataName(params.name)) error(404, 'Not found');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const data = await store.readData(params.id, params.name);
	if (!data) error(404, 'No such data file');
	const known = request.headers.get('if-none-match');
	if (known === `"${data.version}"`)
		return new Response(null, { status: 304, headers: { etag: known } });
	return new Response(JSON.stringify(data.value), {
		headers: {
			'content-type': 'application/json; charset=utf-8',
			etag: `"${data.version}"`,
			'cache-control': 'private, no-cache'
		}
	});
};
