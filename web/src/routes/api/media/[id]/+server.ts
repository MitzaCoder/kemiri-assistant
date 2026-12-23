import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { error } from '@sveltejs/kit';
import { mediaStore } from '#lib/server/media';
import { chatsDir } from '#lib/server/pi/box';
import type { RequestHandler } from './$types';

/**
 * A file kept with a chat or an app (`#lib/server/media`): an image shown in
 * a chat, a ticket's PDF. `?download=<name>` saves it under that name. Ids
 * are content hashes, so a file never changes and caches for good.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	if (!/^[0-9a-f]{32}$/.test(params.id)) error(404, 'No such file');
	const store = mediaStore(chatsDir);
	const file = store.get(params.id);
	if (!file) error(404, 'No such file');
	const download = url.searchParams.get('download');
	const name = (download || file.name).replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 100);
	const body = Readable.toWeb(createReadStream(store.pathOf(file.media))) as ReadableStream;
	return new Response(body, {
		headers: {
			'content-type': file.mime,
			'content-length': String(file.size),
			'cache-control': 'private, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff',
			'content-disposition': `${download === null ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`
		}
	});
};
