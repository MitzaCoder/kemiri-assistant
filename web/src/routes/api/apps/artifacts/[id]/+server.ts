import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/** `{ artifact: ArtifactDetail }`. */
export const GET: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const artifact = await artifacts.store().detail(params.id);
	if (!artifact) error(404, 'No such artifact');
	return json({ artifact });
};

/** Moves the folder to `agent/apps/artifacts/trash/`; the server keeps its records. */
export const DELETE: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	if (!artifacts.store().exists(params.id)) error(404, 'No such artifact');
	artifacts.store().moveToTrash(params.id);
	return new Response(null, { status: 204 });
};
