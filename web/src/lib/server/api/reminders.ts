import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import type { DraftResult } from '#lib/apps/notifications/types';
import { snoozeTime } from '#lib/apps/reminders/times';
import type { Reminder, ReminderList, ReminderSummary } from '#lib/apps/reminders/types';
import { notifications, reminders } from '#lib/server/apps';
import { MAX_DRAFT_SOURCES, MAX_INSTRUCTION } from '#lib/server/apps/notifications/drafts';
import { TriageError } from '#lib/server/apps/notifications/triage-store';
import { cleanText, ReminderError } from '#lib/server/apps/reminders/store';
import { once } from '#lib/server/sync/changes';
import { Conflict } from '#lib/server/sync/conflict';
import { ClientId } from './chat';

/**
 * Reminders, shared by the browser's remote functions
 * (`#lib/reminders.remote`) and the JSON API (`src/routes/api/apps/reminders`).
 */

const Ms = v.pipe(v.number(), v.integer(), v.minValue(0));
const ReminderText = v.pipe(v.string(), v.maxLength(1000));
const NotificationIds = v.pipe(
	v.array(v.pipe(v.number(), v.integer(), v.minValue(1))),
	v.maxLength(MAX_DRAFT_SOURCES)
);

export const ReminderId = v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number));

export const ReminderQuery = v.object({
	text: v.optional(v.pipe(v.string(), v.maxLength(200))),
	/** How many of the history, the last closed first. */
	history: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(500)))
});

/**
 * When the user made a change offline, ms: a time "to come" is judged as of
 * then, so a reminder snoozed or set on a train is not refused for being
 * past by the time the change arrives. It goes off at once then.
 */
const MadeAt = v.optional(Ms);

/** A reminder the user sets, about notifications or not; `clientId` makes one set offline once. */
export const NewReminder = v.object({
	text: ReminderText,
	at: Ms,
	notifications: v.optional(NotificationIds),
	clientId: v.optional(ClientId),
	madeAt: MadeAt
});

/** A change made offline also says the reminder it was made on: its `editedAt`. */
const Offline = { base: v.optional(Ms), madeAt: MadeAt };

/**
 * What the user does with a reminder: set it, with their own text or
 * time (accepting a suggestion, changing one, or setting one from the
 * history again), snooze it, mark it done, or cancel it (dismissing a
 * suggestion).
 */
export const ReminderAction = v.variant('action', [
	v.object({
		action: v.literal('set'),
		at: v.optional(Ms),
		text: v.optional(ReminderText),
		...Offline
	}),
	v.object({
		action: v.literal('snooze'),
		minutes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(24 * 60))),
		...Offline
	}),
	v.object({ action: v.literal('done'), ...Offline }),
	v.object({ action: v.literal('cancel'), ...Offline })
]);

/** Changes older than this are judged as of now: a device's clock can be wrong, and a queue old. */
const MAX_MADE_AGO_MS = 30 * 24 * 60 * 60_000;

/** When a change counts as made: when the device says, if that is believable, else now. */
function madeWhen(madeAt: number | undefined, now = Date.now()): number {
	return madeAt !== undefined && madeAt <= now && now - madeAt <= MAX_MADE_AGO_MS ? madeAt : now;
}

/** What the user asks the assistant to draft: about which notifications, the reminder so far, and in their words. */
export const DraftRequest = v.object({
	notifications: NotificationIds,
	current: v.optional(v.object({ text: ReminderText, at: Ms })),
	instruction: v.optional(v.pipe(v.string(), v.maxLength(MAX_INSTRUCTION)))
});

/** The query in a URL's search params, e.g. `?text=lapte&history=100`; a 400 otherwise. */
export function queryOf(params: URLSearchParams): v.InferOutput<typeof ReminderQuery> {
	const history = params.get('history');
	const result = v.safeParse(ReminderQuery, {
		text: params.get('text') ?? undefined,
		history: history === null || history === '' ? undefined : Number(history)
	});
	if (!result.success) error(400, result.issues[0].message);
	return result.output;
}

/**
 * Says of each reminder's notifications whether they are still kept, and
 * of its chat whether it still exists, with its name now.
 */
