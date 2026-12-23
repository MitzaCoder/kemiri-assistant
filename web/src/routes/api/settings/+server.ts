import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { body, orConflict } from '#lib/server/api/http';
import { SettingsPatch, update } from '#lib/server/api/settings';
import { getSettings } from '#lib/server/pi/runtime';
import type { RequestHandler } from './$types';

/** The settings: the model and effort of new chats. */
export const GET: RequestHandler = async () => json(await getSettings());

/**
 * Changes the settings the body names; returns them all. A change made
 * offline adds `base`, the values it changed from: changed elsewhere
 * since, it is a 409 (a conflict).
 */
export const PATCH: RequestHandler = ({ request }) =>
	orConflict(async () => {
		const { base, ...patch } = await body(
			request,
			v.object({ ...SettingsPatch.entries, base: v.optional(SettingsPatch) })
		);
		return json(await update(patch, base));
	});
