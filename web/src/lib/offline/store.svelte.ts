import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { asset } from '$app/paths';
import type { CheckinOverview } from '#lib/apps/checkins/types';
import { prefetchArtifacts } from '#lib/apps/artifacts/offline';
import { pushOf } from '#lib/apps/reminders/push';
import { savedEngine, transcribe } from '#lib/chat/voice.svelte';
import type { PhoneDevice, PhoneNotification, TriageState } from '#lib/apps/notifications/types';
import type { Reminder } from '#lib/apps/reminders/types';
import type { Ticket } from '#lib/apps/tickets/types';
import type { ArtifactOfflineSummary } from '#lib/apps/artifacts/types';
import type { Note } from '#lib/notes/types';
import type {
	ModelCatalog,
	ModelRef,
	SessionSnapshot,
	SessionSummary,
	Settings,
	ThinkingLevel
} from '#lib/pi/types';
import { settingsBase, type SettingsPatch } from '#lib/pi/uses';
import { fromLocalTime, nextCronRun } from '#lib/tasks/schedule';
import type { TaskInfo, TaskInput, TaskSchedule } from '#lib/tasks/types';
import {
	DATASETS,
	type ArtifactsData,
	type ChatTranscript,
	type DatasetName,
	type DatasetPayload,
	type NotificationsData,
	type RemindersData
} from '#lib/sync/types';
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime';
import { getReminderSummary } from '#lib/reminders.remote';
import { speech } from '#lib/chat/speech.svelte';
import { dueReminders, markRang, readRang } from './alarms';
import {
	changeId,
	emptyQueue,
	isLocal,
	localId,
	localReminderId,
	type Change,
	type NeedsYou,
	type QueueState,
	type ReminderChange,
	type TaskChange
} from './changes';
import * as db from './db';
import { deliver, flush, mutate, parked, readQueue, sent } from './sender';
import {
	catalogWith,
	chatsToFetch,
	chatsToKeep,
	chatsWith,
	checkinsWith,
	inputOf,
	mediaIn,
	mergeNotifications,
	mergeReminders,
	queuedMessages,
	reassignVoice,
	remindersWith,
	searchChats,
	searchText,
	tasksWith,
	triageWith,
	type ChatHit,
	type KeptChat
} from './views';

/**
 * What the browser keeps to work offline (`docs/OFFLINE.md`; the Android app's
 * `offline/Offline.kt`): the datasets the server hands out, a copy of every
 * chat changed or opened here in the last month (their images and the
 * tickets' PDFs kept by the service worker), and what the user did offline,
 * queued. It syncs while a tab is open: at start, when the tab is shown,
 * when the network comes back, and every minute; the service worker sends
 * the queue with the tab closed too (Background Sync). Pages read it when
 * the server is out of reach (`offlineQuery`). Dictation recorded offline
 * waits here too, and is written out into its composer when back; and
 * while the server is out of reach, reminders go off from here
 * (`alarms.ts`).
 */

/** What doing something came to (`submit`). */
export type Outcome =
	| { kind: 'sent'; result?: unknown }
	| { kind: 'queued' }
	| { kind: 'refused'; message: string }
	| { kind: 'needs-you' };

/** A kept chat: its copy, its revision, and when it was opened here. */
interface ChatEntry extends KeptChat {
	transcript?: ChatTranscript;
}

interface Kept<T> {
	version: string;
	data: T;
}

/**
 * A recording made offline, for the composer of `chat` (a chat's id, or
 * `new`): its audio until the server writes it out, then the text, until
 * the composer takes it, read over by the user before it is sent, as
 * dictation always is. Nothing is sent by itself.
 */
export interface VoiceNote {
	id: string;
	chat: string;
	madeAt: number;
	audio?: Blob;
	/** Written out; empty when the server heard no speech. */
	text?: string;
	/** Why the server could not write it out: it is not tried again, and its composer says so. */
	error?: string;
}

