import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq } from 'drizzle-orm';
import { FIREBASE_SERVICE_ACCOUNT } from '$app/env/private';
import type { PushMessage } from '#lib/notifications';
import type { Locale } from '#lib/paraglide/runtime';
import { db } from '#lib/server/db';
import { pushFcmToken } from '#lib/server/db/schema';
import { recordOwnPush } from '#lib/server/own-pushes';

/**
 * Push notifications to the Android app through Firebase Cloud Messaging
 * (HTTP v1 API), next to Web Push for browsers (`#lib/server/push`).
 *
 * Signs in with the Firebase project's service account key, whose path is in
 * `FIREBASE_SERVICE_ACCOUNT`; without it, FCM is off and the app hides its
 * bell. Messages are data-only, so the app draws the notification itself:
 * one per chat, replaced by the next and cleared when the chat is opened.
 */

type FcmToken = typeof pushFcmToken.$inferSelect;

interface ServiceAccount {
	project_id: string;
	client_email: string;
	private_key: string;
	token_uri?: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** Same as for Web Push: a message nobody reads within this long is dropped. */
const TTL_SECONDS = 6 * 3600;
const SEND_TIMEOUT_MS = 10_000;

let account: ServiceAccount | null | undefined;
let access: { token: string; expires: number } | undefined;

function serviceAccount(): ServiceAccount | null {
	if (account !== undefined) return account;
	if (!FIREBASE_SERVICE_ACCOUNT) return (account = null);
	try {
		account = JSON.parse(readFileSync(FIREBASE_SERVICE_ACCOUNT, 'utf8')) as ServiceAccount;
	} catch (err) {
		console.error(`Cannot read the Firebase service account ${FIREBASE_SERVICE_ACCOUNT}`, err);
		account = null;
	}
	return account;
}

/** Whether the server can send to the Android app. */
export function fcmEnabled(): boolean {
	return serviceAccount() !== null;
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');

/** An OAuth access token for FCM, from a JWT signed with the service account key (RFC 7523). */
async function accessToken(sa: ServiceAccount): Promise<string> {
	if (access && access.expires > Date.now() + 60_000) return access.token;
	const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
	const now = Math.floor(Date.now() / 1000);
	const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
	const claims = base64url(
		JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 })
	);
	const signature = createSign('RSA-SHA256')
		.update(`${header}.${claims}`)
		.sign(sa.private_key, 'base64url');
	const res = await fetch(tokenUri, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion: `${header}.${claims}.${signature}`
		}),
		signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
	});
	if (!res.ok) throw new Error(`Google token endpoint: HTTP ${res.status} ${await res.text()}`);
	const { access_token, expires_in } = (await res.json()) as {
		access_token: string;
		expires_in: number;
	};
	access = { token: access_token, expires: Date.now() + expires_in * 1000 };
	return access_token;
}

export function saveFcmToken(token: string, locale: Locale, userId: string, sessionId: string) {
	db.insert(pushFcmToken)
		.values({ token, locale, userId, sessionId })
		.onConflictDoUpdate({ target: pushFcmToken.token, set: { locale, userId, sessionId } })
		.run();
}

/** An install that is gone (uninstalled or token rotated) leaves no token, whoever owned it. */
function dropFcmToken(token: string) {
	db.delete(pushFcmToken).where(eq(pushFcmToken.token, token)).run();
}

/** Signs this install out of notifications; another user's token is left alone. */
export function deleteFcmToken(token: string, userId: string) {
	db.delete(pushFcmToken)
		.where(and(eq(pushFcmToken.token, token), eq(pushFcmToken.userId, userId)))
		.run();
}

/**
 * A message the app takes as "take this tag's notification away". Apps
 * too old to know it show it, so it reads as a notification too: it
 * replaces the old one with its title and body.
 */
type FcmMessage = PushMessage | (PushMessage & { type: 'clear' });

