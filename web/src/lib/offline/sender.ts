import type { Reminder } from '#lib/apps/reminders/types';
import {
	emptyQueue,
	isLocal,
	reminderKey,
	resolved,
	type Change,
	type NeedsYou,
	type QueueState
} from './changes';
import { get, put } from './db';

/**
 * Sends what the user did offline to the server's JSON API, in order, each
 * change saying what the server needs to take it late, maybe twice, maybe
 * over another change ("Offline" in the README). The page and the service
 * worker (Background Sync, with the tab closed) both use it, one at a
 * time (a Web Lock). The Android app's `offline/Sender.kt` does the same.
 */

export type Delivery =
	| { kind: 'ok'; result?: unknown }
	| { kind: 'unreachable'; error: string; server?: boolean }
	| { kind: 'refused'; message: string }
	| { kind: 'conflict'; message: string; current?: unknown; fields: string[] }
	| { kind: 'gone'; message: string };

/** A failed request: what the server said, if it answered. */
export class HttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly conflict?: { current?: unknown; fields?: string[] }
	) {
		super(message);
	}
}

/** Something made offline that the server has not made, because the change that makes it waits for the user. */
const notMade = () => new HttpError(400, 'It was not made: see the change before it.');

async function call(method: string, url: string, body?: unknown): Promise<unknown> {
	// JSON even without a body: a production build's CSRF check refuses changes with no content
	// type when the origin it sees differs (behind the tailnet HTTPS proxy it sees http://).
	const res = await fetch(url, {
		method,
		headers: { accept: 'application/json', 'content-type': 'application/json' },
		body: JSON.stringify(body ?? {})
	});
	const text = await res.text();
	const json = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
	if (!res.ok)
		throw new HttpError(
			res.status,
			(json?.message as string) ?? `HTTP ${res.status}`,
			json?.conflict as HttpError['conflict']
		);
	return json;
}

const deletes = (c: Change) =>
	c.kind === 'delete-chat' ||
	((c.kind === 'reminder' || c.kind === 'task') && c.action === 'delete');

/** How a failed request counts: out of reach, a conflict, gone, or refused. */
export function classify(change: Change, err: unknown): Delivery {
	if (!(err instanceof HttpError)) return { kind: 'unreachable', error: String(err) };
	if (err.status === 409 && err.conflict)
		return {
			kind: 'conflict',
			message: err.message,
			current: err.conflict.current,
			fields: err.conflict.fields ?? []
		};
	// A restart's 502 or the server's own trouble: the change waits rather than being lost.
	if (err.status >= 500) return { kind: 'unreachable', error: err.message, server: true };
	if (err.status === 404)
		return deletes(change) ? { kind: 'ok' } : { kind: 'gone', message: err.message };
	return { kind: 'refused', message: err.message };
}

async function perform(change: Change): Promise<unknown> {
	switch (change.kind) {
		case 'chat':
			return (
				(await call('POST', '/api/sessions', {
					model: change.model,
					thinkingLevel: change.thinkingLevel,
					clientId: change.id
				})) as { id: string }
			).id;
		case 'message':
			if (isLocal(change.chat)) throw notMade();
			return call('POST', `/api/sessions/${change.chat}/messages`, {
				text: change.text,
				images: change.images,
				behavior: change.behavior,
				location: change.location,
				clientId: change.id,
				writtenAt: change.madeAt
			});
		case 'reminder': {
			if (change.action === 'create')
				return call('POST', '/api/apps/reminders', {
					text: change.text,
					at: change.at,
					notifications: change.notifications ?? [],
					clientId: change.id,
					madeAt: change.madeAt
				});
			if (change.reminder < 0) throw notMade();
			if (change.action === 'delete')
				return call('DELETE', `/api/apps/reminders/${change.reminder}`);
			return call('POST', `/api/apps/reminders/${change.reminder}`, {
				action: change.action,
				...(change.at !== undefined ? { at: change.at } : {}),
				...(change.text !== undefined ? { text: change.text } : {}),
				...(change.base !== undefined ? { base: change.base } : {}),
				madeAt: change.madeAt
			});
		}
		case 'tags':
			if (isLocal(change.chat)) throw notMade();
			return call('PUT', `/api/sessions/${change.chat}/tags`, {
				tags: change.tags,
				base: change.base
			});
		case 'delete-chat':
			if (isLocal(change.chat)) return undefined;
			return call('DELETE', `/api/sessions/${change.chat}?base=${encodeURIComponent(change.base)}`);
		case 'task': {
			if (change.action === 'create')
				return (
					(await call('POST', '/api/tasks', { task: change.input, clientId: change.id })) as {
						id: string;
					}
				).id;
			if (isLocal(change.task)) throw notMade();
			const url = `/api/tasks/${change.task}`;
			if (change.action === 'save')
				return call('PUT', url, { task: change.input, base: change.base });
			if (change.action === 'enabled')
				return call('PUT', `${url}/enabled`, { enabled: change.enabled, base: change.base });
			return call('DELETE', url, change.base ? { base: change.base } : undefined);
		}
		case 'chat-model':
			if (isLocal(change.chat)) throw notMade();
			if (change.model)
				await call('PUT', `/api/sessions/${change.chat}/model`, { model: change.model });
			if (change.thinkingLevel)
				await call('PUT', `/api/sessions/${change.chat}/thinking-level`, {
					level: change.thinkingLevel
				});
			return undefined;
		case 'settings':
			return call('PATCH', '/api/settings', { ...change.patch, base: change.base });
		case 'checkins':
			return call('PATCH', '/api/apps/checkins/settings', { ...change.patch, base: change.base });
		case 'triage':
			return call('PUT', '/api/apps/notifications/triage', {
				enabled: change.enabled,
				base: change.base
			});
	}
}

