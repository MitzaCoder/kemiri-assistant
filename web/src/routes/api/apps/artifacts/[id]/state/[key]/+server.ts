import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId, isStateKey } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/**
 * Sets or deletes (`value: null`) one key the user touched on the page:
 * body `{ value }` → `{ version }`. `X-Kemiri-Assistant-Client` names the device,
 * for the `state` event other open pages get.
 */
export const PUT: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id) || !isStateKey(params.key)) error(404, 'Not found');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const payload = (await request.json().catch(() => undefined)) as { value?: unknown } | undefined;
	if (!payload || !('value' in payload)) error(400, 'Body must be { value }.');
	const by = request.headers.get('x-kemiri-assistant-client')?.slice(0, 64) ?? undefined;
	const state = store.setState(params.id, params.key, payload.value, by);
	return json({ version: state.version });
};
