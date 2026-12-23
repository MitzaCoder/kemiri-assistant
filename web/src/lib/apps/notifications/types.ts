import type { Reminder } from '#lib/apps/reminders/types';

/** How a notification left the phone: the user opened or dismissed it, or the app took it back. */
export type Removal = 'opened' | 'dismissed' | 'app' | 'other';

/**
 * One thing the phone showed: a message of a conversation, or a
 * notification's content. A notification that carries a conversation
 * (WhatsApp, Signal, …) becomes one of these per message.
 */
export interface PhoneNotification {
	id: number;
	/** The app's name as the phone shows it, and its package. */
	app: string;
	package: string;
	/** The chat it belongs to: a group's name, or the other person in a one-to-one chat. */
	conversation: string | null;
	/** Who wrote the message, in a conversation. */
	sender: string | null;
	title: string | null;
	text: string | null;
	/** When the message was sent, or the notification posted, in ms. */
	postedAt: number;
	/** When it left the phone, and how; null while it is still there. */
	removedAt: number | null;
	removal: Removal | null;
	/**
	 * the assistant itself pushed this (a reminder, a suggestion, a reply), and the
	 * phone sent its own notification back. Never read by the triage run.
	 */
	own?: boolean;
}

/** What saying who a notification is from and what it says needs: a notification, or a reminder's copy of one. */
export type NotificationLike = Pick<
	PhoneNotification,
	'app' | 'conversation' | 'sender' | 'title' | 'text'
>;

/** Who a notification is from: the sender in a group, the other person, or the title. */
export function whoOf(n: NotificationLike): string {
	if (n.sender && n.conversation && n.sender !== n.conversation)
		return `${n.sender} · ${n.conversation}`;
	return n.sender ?? n.conversation ?? n.title ?? n.app;
}

export interface NotificationApp {
	app: string;
	package: string;
	count: number;
}

/**
 * How a phone's notification listener is, as the phone last said:
 * Android passes it notifications, stopped doing so, took its access
 * away, or the user turned sending off.
 */
export type ListenerState = 'connected' | 'disconnected' | 'no-access' | 'off';

export const LISTENER_STATES: readonly ListenerState[] = [
	'connected',
	'disconnected',
	'no-access',
	'off'
];

/** A phone that sends its notifications. */
export interface PhoneDevice {
	/** The random id the phone made for itself. */
	id: string;
	/** When it last sent anything, in ms. */
	seenAt: number;
	/** Null for a phone whose app is too old to say. */
	listener: ListenerState | null;
	/** Since when the listener is so, in ms. */
	listenerSince: number | null;
}

/**
 * A phone checks in at least every 15 minutes (`ListenerWatchdog.kt`), but
 * Android may hold that back a while; after this long without, it has gone
 * quiet.
 */
export const QUIET_MS = 60 * 60_000;

export interface DeviceWarning {
	kind: 'disconnected' | 'no-access' | 'quiet';
	since: number;
}

/**
 * What is wrong with a phone, so the notifications page can say it
 * rather than look complete: its listener stopped or lost access, or it
 * has not checked in for `QUIET_MS`. Nothing for a phone turned off or
 * too old to check in.
 */
export function deviceWarning(device: PhoneDevice, now = Date.now()): DeviceWarning | null {
	if (device.listener === null || device.listener === 'off') return null;
	if (device.listener !== 'connected')
		return { kind: device.listener, since: device.listenerSince ?? device.seenAt };
	if (now - device.seenAt > QUIET_MS) return { kind: 'quiet', since: device.seenAt };
	return null;
}

export interface NotificationList {
	notifications: PhoneNotification[];
	/** Suggestions and reminders set that are about the listed notifications, soonest first. */
	reminders: Reminder[];
	/** Every app with notifications kept, most first, for filtering. */
	apps: NotificationApp[];
	/** The phones that send them, last seen first. */
	devices: PhoneDevice[];
}

/** A reminder being written before it is set: what, and when in ms. */
export interface ReminderDraft {
	text: string;
	at: number;
}

/**
 * What asking the assistant for a reminder gave: its draft, or, when it could
 * not (`error`), the reminder as it was, or one made from the
 * notification (`apps/reminders/times.ts`).
 */
export interface DraftResult extends ReminderDraft {
	drafted: boolean;
	error?: string;
}

/** How the triage run is doing. */
export interface TriageState {
	/** The user can turn it off; it is on until then. */
	enabled: boolean;
	/** When the last run ended, in ms, and why it failed if it did. */
	lastRunAt: number | null;
	lastError: string | null;
}