export async function deliver(change: Change): Promise<Delivery> {
	try {
		return { kind: 'ok', result: await perform(change) };
	} catch (err) {
		return classify(change, err);
	}
}

/** The queue once the server has `change`: what it made takes the place of what was made here, and what follows moves on. */
export function sent(state: QueueState, change: Change, result: unknown): QueueState {
	let next: QueueState = { ...state, changes: state.changes.filter((c) => c.id !== change.id) };
	if (change.kind === 'chat' && typeof result === 'string')
		next = resolved(next, change.chat, result);
	if (change.kind === 'task' && change.action === 'create' && typeof result === 'string')
		next = resolved(next, change.task, result);
	if (change.kind === 'reminder' && result && typeof result === 'object') {
		const r = result as Reminder;
		if (change.action === 'create')
			next = resolved(next, reminderKey(change.reminder), String(r.id));
		// Later changes to it were made on what this one left: its new edit.
		next = {
			...next,
			changes: next.changes.map((c) =>
				c.kind === 'reminder' && c.reminder === r.id && c.base !== undefined
					? { ...c, base: r.editedAt }
					: c
			)
		};
	}
	return next;
}

/** The queue with `change` waiting for the user instead. */
export function parked(
	state: QueueState,
	change: Change,
	d: Delivery,
	now = Date.now()
): QueueState {
	const entry: NeedsYou = {
		change,
		kind: d.kind === 'conflict' ? 'conflict' : d.kind === 'gone' ? 'gone' : 'refused',
		message: 'message' in d ? d.message : '',
		current: d.kind === 'conflict' ? d.current : undefined,
		fields: d.kind === 'conflict' ? d.fields : undefined,
		at: now
	};
	return {
		...state,
		changes: state.changes.filter((c) => c.id !== change.id),
		needsYou: [...state.needsYou.filter((n) => n.change.id !== change.id), entry]
	};
}

export const readQueue = async () => (await get<QueueState>('meta', 'queue')) ?? emptyQueue();

/** Runs `run` alone among the page's and the service worker's runs of the same lock. */
function locked<T>(name: string, run: () => Promise<T>): Promise<T> {
	return typeof navigator !== 'undefined' && navigator.locks
		? navigator.locks.request(name, run)
		: run();
}

/** Changes the queue as `change` says, alone: the page adds while the service worker sends. */
export function mutate(change: (state: QueueState) => QueueState): Promise<QueueState> {
	return locked('kemiri-assistant-queue', async () => {
		// Plain data: what the page passes in may be its reactive state, which IndexedDB cannot clone.
		const next = JSON.parse(JSON.stringify(change(await readQueue()))) as QueueState;
		await put('meta', 'queue', next);
		return next;
	});
}

/** Server errors in a row on one change before it waits for the user rather than block the rest. */
const SERVER_TRIES = 3;
const serverErrors = new Map<string, number>();

export interface Flushed {
	/** All went out, or what is left waits for the user. */
	empty: boolean;
	/** What was sent, and what now waits for the user. */
	sent: Change[];
	parked: NeedsYou[];
}

/** Sends what waits, in order, until it is all out or the server is out of reach; one flush at a time. */
export function flush(): Promise<Flushed> {
	return locked('kemiri-assistant-outbox', async () => {
		const out: Flushed = { empty: false, sent: [], parked: [] };
		for (;;) {
			const next = (await readQueue()).changes[0];
			if (!next) {
				out.empty = true;
				return out;
			}
			const d = await deliver(next);
			if (d.kind === 'ok') {
				serverErrors.delete(next.id);
				await mutate((state) => sent(state, next, d.result));
				out.sent.push(next);
				continue;
			}
			if (d.kind === 'unreachable') {
				const tries = (serverErrors.get(next.id) ?? 0) + 1;
				if (!d.server || tries < SERVER_TRIES) {
					serverErrors.set(next.id, tries);
					return out;
				}
				serverErrors.delete(next.id);
			}
			const state = await mutate((state) =>
				parked(state, next, d.kind === 'unreachable' ? { kind: 'refused', message: d.error } : d)
			);
			out.parked.push(state.needsYou.at(-1)!);
		}
	});
}