/** When a schedule runs next, as the server plans it; none when it never does again. */
function nextRun(schedule: TaskSchedule): number | undefined {
	try {
		if (schedule.kind === 'cron') return nextCronRun(schedule.cron);
		const at = fromLocalTime(schedule.at);
		return at !== undefined && at > Date.now() ? at : undefined;
	} catch {
		return undefined;
	}
}

const SYNC_EVERY_MS = 60_000;
/** How often an open tab looks for reminders to ring while the server is out of reach. */
const RING_EVERY_MS = 15_000;
const MEDIA_CACHE = 'kemiri-assistant-media';

/** Whether a failed request means the server is out of reach (or restarting) rather than refusing. */
const unreachable = (err: unknown) => {
	const status = (err as { status?: number } | undefined)?.status ?? 0;
	return err instanceof TypeError || (status >= 502 && status <= 504);
};

async function getJson<T>(url: string, known?: string): Promise<T | undefined> {
	const res = await fetch(url, {
		headers: { accept: 'application/json', ...(known ? { 'if-none-match': `"${known}"` } : {}) },
		cache: 'no-store'
	});
	if (res.status === 304) return undefined;
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	return (await res.json()) as T;
}

class OfflineStore {
	// Until the first sync the shell already has a catalog from the server.
	initialName = $state(DEFAULT_ASSISTANT_NAME);
	get assistantName() {
		return this.catalog?.assistantName ?? this.initialName;
	}

	/** The server answered the last time the page asked. */
	reachable = $state(true);
	/** The list of what needs the user is open (`NeedsYouDialog`). */
	needsYouOpen = $state(false);
	syncing = $state(false);
	syncedAt = $state<number>();
	error = $state<string>();
	/** The browser's copy has been read. */
	loaded = $state(false);
	queue = $state<QueueState>(emptyQueue());
	kept = $state.raw<Record<string, KeptChat>>({});
	/** Dictation recorded offline, oldest first. */
	voice = $state.raw<VoiceNote[]>([]);

	private data = $state.raw<{ [N in DatasetName]?: Kept<unknown> }>({});
	private started = false;
	private loading: Promise<void> | undefined;

	/** Resolves once the browser's copy is read. */
	ready(): Promise<void> {
		return this.loading ?? Promise.resolve();
	}
	private running: Promise<void> | undefined;
	private again = false;
	private texts = new Map<string, { revision: string; text: string }>();

	private dataset<T>(name: DatasetName): T | undefined {
		return this.data[name]?.data as T | undefined;
	}

	/** The chats, with what waits to be sent done to them. */
	get chats(): SessionSummary[] | undefined {
		const kept = this.dataset<{ chats: SessionSummary[] }>('chats');
		return kept && chatsWith(kept.chats, this.queue.changes);
	}
	get reminders(): Reminder[] | undefined {
		const kept = this.dataset<{ reminders: Reminder[] }>('reminders');
		return kept && remindersWith(kept.reminders, this.queue.changes);
	}
	get tickets(): Ticket[] | undefined {
		return this.dataset<{ tickets: Ticket[] }>('tickets')?.tickets;
	}
	/** The pages the assistant built; the list works offline, the pages read-only. */
	get artifacts(): ArtifactOfflineSummary[] | undefined {
		return this.dataset<ArtifactsData>('artifacts')?.artifacts;
	}
	get notifications(): PhoneNotification[] | undefined {
		return this.dataset<NotificationsData>('notifications')?.notifications;
	}
	/** The phones that send notifications, as the notifications page warns about them. */
	get phones(): PhoneDevice[] | undefined {
		return this.dataset<NotificationsData>('notifications')?.devices;
	}
	get checkins(): CheckinOverview | undefined {
		const kept = this.dataset<CheckinOverview>('checkins');
		return kept && checkinsWith(kept, this.queue.changes);
	}
	get tasks(): TaskInfo[] | undefined {
		const kept = this.dataset<{ tasks: TaskInfo[] }>('tasks')?.tasks;
		return kept && tasksWith(kept, this.queue.changes, nextRun);
	}
	get notes(): Note[] | undefined {
		return this.dataset<{ notes: Note[] }>('notes')?.notes;
	}
	get catalog(): ModelCatalog | undefined {
		const kept = this.dataset<{ catalog: ModelCatalog }>('settings')?.catalog;
		return kept && catalogWith(kept, this.queue.changes);
	}
	get triage(): TriageState | undefined {
		return triageWith(
			this.dataset<{ triage: TriageState }>('settings')?.triage,
			this.queue.changes
		);
	}
	/** The reminders a queued change is about. */
	get pendingReminders(): Set<number> {
		return new Set(this.queue.changes.flatMap((c) => (c.kind === 'reminder' ? [c.reminder] : [])));
	}
	/** The tasks a queued change is about. */
	get pendingTasks(): Set<string> {
		return new Set(this.queue.changes.flatMap((c) => (c.kind === 'task' ? [c.task] : [])));
	}
	get needsYou(): NeedsYou[] {
		return this.queue.needsYou;
	}
	queued(chat: string) {
		return queuedMessages(this.queue.changes, chat);
	}

