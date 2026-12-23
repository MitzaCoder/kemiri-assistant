import type { CheckinOverview } from '#lib/apps/checkins/types';
import type {
	NotificationApp,
	NotificationList,
	PhoneNotification,
	TriageState
} from '#lib/apps/notifications/types';
import { MAX_HISTORY, type Reminder, type ReminderList } from '#lib/apps/reminders/types';
import type { AgentMessage, ModelCatalog, SessionSummary } from '#lib/pi/types';
import { patchedSettings } from '#lib/pi/uses';
import { mergeSet } from '#lib/sync/merge';
import type { TaskInfo, TaskInput, TaskSchedule } from '#lib/tasks/types';
import type { Change, QueuedMessage, ReminderChange, TaskChange } from './changes';

/**
 * What the pages show from what the browser keeps offline (`docs/OFFLINE.md`):
 * the server's own queries (`ReminderStore.list`, `NotificationStore.search`),
 * done here, and the kept copies with the queued changes done to them.
 * Pure, for tests; the Android app has the same in `offline/Views.kt`.
 */

const DAY = 24 * 60 * 60_000;

/** Chats changed or opened within this long are kept. */
export const KEEP_CHATS_MS = 30 * DAY;

/** The server keeps notifications this long; so does the browser. */
export const KEEP_NOTIFICATIONS_MS = 30 * DAY;

/** Lowercase without diacritics, as the server searches (`fold`). */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A search's words, folded; every one must match. */
export const wordsOf = (query: string | undefined) =>
	fold(query ?? '')
		.split(/\s+/)
		.filter(Boolean);

const pending = (r: Reminder) => r.status === 'suggested' || r.status === 'set';

function matches(r: Reminder, word: string) {
	if (fold(`${r.text} ${r.chat?.title ?? ''}`).includes(word)) return true;
	return r.notifications.some((n) =>
		fold([n.app, n.conversation, n.sender, n.title, n.text].filter(Boolean).join(' ')).includes(
			word
		)
	);
}

/** The Reminders page, as `GET /api/apps/reminders` gives it. */
export function reminderList(
	all: Reminder[],
	text: string | undefined,
	historyLimit = 50
): ReminderList {
	const words = wordsOf(text);
	const matching = all.filter((r) => words.every((w) => matches(r, w)));
	const open = matching.filter(pending).sort((a, b) => a.at - b.at || a.id - b.id);
	const history = matching
		.filter((r) => !pending(r))
		.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0) || b.id - a.id);
	return {
		suggested: open.filter((r) => r.status === 'suggested'),
		upcoming: open.filter((r) => r.status === 'set'),
		history: history.slice(0, Math.min(Math.max(historyLimit, 0), 500)),
		historyCount: history.length
	};
}

/**
 * No reminders at all, matching a search or not: what the page's empty
 * states key off (nothing at all, or nothing matching a search).
 */
export function remindersEmpty(
	list: Pick<ReminderList, 'suggested' | 'upcoming' | 'historyCount'>
): boolean {
	return list.suggested.length + list.upcoming.length + list.historyCount === 0;
}

/** The notifications page, as `GET /api/apps/notifications` gives it, without the phones. */
export function notificationList(
	all: PhoneNotification[],
	reminders: Reminder[],
	query: { app?: string; text?: string; limit?: number }
): Omit<NotificationList, 'devices'> {
	const app = query.app?.trim() ? fold(query.app.trim()) : undefined;
	const words = wordsOf(query.text);
	const listed = all
		.filter(
			(n) =>
				(!app || fold(n.app).includes(app) || fold(n.package).includes(app)) &&
				words.every((w) =>
					fold([n.title, n.text, n.sender, n.conversation].map((x) => x ?? '').join(' ')).includes(
						w
					)
				)
		)
		.sort((a, b) => b.postedAt - a.postedAt || b.id - a.id)
		.slice(0, Math.min(Math.max(query.limit ?? 50, 1), 500));
	const counts = new Map<string, NotificationApp>();
	for (const n of all) {
		const known = counts.get(n.package);
		counts.set(n.package, {
			app: known?.app ?? n.app,
			package: n.package,
			count: (known?.count ?? 0) + 1
		});
	}
	const apps = [...counts.values()].sort((a, b) => b.count - a.count || a.app.localeCompare(b.app));
	const ids = new Set(listed.map((n) => n.id));
	const about = reminders
		.filter((r) => pending(r) && r.notifications.some((n) => ids.has(n.id)))
		.sort((a, b) => a.at - b.at || a.id - b.id);
	return { notifications: listed, apps, reminders: about };
}

