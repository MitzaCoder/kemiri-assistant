import { error } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { parseTile } from '#lib/server/apps/artifacts/tiles';
import type { RequestHandler } from './$types';

/** OpenStreetMap tiles, cached on the server with the app's own User-Agent. */
export const GET: RequestHandler = async ({ params }) => {
	const y = params.y.replace(/\.png$/i, '');
	const tile = parseTile(params.z, params.x, y);
	if (!tile) error(404, 'Not found');
	const image = await artifacts.tile(tile.z, tile.x, tile.y);
	if (!image) error(502, 'Could not fetch the tile');
	return new Response(new Uint8Array(image.body), {
		headers: { 'content-type': image.contentType, 'cache-control': 'public, max-age=604800' }
	});
};
