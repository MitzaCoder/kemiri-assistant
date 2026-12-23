import { error } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { artifactEvents } from '#lib/server/apps/artifacts/events';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/**
 * An artifact's events, as SSE: `build { id, ok }` when a build lands,
 * `data { name }` when a data file changes, `state { key, value, version, by }`
 * when the user touches the page or the assistant edits it, `manifest {}` when
 * artifact.json changes. A new build also makes open pages reload their frame.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	return new Response(artifactEvents(store, params.id, request.signal), {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			connection: 'keep-alive'
		}
	});
};
