import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import { versions } from '#lib/server/apps/artifacts/versions';
import type { RequestHandler } from './$types';

/** The artifact's versions (its folder's git), newest first. */
export const GET: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	return json({ versions: await versions(store.folder(params.id)) });
};
