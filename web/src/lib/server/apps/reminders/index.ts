import path from 'node:path';
import { pushOf } from '#lib/apps/reminders/push';
import { MAX_HISTORY, type Reminder } from '#lib/apps/reminders/types';
import type { PushMessage } from '#lib/notifications';
import type { Locale } from '#lib/paraglide/runtime';
import type { RemindersData } from '#lib/sync/types';
import { current } from '../sqlite';
import type { AssistantApp } from '../types';
import { ReminderStore, type LegacyProposal } from './store';
import { REMINDER_TOOLS, remindersExtension } from './tools';

const FIRE_EVERY_MS = 30_000;

export interface RemindersDeps {
	/** Sends a push to the user's browsers and phones. */
	push?: (message: (locale: Locale) => PushMessage) => Promise<void>;
	/** What the notifications app kept before this app, brought over once when it starts. */
	legacy?: () => LegacyProposal[];
	/** Says of each reminder's notifications and chat whether they are still kept (`withOrigins`). */
	origins?: (reminders: Reminder[]) => Promise<Reminder[]>;
}

export type RemindersApp = AssistantApp & {
	store: () => ReminderStore;
	/** Sends the reminders whose time has come; the app does it every 30 seconds. */
	fire: () => void;
};

/**
 * Reminders: their store, the agent's tools, and sending each when its
 * time comes. The notifications app's triage run adds suggestions to it.
 * Its file holds copies of notifications, which others wrote, so the guard
 * treats reading it as untrusted.
 */
export function remindersApp(appsDir: string, deps: RemindersDeps = {}): RemindersApp {
	const dir = path.join(appsDir, 'reminders');
	const file = path.join(dir, 'reminders.db');

	// Survive Vite HMR in dev: module state is re-created, globalThis is not.
	const global = globalThis as typeof globalThis & {
		__kemiriAssistantReminders?: Record<string, { store?: ReminderStore }>;
	};
	const state = ((global.__kemiriAssistantReminders ??= {})[file] ??= {});
	const store = () => (state.store = current(state.store, ReminderStore, file));

	async function origins(list: Reminder[]): Promise<Reminder[]> {
		return deps.origins ? deps.origins(list) : list;
	}

	/** The whole dataset a device keeps: pending and the newest history. */
	async function full(): Promise<RemindersData> {
		return { full: true, reminders: await origins(store().all()), deleted: [] };
	}

	/**
	 * The dataset at `since`: the whole of it when the device has none or names
	 * a version this store never gave, else only the rows changed and the ids
	 * deleted since (`ReminderStore.changesSince`).
	 */
	async function read(since?: string): Promise<RemindersData> {
		const from = since === undefined ? undefined : Number(since);
		const count = store().changeCount();
		// None, a version this store never gave, or one so far behind that replaying
		// its changes would hold more than a snapshot: the whole of it.
		if (
			from === undefined ||
			!Number.isSafeInteger(from) ||
			from < 0 ||
			from > count ||
			count - from > MAX_HISTORY
		)
			return full();
		const { reminders, deleted } = store().changesSince(from);
		return { full: false, reminders: await origins(reminders), deleted };
	}

	function fire() {
		for (const reminder of store().due()) {
			if (!store().fired(reminder.id)) continue;
			deps
				.push?.((locale) => pushOf(reminder, locale))
				.catch((err) => console.error('Failed to send a reminder', err));
		}
	}

	return {
		id: 'reminders',
		store,
		fire,
		extension: remindersExtension(store),
		tools: REMINDER_TOOLS,
		offline: { read, version: () => String(store().changeCount()) },
		untrustedDirs: [{ path: dir, source: 'phone.notifications' }],
		start() {
			if (deps.legacy) {
				try {
					const count = store().importLegacy(deps.legacy);
					if (count) console.log(`Brought ${count} reminders over from notifications.db`);
				} catch (err) {
					console.error('Failed to bring reminders over from notifications.db', err);
				}
			}
			const run = () => {
				try {
					fire();
				} catch (err) {
					console.error('Failed to send reminders', err);
				}
			};
			run();
			const timer = setInterval(run, FIRE_EVERY_MS);
			timer.unref?.();
			return () => clearInterval(timer);
		}
	};
}
