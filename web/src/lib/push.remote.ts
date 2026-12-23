import { assistantName } from '#lib/server/pi/assistant-name';
import { agentDir } from '#lib/server/pi/box';
import { command, getRequestEvent, query } from '$app/server';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
import { locales } from '#lib/paraglide/runtime';
import {
	allowedEndpoint,
	deleteSubscription,
	publicKey,
	pushTo,
	saveSubscription
} from '#lib/server/push';

const Subscription = v.object({
	endpoint: v.pipe(
		v.string(),
		v.url(),
		v.check((endpoint) => allowedEndpoint(endpoint))
	),
	keys: v.object({ p256dh: v.string(), auth: v.string() })
});

/** The session the gate (`hooks.server.ts`) let through; a remote function is private too. */
function signedIn() {
	const { locals } = getRequestEvent();
	if (!locals.user) throw new Error('Not signed in');
	return locals.user;
}

export const getPushKey = query(() => {
	signedIn();
	return publicKey();
});

/** Stores this browser's subscription (again, if known). With `confirm`, pushes a first notification. */
export const savePushSubscription = command(
	v.object({
		subscription: Subscription,
		locale: v.picklist(locales),
		confirm: v.boolean()
	}),
	async ({ subscription, locale, confirm }) => {
		const user = signedIn();
		const { request, url } = getRequestEvent();
		// The server may sit behind a plain-HTTP proxy; the browser's origin is the public one.
		const origin = request.headers.get('origin') ?? url.origin;
		saveSubscription({
			...subscription,
			locale,
			origin,
			userId: user.id,
			sessionId: getRequestEvent().locals.session!.id
		});
		if (confirm) {
			await pushTo(subscription.endpoint, user.id, (locale) => ({
				title: m.push_enabled_title({}, { locale }),
				body: m.push_enabled_body({ assistant: assistantName(agentDir) }, { locale }),
				url: '',
				tag: 'push-enabled'
			}));
		}
	}
);

export const deletePushSubscription = command(v.string(), (endpoint) => {
	deleteSubscription(endpoint, signedIn().id);
});
