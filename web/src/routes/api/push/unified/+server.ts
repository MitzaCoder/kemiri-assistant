import { ECDH } from 'node:crypto';
import { assistantName } from '#lib/server/pi/assistant-name';
import { agentDir } from '#lib/server/pi/box';
import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime';
import { body, noContent } from '#lib/server/api/http';
import {
	allowedEndpoint,
	publicKey,
	pushTo,
	removePhone,
	saveSubscription
} from '#lib/server/push';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json({ publicKey: publicKey() });

export const POST: RequestHandler = async ({ request, locals, url }) => {
	if (!locals.session || !locals.user) error(401, 'Unauthorized');
	const { endpoint, keys, locale, confirm } = await body(
		request,
		v.object({
			endpoint: v.string(),
			keys: v.object({
				p256dh: v.pipe(v.string(), v.regex(/^B[A-Za-z0-9_-]{86}=?$/)),
				auth: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{22}(==)?$/))
			}),
			locale: v.picklist(locales),
			confirm: v.boolean()
		})
	);
	if (!allowedEndpoint(endpoint, true))
		error(400, 'Use ntfy.sh or add the trusted HTTPS push origin to PUSH_ORIGINS on the server.');
	try {
		ECDH.convertKey(Buffer.from(keys.p256dh, 'base64url'), 'prime256v1');
	} catch {
		error(400, 'Invalid Web Push key');
	}
	saveSubscription({
		endpoint,
		keys,
		locale,
		origin: url.origin,
		userId: locals.user.id,
		sessionId: locals.session.id,
		android: true
	});
	if (
		confirm &&
		!(await pushTo(endpoint, locals.user.id, (locale) => ({
			title: m.push_enabled_title({}, { locale }),
			body: m.push_enabled_body({ assistant: assistantName(agentDir) }, { locale }),
			url: '',
			tag: 'push-enabled'
		})))
	)
		error(502, 'The push server did not accept the test notification.');
	return noContent();
};
export const DELETE: RequestHandler = ({ locals }) => {
	if (!locals.session) error(401, 'Unauthorized');
	removePhone(locals.session.id);
	return noContent();
};
