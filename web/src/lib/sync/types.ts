import type { CheckinOverview } from '#lib/apps/checkins/types';
import type { ArtifactOfflineSummary } from '#lib/apps/artifacts/types';
import type { PhoneDevice, PhoneNotification, TriageState } from '#lib/apps/notifications/types';
import type { Reminder } from '#lib/apps/reminders/types';
import type { Ticket } from '#lib/apps/tickets/types';
import type { Note } from '#lib/notes/types';
import type {
	AgentMessage,
	ModelCatalog,
	ModelRef,
	SessionSummary,
	SubagentInfo,
	ThinkingLevel
} from '#lib/pi/types';
import type { TaskInfo } from '#lib/tasks/types';

/**
 * What devices keep to work offline (`docs/OFFLINE.md`): each dataset is
 * fetched whole from `/api/sync/<name>` when its version changes, except
 * notifications and reminders, which come as the rows changed since the
 * version a device has (a counter each row takes, with deleted ids for
 * reminders), and `full: true` when that is all of it. Chats are listed
 * here; each chat's messages come from `/api/sessions/<id>/transcript`.
 */
export const DATASETS = [
	'chats',
	'reminders',
	'tickets',
	'notifications',
	'checkins',
	'tasks',
	'notes',
	'settings',
	'artifacts'
] as const;

export type DatasetName = (typeof DATASETS)[number];

/** `GET /api/sync`: the version of every dataset, opaque strings that change with the data. */
export interface SyncVersions {
	versions: Record<DatasetName, string>;
}

/** Every chat; which to keep is the device's choice (the last month's, and those opened). */
export interface ChatsData {
	chats: SessionSummary[];
}

/**
 * Reminders: with `full` false, only the rows changed since the version the
 * device asked for, and the ids deleted since (deletions first, so a reused
 * id is the new row). A device keeps all pending ones and at most the newest
 * 500 of the history, the cap the server sends in a whole snapshot.
 */
export interface RemindersData {
	full: boolean;
	reminders: Reminder[];
	/** Ids gone from the server; empty with `full`. */
	deleted: number[];
}

export interface TicketsData {
	tickets: Ticket[];
}

/**
 * The notifications kept (the last 30 days), or with `full` false, those
 * added or changed since the version asked for; a device drops the ones
 * older than 30 days itself. `devices` always comes whole.
 */
export interface NotificationsData {
	full: boolean;
	notifications: PhoneNotification[];
	devices: PhoneDevice[];
}

export type CheckinsData = CheckinOverview;

export interface TasksData {
	tasks: TaskInfo[];
}

/** Every note in the vault, with its body and backlinks. */
export interface NotesData {
	notes: Note[];
}

/** The model catalog with the settings, and the triage switch (Settings → Reminders). */
export interface SettingsData {
	catalog: ModelCatalog;
	triage: TriageState;
}

/**
 * The artifacts the user keeps. Kept small: the built pages can be megabytes,
 * so a device fetches each artifact's frame by its build id
 * (`/api/apps/artifacts/<id>/frame/`) rather than the dataset carrying it.
 * Each entry also says what to prefetch, so a device can keep an artifact the
 * user has not opened yet (they will be in Prague on roaming).
 */
export interface ArtifactsData {
	artifacts: ArtifactOfflineSummary[];
}

export interface DatasetData {
	chats: ChatsData;
	reminders: RemindersData;
	tickets: TicketsData;
	notifications: NotificationsData;
	checkins: CheckinsData;
	tasks: TasksData;
	notes: NotesData;
	settings: SettingsData;
	artifacts: ArtifactsData;
}

/** `GET /api/sync/<name>`: a dataset at a version. */
export interface DatasetPayload<N extends DatasetName = DatasetName> {
	version: string;
	data: DatasetData[N];
}

/**
 * A chat's copy for offline, from its session file (`GET
 * /api/sessions/<id>/transcript`): what the chat's snapshot shows once no
 * run is going. Images come as `media` ids with empty `data`, served by
 * `/api/media/<id>`, so a device fetches each once. A codemode tool result
 * carries its script's nested calls as `nestedCalls` on the `toolResult`
 * message ({ id, name, arguments?, argumentsBytes?, status, durationMs?,
 * error? } and `complete`): enough to draw what the script did, with no
 * nested results. It is the same shape the snapshot streams live; Android
 * draws it under the codemode card as the web app does.
 */
export interface ChatTranscript {
	id: string;
	name?: string;
	cwd: string;
	/** The notes vault's names, as in the snapshot. */
	notes: string[];
	messages: AgentMessage[];
	model?: ModelRef;
	thinkingLevel: ThinkingLevel;
	thinkingLevels: ThinkingLevel[];
	/** The session file's revision it was read at, as the chat list has it (`SessionSummary`). */
	revision: string;
	/** The media ids its images use, to fetch before going offline. */
	media: string[];
	/**
	 * The chat's subagents (`SubagentInfo`), from its `kemiri-assistant-subagents` records,
	 * last write per child: the panel's copy for offline, and what Android draws.
	 * Child text, so it is for the user, never the model.
	 */
	subagents: SubagentInfo[];
}
