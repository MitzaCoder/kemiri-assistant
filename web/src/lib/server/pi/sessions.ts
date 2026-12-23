import { closeChatBrowser } from './chat-browser';
import { isolationStatus, isolationErrors } from './tool-fence';
import { toolRoots } from './box';
import { isolatedMedia, isolatedTools, readToolFile } from './isolated-tools';
import { nameExtension } from './assistant-name';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
	createAgentSession,
	DefaultResourceLoader,
	SessionManager,
	type AgentSession,
	type ExtensionFactory,
	type InlineExtension,
	type SettingsManager
} from '@earendil-works/pi-coding-agent';
import type { ModelRef, SessionSummary, ThinkingLevel } from '#lib/pi/types';
import { LiveSession } from './live-session';
import { forgetLocation, locationExtension } from './location';
import { writtenExtension } from './written';
import { boxFences } from './fences';
import { lastViewerLocale } from './live-session';
import { guardExtension, type GuardHost, type GuardPolicy } from './guard';
import { userMessagesOf } from './checker';
import { assistantCodemodeExtension } from './codemode';
import { commandChecker } from './command-checker';
import { notifiedLocale } from '#lib/server/push';
import { UNTRUSTED_SKILLS } from './untrusted';
import { apps, cardsShown, chatDeleted } from '#lib/server/apps';
import { mediaStore } from '#lib/server/media';
import { forgetSpeech } from '#lib/server/speech';
import {
	agentDir,
	cwd,
	findModel,
	getSettings,
	getModelRuntime,
	settings,
	subagentModel,
	toModelRef
} from './runtime';
import { chatsDir } from './box';
import { tagStore } from './tags';
import { CHECKIN_TAG, TASK_TAG } from '#lib/chat/tags';
import { titleOf } from './text';
import { tasksExtension } from '#lib/server/tasks/extension';
import { widgets } from './widgets';
import { fileRevision, filesState, versionOf } from '#lib/server/sync/version';
import {
	childGuardOptions,
	childToolNames,
	deleteSubagents,
	hasRunningSubagents,
	SUBAGENT_TOOLS_TRUST,
	WORKER_BRIEFING,
	subagentsExtension,
	type ChildSpec,
	type ParentChat
} from './subagents';

/** Unwatched, idle sessions are unloaded after this long; their files stay on disk. */
const IDLE_TTL_MS = 30 * 60_000;

