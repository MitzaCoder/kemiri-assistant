import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { buildErrors } from '#lib/server/apps/artifacts/build-api';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/**
 * The single HTML file export: the same page with its data, state and
 * `public/` inlined, a standalone runtime, as a download.
 */
export const GET: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const result = await artifacts.exportPage(params.id);
	if (!result.html)
		return json({ error: 'build-failed', errors: buildErrors(result) }, { status: 502 });
	return new Response(result.html, {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'content-disposition': `attachment; filename="${params.id}.html"`,
			'cache-control': 'no-store'
		}
	});
};
