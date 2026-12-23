import type { PushMessage } from '#lib/notifications';
import { locales, type Locale } from '#lib/paraglide/runtime';

/**
 * What the assistant itself pushed, so a notification the phone shows for one is
 * told from a notification someone else wrote. Without it a reminder goes
 * off, the assistant pushes it, the phone's listener sends the notification back,
 * and the triage run proposes the same reminder again (`apps/notifications`).
 *
 * This is only the hook between the code that sends (`push.ts`, `fcm.ts`)
 * and the notifications app, which keeps the log in its own file
 * (`NotificationStore.recordPush`). A push is remembered for every language
 * before it is sent, so whichever one the phone shows is the assistant's own.
 */

type Recorder = (message: PushMessage, at: number) => void;

let recorder: Recorder | undefined;

/** The notifications app records into its store while it is running; nothing is remembered without it. */
export function ownPushesRecordedBy(fn: Recorder | undefined) {
	recorder = fn;
}

/** Remembers what a push says, in every language, at `at`; the phone gets one of them. */
export function recordOwnPush(message: (locale: Locale) => PushMessage, at = Date.now()) {
	if (!recorder) return;
	for (const locale of locales) recorder(message(locale), at);
}
