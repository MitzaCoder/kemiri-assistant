import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import type { CheckinOverview } from '#lib/apps/checkins/types';
import { checkins } from '#lib/server/apps';
import { CheckinError } from '#lib/server/apps/checkins';
import { CheckinSettingsPatch } from '#lib/server/apps/checkins/store';
import { Conflict } from '#lib/server/sync/conflict';
import { merge3 } from '#lib/sync/merge';

/**
 * Check-ins, shared by the browser's remote functions
 * (`#lib/checkins.remote`) and the JSON API (`src/routes/api/apps/checkins`).
 */

export { CheckinSettingsPatch };

export function checkinOverview(): CheckinOverview {
	return checkins.overview();
}

/**
 * Saves what the patch names; a 400 with the first problem otherwise.
 * `base`, the settings a device saw when the user changed them offline:
 * one changed elsewhere since, to another value, is a `Conflict`.
 */
export function updateCheckinSettings(
	patch: v.InferOutput<typeof CheckinSettingsPatch>,
	base?: v.InferOutput<typeof CheckinSettingsPatch>
) {
	if (base) {
		const current = checkins.store().settings();
		const { conflicts } = merge3(base, patch, current as unknown as Record<string, unknown>);
		if (conflicts.length)
			throw new Conflict(
				'The check-in settings were changed elsewhere.',
				checkins.overview(),
				conflicts as string[]
			);
	}
	try {
		checkins.store().updateSettings(patch);
	} catch (err) {
		if (err instanceof v.ValiError) error(400, err.message);
		throw err;
	}
	return checkins.overview();
}

/** Sends a check-in now; resolves to its chat's id. */
export async function checkInNow(): Promise<{ sessionId: string }> {
	try {
		return { sessionId: await checkins.checkInNow() };
	} catch (err) {
		if (err instanceof CheckinError) error(409, err.message);
		throw err;
	}
}
