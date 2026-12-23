import { error } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/** A runtime error the page reported; kept for `artifact_check`. */
export const POST: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const payload = (await request.json().catch(() => undefined)) as
		{ message?: unknown; stack?: unknown; buildId?: unknown } | undefined;
	if (typeof payload?.message !== 'string')
		error(400, 'Body must be { message, stack?, buildId? }.');
	store.addRuntimeError(
		params.id,
		payload.message.slice(0, 4000),
		typeof payload.stack === 'string' ? payload.stack : undefined,
		typeof payload.buildId === 'string' ? payload.buildId : undefined
	);
	return new Response(null, { status: 204 });
};
