import type { PhoneNotification } from '#lib/apps/notifications/types';

/**
 * Where a reminder is in its life. `suggested`: the triage run proposed
 * it and the user has not decided. `set`: it goes off at its time.
 * `fired`: it went off. `done`: the user marked it done. `dismissed`: the
 * user turned the suggestion down. `cancelled`: the user called it off
 * once set. Only the first two are to come; the rest are its history,
 * and any of them can be set again.
 */
export type ReminderStatus = 'suggested' | 'set' | 'fired' | 'done' | 'dismissed' | 'cancelled';

export const PENDING: readonly ReminderStatus[] = ['suggested', 'set'];

/**
 * The history a device keeps, and the most the server sends in a whole
 * snapshot: the newest rows, last closed first (`ReminderStore.all`).
 */
export const MAX_HISTORY = 500;

/**
 * Who made it: the triage run from notifications (`suggested` until the
 * user decides), the user themselves (from a notification or not), or
 * the assistant in a chat.
 */
export type ReminderMaker = 'triage' | 'user' | 'chat';

/**
 * A notification a reminder is about, as it was when the reminder was
 * made: the copy stays after the notification is deleted (`KEEP_DAYS`).
 */
export type ReminderSource = Pick<
	PhoneNotification,
	'id' | 'app' | 'package' | 'conversation' | 'sender' | 'title' | 'text' | 'postedAt'
> & {
	/** The notification is still kept, so the notifications page can show it. */
	kept: boolean;
};

/** The chat a reminder was set in. */
export interface ReminderChat {
	id: string;
	/** Its name now, or as it was when the reminder was set; null when it had none yet. */
	title: string | null;
	/** The chat still exists. */
	kept: boolean;
}

export interface Reminder {
	id: number;
	/** What to remind the user of. */
	text: string;
	/** When it goes off, or went off, in ms. */
	at: number;
	status: ReminderStatus;
	by: ReminderMaker;
	createdAt: number;
	/** When it last changed, in ms. */
	updatedAt: number;
	/**
	 * When the user or a chat last changed it, in ms; going off is not a
	 * change. A change made offline says the one it was made on (`base`).
	 */
	editedAt: number;
	/** When it left the pending ones (went off, done, dismissed, cancelled), in ms. */
	closedAt: number | null;
	/** The notifications it is about, oldest first; none for one set in a chat or from scratch. */
	notifications: ReminderSource[];
	chat: ReminderChat | null;
	/**
	 * One of its notifications looks addressed to an assistant rather than
	 * to the user, as a message trying to steer the assistant would be.
	 */
	suspect: boolean;
}

export interface ReminderList {
	/** What the triage run suggests, soonest first. */
	suggested: Reminder[];
	/** Set to go off, soonest first. */
	upcoming: Reminder[];
	/** The rest, the last to leave the pending ones first: at most the limit asked for. */
	history: Reminder[];
	/** How many are in the history in all, matching the search. */
	historyCount: number;
}

/** What the sidebar shows next to Reminders. */
export interface ReminderSummary {
	/** Suggestions waiting for the user. */
	suggested: number;
}
