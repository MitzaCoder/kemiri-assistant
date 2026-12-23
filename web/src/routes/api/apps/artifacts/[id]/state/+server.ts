import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/** All the page state: `{ values, version }`. */
export const GET: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const state = store.readState(params.id);
	const known = request.headers.get('if-none-match');
	if (known === `"${state.version}"`)
		return new Response(null, { status: 304, headers: { etag: known } });
	return json(state, {
		headers: { etag: `"${state.version}"`, 'cache-control': 'private, no-cache' }
	});
};
