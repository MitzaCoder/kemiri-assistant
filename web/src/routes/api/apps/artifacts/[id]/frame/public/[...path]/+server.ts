import { error } from '@sveltejs/kit';
import { grantedBytes } from '#lib/server/granted-files';
import path from 'node:path';
import { artifacts } from '#lib/server/apps';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

const TYPES: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.pdf': 'application/pdf',
	'.json': 'application/json',
	'.css': 'text/css',
	'.js': 'text/javascript',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain'
};

/** A file from the artifact's `public/`, and only from there. */
export const GET: RequestHandler = async ({ params }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const relative = params.path ?? '';
	if (relative.includes('\0')) error(400, 'Bad path');
	// Resolve through symlinks and insist the real file is under public/.
	const root = path.join(store.folder(params.id), 'public');
	const { realpath } = await import('node:fs/promises');
	const full = path.resolve(root, relative);
	let realRoot: string;
	let realFile: string;
	try {
		realRoot = await realpath(root);
		realFile = await realpath(full);
	} catch {
		error(404, 'Not found');
	}
	if (realFile !== realRoot && !realFile.startsWith(`${realRoot}${path.sep}`))
		error(404, 'Not found');
	let body: Buffer;
	try {
		body = grantedBytes(full);
	} catch {
		error(404, 'Not found');
	}
	const type = TYPES[path.extname(realFile).toLowerCase()] ?? 'application/octet-stream';
	return new Response(new Uint8Array(body), {
		headers: { 'content-type': type, 'cache-control': 'private, max-age=300' }
	});
};
