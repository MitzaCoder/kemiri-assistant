/**
 * Check-ins: a few times a day the assistant asks what the user did and what is
 * worth remembering, and writes what they answer to the journal
 * (`server/apps/checkins`). Shared by the server, the web app and, as
 * JSON, the Android app.
 */

/** `HH:MM`, 24-hour, in the workspace's time zone. */
export type ClockTime = string;

export const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The language the questions are written in; `auto` follows the user's recent chats. */
export type CheckinLanguage = 'auto' | 'ro' | 'en';

export const CHECKIN_LANGUAGES: readonly CheckinLanguage[] = ['auto', 'ro', 'en'];

export interface CheckinSettings {
	enabled: boolean;
	/** When to ask during the day, soonest first. */
	times: ClockTime[];
	/**
	 * Minutes either side of each time: within them a check-in goes out at
	 * the first good moment (the user picked up the phone, a burst of
	 * messages ended), or at the end if none comes.
	 */
	window: number;
	/** Move each time toward when the user actually answers it. */
	adaptive: boolean;
	/** The evening summary: what was saved today, and what is missing. */
	evening: { enabled: boolean; at: ClockTime };
	/** Nights: nothing is sent from `from` to `to`; the same times mean never quiet. */
	quiet: { from: ClockTime; to: ClockTime };
	language: CheckinLanguage;
}

export const DEFAULT_CHECKIN_SETTINGS: CheckinSettings = {
	enabled: false,
	times: ['13:00', '18:00'],
	window: 45,
	adaptive: true,
	evening: { enabled: true, at: '21:30' },
	quiet: { from: '22:30', to: '08:00' },
	language: 'auto'
};

export const MAX_TIMES = 8;
export const MIN_WINDOW = 0;
export const MAX_WINDOW = 120;

/** A time of the day's plan, the evening summary, or one the user asked for by hand. */
export type CheckinKind = 'time' | 'evening' | 'manual';

/**
 * `pending` from when it is sent until the user answers (`answered`), says
 * they are done (`finished`), or lets it go (`ignored`: the next check-in
 * went out, or hours passed). `skipped` never went out; `failed` could not
 * start its chat.
 */
export type CheckinStatus =
	'sending' | 'pending' | 'answered' | 'finished' | 'ignored' | 'skipped' | 'failed';

/**
 * Why a check-in went out when it did, or why it was skipped:
 * `phone` the user just opened or dismissed a notification, `burst` a
 * burst of messages ended, `window` its window ended with no good moment,
 * `manual` asked for by hand; `busy` the user was chatting with the assistant the
 * whole window, `missed` the server was not running, `close` too soon
 * after the one before, `quiet` it fell in the night, `nothing-new` an
 * evening with nothing since the last answer.
 */
export type CheckinReason =
	'phone' | 'burst' | 'window' | 'manual' | 'busy' | 'missed' | 'close' | 'quiet' | 'nothing-new';

export interface Checkin {
	id: number;
	/** The local date it belongs to, `YYYY-MM-DD`. */
	day: string;
	kind: CheckinKind;
	/** The time it was planned for, before any adaptive shift, as `HH:MM`. */
	slot: ClockTime;
	status: CheckinStatus;
	reason: CheckinReason | null;
	/** The start of the time it asks about, in ms. */
	coversFrom: number;
	sentAt: number | null;
	/** Its chat. */
	sessionId: string | null;
	/** The user's first and latest message in it, and when they said they were done. */
	answeredAt: number | null;
	lastMessageAt: number | null;
	finishedAt: number | null;
	/** Notes it wrote to, vault-relative (`Journal/2026-09-28.md`). */
	writes: string[];
	error: string | null;
}

/** One of today's windows, as planned. */
export interface CheckinWindow {
	kind: 'time' | 'evening';
	slot: ClockTime;
	/** Minutes the adaptive timing moved it; negative is earlier. */
	shift: number;
	/** When it may go out, in ms. */
	from: number;
	to: number;
}

export interface CheckinOverview {
	settings: CheckinSettings;
	/** Today's check-ins, oldest first. */
	today: Checkin[];
	/** Today's windows still to come or open now, soonest first. */
	upcoming: CheckinWindow[];
	/** How far the adaptive timing moved each time (minutes), from the last two weeks. */
	shifts: Record<ClockTime, number>;
}

/** Minutes since midnight of an `HH:MM`. */
export function minutesOf(time: ClockTime): number {
	return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** Whether a minute of the day falls in the night. */
export function inQuiet(minute: number, quiet: CheckinSettings['quiet']): boolean {
	const from = minutesOf(quiet.from);
	const to = minutesOf(quiet.to);
	if (from === to) return false;
	return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