/** The notifications kept after a sync: what came replaces what was kept, or everything when `full`. */
export function mergeNotifications(
	kept: PhoneNotification[],
	incoming: PhoneNotification[],
	full: boolean,
	now = Date.now()
): PhoneNotification[] {
	const byId = new Map<number, PhoneNotification>();
	if (!full) for (const n of kept) byId.set(n.id, n);
	for (const n of incoming) byId.set(n.id, n);
	return [...byId.values()]
		.filter((n) => n.postedAt >= now - KEEP_NOTIFICATIONS_MS)
		.sort((a, b) => b.postedAt - a.postedAt || b.id - a.id);
}

/**
 * The reminders kept with what changed: the ids deleted go first (so one a
 * later insert reused is the new row, not a tombstone), changed rows
 * overwrite, then the cap. `full` starts from nothing but `incoming`.
 */
export function mergeReminders(
	kept: Reminder[],
	incoming: Reminder[],
	deleted: number[],
	full: boolean
): Reminder[] {
	const byId = new Map<number, Reminder>();
	if (!full) for (const r of kept) byId.set(r.id, r);
	for (const id of deleted) byId.delete(id);
	for (const r of incoming) byId.set(r.id, r);
	return capReminders([...byId.values()]);
}

/**
 * What a device keeps: every pending reminder, then at most `MAX_HISTORY` of
 * the history, last closed first — as `ReminderStore.all` sends a whole one.
 */
export function capReminders(all: Reminder[]): Reminder[] {
	const open = all.filter(pending).sort((a, b) => a.at - b.at || a.id - b.id);
	const history = all
		.filter((r) => !pending(r))
		.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0) || b.id - a.id)
		.slice(0, MAX_HISTORY);
	return [...open, ...history];
}

/** A chat the browser keeps: its copy's revision, and when it was opened here. */
export interface KeptChat {
	revision: string;
	openedAt: number;
	media: string[];
}

/** The chats to keep: changed in the last month, or opened here in it; none the server no longer has. */
export function chatsToKeep(
	chats: SessionSummary[],
	kept: Record<string, KeptChat>,
	now = Date.now()
) {
	return new Set(
		chats
			.filter(
				(c) =>
					c.modified >= now - KEEP_CHATS_MS || (kept[c.id]?.openedAt ?? 0) >= now - KEEP_CHATS_MS
			)
			.map((c) => c.id)
	);
}

/** Of those, the ones whose copy is missing or older than the list says, the last changed first. */
export function chatsToFetch(
	chats: SessionSummary[],
	keep: Set<string>,
	kept: Record<string, KeptChat>
) {
	return chats
		.filter((c) => keep.has(c.id) && (!kept[c.id]?.revision || kept[c.id].revision !== c.revision))
		.sort((a, b) => b.modified - a.modified)
		.map((c) => c.id);
}

/** The media ids a JSON tree names: images kept by id, and the files cards carry. */
export function mediaIn(value: unknown, into = new Set<string>()): Set<string> {
	if (Array.isArray(value)) for (const v of value) mediaIn(v, into);
	else if (value && typeof value === 'object') {
		const o = value as Record<string, unknown>;
		if (
			typeof o.media === 'string' &&
			/^[0-9a-f]{32}$/.test(o.media) &&
			('mime' in o || 'mimeType' in o)
		)
			into.add(o.media);
		for (const v of Object.values(o)) mediaIn(v, into);
	}
	return into;
}

