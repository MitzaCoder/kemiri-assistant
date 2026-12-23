import webpush, { WebPushError } from 'web-push';
import { and, desc, eq, gt, notInArray } from 'drizzle-orm';
import type { Locale } from '#lib/paraglide/runtime';
import type { PushMessage } from '#lib/notifications';
import { db } from '#lib/server/db';
import { pushFcmToken, pushSubscription, pushVapidKey, session } from '#lib/server/db/schema';
import { PUSH_ORIGINS } from '$app/env/private';
import { fcmClearAll, fcmPushToAll } from '#lib/server/fcm';
import { recordOwnPush } from '#lib/server/own-pushes';

type Subscription = typeof pushSubscription.$inferSelect;

/** A message nobody reads within this long is dropped by the push service. */
const TTL_SECONDS = 6 * 3600;
const SEND_TIMEOUT_MS = 10_000;

let keys: { publicKey: string; privateKey: string } | undefined;

function vapidKey() {
	if (keys) return keys;
	let row = db.select().from(pushVapidKey).get();
	if (!row) {
		db.insert(pushVapidKey)
			.values({ id: 1, ...webpush.generateVAPIDKeys() })
			.onConflictDoNothing()
			.run();
		row = db.select().from(pushVapidKey).get()!;
	}
	keys = { publicKey: row.publicKey, privateKey: row.privateKey };
	return keys;
}

/** The key browsers subscribe with (`applicationServerKey`). */
export function publicKey(): string {
	return vapidKey().publicKey;
}

// A paired client may not turn the server into a POST proxy. Trust only
// these providers and exact origins selected by the operator (including
// private ntfy). web-push uses https.request and never follows redirects.
export function allowedEndpoint(endpoint: string, android = false) {
	try {
		const url = new URL(endpoint);
		if (
			url.protocol !== 'https:' ||
			url.username ||
			url.password ||
			endpoint.includes('#') ||
			url.href !== endpoint
		)
			return false;
		const origins = PUSH_ORIGINS?.split(',').map((o) => o.trim()) ?? [];
		if (origins.includes(url.origin) || url.origin === 'https://ntfy.sh') return true;
		return (
			!android &&
			[
				'https://fcm.googleapis.com',
				'https://updates.push.services.mozilla.com',
				'https://web.push.apple.com'
			].includes(url.origin)
		);
	} catch {
		return false;
	}
}

export interface NewSubscription {
	endpoint: string;
	keys: { p256dh: string; auth: string };
	locale: Locale;
	origin: string;
	userId: string;
	sessionId: string;
	android?: boolean;
}

export function removePhone(sessionId: string) {
	db.delete(pushSubscription)
		.where(and(eq(pushSubscription.sessionId, sessionId), eq(pushSubscription.android, true)))
		.run();
}

export function saveSubscription({ keys, android = false, ...subscription }: NewSubscription) {
	if (!allowedEndpoint(subscription.endpoint, android)) throw new Error('Untrusted push endpoint');
	const values = { ...subscription, ...keys, android };
	db.transaction(() => {
		if (android) {
			removePhone(subscription.sessionId);
			db.delete(pushFcmToken).where(eq(pushFcmToken.sessionId, subscription.sessionId)).run();
		}
		db.insert(pushSubscription)
			.values(values)
			.onConflictDoUpdate({ target: pushSubscription.endpoint, set: values })
			.run();
	});
}

/** A browser that stopped existing (404/410) leaves no subscription, whoever owned it. */
function dropSubscription(endpoint: string) {
	db.delete(pushSubscription).where(eq(pushSubscription.endpoint, endpoint)).run();
}

/** Signs this browser out of notifications; another user's endpoint is left alone. */
export function deleteSubscription(endpoint: string, userId: string) {
	db.delete(pushSubscription)
		.where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, userId)))
		.run();
}

/** The language of the phone, else the browser, that turned notifications on last. */
export function notifiedLocale(): Locale | undefined {
	const phone = db
		.select({ locale: pushFcmToken.locale })
		.from(pushFcmToken)
		.orderBy(desc(pushFcmToken.createdAt))
		.get();
	const browser = phone
		? undefined
		: db
				.select({ locale: pushSubscription.locale })
				.from(pushSubscription)
				.orderBy(desc(pushSubscription.createdAt))
				.get();
	return (phone ?? browser)?.locale as Locale | undefined;
}

async function send(subscription: Subscription, message: PushMessage) {
	if (!allowedEndpoint(subscription.endpoint, subscription.android)) return false;
	const { publicKey, privateKey } = vapidKey();
	try {
		await webpush.sendNotification(
			{
				endpoint: subscription.endpoint,
				keys: { p256dh: subscription.p256dh, auth: subscription.auth }
			},
			JSON.stringify(subscription.android ? { ...message, actions: undefined } : message),
			{
				vapidDetails: { subject: subscription.origin, publicKey, privateKey },
				TTL: TTL_SECONDS,
				urgency: 'high',
				timeout: SEND_TIMEOUT_MS
			}
		);
		return true;
	} catch (err) {
		// The browser unsubscribed, or the user revoked the permission.
		if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
			dropSubscription(subscription.endpoint);
		} else {
			console.error(`Push to ${new URL(subscription.endpoint).host} failed`);
		}
		return false;
	}
}

/** Sends to one browser, e.g. to confirm notifications work. */
export async function pushTo(
	endpoint: string,
	userId: string,
	message: (locale: Locale) => PushMessage
) {
	recordOwnPush(message);
	const subscription = db
		.select()
		.from(pushSubscription)
		.where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, userId)))
		.get();
	if (subscription) return send(subscription, message(subscription.locale as Locale));
}

/** Better Auth may leave expired rows in place until the next session lookup. */
function pruneExpired() {
	const active = db
		.select({ id: session.id })
		.from(session)
		.where(gt(session.expiresAt, new Date()));
	db.delete(pushSubscription).where(notInArray(pushSubscription.sessionId, active)).run();
	db.delete(pushFcmToken).where(notInArray(pushFcmToken.sessionId, active)).run();
}

/**
 * Sends to every subscribed browser and Android app, in its language. Only
 * the owner's devices are stored, so background work (which has no request)
 * reaches exactly the owner, as AUTH.md asks.
 */
export async function pushToAll(message: (locale: Locale) => PushMessage) {
	recordOwnPush(message);
	pruneExpired();
	const subscriptions = db.select().from(pushSubscription).all();
	await Promise.all([
		...subscriptions.map((s) => send(s, message(s.locale as Locale))),
		fcmPushToAll(message)
	]);
}

/** Browsers cannot process silent clears. Only send them to native clients. */
export async function clearPhones(message: (locale: Locale) => PushMessage) {
	pruneExpired();
	const phones = db.select().from(pushSubscription).where(eq(pushSubscription.android, true)).all();
	await Promise.all([
		fcmClearAll(message),
		...phones.map((phone) => {
			const clear = { ...message(phone.locale as Locale), type: 'clear' };
			return send(phone, clear);
		})
	]);
}
