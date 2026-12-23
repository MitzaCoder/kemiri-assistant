import type { CheckinSettings } from '#lib/apps/checkins/types';
import type { ImageContent, ModelRef, ThinkingLevel } from '#lib/pi/types';
import type { SettingsPatch } from '#lib/pi/uses';
import type { TaskInput } from '#lib/tasks/types';

/**
 * What the user did offline in the browser, kept until the server has it
 * (`docs/OFFLINE.md`; the Android app's `offline/Changes.kt`). `id` is its
 * `clientId` on the server, so sending it again does it once; `madeAt` is
 * when the user did it.
 */
interface Base {
	id: string;
	madeAt: number;
}

/** A chat started offline, known here as `chat` (`local-…`) until the server makes it. */
export interface NewChat extends Base {
	kind: 'chat';
	chat: string;
	model: ModelRef;
	thinkingLevel: ThinkingLevel;
}

/** A message written in `chat`; its location is the fix from when it was written. */
export interface QueuedMessage extends Base {
	kind: 'message';
	chat: string;
	text: string;
	images?: ImageContent[];
	behavior?: 'steer' | 'followUp';
	location?: {
		lat: number;
		lon: number;
		accuracy?: number;
		heading?: number;
		speed?: number;
		at: number;
	};
}

/** A reminder set (`create`, with a negative id until the server makes it), changed, done, cancelled or cleared. */
export interface ReminderChange extends Base {
	kind: 'reminder';
	reminder: number;
	action: 'create' | 'set' | 'done' | 'cancel' | 'delete';
	text?: string;
	at?: number;
	notifications?: number[];
	/** The `editedAt` it was made on. */
	base?: number;
}

/** A chat's tags replaced; `base` is what they were, so the server keeps changes made elsewhere. */
export interface TagsChange extends Base {
	kind: 'tags';
	chat: string;
	tags: string[];
	base: string[];
}

/** A chat deleted; `base` is its revision then. */
export interface DeleteChat extends Base {
	kind: 'delete-chat';
	chat: string;
	base: string;
}

/** A task made (known as `task`, `local-…`, until the server makes it), changed, paused or deleted; `base` is what it was then. */
export interface TaskChange extends Base {
	kind: 'task';
	task: string;
	action: 'create' | 'save' | 'enabled' | 'delete';
	input?: TaskInput;
	enabled?: boolean;
	base?: TaskInput;
}

/** A chat's model or effort changed. */
export interface ChatModelChange extends Base {
	kind: 'chat-model';
	chat: string;
	model?: ModelRef;
	thinkingLevel?: ThinkingLevel;
}

/** Settings → Models changed: the server's patch, and the values it changed from. */
export interface SettingsChange extends Base {
	kind: 'settings';
	patch: SettingsPatch;
	base: SettingsPatch;
}

/** Settings → Check-ins changed: the patch, and the values it changed from. */
export interface CheckinsChange extends Base {
	kind: 'checkins';
	patch: Partial<CheckinSettings>;
	base: Partial<CheckinSettings>;
}

/** Settings → Reminders: triage switched. */
export interface TriageChange extends Base {
	kind: 'triage';
	enabled: boolean;
	base: boolean;
}

export type Change =
	| NewChat
	| QueuedMessage
	| ReminderChange
	| TagsChange
	| DeleteChat
	| TaskChange
	| ChatModelChange
	| SettingsChange
	| CheckinsChange
	| TriageChange;

/** A change the user decides about: it met another made elsewhere, what it changes is gone, or it was refused. */
export interface NeedsYou {
	change: Change;
	kind: 'conflict' | 'gone' | 'refused';
	message: string;
	current?: unknown;
	fields?: string[];
	at: number;
}

/** What the queue keeps: the changes to send, in order, what waits for the user, and the ids the server gave. */
export interface QueueState {
	changes: Change[];
	needsYou: NeedsYou[];
	/** `local-…` chats and tasks, and `reminder:-n` reminders, to the server's ids. */
	ids: Record<string, string>;
}

export const emptyQueue = (): QueueState => ({ changes: [], needsYou: [], ids: {} });

export const changeId = () => crypto.randomUUID();
export const localId = () => `local-${crypto.randomUUID()}`;
export const isLocal = (id: string) => id.startsWith('local-');
/** A reminder set offline: negative, as the server's are not. */
export const localReminderId = () => -(Date.now() * 1000 + Math.floor(Math.random() * 1000));
export const reminderKey = (id: number) => `reminder:${id}`;

/** `change`, naming what `local` stood for by the server's `real`. */
export function renamed(change: Change, local: string, real: string): Change {
	switch (change.kind) {
		case 'message':
		case 'tags':
		case 'delete-chat':
		case 'chat-model':
			return change.chat === local ? { ...change, chat: real } : change;
		case 'task':
			return change.task === local ? { ...change, task: real } : change;
		case 'reminder':
			return reminderKey(change.reminder) === local
				? { ...change, reminder: Number(real) }
				: change;
		default:
			return change;
	}
}

/** The queue once the server made what `local` stood for as `real`. */
export function resolved(state: QueueState, local: string, real: string): QueueState {
	return {
		changes: state.changes.map((c) => renamed(c, local, real)),
		needsYou: state.needsYou.map((n) => ({ ...n, change: renamed(n.change, local, real) })),
		ids: { ...state.ids, [local]: real }
	};
}
