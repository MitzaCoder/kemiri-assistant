import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/** Runs the approved refresh now: its script, its agent run, or both. */
export const POST: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	if (!artifacts.store().exists(params.id)) error(404, 'No such artifact');
	const outcome = await artifacts.refresh(params.id);
	const artifact = await artifacts.store().detail(params.id);
	return json({ outcome, artifact });
};
