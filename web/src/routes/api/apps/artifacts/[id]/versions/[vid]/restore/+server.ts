import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import { restore } from '#lib/server/apps/artifacts/versions';
import type { RequestHandler } from './$types';

/**
 * Restores sources, manifest and data (not state) of one version, as a new
 * version: the folder's history is never rewritten.
 */
export const POST: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id) || !/^[0-9a-f]{7,64}$/i.test(params.vid)) error(404, 'Not found');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	try {
		const commit = await restore(
			store.folder(params.id),
			params.vid,
			`Restore ${params.vid.slice(0, 12)}`
		);
		const result = await artifacts.rebuild(params.id);
		return json({ commit, build: result });
	} catch (err) {
		error(404, err instanceof Error ? err.message : 'No such version');
	}
};