/** What a chat's copy says, to search: what the user and the assistant wrote, not tools' output. */
export function searchText(messages: AgentMessage[]): string {
	return messages
		.flatMap((m) => {
			if (m.role !== 'user' && m.role !== 'assistant') return [];
			if (typeof m.content === 'string') return [m.content];
			return m.content.flatMap((b) => (b.type === 'text' ? [b.text] : []));
		})
		.join('\n');
}

/** A chat found by a search, with the line its words are on, when they are in what was written. */
export interface ChatHit {
	chat: SessionSummary;
	snippet?: string;
}

function snippetOf(text: string, word: string, width = 120): string | undefined {
	for (const line of text.split('\n')) {
		const at = fold(line).indexOf(word);
		if (at < 0) continue;
		const trimmed = line.trim();
		if (trimmed.length <= width) return trimmed;
		const start = Math.max(0, Math.min(at - Math.floor(width / 3), line.length - width));
		const cut = line.slice(start, start + width).trim();
		return `${start > 0 ? '…' : ''}${cut}${start + width < line.length ? '…' : ''}`;
	}
	return undefined;
}

/** The chats whose name or copy has every word of `query`, as listed, each with the line it matched. */
export function searchChats(
	chats: SessionSummary[],
	texts: Record<string, string>,
	query: string
): ChatHit[] {
	const words = wordsOf(query);
	if (!words.length) return [];
	return chats.flatMap((chat) => {
		const text = texts[chat.id] ?? '';
		const title = fold(chat.title);
		const body = fold(text);
		if (!words.every((w) => title.includes(w) || body.includes(w))) return [];
		const word = words.find((w) => !title.includes(w));
		return [{ chat, snippet: word ? snippetOf(text, word) : undefined }];
	});
}

// ------------------------------------------------------- queued changes

/** When a snooze of `minutes` made at `madeAt` ends: on the next 5 minutes, as the server's `snoozeTime`. */
export const snoozeTime = (madeAt: number, minutes = 60) =>
	Math.ceil((madeAt + minutes * 60_000) / (5 * 60_000)) * 5 * 60_000;

/** The reminders with the queued changes done to them; one set offline has a negative id. */
export function remindersWith(kept: Reminder[], changes: Change[]): Reminder[] {
	const list = [...kept];
	for (const c of changes.filter((c): c is ReminderChange => c.kind === 'reminder')) {
		if (c.action === 'create') {
			list.push({
				id: c.reminder,
				text: c.text ?? '',
				at: c.at ?? c.madeAt,
				status: 'set',
				by: 'user',
				createdAt: c.madeAt,
				updatedAt: c.madeAt,
				editedAt: c.madeAt,
				closedAt: null,
				notifications: [],
				chat: null,
				suspect: false
			});
			continue;
		}
		const i = list.findIndex((r) => r.id === c.reminder);
		if (i < 0) continue;
		const r = list[i];
		if (c.action === 'set')
			list[i] = { ...r, status: 'set', text: c.text ?? r.text, at: c.at ?? r.at, closedAt: null };
		else if (c.action === 'done') list[i] = { ...r, status: 'done', closedAt: c.madeAt };
		else if (c.action === 'cancel')
			list[i] = {
				...r,
				status: r.status === 'suggested' ? 'dismissed' : 'cancelled',
				closedAt: c.madeAt
			};
		else if (c.action === 'delete') list.splice(i, 1);
	}
	return list;
}

/** The messages waiting to go to `chat`. */
export const queuedMessages = (changes: Change[], chat: string) =>
	changes.filter((c): c is QueuedMessage => c.kind === 'message' && c.chat === chat);

/** `notes` with those recorded in `from` now recorded in `to`: dictation kept on the start page moves to the chat started. */
export function reassignVoice<T extends { chat: string }>(
	notes: T[],
	from: string,
	to: string
): T[] {
	return notes.map((n) => (n.chat === from ? { ...n, chat: to } : n));
}