/**
 * Posts a data message to one install; false when the install is gone
 * (the app was uninstalled or its token rotated).
 */
async function deliver(
	sa: ServiceAccount,
	token: string,
	data: Record<string, string>,
	android: { priority: 'HIGH' | 'NORMAL'; collapseKey?: string }
): Promise<boolean> {
	const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${await accessToken(sa)}`,
			'content-type': 'application/json'
		},
		body: JSON.stringify({
			message: {
				token,
				data,
				android: {
					priority: android.priority,
					ttl: `${TTL_SECONDS}s`,
					...(android.collapseKey ? { collapse_key: android.collapseKey } : {})
				}
			}
		}),
		signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
	});
	if (res.ok) return true;
	const text = await res.text();
	if (res.status === 404 || text.includes('UNREGISTERED')) return false;
	console.error(`FCM send failed: HTTP ${res.status} ${text}`);
	return true;
}

async function send(sa: ServiceAccount, device: FcmToken, message: FcmMessage) {
	// Data messages carry only strings; the app labels its own buttons.
	const data = Object.fromEntries(
		Object.entries(message).filter(([key]) => key !== 'actions')
	) as Record<string, string>;
	const delivered = await deliver(sa, device.token, data, {
		// Wakes the app in Doze, like Web Push's `urgency: high`.
		priority: 'HIGH',
		// Undelivered messages for the same chat replace each other.
		collapseKey: message.tag || undefined
	});
	if (!delivered) dropFcmToken(device.token);
}

/**
 * Tells app installs that `datasets` changed, so they sync them
 * (`#lib/server/sync`): a data message that shows nothing, `{ type: 'sync',
 * datasets: 'a,b' }`. Undelivered ones replace each other, so an install
 * syncs everything when one comes. Waking the phone is kept for `urgent`
 * changes (a reminder its alarm must know). Returns the tokens of installs
 * that are gone.
 */
export async function fcmNudge(
	tokens: readonly string[],
	datasets: readonly string[],
	urgent: boolean
): Promise<string[]> {
	const sa = serviceAccount();
	if (!sa) return [];
	const gone: string[] = [];
	await Promise.all(
		tokens.map(async (token) => {
			try {
				const delivered = await deliver(
					sa,
					token,
					{ type: 'sync', datasets: datasets.join(',') },
					{ priority: urgent ? 'HIGH' : 'NORMAL', collapseKey: 'sync' }
				);
				if (!delivered) gone.push(token);
			} catch (err) {
				console.error('FCM nudge failed', err);
			}
		})
	);
	return gone;
}

async function sendAll(devices: FcmToken[], message: (locale: Locale) => FcmMessage) {
	const sa = serviceAccount();
	if (!sa) return;
	await Promise.all(
		devices.map((device) =>
			send(sa, device, message(device.locale as Locale)).catch((err) =>
				console.error('FCM send failed', err)
			)
		)
	);
}

/** Sends to one device, e.g. to confirm notifications work. */
export async function fcmPushTo(
	token: string,
	userId: string,
	message: (locale: Locale) => PushMessage
) {
	recordOwnPush(message);
	const device = db
		.select()
		.from(pushFcmToken)
		.where(and(eq(pushFcmToken.token, token), eq(pushFcmToken.userId, userId)))
		.get();
	if (device) await sendAll([device], message);
}

/** Sends to every registered device, in its language. Only the owner's devices are stored. */
export async function fcmPushToAll(message: (locale: Locale) => PushMessage) {
	// `pushToAll` records what the assistant sent before it calls this, so the phone's copy is recognized.
	await sendAll(db.select().from(pushFcmToken).all(), message);
}

/** Takes the notification with the message's tag off every device; apps too old to show the message instead. */
export async function fcmClearAll(message: (locale: Locale) => PushMessage) {
	await sendAll(db.select().from(pushFcmToken).all(), (locale) => ({
		...message(locale),
		type: 'clear'
	}));
}
