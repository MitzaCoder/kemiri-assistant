import { assistantName } from '#lib/server/pi/assistant-name';
import { agentDir } from '#lib/server/pi/box';
import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime';
import { body, noContent } from '#lib/server/api/http';
import { deleteFcmToken, fcmEnabled, fcmPushTo, saveFcmToken } from '#lib/server/fcm';
import { removePhone } from '#lib/server/push';
import type { RequestHandler } from './$types';

const Token = v.pipe(v.string(), v.minLength(1), v.maxLength(4096));

/** Whether the server can send to the Android app; without it, the app hides its bell. */
export const GET: RequestHandler = () => json({ enabled: fcmEnabled() });

/**
 * Registers the app's FCM token (again, if known) with its language, as the
 * signed-in owner's. With `confirm`, pushes a first notification, like the
 * browser's bell does. The Android app sends its session as a bearer token
 * (AUTH.md); the gate in `hooks.server.ts` rejects a call without one.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user || !locals.session) error(401, 'Unauthorized');
	const { token, locale, confirm } = await body(
		request,
		v.object({ token: Token, locale: v.picklist(locales), confirm: v.optional(v.boolean()) })
	);
	removePhone(locals.session.id);
	saveFcmToken(token, locale, locals.user.id, locals.session.id);
	if (confirm) {
		await fcmPushTo(token, locals.user.id, (locale) => ({
			title: m.push_enabled_title({}, { locale }),
			body: m.push_enabled_body({ assistant: assistantName(agentDir) }, { locale }),
			url: '',
			tag: 'push-enabled'
		}));
	}
	return noContent();
};

export const DELETE: RequestHandler = async ({ request, locals }) => {
	if (!locals.user || !locals.session) error(401, 'Unauthorized');
	const { token } = await body(request, v.object({ token: Token }));
	deleteFcmToken(token, locals.user.id);
	return noContent();
};
