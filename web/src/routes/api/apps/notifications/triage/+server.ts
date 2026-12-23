import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { body, orConflict } from '#lib/server/api/http';
import { setTriageEnabled, triageState } from '#lib/server/api/notifications';
import type { RequestHandler } from './$types';

/** How the triage run is doing: `{ enabled, lastRunAt, lastError }`. */
export const GET: RequestHandler = () => json(triageState());

/** Turns the triage run on or off: `{ enabled, base? }` → how it is doing (`base` as for settings). */
export const PUT: RequestHandler = ({ request }) =>
	orConflict(async () => {
		const { enabled, base } = await body(
			request,
			v.object({ enabled: v.boolean(), base: v.optional(v.boolean()) })
		);
		return json(setTriageEnabled(enabled, base));
	});
