import { GLINER_URL } from '$app/env/private';
import { assistantName } from '#lib/server/pi/assistant-name';
import { agentDir, appsDir, chatsDir, cwd } from '#lib/server/pi/box';
import { mediaStore } from '#lib/server/media';
import type { WidgetData } from '#lib/widgets/protocol';
import { CHECKIN_TAG } from '#lib/chat/tags';
import type { PushMessage } from '#lib/notifications';
import type { Locale } from '#lib/paraglide/runtime';
import { vault } from '#lib/server/notes/vault';
import type { AssistantApp } from './types';
import { checkinsApp } from './checkins';
import { notificationsApp } from './notifications';
import { remindersApp } from './reminders';
import { ticketsApp } from './tickets';
import { artifactsApp } from './artifacts';

async function push(message: (locale: Locale) => PushMessage) {
	// Imported when used: push loads the core database, which tests that only load the apps should not open.
	const { pushToAll } = await import('#lib/server/push');
	await pushToAll(message);
}

/** Each app keeps its data in its own directory under the box's `apps/`. */
export const reminders = remindersApp(appsDir, {
	push,
	legacy: () => notifications.store().triage.legacyProposals(),
	// Imported when used: the API module loads this one.
	async origins(list) {
		const { withOrigins } = await import('#lib/server/api/reminders');
		return withOrigins(list);
	}
});

export const notifications = notificationsApp(appsDir, {
	name: () => assistantName(agentDir),
	suggestions: () => reminders.store(),
	prefilterUrl: GLINER_URL,
	// Imported when used: the runtime loads pi, which tests that only load the apps should not.
	async triageAgent(input, sessionDir, use) {
		const [{ getModelRuntime, modelFor, settings }, { runTriageSession }] = await Promise.all([
			import('#lib/server/pi/runtime'),
			import('./notifications/triage-agent')
		]);
		const chosen = await modelFor(use);
		if (!chosen) return { error: 'The box has no model to run triage with.' };
		return runTriageSession(input, {
			cwd,
			agentDir,
			sessionDir,
			modelRuntime: await getModelRuntime(),
			settingsManager: settings(),
			...chosen
		});
	},
	push
});

/** Check-ins: the assistant asks during the day what is worth remembering (`docs/CHECKINS.md`). */
export const checkins = checkinsApp(appsDir, {
	name: () => assistantName(agentDir),
	get vault() {
		return vault;
	},
	cwd,
	activity: (since, before) => notifications.store().activity(since, before),
	// Imported when used, like the triage run's: sessions load pi, and load this module.
	async chats() {
		const { listSessions } = await import('#lib/server/pi/sessions');
		return listSessions();
	},
	async startChat({ title, prompt, created, failed }) {
		const [{ addChatTags, createSession }, { getSettings }] = await Promise.all([
			import('#lib/server/pi/sessions'),
			import('#lib/server/pi/runtime')
		]);
		const { model, thinkingLevel } = (await getSettings()).uses.checkins.runs;
		const live = await createSession(model, thinkingLevel);
		live.session.setSessionName(title);
		addChatTags(live.id, [CHECKIN_TAG]);
		created(live.id);
		// Resolves when the question is written; the push comes then (`announceSettled`).
		live.session.prompt(prompt).catch((err: unknown) => {
			const message = err instanceof Error ? err.message : String(err);
			// The chat started, so `created` marked the check-in pending; without this
			// it would wait forever on a question that never came.
			failed(message);
			live.emit({ type: 'error', message });
		});
		return live.id;
	}
});

/** Train tickets bought, from the cards chats show. */
export const tickets = ticketsApp(appsDir, { media: () => mediaStore(chatsDir) });

/** Artifacts: interactive pages the assistant builds and the user keeps (`docs/ARTIFACTS.md`). */
export const artifacts = artifactsApp(agentDir, {
	// The chats that worked on an artifact, by title, for `ArtifactDetail.chats`.
	async chatInfo(ids) {
		const { listSessions } = await import('#lib/server/pi/sessions');
		const wanted = new Set(ids);
		const out: Record<string, { title: string; updatedAt: number }> = {};
		for (const session of await listSessions()) {
			if (wanted.has(session.id))
				out[session.id] = { title: session.title, updatedAt: session.modified };
		}
		return out;
	}
});

// Reminders first: it brings over what notifications.db kept before the old notifications go.
export const apps: readonly AssistantApp[] = [
	reminders,
	notifications,
	checkins,
	tickets,
	artifacts
];

/** Tells the apps the user sent a message to a chat. */
export function userMessaged(sessionId: string, at = Date.now()) {
	for (const app of apps) {
		try {
			app.onUserMessage?.(sessionId, at);
		} catch (err) {
			console.error(`App ${app.id} failed to take a message`, err);
		}
	}
}

/** Tells the apps a chat showed cards. */
export function cardsShown(cards: WidgetData[], sessionId: string) {
	for (const app of apps) {
		try {
			app.onCards?.(cards, sessionId);
		} catch (err) {
			console.error(`App ${app.id} failed to take cards`, err);
		}
	}
}

/** Tells the apps a chat was deleted. */
export function chatDeleted(sessionId: string) {
	for (const app of apps) {
		try {
			app.onChatDeleted?.(sessionId);
		} catch (err) {
			console.error(`App ${app.id} failed to forget a chat`, err);
		}
	}
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & { __kemiriAssistantAppsStarted?: boolean };

/** Starts the apps' background work, once per server. */
export function startApps() {
	if (store.__kemiriAssistantAppsStarted) return;
	store.__kemiriAssistantAppsStarted = true;
	for (const app of apps) app.start?.();
}
