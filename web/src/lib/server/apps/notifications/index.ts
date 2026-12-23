import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DraftResult } from '#lib/apps/notifications/types';
import type { PushMessage } from '#lib/notifications';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime';
import type { NotificationsData } from '#lib/sync/types';
import { ownPushesRecordedBy } from '#lib/server/own-pushes';
import { versionOf } from '#lib/server/sync/version';
import { current } from '../sqlite';
import type { AssistantApp } from '../types';
import { draftReminder, type DraftRequest } from './drafts';
import { prefilter } from './prefilter';
import { KEEP_DAYS, NotificationStore } from './store';
import { notificationsExtension, TOOL } from './tools';
import { triage, type Suggestions, type TriageAgentInput, type TriageAgentResult } from './triage';

/** After new notifications, a triage run waits this long for more, so a burst is read at once. */
export const SETTLE_MS = 90_000;
/** A run also starts this often, for what a failed or skipped run left. */
const TRIAGE_EVERY_MS = 10 * 60_000;
/** After a failed run the next waits this long, doubling up to an hour. */
const RETRY_MS = 5 * 60_000;

export interface NotificationsDeps {
	name?: () => string;
	/** Where the triage run's proposals go: the reminders app's store. */
	suggestions?: () => Suggestions;
	/**
	 * Runs the triage model, or drafting's (`drafts.ts`), with the session
	 * files in `sessionDir`; without it there is no triage and no drafts.
	 * `use` says which, as each has its own model in Settings.
	 */
	triageAgent?: (
		input: TriageAgentInput,
		sessionDir: string,
		use: 'triage' | 'drafts'
	) => Promise<TriageAgentResult>;
	/** gliner-serve's base URL (`prefilter.ts`). */
	prefilterUrl?: string;
	/** Sends a push to the user's browsers and phones. */
	push?: (message: (locale: Locale) => PushMessage) => Promise<void>;
	/** How long a triage run waits for its model before stopping it (`triage.ts`). */
	timeoutMs?: number;
}

export type NotificationsApp = AssistantApp & {
	store: () => NotificationStore;
	/** New notifications came: a triage run starts once they settle. */
	kickTriage: () => void;
	/** Runs triage now, if on and not already running; resolves when it ends. */
	triageNow: () => Promise<void>;
	/** Drafts a reminder the user asks for from notifications, whether triage is on or not. */
	draft: (request: DraftRequest) => Promise<DraftResult>;
};

interface TriageTimers {
	next?: ReturnType<typeof setTimeout>;
	nextAt?: number;
	running?: Promise<void>;
	failures: number;
}

/** Deletes triage session files older than `KEEP_DAYS`, as the store does its rows. */
export function sweepSessions(dir: string, now = Date.now()) {
	const cutoff = now - KEEP_DAYS * 24 * 60 * 60_000;
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		const file = path.join(dir, name);
		if (name.endsWith('.jsonl') && statSync(file).mtimeMs < cutoff) rmSync(file, { force: true });
	}
}

/**
 * The phone's notifications: their store, the agent's tool, the triage
 * run that suggests reminders from them (kept by the reminders app), and
 * the daily clean-up.
 */
