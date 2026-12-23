import { error } from '@sveltejs/kit';
import { ARTIFACT_FRAME_CSP } from '#lib/artifacts/protocol';
import { artifacts } from '#lib/server/apps';
import { frameErrorPage } from '#lib/server/apps/artifacts/frame';
import { isArtifactId } from '#lib/server/apps/artifacts/paths';
import type { RequestHandler } from './$types';

/**
 * `/frame/` is canonical: the page's relative `public/<x>` then resolves
 * under `/frame/public/`, not `/public/`. A client asking `/frame` (Android)
 * gets a 308 to `/frame/` and follows it. The `frame/public/[...path]` route
 * is a route of its own and keeps its paths as they are.
 */
export const trailingSlash = 'always';

/**
 * The built page, served with the frame CSP (sandbox, `connect-src 'none'`),
 * so it is sandboxed whether the app frames it or the URL is opened
 * directly. When it has not built, a page that says what failed.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const version = store.buildVersion(params.id);
	const known = request.headers.get('if-none-match');
	if (version && known === `"${version}"`)
		return new Response(null, {
			status: 304,
			headers: { etag: known, 'content-security-policy': ARTIFACT_FRAME_CSP }
		});
	const html = await store.page(params.id);
	const headers: Record<string, string> = {
		'content-type': 'text/html; charset=utf-8',
		'content-security-policy': ARTIFACT_FRAME_CSP,
		'cache-control': version ? 'private, no-cache' : 'no-store',
		...(version ? { etag: `"${version}"` } : {})
	};
	if (html === undefined) {
		const messages = store.buildErrors(params.id).map((e) => e.message);
		return new Response(frameErrorPage(params.id, messages), { status: 200, headers });
	}
	return new Response(html, { status: 200, headers });
};
