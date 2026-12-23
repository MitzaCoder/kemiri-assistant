import type { Reminder } from '#lib/apps/reminders/types';
import { changeId, type ReminderChange } from './changes';
import { get, put } from './db';
import { flush, mutate, type Flushed } from './sender';
import { snoozeTime } from './views';

/**
 * Reminders going off from the browser (`docs/OFFLINE.md`). A page can't wake
 * itself, so only while a the assistant tab is open, and only while the server is
 * out of reach, for reminders due since it was last heard from: it pushes
 * the others itself. The tab shows what the server's push would
 * (`pushOf`) and remembers it, so that push, come late once the laptop is
 * back, replaces it quietly, or shows nothing once Snooze or Done was
 * pressed on it. The page and the service worker both use this.
 */

/** What was rung here, by reminder and the time it was rung for (`rangKey`): whether Snooze or Done was pressed on it. */
export type Rang = Record<string, { acted: boolean }>;

const DAY = 24 * 60 * 60_000;

export const rangKey = (id: number | string, at: number | string) => `${id}@${at}`;

/** The reminders to ring now: set, due within the last day and since the last sync, and not rung for that time. */
export function dueReminders(
	reminders: Reminder[],
	rang: Rang,
	syncedAt: number | undefined,
	now = Date.now()
): Reminder[] {
	return reminders.filter(
		(r) =>
			r.status === 'set' &&
			r.at <= now &&
			r.at > now - DAY &&
			r.at > (syncedAt ?? 0) &&
			!rang[rangKey(r.id, r.at)]
	);
}

export const readRang = async () => (await get<Rang>('meta', 'rang')) ?? {};

/** Remembers that reminder `id` was rung for `at`, or acted on, forgetting what is a day old. */
export async function markRang(id: number, at: number, acted = false, now = Date.now()) {
	const kept = Object.entries(await readRang()).filter(
		([key]) => Number(key.split('@')[1]) > now - DAY
	);
	await put('meta', 'rang', { ...Object.fromEntries(kept), [rangKey(id, at)]: { acted } });
}

/**
 * Snooze or Done pressed on a reminder's notification: a change like any
 * other, made on the reminder as the browser has it, queued and sent at
 * once if the server can be reached.
 */
export async function pressed(
	id: number,
	action: 'snooze' | 'done',
	now = Date.now()
): Promise<Flushed> {
	const kept = await get<{ data: { reminders: Reminder[] } }>('datasets', 'reminders');
	const reminder = kept?.data.reminders.find((r) => r.id === id);
	const change: ReminderChange = {
		kind: 'reminder',
		id: changeId(),
		madeAt: now,
		reminder: id,
		...(action === 'done' ? { action: 'done' } : { action: 'set', at: snoozeTime(now) }),
		base: reminder?.editedAt
	};
	await mutate((state) => ({ ...state, changes: [...state.changes, change] }));
	return flush();
}