export function notificationsApp(appsDir: string, deps: NotificationsDeps = {}): NotificationsApp {
	const dir = path.join(appsDir, 'notifications');
	const file = path.join(dir, 'notifications.db');
	const sessionDir = path.join(dir, 'triage');

	// Survive Vite HMR in dev: module state is re-created, globalThis is not.
	const global = globalThis as typeof globalThis & {
		__kemiriAssistantNotifications?: Record<
			string,
			{ store?: NotificationStore; triage: TriageTimers }
		>;
	};
	const state = ((global.__kemiriAssistantNotifications ??= {})[file] ??= {
		triage: { failures: 0 }
	});
	const store = () => (state.store = current(state.store, NotificationStore, file));
	const timers = state.triage;

	const push = (message: (locale: Locale) => PushMessage) =>
		deps.push?.(message).catch((err) => console.error('Failed to send notifications', err));

	function schedule(delay: number) {
		const at = Date.now() + delay;
		if (timers.next && timers.nextAt! <= at) return;
		clearTimeout(timers.next);
		timers.nextAt = at;
		timers.next = setTimeout(() => {
			timers.next = timers.nextAt = undefined;
			void triageNow();
		}, delay);
		timers.next.unref?.();
	}

	async function runOnce() {
		const agent = deps.triageAgent;
		const suggestions = deps.suggestions?.();
		if (!agent || !suggestions || !store().triage.enabled) return;
		const result = await triage({
			store: store(),
			suggestions,
			prefilter: (items) =>
				deps.prefilterUrl
					? prefilter(items, {
							url: deps.prefilterUrl,
							name: deps.name?.() ?? DEFAULT_ASSISTANT_NAME
						})
					: Promise.resolve(undefined),
			agent: (input) => agent(input, sessionDir, 'triage'),
			timeoutMs: deps.timeoutMs
		});
		if (result.proposals.length) {
			const body = result.proposals.map((p) => p.text).join(' · ');
			push((locale) => ({
				title: m.push_proposals_title(
					{ assistant: deps.name?.() ?? DEFAULT_ASSISTANT_NAME },
					{ locale }
				),
				body,
				url: 'reminders',
				tag: 'reminders:suggested'
			}));
		}
		if (result.error) {
			console.error(`Notification triage run ${result.run} failed: ${result.error}`);
			timers.failures++;
			schedule(Math.min(RETRY_MS * 2 ** (timers.failures - 1), 60 * 60_000));
		} else {
			timers.failures = 0;
			// A full batch leaves more for the next run.
			if (store().triage.untriaged(1).length) schedule(0);
		}
	}

	function triageNow(): Promise<void> {
		timers.running ??= runOnce()
			.catch((err) => console.error('Notification triage failed', err))
			.finally(() => (timers.running = undefined));
		return timers.running;
	}

	return {
		id: 'notifications',
		store,
		kickTriage: () => schedule(SETTLE_MS),
		triageNow,
		draft: (request) =>
			draftReminder(
				{
					store: store(),
					agent: deps.triageAgent && ((input) => deps.triageAgent!(input, sessionDir, 'drafts'))
				},
				request
			),
		extension: notificationsExtension(store),
		tools: { [TOOL]: { readOnly: true, untrusted: 'phone.notifications' } },
		offline: {
			// A phone checking in moves only its `seenAt`, which needs no sync of its own.
			version: () => {
				const devices = store()
					.devices()
					.map((d) => [d.id, d.listener, d.listenerSince]);
				return `${store().changeCount()}.${versionOf(devices)}`;
			},
			read(since?: string): NotificationsData {
				const from = since === undefined ? undefined : Number(since.split('.')[0]);
				// A count the store is behind (a new database) sends everything again.
				const full = !Number.isSafeInteger(from) || from! < 0 || from! > store().changeCount();
				return {
					full,
					notifications: store().changedSince(full ? undefined : from),
					devices: store().devices()
				};
			}
		},
		untrustedDirs: [{ path: dir, source: 'phone.notifications' }],
		start() {
			// What the assistant pushes is remembered in this store, so the notification the
			// phone shows for it is recognized and kept out of triage (`store.ingest`).
			ownPushesRecordedBy((message, at) => {
				try {
					store().recordPush(message, at);
				} catch (err) {
					console.error('Failed to remember a push', err);
				}
			});
			const every = (ms: number, what: string, fn: () => void) => {
				const run = () => {
					try {
						fn();
					} catch (err) {
						console.error(`Failed to ${what}`, err);
					}
				};
				run();
				const timer = setInterval(run, ms);
				timer.unref?.();
				return () => clearInterval(timer);
			};
			const stops = [
				every(60 * 60_000, 'delete old notifications', () => {
					store().sweep();
					sweepSessions(sessionDir);
				}),
				every(TRIAGE_EVERY_MS, 'start notification triage', () => schedule(SETTLE_MS))
			];
			return () => {
				ownPushesRecordedBy(undefined);
				for (const stop of stops) stop();
				clearTimeout(timers.next);
				timers.next = timers.nextAt = undefined;
			};
		}
	};
}
