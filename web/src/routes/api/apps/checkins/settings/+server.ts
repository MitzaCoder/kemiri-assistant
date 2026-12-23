import { json } from '@sveltejs/kit';
import { CheckinSettingsPatch, updateCheckinSettings } from '#lib/server/api/checkins';
import * as v from 'valibot';
import { body, orConflict } from '#lib/server/api/http';
import type { RequestHandler } from './$types';

/**
 * Changes the settings the body names; returns the overview, as `GET ..`
 * does. A change made offline adds `base`, the values it changed from:
 * changed elsewhere since, it is a 409 (a conflict).
 */
export const PATCH: RequestHandler = ({ request }) =>
	orConflict(async () => {
		const { base, ...patch } = await body(
			request,
			v.object({ ...CheckinSettingsPatch.entries, base: v.optional(CheckinSettingsPatch) })
		);
		return json(updateCheckinSettings(patch, base));
	});
