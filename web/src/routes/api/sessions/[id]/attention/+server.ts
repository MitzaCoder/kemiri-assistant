import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { locales } from '#lib/paraglide/runtime';
import { getSession } from '#lib/server/pi/sessions';
import type { RequestHandler } from './$types';

const Report = v.object({
	viewer: v.pipe(v.string(), v.maxLength(64)),
	attending: v.boolean(),
	/** The app's language, which the command checker explains calls in. */
	locale: v.optional(v.picklist(locales))
});

/**
 * Whether a browser is looking at the chat, so the server knows when to
 * send push notifications. A plain endpoint rather than a remote command:
 * browsers post here with `sendBeacon`, which still delivers while a page
 * is being hidden or closed.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const report = v.safeParse(Report, await request.json().catch(() => undefined));
	if (!report.success) error(400, 'Invalid attention report');
	const live = await getSession(params.id);
	if (!live) error(404, 'Chat not found');
	live.attend(report.output.viewer, report.output.attending, report.output.locale);
	return new Response(null, { status: 204 });
};
