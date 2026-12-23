import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { SessionId, setTags, Tags } from '#lib/server/api/chat';
import { body, param } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/**
 * `{ tags, base? }` replaces the chat's tags; returns them as stored
 * (normalized, sorted). `base`, the tags a device saw when changing them
 * offline, keeps what changed elsewhere meanwhile.
 */
export const PUT: RequestHandler = async ({ params, request }) => {
	const { tags, base } = await body(request, v.object({ tags: Tags, base: v.optional(Tags) }));
	return json({ tags: await setTags(param(params.id, SessionId), tags, base) });
};
