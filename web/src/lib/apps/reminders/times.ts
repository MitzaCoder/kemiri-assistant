import { fromLocalTime, toLocalTime } from '#lib/tasks/schedule';
import { whoOf, type NotificationLike } from '#lib/apps/notifications/types';

/**
 * What setting a reminder by hand offers, on the web and on Android
 * (`Reminders.kt`): quick times, snoozing, the time a reminder with none
 * goes off, and a text made from a notification when no model drafts one.
 */

export type PresetId = 'hour' | 'evening' | 'tomorrow';

export interface TimePreset {
	id: PresetId;
	at: number;
}

const MIN = 60_000;
const EVENING = '19:00';
const MORNING = '09:00';

function nextDay(day: string) {
	const [year, month, date] = day.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

/**
 * Quick times, soonest first: in an hour (on the next 5 minutes), this
 * evening while it is more than 90 minutes away, and tomorrow morning.
 */
export function timePresets(now: number): TimePreset[] {
	const today = toLocalTime(now).slice(0, 10);
	const hour = snoozeTime(now, 60);
	const evening = fromLocalTime(`${today}T${EVENING}`);
	const tomorrow = fromLocalTime(`${nextDay(today)}T${MORNING}`);
	const presets: TimePreset[] = [{ id: 'hour', at: hour }];
	if (evening !== undefined && evening - now > 90 * MIN)
		presets.push({ id: 'evening', at: evening });
	if (tomorrow !== undefined) presets.push({ id: 'tomorrow', at: tomorrow });
	return presets;
}

/** A snoozed reminder goes off again this long after, on the next 5 minutes. */
export const SNOOZE_MINUTES = 60;

/** When a reminder snoozed now for `minutes` goes off. */
export function snoozeTime(now: number, minutes = SNOOZE_MINUTES): number {
	return Math.ceil((now + minutes * MIN) / (5 * MIN)) * 5 * MIN;
}

/** When a reminder with no time of its own goes off: this evening, or tomorrow morning once that is near. */
export function defaultReminderTime(now: number): number {
	const presets = timePresets(now);
	return (presets.find((p) => p.id === 'evening') ?? presets.at(-1)!).at;
}

/** At most this long, cut at a word. */
export const FALLBACK_LENGTH = 140;

/** A reminder's text from what a notification says: who, then what ("Mama: Nu uita laptele"). */
export function fallbackText(n: NotificationLike): string {
	const who = whoOf(n);
	const what = (n.text ?? '').replace(/\s+/g, ' ').trim();
	const text = what && what !== who ? `${who}: ${what}` : who;
	if (text.length <= FALLBACK_LENGTH) return text;
	const cut = text.slice(0, FALLBACK_LENGTH - 1);
	const space = cut.lastIndexOf(' ');
	return `${(space > FALLBACK_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