interface Registry {
	live: Map<string, LiveSession>;
	loading: Map<string, Promise<LiveSession>>;
	/** Chats deleted in this process: a session that loads for one is never registered. */
	deleted: Set<string>;
	sweeper?: ReturnType<typeof setInterval>;
	/** The last chat list, and the `sessionsVersion` it was read at. */
	listed?: { version: string; list: Promise<SessionSummary[]> };
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & { __kemiriAssistantSessions?: Registry };
const registry: Registry = (store.__kemiriAssistantSessions ??= {
	live: new Map(),
	loading: new Map(),
	deleted: new Set()
});
// A registry left by HMR before this field existed.
registry.deleted ??= new Set();

/** Thrown when a session's chat was deleted while it loaded. */
class DeletedError extends Error {}

registry.sweeper ??= setInterval(() => {
	const now = Date.now();
	for (const [id, live] of registry.live) {
		if (
			live.watcherCount === 0 &&
			!live.busy &&
			!hasRunningSubagents(id) &&
			now - live.lastActivity > IDLE_TTL_MS
		) {
			registry.live.delete(id);
			// A finished child's session goes with the chat; a running one stops the unload above.
			void deleteSubagents(id);
			live.dispose();
		}
	}
}, 60_000);
registry.sweeper.unref?.();

/** What the guard needs of the chat it guards: its dialogs, who is looking, their language. */
const chatGuardHost: GuardHost = {
	ask: (ctx) => {
		const live = registry.live.get(ctx.sessionManager.getSessionId());
		return live && ((question, signal) => live.ui.ask(question, signal));
	},
	attended: (ctx) => registry.live.get(ctx.sessionManager.getSessionId())?.attended ?? false,
	locale: (ctx) =>
		registry.live.get(ctx.sessionManager.getSessionId())?.locale ??
		lastViewerLocale() ??
		notifiedLocale() ??
		'en'
};

/** The tools the apps add to a child, apart from the check-in finish tool. */
const childAppTools = () =>
	apps.filter((app) => app.id !== 'checkins').flatMap((app) => Object.keys(app.tools ?? {}));

/** The untrusted skills and directories the box's guard uses, chats and children alike. */
const guardSkills = UNTRUSTED_SKILLS;
const guardDirs = () => apps.flatMap((app) => app.untrustedDirs ?? []);
const guardTools = (extra?: GuardPolicy['tools']): GuardPolicy['tools'] =>
	Object.assign({}, ...apps.map((app) => app.tools ?? {}), extra ?? {});

/** The pieces every session in the box shares, chats and subagent children alike. */
interface SessionParts {
	agentDir: string;
	cwd: string;
	settingsManager: SettingsManager;
	/** The guard this session runs under; a child's has its own taint and host. */
	guard: GuardPolicy;
	/** The subagents extension, for a chat; a child leaves it out, so there is no recursion. */
	subagents?: ExtensionFactory;
	/** Scheduled tasks and check-ins; a child leaves them out. */
	tasks?: boolean;
	/** Instructions placed before the box's AGENTS.md; a child gets the worker briefing. */
	briefing?: string;
}

/** The resource loader a chat or a child session starts from. */
function sessionResourceLoader(parts: SessionParts): DefaultResourceLoader {
	const { agentDir: boxDir, cwd: boxCwd, settingsManager } = parts;
	const fences = boxFences(boxDir);
	const extensions: InlineExtension[] = [
		{
			name: 'kemiri-assistant-isolation',
			hidden: true,
			factory: (pi) => {
				pi.on('tool_call', () => {
					const status = isolationStatus(toolRoots);
					if (status !== 'on' && status !== 'off')
						return { block: true, reason: isolationErrors[status] };
				});
			}
		},
		{ name: 'kemiri-assistant-name', factory: (pi) => nameExtension(pi, boxDir), hidden: true },
		{
			name: 'kemiri-assistant-widgets',
			factory: widgets({
				media: () => isolatedMedia(toolRoots, mediaStore(chatsDir)),
				onCards: cardsShown,
				cwd: boxCwd
			}),
			hidden: true
		},
		...(parts.tasks === false
			? []
			: [{ name: 'kemiri-assistant-tasks', factory: tasksExtension, hidden: true }]),
		{ name: 'kemiri-assistant-location', factory: locationExtension, hidden: true },
		{ name: 'kemiri-assistant-written', factory: writtenExtension, hidden: true },
		// Registers the `codemode` tool (inactive until the box's settings turn it
		// on); before the guard, which must be last to see the calls that run.
		{ name: 'kemiri-assistant-codemode', factory: assistantCodemodeExtension(), hidden: true },
		...apps.flatMap((app) =>
			app.extension
				? [{ name: `kemiri-assistant-app-${app.id}`, factory: app.extension, hidden: true }]
				: []
		),
		...(parts.subagents
			? [{ name: 'kemiri-assistant-subagents', factory: parts.subagents, hidden: true }]
			: []),
		{
			name: 'kemiri-assistant-guard',
			factory: guardExtension({
				...parts.guard,
				readScript: (file) => readToolFile(toolRoots, file)
			}),
			hidden: true
		}
	];
	// A child reads the worker briefing before the box's AGENTS.md.
	const agentsFilesOverride = parts.briefing
		? (base: { agentsFiles: { path: string; content: string }[] }) => {
				const filtered = fences.agentsFilesOverride!(base);
				return {
					agentsFiles: [
						{ path: path.join(boxDir, 'SUBAGENT.md'), content: parts.briefing! },
						...filtered.agentsFiles
					]
				};
			}
		: fences.agentsFilesOverride;
	return new DefaultResourceLoader({
		// Discovery must never evaluate extensions written by a tool in its workspace.
		cwd: boxDir,
		agentDir: boxDir,
		settingsManager,
		...fences,
		agentsFilesOverride,
		extensionFactories: extensions
	});
}

export async function createSubagentSession(
	spec: ChildSpec,
	parentSessionId: string
): Promise<AgentSession> {
	const parent = registry.live.get(parentSessionId);
	const parentChat: ParentChat | undefined = parent && {
		ask: (question, signal) => parent.ui.ask(question, signal),
		attended: () => parent.attended,
		locale: () => parent.locale ?? lastViewerLocale() ?? notifiedLocale() ?? 'en',
		// The user's words, read live: the child's task is not the user's.
		userMessages: () => userMessagesOf(parent.session.sessionManager.getBranch())
	};
	const modelRuntime = await getModelRuntime();
	const settingsManager = settings();
	const codemodeOn = new Set(settingsManager.getDefaultTools() ?? []).has('codemode');
	const resourceLoader = sessionResourceLoader({
		agentDir,
		cwd,
		settingsManager,
		tasks: false,
		briefing: WORKER_BRIEFING,
		guard: childGuardOptions({
			cwd,
			agentDir,
			checker: commandChecker,
			skills: guardSkills,
			dirs: guardDirs(),
			tools: guardTools(),
			parent: parentChat,
			spec
		})
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		customTools: isolatedTools(toolRoots, () => mediaStore(chatsDir)),
		cwd,
		agentDir,
		modelRuntime,
		settingsManager,
		resourceLoader,
		sessionManager: SessionManager.create(cwd, path.join(agentDir, 'subagents', parentSessionId)),
		model: spec.model,
		thinkingLevel: spec.thinkingLevel,
		tools: childToolNames(childAppTools(), codemodeOn)
	});
	await session.bindExtensions({
		uiContext: parent?.ui.context,
		mode: 'rpc',
		onError: (err) => console.error(`Subagent extension error (${err.extensionPath}): ${err.error}`)
	});
	return session;
}

async function start(
	sessionManager: SessionManager,
	model?: ModelRef,
	thinkingLevel?: ThinkingLevel
) {
	const modelRuntime = await getModelRuntime();
	const settingsManager = settings();
	// The subagents extension publishes its children before `live` exists (it binds
	// later), so it writes through a holder the LiveSession fills in below.
	const holder: { live?: LiveSession } = {};
	// pi's discovery limited to the box, plus the web-only widgets, scheduled tasks, location and
	// written-offline extensions, the apps' tools, the subagents extension, and the guard against
	// prompt injection, last so it sees the calls that run.
	const resourceLoader = sessionResourceLoader({
		agentDir,
		cwd,
		settingsManager,
		tasks: true,
		guard: {
			cwd,
			agentDir,
			checker: commandChecker,
			skills: guardSkills,
			dirs: guardDirs(),
			tools: guardTools(SUBAGENT_TOOLS_TRUST),
			host: chatGuardHost
		},
		subagents: subagentsExtension({
			cwd,
			model: () => subagentModel(),
			createChild: (spec) => createSubagentSession(spec, sessionManager.getSessionId()),
			// Subagents are for the user's chats: a scheduled run or a check-in may not start one.
			allowed: (ctx) => {
				const tags = chatTags(ctx.sessionManager.getSessionId());
				return !tags.includes(TASK_TAG) && !tags.includes(CHECKIN_TAG);
			},
			onChange: (subagents) => holder.live?.setSubagents(subagents)
		})
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		customTools: isolatedTools(toolRoots, () => mediaStore(chatsDir)),
		cwd,
		agentDir,
		modelRuntime,
		settingsManager,
		resourceLoader,
		sessionManager,
		model: model ? await findModel(model) : undefined,
		thinkingLevel
	});
	// A chat saved with a model the box no longer allows continues on the default.
	if (session.model && !(await findModel(toModelRef(session.model)))) {
		const fallback = await findModel((await getSettings()).defaultModel);
		if (fallback) await session.setModel(fallback);
	}

	const live = new LiveSession(session);
	holder.live = live;
	await session.bindExtensions({
		uiContext: live.ui.context,
		mode: 'rpc',
		onError: (err) =>
			live.emit({ type: 'error', message: `Extension error (${err.extensionPath}): ${err.error}` })
	});
	// Deleted while it loaded: the file is gone, so it must not be registered.
	if (registry.deleted.has(live.id)) {
		live.dispose();
		throw new DeletedError(`Chat ${live.id} was deleted`);
	}
	registry.live.set(live.id, live);
	return live;
}

export async function createSession(model: ModelRef, thinkingLevel: ThinkingLevel) {
	if (!model.provider || !model.id)
		throw new Error(
			'The box allows no model: list your provider in enabledModels in its settings.json and declare its models in its models.json (see the README)'
		);
	if (!(await findModel(model))) throw new Error(`Unknown model ${model.provider}/${model.id}`);
	return start(SessionManager.create(cwd), model, thinkingLevel);
}

/** A chat's tags, sorted. */
export function chatTags(id: string): string[] {
	return tagStore(chatsDir).of(id);
}

/** Replaces a chat's tags; returns them as stored. */
export function setChatTags(id: string, tags: readonly string[]): string[] {
	return tagStore(chatsDir).set(id, tags);
}

/** Adds tags to a chat, keeping those it has. */
export function addChatTags(id: string, tags: readonly string[]): string[] {
	return tagStore(chatsDir).add(id, tags);
}

/** Returns the loaded session, loading it from disk if needed. */
export async function getSession(id: string): Promise<LiveSession | undefined> {
	const live = registry.live.get(id);
	if (live) return live;

	let loading = registry.loading.get(id);
	if (!loading) {
		const path = SessionManager.findById(cwd, id);
		if (!path) return undefined;
		loading = start(SessionManager.open(path)).finally(() => registry.loading.delete(id));
		registry.loading.set(id, loading);
	}
	try {
		return await loading;
	} catch (err) {
		if (err instanceof DeletedError) return undefined;
		throw err;
	}
}

/**
 * Removes a chat for good: stops its run, tells whoever has it open, and
 * deletes its file. A chat that is not loaded is not loaded to do so.
 * Returns false when there is no such chat.
 */
export async function deleteSession(id: string): Promise<boolean> {
	registry.deleted.add(id);
	closeChatBrowser(id);
	const live = registry.live.get(id) ?? (await registry.loading.get(id)?.catch(() => undefined));
	const file = live?.session.sessionFile ?? SessionManager.findById(cwd, id);
	if (!live && !file) return false;
	// A running child is stopped, and its transcript directory goes with the chat.
	await deleteSubagents(id);
	await rm(path.join(agentDir, 'subagents', id), { recursive: true, force: true });
	if (live) {
		registry.live.delete(id);
		live.session.clearQueue();
		if (live.session.isStreaming) await live.session.abort();
		live.emit({ type: 'session_deleted' });
		live.dispose();
	}
	if (file) await rm(file, { force: true });
	await forgetLocation(id);
	tagStore(chatsDir).forget(id);
	await mediaStore(chatsDir).release(`chat:${id}`);
	await forgetSpeech(id);
	chatDeleted(id);
	return true;
}

/** Where pi keeps the box's session files. */
const sessionsDir = path.join(agentDir, 'sessions');

/**
 * Changes whenever the chat list does, without reading a session: a file
 * written, added or deleted, tags changed, a run starting or ending.
 */
export async function sessionsVersion(): Promise<string> {
	const streaming = [...registry.live]
		.filter(([, live]) => live.session.isStreaming)
		.map(([id]) => id)
		.sort();
	return versionOf([
		await filesState(sessionsDir, '.jsonl'),
		[...tagStore(chatsDir).all()],
		streaming
	]);
}

/** Every chat, the last changed first; read again only when `sessionsVersion` changed. */
export async function listSessions(): Promise<SessionSummary[]> {
	const version = await sessionsVersion();
	let listed = registry.listed;
	if (listed?.version !== version) {
		const list = readSessions();
		listed = registry.listed = { version, list };
		list.catch(() => {
			if (registry.listed?.list === list) registry.listed = undefined;
		});
	}
	return (await listed.list).map((chat) => ({ ...chat, tags: [...chat.tags] }));
}

async function readSessions(): Promise<SessionSummary[]> {
	const infos = (await SessionManager.list(cwd)).filter((info) => info.messageCount > 0);
	const tags = tagStore(chatsDir).all();
	const revisions = await Promise.all(infos.map((info) => fileRevision(info.path)));
	return infos
		.map((info, i) => ({
			id: info.id,
			title: info.name || titleOf(info.firstMessage) || 'Untitled chat',
			created: info.created.getTime(),
			modified: info.modified.getTime(),
			messageCount: info.messageCount,
			streaming: registry.live.get(info.id)?.session.isStreaming ?? false,
			tags: tags.get(info.id) ?? [],
			revision: revisions[i] ?? ''
		}))
		.sort((a, b) => b.modified - a.modified);
}
