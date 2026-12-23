import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import { ProxyError, type ProxyRequest } from '#lib/server/apps/artifacts/proxy';
import type { RequestHandler } from './$types';

/** The bridge's `fetch`: the server reaches an approved host for the page. */
export const POST: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const input = (await request.json().catch(() => undefined)) as ProxyRequest | undefined;
	if (!input || typeof input.url !== 'string')
		error(400, 'Body must be { url, method?, headers?, body? }.');
	try {
		return json(await artifacts.proxy(params.id, input));
	} catch (err) {
		if (!(err instanceof ProxyError)) throw err;
		if (err.code === 'not-approved')
			return json({ error: 'not-approved', host: err.host }, { status: 403 });
		if (err.code === 'bad-url' || err.code === 'insecure') error(400, err.message);
		if (err.code === 'too-large') error(413, err.message);
		error(502, err.message);
	}
};
