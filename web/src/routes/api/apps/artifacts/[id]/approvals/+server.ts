import { error, json } from '@sveltejs/kit';
import { artifacts } from '#lib/server/apps';
import { isHost, isArtifactId } from '#lib/server/apps/artifacts/paths';
import { refreshHash } from '#lib/server/apps/artifacts/store';
import type { RequestHandler } from './$types';

/**
 * Records the user's approvals: `{ connect?: { host, approved }[], refresh?: boolean, link?: string }`
 * → `{ artifact: ArtifactDetail }`. Approving the refresh approves the
 * current schedule, script content and prompt, by their hash; changing any
 * of them needs a new approval.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	if (!isArtifactId(params.id)) error(404, 'No such artifact');
	const store = artifacts.store();
	if (!store.exists(params.id)) error(404, 'No such artifact');
	const payload = (await request.json().catch(() => undefined)) as
		| { connect?: { host?: unknown; approved?: unknown }[]; refresh?: unknown; link?: unknown }
		| undefined;
	if (!payload) error(400, 'Body must be an object.');

	if (Array.isArray(payload.connect)) {
		const allowed = new Set(store.manifest(params.id).manifest?.connect ?? []);
		for (const entry of payload.connect) {
			if (typeof entry?.host !== 'string' || !allowed.has(entry.host)) continue;
			store.approve(params.id, 'connect', entry.host, entry.approved === true);
		}
	}
	if (typeof payload.link === 'string' && isHost(payload.link))
		store.approve(params.id, 'link', payload.link, true);
	if (payload.refresh === true) {
		const { manifest } = store.manifest(params.id);
		if (manifest?.refresh)
			store.approveRefresh(params.id, refreshHash(store.folder(params.id), manifest));
	}
	const artifact = await store.detail(params.id);
	return json({ artifact });
};