/** The chat list with the queued changes done to it: chats started offline, moved up, retagged, deleted. */
export function chatsWith(kept: SessionSummary[], changes: Change[]): SessionSummary[] {
	const list = [...kept];
	for (const c of changes) {
		if (c.kind === 'chat') {
			const first = changes.find(
				(m): m is QueuedMessage => m.kind === 'message' && m.chat === c.chat
			);
			list.push({
				id: c.chat,
				title: first?.text.replace(/\s+/g, ' ').trim().slice(0, 80) ?? '',
				created: c.madeAt,
				modified: c.madeAt,
				messageCount: 0,
				streaming: false,
				tags: [],
				revision: ''
			});
			continue;
		}
		const chat =
			c.kind === 'message' || c.kind === 'tags' || c.kind === 'delete-chat' ? c.chat : undefined;
		const i = list.findIndex((s) => s.id === chat);
		if (i < 0) continue;
		if (c.kind === 'message')
			list[i] = {
				...list[i],
				modified: Math.max(list[i].modified, c.madeAt),
				messageCount: list[i].messageCount + 1
			};
		else if (c.kind === 'tags')
			list[i] = { ...list[i], tags: mergeSet(c.base, c.tags, list[i].tags).sort() };
		else if (c.kind === 'delete-chat') list.splice(i, 1);
	}
	return list.sort((a, b) => b.modified - a.modified);
}

/** A task's fields as `TaskInput` has them, as a change says what it was made on. */
export const inputOf = (t: TaskInfo): TaskInput => ({
	title: t.title,
	prompt: t.prompt,
	schedule: t.schedule,
	sessionId: t.sessionId ?? null,
	model: t.model,
	thinkingLevel: t.thinkingLevel,
	enabled: t.enabled
});

/**
 * The tasks with the queued changes done to them; one made offline is
 * `local-…` until the server makes it. `nextRun` says when a schedule runs
 * next, as the server would (the page passes it: the service worker has no
 * cron parser).
 */
export function tasksWith(
	kept: TaskInfo[],
	changes: Change[],
	nextRun?: (schedule: TaskSchedule) => number | undefined
): TaskInfo[] {
	const list = [...kept];
	const planned = (t: TaskInfo): TaskInfo =>
		nextRun ? { ...t, nextRunAt: t.enabled ? nextRun(t.schedule) : undefined } : t;
	for (const c of changes.filter((c): c is TaskChange => c.kind === 'task')) {
		const i = list.findIndex((t) => t.id === c.task);
		if (c.action === 'create' && c.input) {
			const { sessionId, enabled, ...input } = c.input;
			list.push(
				planned({
					...input,
					id: c.task,
					sessionId: sessionId ?? undefined,
					enabled: enabled ?? true,
					running: false
				})
			);
		} else if (i < 0) continue;
		else if (c.action === 'save' && c.input) {
			const { sessionId, enabled, ...input } = c.input;
			list[i] = planned({
				...list[i],
				...input,
				sessionId: sessionId ?? undefined,
				enabled: enabled ?? list[i].enabled
			});
		} else if (c.action === 'enabled' && c.enabled !== undefined)
			list[i] = planned({ ...list[i], enabled: c.enabled });
		else if (c.action === 'delete') list.splice(i, 1);
	}
	return list;
}

/** Settings → Models with the queued changes done to them. */
export function catalogWith(catalog: ModelCatalog, changes: Change[]): ModelCatalog {
	let current = catalog;
	for (const c of changes)
		if (c.kind === 'settings') current = patchedSettings(current, c.patch, current.models);
	return current;
}

/** Check-ins with the queued settings changes done to them. */
export function checkinsWith(overview: CheckinOverview, changes: Change[]): CheckinOverview {
	let current = overview;
	for (const c of changes)
		if (c.kind === 'checkins')
			current = { ...current, settings: { ...current.settings, ...c.patch } };
	return current;
}

/** The triage switch as the last queued change left it. */
export function triageWith(
	state: TriageState | undefined,
	changes: Change[]
): TriageState | undefined {
	const last = changes.findLast((c) => c.kind === 'triage');
	if (last?.kind !== 'triage') return state;
	return { lastRunAt: null, lastError: null, ...state, enabled: last.enabled };
}
