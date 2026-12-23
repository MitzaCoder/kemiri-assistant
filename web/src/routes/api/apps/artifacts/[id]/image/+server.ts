import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import { ProxyError } from '#lib/server/apps/artifacts/proxy';
import type { RequestHandler } from './$types';

/**
 * An approved remote image for the frame's `<img>`: `?url=<https url>` of a
 * host approved in the artifact's `connect`. An image by its bytes, up to
 * 10 MB, cached on disk and served with long cache headers (the same rules
 * as the fetch proxy).
 */
export const GET: RequestHandler = async ({ params, url, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const target = url.searchParams.get('url');
	if (!target) error(400, 'Missing url.');
	try {
		const image = await artifacts.image(params.id, target);
		const headers: Record<string, string> = {
			'content-type': image.mime,
			// The URL names the image and the server keeps a copy of it.
			'cache-control': 'public, max-age=604800, immutable',
			etag: `"${image.key}"`
		};
		if (request.headers.get('if-none-match') === `"${image.key}"`)
			return new Response(null, { status: 304, headers });
		return new Response(new Uint8Array(image.body), { headers });
	} catch (err) {
		if (!(err instanceof ProxyError)) throw err;
		if (err.code === 'not-approved')
			return json({ error: 'not-approved', host: err.host }, { status: 403 });
		if (err.code === 'bad-url' || err.code === 'insecure') error(400, err.message);
		if (err.code === 'too-large') error(413, err.message);
		if (err.code === 'not-image') error(415, err.message);
		error(502, err.message);
	}
};
