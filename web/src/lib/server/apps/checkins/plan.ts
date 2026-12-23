import {
	inQuiet,
	minutesOf,
	type CheckinReason,
	type CheckinSettings,
	type CheckinWindow,
	type ClockTime
} from '#lib/apps/checkins/types';
import { fromLocalTime, toLocalTime } from '#lib/tasks/schedule';
import type { StoredCheckin } from './store';

/**
 * When check-ins go out: pure functions of the settings, what was sent
 * before and what the user is doing, so they can be tested at any hour.
 *
 * Each time of the day is a window around it. Within the window a
 * check-in waits for a good moment (`moments.ts`), and goes out at the
 * window's end if none comes. With adaptive timing the window moves
 * toward when the user actually answered that time over the last two
 * weeks.
 */

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** How far back the adaptive timing looks, and how many answers it needs first. */
export const HISTORY_DAYS = 14;
export const MIN_SAMPLES = 3;
/** The adaptive timing moves a time at most this far, in minutes. */
export const MAX_SHIFT = 90;
/** The evening summary's window either side of its time, and how much earlier it comes after a day of no answers. */
export const EVENING_WINDOW = 30;
export const EVENING_EARLIER = 60;
/** No check-in goes out this soon after the one before. */
export const MIN_GAP_MS = 60 * MIN;
/** Past its window's end a check-in waits this long for the user to stop chatting, then it is skipped. */
export const LATE_MS = 30 * MIN;
/** A check-in nobody answered for this long counts as ignored. */
export const IGNORE_AFTER_MS = 3 * 60 * MIN;

/** The local date of an instant, `YYYY-MM-DD`. */
export const dayOf = (ms: number) => toLocalTime(ms).slice(0, 10);

/** The local `HH:MM` of an instant. */
export const clockOf = (ms: number) => toLocalTime(ms).slice(11, 16);