export async function withOrigins<T extends Reminder[]>(list: T): Promise<T> {
	const ids = list.flatMap((r) => r.notifications.map((n) => n.id));
	const kept = ids.length ? notifications.store().triage.kept(ids) : new Set<number>();
	const chats = list.some((r) => r.chat)
		? new Map(
				(await (await import('#lib/server/pi/sessions')).listSessions()).map((s) => [s.id, s.title])
			)
		: new Map<string, string>();
	for (const r of list) {
		for (const n of r.notifications) n.kept = kept.has(n.id);
		if (r.chat) {
			const title = chats.get(r.chat.id);
			r.chat = { id: r.chat.id, title: title ?? r.chat.title, kept: title !== undefined };
		}
	}
	return list;
}

export async function listReminders(
	query: v.InferOutput<typeof ReminderQuery> = {}
): Promise<ReminderList> {
	const list = reminders.store().list({ text: query.text, historyLimit: query.history });
	await withOrigins([...list.suggested, ...list.upcoming, ...list.history]);
	return list;
}

export function reminderSummary(): ReminderSummary {
	return reminders.store().summary();
}

/** Sets a reminder the user wrote; a 400 with the reason when it can't be. */
export async function createReminder(input: v.InferOutput<typeof NewReminder>): Promise<Reminder> {
	const id = await once(input.clientId, 'reminder', () =>
		refused(() => {
			const ids = input.notifications ?? [];
			const sources = ids.length ? notifications.store().triage.sources(ids) : [];
			const made = reminders
				.store()
				.create(
					{ text: input.text, at: input.at, by: 'user', notifications: sources },
					madeWhen(input.madeAt)
				);
			// So the triage run does not suggest the same again in other words.
			notifications.store().triage.markTriaged(ids, 'user');
			return String(made.id);
		})
	);
	const reminder = reminders.store().get(Number(id));
	if (!reminder) error(404, 'Not found');
	return (await withOrigins([reminder]))[0];
}

/** Whether the reminder is already as the change would leave it: a change sent again, or made on both sides. */
function applied(r: Reminder, action: v.InferOutput<typeof ReminderAction>): boolean {
	switch (action.action) {
		case 'set': {
			const text = action.text === undefined ? r.text : refused(() => cleanText(action.text!));
			return r.status === 'set' && text === r.text && (action.at ?? r.at) === r.at;
		}
		case 'snooze':
			return false;
		case 'done':
			return r.status === 'done';
		case 'cancel':
			return r.status === 'dismissed' || r.status === 'cancelled';
	}
}

/** Acts on a reminder; a 400 with the reason when it can't, a 404 when there is none. */
export async function actOnReminder(
	id: number,
	action: v.InferOutput<typeof ReminderAction>
): Promise<Reminder> {
	const store = reminders.store();
	const current = store.get(id);
	if (!current) error(404, 'Not found');
	if (action.base !== undefined) {
		// Made offline on what the reminder was then: as it would leave it already, nothing to do;
		// changed elsewhere since, the user decides.
		if (applied(current, action)) return (await withOrigins([current]))[0];
		if (current.editedAt !== action.base)
			throw new Conflict('The reminder was changed elsewhere.', (await withOrigins([current]))[0]);
	}
	const now = madeWhen(action.madeAt);
	const reminder = refused(() => {
		switch (action.action) {
			case 'set':
				return store.set(id, { at: action.at, text: action.text }, now);
			case 'snooze':
				return store.set(id, { at: snoozeTime(now, action.minutes) }, now);
			case 'done':
				return store.done(id, now);
			case 'cancel':
				return store.cancel(id, now);
		}
	});
	return (await withOrigins([reminder]))[0];
}

/** Deletes a reminder from the history; a 400 for one still to come, a 404 when there is none. */
export function deleteReminder(id: number) {
	const store = reminders.store();
	if (!store.get(id)) error(404, 'Not found');
	refused(() => store.remove(id));
}

/** Has the assistant draft a reminder; a 400 when the notifications are gone or there is nothing to go on. */
export async function draftReminder(
	request: v.InferOutput<typeof DraftRequest>
): Promise<DraftResult> {
	try {
		return await notifications.draft(request);
	} catch (err) {
		if (err instanceof TriageError || err instanceof ReminderError) error(400, err.message);
		throw err;
	}
}

/** Runs `fn`, turning what the stores refuse into a 400 with its reason. */
function refused<T>(fn: () => T): T {
	try {
		return fn();
	} catch (err) {
		if (err instanceof ReminderError || err instanceof TriageError) error(400, err.message);
		throw err;
	}
}
