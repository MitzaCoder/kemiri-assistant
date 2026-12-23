import { whoOf } from '#lib/apps/notifications/types';
import type { PushMessage } from '#lib/notifications';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime';
import type { Reminder } from './types';

/** Where a reminder came from, as its push says; undefined for one the user wrote from scratch. */
export function fromOf(reminder: Reminder): string | undefined {
	const [first] = reminder.notifications;
	if (first) {
		const who = whoOf(first);
		return who === first.app ? first.app : `${first.app} · ${who}`;
	}
	return reminder.chat?.title ?? undefined;
}

/**
 * The push a reminder going off sends: its text, where it came from, and
 * Snooze and Done. The browser shows the same when it rings one itself,
 * offline (`#lib/offline/alarms`).
 */
export function pushOf(reminder: Reminder, locale: Locale): PushMessage {
	const from = fromOf(reminder);
	return {
		title: reminder.text,
		body: from
			? m.push_reminder_body({ from }, { locale })
			: m.push_reminder_body_plain({}, { locale }),
		url: `reminders?id=${reminder.id}`,
		tag: `reminder:${reminder.id}`,
		reminder: String(reminder.id),
		at: String(reminder.at),
		actions: [
			{ action: 'snooze', title: m.push_reminder_snooze({}, { locale }) },
			{ action: 'done', title: m.push_reminder_done({}, { locale }) }
		]
	};
}