/** The instant of an `HH:MM` on a day; on a DST gap, the minute after it. */
export function at(day: string, time: ClockTime): number {
	const exact = fromLocalTime(`${day}T${time}`);
	if (exact !== undefined) return exact;
	const [hour, minute] = [Number(time.slice(0, 2)), Number(time.slice(3, 5))];
	return fromLocalTime(
		`${day}T${String(hour + 1).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
	)!;
}

/** The day after a `YYYY-MM-DD`. */
export function nextDay(day: string): string {
	const [y, m, d] = day.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function previousDay(day: string): string {
	const [y, m, d] = day.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * How many minutes to move a time, from how late (positive) or early the
 * user answered it: the median, rounded to 5 minutes, within `MAX_SHIFT`.
 * Nothing until there are `MIN_SAMPLES` answers.
 */
export function shiftOf(delays: number[]): number {
	if (delays.length < MIN_SAMPLES) return 0;
	const sorted = [...delays].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
	const minutes = Math.round(median / MIN / 5) * 5;
	return Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, minutes)) || 0;
}

/** How late each answered check-in of a time was answered, from its planned time. */
export function delaysOf(history: StoredCheckin[]): number[] {
	return history.flatMap((c) =>
		c.answeredAt !== null && c.sentAt !== null ? [c.answeredAt - c.plannedAt] : []
	);
}

/** When the day starts for check-ins: the end of the night, or midnight without one. */
export function startOfDay(day: string, settings: CheckinSettings): number {
	const { from, to } = settings.quiet;
	return from === to ? at(day, '00:00') : at(day, to);
}

function isQuiet(ms: number, settings: CheckinSettings) {
	return inQuiet(minutesOf(clockOf(ms)), settings.quiet);
}

/** Narrows a window to what is not night: its end moves back, or its start forward, minute by minute. */
function clip(from: number, to: number, settings: CheckinSettings): [number, number] | undefined {
	while (from < to && isQuiet(from, settings)) from += MIN;
	while (to > from && isQuiet(to, settings)) to -= MIN;
	return from < to || (from === to && !isQuiet(from, settings)) ? [from, to] : undefined;
}

export interface PlannedWindow extends CheckinWindow {
	day: string;
	/** The slot's time, before the shift, in ms. */
	plannedAt: number;
}

/**
 * The day's windows, soonest first. `shifts` has the adaptive timing's
 * move of each time; `todays` are the day's check-ins so far, which the
 * evening summary looks at: when none was answered it comes earlier.
 */
export function windowsOf(
	settings: CheckinSettings,
	day: string,
	shifts: Record<ClockTime, number>,
	todays: StoredCheckin[]
): PlannedWindow[] {
	const windows: PlannedWindow[] = [];
	for (const slot of settings.times) {
		const plannedAt = at(day, slot);
		// A time in the night is never sent, wherever the adaptive timing would move it.
		if (isQuiet(plannedAt, settings)) continue;
		const shift = settings.adaptive ? (shifts[slot] ?? 0) : 0;
		const center = plannedAt + shift * MIN;
		const clipped = clip(center - settings.window * MIN, center + settings.window * MIN, settings);
		if (clipped)
			windows.push({ kind: 'time', slot, day, plannedAt, shift, from: clipped[0], to: clipped[1] });
	}
	if (settings.evening.enabled) {
		const slot = settings.evening.at;
		const plannedAt = at(day, slot);
		const sent = todays.filter((c) => c.kind === 'time' && c.sentAt !== null);
		const answered = sent.some((c) => c.answeredAt !== null);
		const shift = sent.length && !answered ? -EVENING_EARLIER : 0;
		const center = plannedAt + shift * MIN;
		const clipped = isQuiet(plannedAt, settings)
			? undefined
			: clip(center - EVENING_WINDOW * MIN, center + EVENING_WINDOW * MIN, settings);
		if (clipped)
			windows.push({
				kind: 'evening',
				slot,
				day,
				plannedAt,
				shift,
				from: clipped[0],
				to: clipped[1]
			});
	}
	return windows.sort((a, b) => a.from - b.from);
}

export interface DecideInput {
	windows: PlannedWindow[];
	/** The day's check-ins so far, sent or skipped. */
	todays: StoredCheckin[];
	now: number;
	/** A good moment the phone shows now (`moments.ts`). */
	moment?: 'phone' | 'burst';
	/** The user is chatting with the assistant: not now. */
	busy: boolean;
	/** When the last check-in went out, of any day. */
	lastSentAt?: number;
	/** For the evening: nothing happened since the last check-in the user answered. */
	nothingNew: () => boolean;
}

export type Decision =
	| { action: 'send'; window: PlannedWindow; reason: CheckinReason }
	| { action: 'skip'; window: PlannedWindow; reason: CheckinReason };

const has = (todays: StoredCheckin[], w: PlannedWindow) =>
	todays.some((c) => c.day === w.day && c.kind === w.kind && c.slot === w.slot);

/**
 * What to do now: send one check-in, skip one, or nothing (undefined).
 * One decision a tick; the next tick makes the next.
 */
export function decide(input: DecideInput): Decision | undefined {
	const { now } = input;
	for (const window of input.windows) {
		if (has(input.todays, window) || now < window.from) continue;
		// Windows are clipped to the day, so being in one means it is not night.
		if (now > window.to + LATE_MS)
			return { action: 'skip', window, reason: input.busy ? 'busy' : 'missed' };
		const ended = now >= window.to;
		if (input.lastSentAt !== undefined && now - input.lastSentAt < MIN_GAP_MS) {
			if (ended) return { action: 'skip', window, reason: 'close' };
			continue;
		}
		if (input.busy || (!ended && !input.moment)) continue;
		// Asked when it would go out, so what happens during its window counts.
		if (window.kind === 'evening' && input.nothingNew()) {
			if (ended) return { action: 'skip', window, reason: 'nothing-new' };
			continue;
		}
		return { action: 'send', window, reason: ended ? 'window' : input.moment! };
	}
	return undefined;
}

/** The start of what a new check-in asks about: when the user last answered one today, or the day's start. */
export function coversFrom(
	todays: StoredCheckin[],
	day: string,
	settings: CheckinSettings
): number {
	const answered = todays
		.filter((c) => c.lastMessageAt !== null)
		.map((c) => Math.max(c.lastMessageAt!, c.finishedAt ?? 0));
	return answered.length ? Math.max(...answered) : startOfDay(day, settings);
}

/** The two weeks before a day, for the adaptive timing. */
export function historyRange(day: string): { since: number; before: number } {
	const before = at(day, '00:00');
	return { since: before - HISTORY_DAYS * DAY, before };
}
