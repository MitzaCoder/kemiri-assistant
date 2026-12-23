import * as v from 'valibot';
import {
	LISTENER_STATES,
	type NotificationList,
	type TriageState
} from '#lib/apps/notifications/types';
import { notifications, reminders } from '#lib/server/apps';
import { NotificationEvent, type IngestResult } from '#lib/server/apps/notifications/store';
import { Conflict } from '#lib/server/sync/conflict';

/**
 * Phone notifications, shared by the browser's remote functions
 * (`#lib/notifications.remote`) and the JSON API
 * (`src/routes/api/apps/notifications`).
 */

/**
 * What a phone sends: its id, what happened to notifications since it
 * last did, and how its listener is. With no events, it only checks in.
 */
export const NotificationBatch = v.object({
	/** A random id the phone keeps, so two phones' notifications don't mix. */
	device: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
	events: v.pipe(v.array(NotificationEvent), v.maxLength(500)),
	listener: v.optional(v.picklist(LISTENER_STATES))
});

const Ms = v.pipe(v.number(), v.integer(), v.minValue(0));
const Filter = v.optional(v.pipe(v.string(), v.maxLength(200)));

export const NotificationQuery = v.object({
	since: v.optional(Ms),
	before: v.optional(Ms),
	app: Filter,
	from: Filter,
	text: Filter,
	limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(500)))
});

export type NotificationQuery = v.InferOutput<typeof NotificationQuery>;

export function ingestNotifications(batch: v.InferOutput<typeof NotificationBatch>): IngestResult {
	const store = notifications.store();
	store.report(batch.device, batch.listener);
	const result = store.ingest(batch.device, batch.events);
	if (result.added) notifications.kickTriage();
	return result;
}

/** Notifications matching the query, with the suggestions and reminders set about them. */
export function listNotifications(query: NotificationQuery = {}): NotificationList {
	const list = notifications.store().list(query);
	const ids = list.notifications.map((n) => n.id);
	return { ...list, reminders: ids.length ? reminders.store().pendingFor(ids) : [] };
}

/** The query in a URL's search params, e.g. `?app=WhatsApp&before=…&limit=100`; a 400 otherwise. */
export function queryOf(params: URLSearchParams): NotificationQuery {
	const number = (name: string) => {
		const value = params.get(name);
		return value === null || value === '' ? undefined : Number(value);
	};
	const string = (name: string) => params.get(name) ?? undefined;
	return v.parse(NotificationQuery, {
		since: number('since'),
		before: number('before'),
		app: string('app'),
		from: string('from'),
		text: string('text'),
		limit: number('limit')
	});
}

export function triageState(): TriageState {
	return notifications.store().triage.state();
}

/**
 * Turns the triage run on or off; turned on, it goes through what came in
 * the last day. `base`, what a device saw when the user switched it
 * offline: switched the other way elsewhere since, it is a `Conflict`.
 */
export function setTriageEnabled(enabled: boolean, base?: boolean): TriageState {
	const { triage } = notifications.store();
	const now = triage.state().enabled;
	if (base !== undefined && now !== base && now !== enabled)
		throw new Conflict('Triage was switched elsewhere.', triage.state(), ['enabled']);
	triage.setEnabled(enabled);
	if (enabled) notifications.kickTriage();
	return triage.state();
}