	/** Reads the browser's copy and starts syncing; once per page. */
	start() {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		speech.init();
		this.loading = this.load().catch((err) =>
			console.error('Failed to read the offline copy', err)
		);
		void this.loading.then(() => this.request());
		window.addEventListener('online', () => this.request());
		window.addEventListener('offline', () => (this.reachable = false));
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') this.request();
		});
		setInterval(() => {
			if (document.visibilityState === 'visible') this.request();
		}, SYNC_EVERY_MS);
		setInterval(() => void this.ring().catch(() => {}), RING_EVERY_MS);
		// The service worker sent the queue meanwhile (Background Sync).
		navigator.serviceWorker?.addEventListener('message', (e) => {
			if ((e.data as { type?: string })?.type === 'queue') void this.reloadQueue();
		});
		// Kept from the browser's eviction when the disk fills: it is what works on the train.
		void navigator.storage?.persist?.();
	}

	private async load() {
		const [datasets, chats, queue, synced, voice] = await Promise.all([
			db.all<Kept<unknown>>('datasets'),
			db.all<ChatEntry>('chats'),
			readQueue(),
			db.get<number>('meta', 'synced'),
			db.all<VoiceNote>('voice')
		]);
		this.data = datasets;
		this.kept = Object.fromEntries(
			Object.entries(chats).map(([id, c]) => [
				id,
				{ revision: c.revision, openedAt: c.openedAt, media: c.media }
			])
		);
		this.queue = queue;
		this.syncedAt = synced;
		this.voice = Object.values(voice).sort((a, b) => a.madeAt - b.madeAt);
		this.loaded = true;
	}

	private async reloadQueue() {
		this.queue = await readQueue();
	}

	/** Syncs soon; asked while one runs, it runs again after. */
	request() {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = (async () => {
			do {
				this.again = false;
				await this.syncOnce();
			} while (this.again);
		})().finally(() => (this.running = undefined));
	}

	private async syncOnce() {
		this.syncing = true;
		try {
			// Send first, fetch after: a short window is enough to get what the user did out.
			await flush();
			await this.reloadQueue();
			await this.transcribeVoice();
			const { versions } = (await getJson<{ versions: Record<DatasetName, string> }>('/api/sync'))!;
			for (const name of DATASETS)
				if (this.data[name]?.version !== versions[name]) await this.pull(name, true);
			await this.syncChats();
			await this.syncMedia();
			// Keep what the artifacts dataset says each page needs, for read-only offline.
			const offlineArtifacts = this.dataset<ArtifactsData>('artifacts')?.artifacts;
			if (offlineArtifacts) void prefetchArtifacts(offlineArtifacts).catch(() => {});
			const now = Date.now();
			await db.put('meta', 'synced', now);
			this.syncedAt = now;
			this.reachable = true;
			this.error = undefined;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			if (unreachable(err)) this.reachable = false;
		} finally {
			this.syncing = false;
		}
	}

	/** Keeps dictation the server could not be reached for, to write out into the composer of `chat` when back. */
	async keepVoice(chat: string, audio: Blob) {
		const note: VoiceNote = { id: changeId(), chat, madeAt: Date.now(), audio };
		await db.put('voice', note.id, note);
		this.voice = [...this.voice, note];
		this.reachable = false;
	}

	/** What waits for the composer of `chat`, written out or refused; a chat started offline is known by either id. */
	voiceFor(chat: string): VoiceNote[] {
		return this.voice.filter(
			(n) =>
				(n.chat === chat || this.queue.ids[n.chat] === chat) &&
				(n.text !== undefined || n.error !== undefined)
		);
	}

	/** The composer took `note` (or said why it failed): it goes. */
	async voiceTaken(note: VoiceNote) {
		this.voice = this.voice.filter((n) => n.id !== note.id);
		await db.remove('voice', note.id);
	}

	/** Dictation kept on the start page (`new`) belongs to the chat the user started: it moves to it. */
	async moveVoice(from: string, to: string) {
		const moved = this.voice.filter((n) => n.chat === from);
		if (!moved.length) return;
		this.voice = reassignVoice(this.voice, from, to);
		for (const note of moved) await db.put('voice', note.id, { ...note, chat: to });
	}

	/** Writes out what was recorded offline, oldest first; throws when the server is out of reach, leaving the rest. */
	private async transcribeVoice() {
		for (const note of this.voice) {
			if (!note.audio || note.text !== undefined || note.error !== undefined) continue;
			let next: VoiceNote;
			try {
				const { text } = await transcribe(note.audio, savedEngine());
				next = { ...note, audio: undefined, text: text.trim() };
			} catch (err) {
				if (unreachable(err)) throw err;
				next = { ...note, error: err instanceof Error ? err.message : String(err) };
			}
			await db.put('voice', note.id, next);
			this.voice = this.voice.map((n) => (n.id === note.id ? next : n));
		}
	}

	/** Rings the reminders due while the server is out of reach, as its push would show them. */
	private async ring() {
		const reminders = this.reminders;
		if (this.reachable || !reminders || globalThis.Notification?.permission !== 'granted') return;
		const due = dueReminders(reminders, await readRang(), this.syncedAt);
		if (!due.length) return;
		const registration = await navigator.serviceWorker?.ready;
		if (!registration) return;
		for (const r of due) {
			const push = pushOf(r, getLocale());
			await registration.showNotification(push.title, {
				body: push.body,
				tag: push.tag,
				icon: asset('icon-192.png'),
				data: { url: push.url, reminder: push.reminder, at: push.at },
				actions: push.actions
			} as NotificationOptions);
			await markRang(r.id, r.at);
		}
	}

	/** Whether the server answers now, as a failure elsewhere asks before saying anything is wrong. */
	async check(): Promise<boolean> {
		try {
			await fetch('/api/sync', { cache: 'no-store' });
			return true;
		} catch {
			this.reachable = false;
			return false;
		}
	}

	/** Gets a dataset again if it changed since the browser's copy. */
	async pull(name: DatasetName, throwing = false) {
		try {
			const known = this.data[name];
			const incremental = name === 'notifications' || name === 'reminders';
			const since = incremental && known?.version ? known.version : undefined;
			const url = `/api/sync/${name}${since ? `?since=${encodeURIComponent(since)}` : ''}`;
			const payload = await getJson<DatasetPayload>(url, known?.version || undefined);
			if (!payload) return;
			let data = payload.data as unknown;
			if (name === 'notifications') {
				const incoming = payload.data as NotificationsData;
				const before = (known?.data as NotificationsData | undefined)?.notifications ?? [];
				data = {
					...incoming,
					full: true,
					notifications: mergeNotifications(before, incoming.notifications, incoming.full || !known)
				};
			}
			if (name === 'reminders') {
				const incoming = payload.data as RemindersData;
				const before = (known?.data as RemindersData | undefined)?.reminders ?? [];
				data = {
					...incoming,
					full: true,
					deleted: [],
					reminders: mergeReminders(
						before,
						incoming.reminders,
						incoming.deleted ?? [],
						incoming.full || !known
					)
				};
			}
			const kept = { version: payload.version, data };
			await db.put('datasets', name, kept);
			this.data = { ...this.data, [name]: kept };
			this.reachable = true;
		} catch (err) {
			if (unreachable(err)) this.reachable = false;
			if (throwing) throw err;
		}
	}

	/** Fetches the copies of the chats to keep that changed, and lets go of the others. */
	private async syncChats() {
		const list = this.dataset<{ chats: SessionSummary[] }>('chats')?.chats;
		if (!list) return;
		const entries = await db.all<ChatEntry>('chats');
		const kept = Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, e as KeptChat]));
		const keep = chatsToKeep(list, kept);
		for (const id of chatsToFetch(list, keep, kept)) await this.fetchChat(id, entries[id]);
		for (const id of Object.keys(entries)) if (!keep.has(id)) await db.remove('chats', id);
		const now = await db.all<ChatEntry>('chats');
		// Replies read aloud are kept as long as their chat is.
		await speech.trim(new Set(Object.keys(now)));
		this.kept = Object.fromEntries(
			Object.entries(now).map(([id, c]) => [
				id,
				{ revision: c.revision, openedAt: c.openedAt, media: c.media }
			])
		);
	}

	private async fetchChat(id: string, entry?: ChatEntry) {
		const transcript = await getJson<ChatTranscript>(
			`/api/sessions/${id}/transcript`,
			entry?.transcript ? entry.revision : undefined
		);
		if (!transcript) return;
		const media = [...mediaIn(transcript)];
		await db.put('chats', id, {
			revision: transcript.revision,
			openedAt: entry?.openedAt ?? 0,
			media,
			transcript
		});
		this.texts.delete(id);
	}

	/** Keeps the media kept chats and tickets name in the service worker's cache, and drops what nothing names. */
	private async syncMedia() {
		if (typeof caches === 'undefined') return;
		// Worked out once per sync, rendered by nothing: plain sets.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const wanted = new Set<string>();
		for (const t of this.tickets ?? []) mediaIn(t.card, wanted);
		for (const c of Object.values(this.kept)) for (const id of c.media ?? []) wanted.add(id);
		const cache = await caches.open(MEDIA_CACHE);
		const have = new Set(
			(await cache.keys()).map((r) => new URL(r.url).pathname.split('/').pop()!)
		);
		for (const id of wanted) {
			if (have.has(id)) continue;
			const res = await fetch(`/api/media/${id}`);
			if (res.ok) await cache.put(`/api/media/${id}`, res);
		}
		for (const id of have) if (!wanted.has(id)) await cache.delete(`/api/media/${id}`);
	}

	/** A chat's copy, as the snapshot its event stream would start with; undefined when there is none. */
	async copyOf(id: string): Promise<SessionSnapshot | undefined> {
		const t = (await db.get<ChatEntry>('chats', id))?.transcript;
		if (!t) return undefined;
		return {
			id: t.id,
			name: t.name,
			cwd: t.cwd,
			notes: t.notes,
			messages: t.messages,
			isStreaming: false,
			runningTools: [],
			nestedCalls: [],
			model: t.model,
			thinkingLevel: t.thinkingLevel,
			thinkingLevels: t.thinkingLevels,
			queue: { steering: [], followUp: [] },
			statuses: {},
			widgets: {},
			subagents: t.subagents ?? [],
			uiRequests: [],
			compacting: false
		};
	}

	/** The chat was opened here: kept a month from now, even when older. */
	async opened(id: string) {
		if (isLocal(id)) return;
		const entry = await db.get<ChatEntry>('chats', id);
		await db.put('chats', id, {
			revision: entry?.revision ?? '',
			media: entry?.media ?? [],
			transcript: entry?.transcript,
			openedAt: Date.now()
		});
		const listed = this.chats?.find((c) => c.id === id);
		if (listed && entry?.revision !== listed.revision)
			await this.fetchChat(id, entry).catch(() => {});
	}

	/** The chats whose name or copy has every word of `query`. */
	async search(query: string): Promise<ChatHit[]> {
		const entries = await db.all<ChatEntry>('chats');
		const texts: Record<string, string> = {};
		for (const [id, e] of Object.entries(entries)) {
			const known = this.texts.get(id);
			if (known?.revision === e.revision) texts[id] = known.text;
			else {
				const text = e.transcript ? searchText(e.transcript.messages) : '';
				this.texts.set(id, { revision: e.revision, text });
				texts[id] = text;
			}
		}
		return searchChats(this.chats ?? [], texts, query);
	}

	/**
	 * Does what the user did: at once when the server is in reach and
	 * nothing waits before it, else queued, shown as done, sent when the
	 * network is back (here, or by the service worker with the tab closed).
	 */
	async submit(change: Change): Promise<Outcome> {
		if (this.queue.changes.length || !this.reachable) return this.enqueue(change);
		const d = await deliver(change);
		switch (d.kind) {
			case 'ok':
				this.queue = await mutate((state) => sent(state, change, d.result));
				this.reachable = true;
				return { kind: 'sent', result: d.result };
			case 'unreachable':
				if (!d.server) this.reachable = false;
				return this.enqueue(change);
			case 'refused':
				return { kind: 'refused', message: d.message };
			default:
				this.queue = await mutate((state) => parked(state, change, d));
				return { kind: 'needs-you' };
		}
	}

	private async enqueue(change: Change): Promise<Outcome> {
		this.queue = await mutate((state) => ({ ...state, changes: [...state.changes, change] }));
		// Sent by the service worker when the network is back, even with the tab closed.
		const registration = await navigator.serviceWorker?.ready.catch(() => undefined);
		await (
			registration as
				| (ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } })
				| undefined
		)?.sync
			?.register('kemiri-assistant-outbox')
			.catch(() => {});
		this.request();
		return { kind: 'queued' };
	}

	/**
	 * Does something to a reminder (`reminder` undefined to set a new one),
	 * made on it as the browser has it: at once, or when the network is back.
	 * A refusal throws, with the server's words; one that met a change made
	 * elsewhere throws saying it waits for the user.
	 */
	async remind(
		reminder: Reminder | undefined,
		action: ReminderChange['action'],
		fields: { text?: string; at?: number; notifications?: number[] } = {}
	): Promise<Outcome> {
		const outcome = await this.submit({
			kind: 'reminder',
			id: changeId(),
			madeAt: Date.now(),
			reminder: reminder?.id ?? localReminderId(),
			action,
			...fields,
			base: reminder?.editedAt
		});
		if (outcome.kind === 'refused') throw new Error(outcome.message);
		if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
		if (outcome.kind === 'sent') {
			void this.pull('reminders');
			// The suggestions counted in the sidebar.
			void getReminderSummary().refresh();
		}
		return outcome;
	}

	/**
	 * Makes, changes, pauses or deletes a task (`task` undefined to make
	 * one), made on it as the browser has it: at once, or when the network
	 * is back. Throws as `remind` does.
	 */
	async task(
		task: TaskInfo | undefined,
		action: TaskChange['action'],
		fields: { input?: TaskInput; enabled?: boolean } = {}
	): Promise<Outcome> {
		const outcome = await this.submit({
			kind: 'task',
			id: changeId(),
			madeAt: Date.now(),
			task: task?.id ?? localId(),
			action,
			...fields,
			base: task && inputOf(task)
		});
		if (outcome.kind === 'refused') throw new Error(outcome.message);
		if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
		if (outcome.kind === 'sent') void this.pull('tasks');
		return outcome;
	}

	/** Changes Settings → Models, offline too; `before` is the settings it was made on. Throws as `remind` does. */
	async settings(patch: SettingsPatch, before: Settings) {
		const outcome = await this.submit({
			kind: 'settings',
			id: changeId(),
			madeAt: Date.now(),
			patch,
			base: settingsBase(patch, before)
		});
		if (outcome.kind === 'refused') throw new Error(outcome.message);
		if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
		void this.pull('settings');
		return outcome;
	}

	/** A chat started offline gets another model or effort before the server made it. */
	async changeNewChat(local: string, model?: ModelRef, thinkingLevel?: ThinkingLevel) {
		this.queue = await mutate((state) => ({
			...state,
			changes: state.changes.map((c) =>
				c.kind === 'chat' && c.chat === local
					? { ...c, model: model ?? c.model, thinkingLevel: thinkingLevel ?? c.thinkingLevel }
					: c
			)
		}));
	}

	/** The user keeps their change: sent again first, over the item as it is now. */
	async keepMine(entry: NeedsYou) {
		const again = rebased(entry, this.catalog);
		this.queue = await mutate((state) => ({
			...state,
			needsYou: state.needsYou.filter((n) => n.change.id !== entry.change.id),
			changes: [...again, ...state.changes]
		}));
		this.request();
	}

	/** Whether `entry` can be kept: a change to something deleted elsewhere only when it can be made again. */
	canKeep(entry: NeedsYou) {
		return rebased(entry, this.catalog).length > 0;
	}

	/** The user lets their change go. */
	async letGo(entry: NeedsYou) {
		this.queue = await mutate((state) => ({
			...state,
			needsYou: state.needsYou.filter((n) => n.change.id !== entry.change.id)
		}));
		this.request();
	}

	/** A chat started here and deleted before the server made it: none of it goes. */
	async dropChat(local: string) {
		this.queue = await mutate((state) => ({
			...state,
			changes: state.changes.filter((c) => !('chat' in c) || c.chat !== local)
		}));
	}
}

