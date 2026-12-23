import { toLocalTime } from '#lib/tasks/schedule';

/** Which day a reminder goes off, as the Reminders page heads it: today, tomorrow, or its date. */
export type DayKind = 'today' | 'tomorrow' | 'other';

export interface ReminderDay<T> {
	/** `YYYY-MM-DD`, in `TIME_ZONE`. */
	day: string;
	kind: DayKind;
	items: T[];
}

function nextDay(day: string) {
	const [year, month, date] = day.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

/**
 * Items in runs of the same day, in `TIME_ZONE`, in the order given.
 * `clampPast` folds anything before today into today, as upcoming
 * reminders do (one past its time but not gone off yet is still due
 * today); the history does not, so it keeps the day it closed.
 */
function daysOf<T>(
	items: T[],
	at: (item: T) => number,
	now: number,
	clampPast: boolean
): ReminderDay<T>[] {
	const today = toLocalTime(now).slice(0, 10);
	const tomorrow = nextDay(today);
	const days: ReminderDay<T>[] = [];
	for (const item of items) {
		const local = toLocalTime(at(item)).slice(0, 10);
		const day = clampPast && local < today ? today : local;
		if (days.at(-1)?.day !== day)
			days.push({
				day,
				kind: day === today ? 'today' : day === tomorrow ? 'tomorrow' : 'other',
				items: []
			});
		days.at(-1)!.items.push(item);
	}
	return days;
}

/** Upcoming reminders in runs of the same day, in the order given (soonest first). */
export function byDay<T extends { at: number }>(items: T[], now = Date.now()): ReminderDay<T>[] {
	return daysOf(items, (item) => item.at, now, true);
}

/**
 * Items in runs of the same day they are `at`, in the order given: the
 * history, by the day it closed, newest first.
 */
export function byDayOf<T>(
	items: T[],
	at: (item: T) => number,
	now = Date.now()
): ReminderDay<T>[] {
	return daysOf(items, at, now, false);
}
