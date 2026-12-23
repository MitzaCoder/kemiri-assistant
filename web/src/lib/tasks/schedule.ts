import { Cron } from 'croner';
import { KEMIRI_ASSISTANT_TIME_ZONE } from '$app/env/public';

/**
 * Schedules are written and shown in the server's time zone (`KEMIRI_ASSISTANT_TIME_ZONE`,
 * by default the server's own), wherever the device is.
 */
export const TIME_ZONE = KEMIRI_ASSISTANT_TIME_ZONE;

/** `YYYY-MM-DDTHH:MM`, as `<input type="datetime-local">` reads and writes it. */
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/;

const parts = new Intl.DateTimeFormat('en-GB', {
	timeZone: TIME_ZONE,
	hourCycle: 'h23',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit'
});

function wallClock(ms: number) {
	const get = Object.fromEntries(parts.formatToParts(ms).map((p) => [p.type, p.value]));
	return {
		text: `${get.year}-${get.month}-${get.day}T${get.hour}:${get.minute}`,
		utc: Date.UTC(+get.year, +get.month - 1, +get.day, +get.hour, +get.minute, +get.second)
	};
}

/** The wall-clock time of `ms` in {@link TIME_ZONE}, as `YYYY-MM-DDTHH:MM`. */
export function toLocalTime(ms: number): string {
	return wallClock(ms).text;
}

/**
 * The instant a wall-clock time in {@link TIME_ZONE} names. Undefined when the
 * text is malformed or the time doesn't exist (skipped by a DST change).
 */
export function fromLocalTime(text: string): number | undefined {
	const match = LOCAL_TIME.exec(text.trim());
	if (!match) return undefined;
	const [year, month, day, hour, minute] = match.slice(1).map(Number);
	const asUtc = Date.UTC(year, month - 1, day, hour, minute);
	// Shift by the zone's offset near that time, then by the offset at the result,
	// which differs only when the two straddle a DST change.
	let ms = asUtc - (wallClock(asUtc).utc - asUtc);
	ms = asUtc - (wallClock(ms).utc - ms);
	return toLocalTime(ms) === match[0].replace(' ', 'T') ? ms : undefined;
}

const RELATIVE_DAY = /^(today|tomorrow)[T ](\d{1,2}):(\d{2})$/i;
const OFFSET = /^\+(\d+)\s*(m|min|h)$/i;

/**
 * A one-time run time as the agent writes it: `YYYY-MM-DD HH:MM`,
 * `today HH:MM`, `tomorrow HH:MM` (all in {@link TIME_ZONE}) or `+30m` / `+2h`.
 * The model is not told the date, so the relative forms spare it a lookup.
 */
export function parseRunTime(text: string, now = Date.now()): number | undefined {
	const trimmed = text.trim();
	const offset = OFFSET.exec(trimmed);
	if (offset)
		return now + Number(offset[1]) * (offset[2].toLowerCase() === 'h' ? 3_600_000 : 60_000);

	const relative = RELATIVE_DAY.exec(trimmed);
	if (!relative) return fromLocalTime(trimmed);
	const [year, month, day] = toLocalTime(now).slice(0, 10).split('-').map(Number);
	const date = new Date(
		Date.UTC(year, month - 1, day + (relative[1].toLowerCase() === 'tomorrow' ? 1 : 0))
	);
	const hour = relative[2].padStart(2, '0');
	return fromLocalTime(`${date.toISOString().slice(0, 10)}T${hour}:${relative[3]}`);
}

/** Throws with croner's message (e.g. "Invalid value for minute: 61") when the pattern is wrong. */
export function parseCron(pattern: string): Cron {
	try {
		return new Cron(pattern.trim(), { timezone: TIME_ZONE, paused: true });
	} catch (err) {
		throw new Error((err as Error).message.replace(/^CronPattern: /, ''), { cause: err });
	}
}

/** The next time a cron pattern fires after `after`, or undefined if it never does again. */
export function nextCronRun(pattern: string, after = Date.now()): number | undefined {
	return parseCron(pattern).nextRun(new Date(after))?.getTime();
}

/** e.g. "Thu 25 Sep, 08:00" in {@link TIME_ZONE}; the year only when it isn't this year. */
export function formatRunTime(ms: number, locale: string): string {
	const sameYear = wallClock(ms).text.slice(0, 4) === wallClock(Date.now()).text.slice(0, 4);
	return new Intl.DateTimeFormat(locale, {
		timeZone: TIME_ZONE,
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		year: sameYear ? undefined : 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	}).format(ms);
}