/**
 * `entry`'s change made again over the item as it is now (its conflict's
 * `current`); something deleted elsewhere made again when it can be (a
 * message whose chat is gone goes to a new one, with the chats' model); none
 * when it cannot be.
 */
function rebased(entry: NeedsYou, catalog: ModelCatalog | undefined): Change[] {
	const { change } = entry;
	if (entry.kind === 'refused') return [change];
	const current = entry.current as Record<string, unknown> | undefined;
	if (entry.kind === 'gone') {
		if (change.kind === 'reminder' && change.action === 'set' && change.text && change.at)
			return [
				{
					...change,
					action: 'create',
					reminder: localReminderId(),
					id: changeId(),
					base: undefined
				}
			];
		if (change.kind === 'task' && change.action === 'save' && change.input)
			return [{ ...change, action: 'create', task: localId(), id: changeId(), base: undefined }];
		if (change.kind === 'message' && catalog) {
			const chat = localId();
			return [
				{
					kind: 'chat',
					id: changeId(),
					madeAt: change.madeAt,
					chat,
					model: catalog.defaultModel,
					thinkingLevel: catalog.defaultThinkingLevel
				},
				{ ...change, id: changeId(), chat }
			];
		}
		return [];
	}
	switch (change.kind) {
		case 'reminder':
			return [
				typeof current?.editedAt === 'number' ? { ...change, base: current.editedAt } : change
			];
		case 'delete-chat':
			return [
				typeof current?.revision === 'string' ? { ...change, base: current.revision } : change
			];
		case 'task':
			return [current ? { ...change, base: inputOf(current as unknown as TaskInfo) } : change];
		case 'settings':
			return [
				current
					? { ...change, base: settingsBase(change.patch, current as unknown as Settings) }
					: change
			];
		case 'checkins': {
			const settings = current?.settings as Record<string, unknown> | undefined;
			if (!settings) return [change];
			const base = Object.fromEntries(Object.keys(change.patch).map((k) => [k, settings[k]]));
			return [{ ...change, base }];
		}
		case 'triage':
			return [
				typeof current?.enabled === 'boolean' ? { ...change, base: current.enabled } : change
			];
		default:
			return [change];
	}
}

export const offline = new OfflineStore();

export type { ChatHit };
