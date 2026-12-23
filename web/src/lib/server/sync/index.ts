import { SessionManager } from '@earendil-works/pi-coding-agent';
import { apps } from '#lib/server/apps';
import type { OfflineDataset } from '#lib/server/apps/types';
import { triageState } from '#lib/server/api/notifications';
import { listTasks } from '#lib/server/api/tasks';
import { fcmEnabled, fcmNudge } from '#lib/server/fcm';
import { mediaStore } from '#lib/server/media';
import { listNotes, readAllNotes, vaultRoots } from '#lib/server/notes/vault';
import { chatsDir, cwd } from '#lib/server/pi/box';
import { findModel, getModelCatalog, thinkingLevelsOf } from '#lib/server/pi/runtime';
import { listSessions, sessionsVersion } from '#lib/server/pi/sessions';
import {
	DATASETS,
	type ChatTranscript,
	type DatasetName,
	type DatasetPayload,
	type SettingsData,
	type SyncVersions
} from '#lib/sync/types';
import { CHECK_EVERY_MS, nudger } from './nudge';
import { syncStore } from './changes';
import { readTranscript } from './transcript';
import { fileRevision, versionOf } from './version';

export { once, syncStore } from './changes';

/**
 * Keeping devices in sync, to work offline (`docs/OFFLINE.md`): every dataset's
 * version, the datasets themselves, chats' transcripts, and nudging the
 * phones when something changed.
 */

async function settingsData(): Promise<SettingsData> {
	return { catalog: await getModelCatalog(), triage: triageState() };
}

/** What the core keeps besides the apps: chats, tasks, notes and settings. */
const core = {
	chats: { version: sessionsVersion, read: async () => ({ chats: await listSessions() }) },
	tasks: { version: () => versionOf(listTasks()), read: () => ({ tasks: listTasks() }) },
	notes: {
		version: async () => versionOf(await listNotes()),
		read: async () => ({ notes: await readAllNotes() })
	},
	settings: { version: async () => versionOf(await settingsData()), read: settingsData }
} satisfies Record<string, OfflineDataset>;

/** Every dataset by name: the core's, then each app's own. */
export function datasets(): Record<DatasetName, OfflineDataset> {
	const all: Record<string, OfflineDataset> = { ...core };
	for (const app of apps) if (app.offline) all[app.id] = app.offline;
	for (const name of DATASETS) if (!all[name]) throw new Error(`No dataset ${name}`);
	return all as Record<DatasetName, OfflineDataset>;
}

export function isDataset(name: string): name is DatasetName {
	return (DATASETS as readonly string[]).includes(name);
}

export async function versions(): Promise<SyncVersions> {
	const all = datasets();
	const entries = await Promise.all(
		DATASETS.map(async (name) => [name, await all[name].version()] as const)
	);
	return { versions: Object.fromEntries(entries) as SyncVersions['versions'] };
}

/** A dataset, with the version it is at: taken before the data, so it is never ahead of it. */
export async function payload(name: DatasetName, since?: string): Promise<DatasetPayload> {
	const dataset = datasets()[name];
	const version = await dataset.version();
	return { version, data: (await dataset.read(since)) as DatasetPayload['data'] };
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
interface SyncState {
	transcripts: Map<string, { revision: string; transcript: Promise<ChatTranscript> }>;
	timer?: ReturnType<typeof setInterval>;
}
const kept = globalThis as typeof globalThis & { __kemiriAssistantSync?: SyncState };
const state: SyncState = (kept.__kemiriAssistantSync ??= { transcripts: new Map() });

/** The transcripts read last, so a device asking again after a failed download costs nothing. */
const TRANSCRIPTS_KEPT = 4;

/** A chat's session file; undefined for a chat that is not there. */
export function chatFile(id: string): string | undefined {
	return SessionManager.findById(cwd, id);
}

/** A chat's copy for offline (`ChatTranscript`), read again only when its file changed. */
export async function transcript(file: string): Promise<ChatTranscript> {
	const revision = (await fileRevision(file)) ?? '';
	const known = state.transcripts.get(file);
	if (known?.revision === revision) return known.transcript;
	const read = readTranscript(file, {
		media: mediaStore(chatsDir),
		notes: vaultRoots,
		thinkingLevels: async (model) => thinkingLevelsOf(model && (await findModel(model)))
	});
	state.transcripts.delete(file);
	state.transcripts.set(file, { revision, transcript: read });
	read.catch(() => state.transcripts.delete(file));
	while (state.transcripts.size > TRANSCRIPTS_KEPT)
		state.transcripts.delete(state.transcripts.keys().next().value!);
	return read;
}

/**
 * Starts comparing the datasets' versions every `CHECK_EVERY_MS` and
 * nudging the installs, once per server. Nothing is compared while no
 * install is registered or the server can't reach FCM.
 */
export function startSync() {
	if (state.timer) return;
	const check = nudger({
		versions: async () => (await versions()).versions,
		async send(datasets, urgent) {
			for (const gone of await fcmNudge(syncStore().tokens(), datasets, urgent))
				syncStore().remove(gone);
		}
	});
	let running: Promise<void> | undefined;
	state.timer = setInterval(() => {
		if (running || !fcmEnabled() || syncStore().tokens().length === 0) return;
		running = check()
			.catch((err) => console.error('Sync check failed', err))
			.finally(() => (running = undefined));
	}, CHECK_EVERY_MS);
	state.timer.unref?.();
}
