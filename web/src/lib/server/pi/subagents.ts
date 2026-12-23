import { closeChatBrowser } from './chat-browser';
import type { ThinkingLevel, SubagentInfo, SubagentStatus } from '#lib/pi/types';
import { SUBAGENT_RESULTS, SUBAGENTS_ENTRY } from '#lib/pi/subagents';
export { SUBAGENT_RESULTS, SUBAGENTS_ENTRY };
import type { ToolTrust } from '#lib/server/apps/types';
import {
	type AgentSession,
	type AgentSessionEvent,
	type ExtensionAPI,
	type ExtensionContext,
	type ExtensionUIContext
} from '@earendil-works/pi-coding-agent';
import { type Api, type Model, StringEnum, Type, type Usage } from '@earendil-works/pi-ai';
import { whenForegroundIdle } from './foreground';
import { writtenOn, type GuardHost, type GuardPolicy, type GuardQuestion } from './guard';
import type { CheckLocale } from './checker';
import { taintOf, untrustedNote } from './untrusted';

// Kept free of SvelteKit imports, like the guard, so tests can load it alone.

/**
 * A chat's subagents (`docs/SUBAGENTS.md`): background child agents that
 * work in parallel, each in its own pi session with the box's fences, guard,
 * codemode and app tools, and whose result comes back later as a message
 * that starts a turn. Children are built by `createChild`, which the server
 * wires to `sessions.ts`; a test can hand in its own.
 *
 * Starting never asks, like the `codemode` call: every call a child makes is
 * checked on its own by the guard, under the parent's `LiveSession` so its
 * questions show in the parent chat. Nothing here runs in a child: children
 * get no subagent tools, so there is no recursion.
 */

/** How many children may run at once on the server, whatever the chat. */
export const MAX_RUNNING_SUBAGENTS = 4;
/** How many children one chat may run at once. */
export const MAX_SUBAGENTS_PER_CHAT = 3;
/** A backstop on a child's own working time, from its first output; waiting on a guard dialog is not counted. */
export const SUBAGENT_TIMEOUT_MS = 5 * 60_000;
/**
 * A backstop on the wait for a child's first token or tool call: queueing on
 * the shared engine and the first prompt's prefill do not count, but a child
 * that never starts must not hang forever.
 */
export const SUBAGENT_FIRST_OUTPUT_TIMEOUT_MS = 10 * 60_000;
/** How long a result waits, when the chat is idle, so children finishing together arrive as one message. */
export const IDLE_DELIVERY_MS = 1500;
/** The most of a child's result text that is put in front of the parent model. */
const MAX_RESULT_CHARS = 50_000;
/** How long `subagents_wait` waits by default; results arrive on their own anyway. */
const DEFAULT_WAIT_SECONDS = 60;

/**
 * How the guard treats the tools that manage children: starting never asks,
 * and neither does steering or stopping, because every call a child makes is
 * checked on its own. Peeking and waiting only read.
 */
export const SUBAGENT_TOOLS_TRUST: Readonly<Record<string, ToolTrust>> = {
	subagents_start: { contained: true },
	subagents_wait: { contained: true },
	subagent_peek: { readOnly: true },
	subagent_steer: { contained: true },
	subagent_stop: { contained: true }
};

const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const WIDGET_KEY = 'subagents';
const MAX_ACTIVITY_LINES = 200;
/** The most activity lines a `SubagentInfo` carries to the panel and offline; `subagent_peek` keeps more. */
const INFO_ACTIVITY_LINES = 50;
const ACTIVITY_TEXT_PREVIEW_CHARS = 300;

/** Put in front of every task, so each child knows how it is briefed and that its work is checked. */
export const WORKER_BRIEFING =
	'You are working for a lead agent that will review your work. The task is a direction, not a procedure: use your ' +
	'own judgment on details and small obstacles, but do only that task and stop when it is done. Report what you did ' +
	'and anything the lead should know. If the user declines a call, say what you wanted to do and stop. A skill is ' +
	'not a tool: to use one, read its SKILL.md and run its script with bash at the absolute path the file gives.';

/**
 * The worker briefing plus the tools the child actually has
 * (`getActiveToolNames`), so it never hunts for one it lacks. Some app tools
 * are missing from pi's `<tools>` section (they carry no `promptSnippet`), so
 * the child would otherwise not know about them.
 */
export function workerBriefing(toolNames: readonly string[]): string {
	return `${WORKER_BRIEFING}\n\nYour tools are: ${toolNames.join(', ')}.`;
}
const REVIEW_REMINDER =
	'Review these before relying on them: verify the claims your conclusions depend on, ' +
	'and check edits with a diff and the relevant build or tests.';

export type ChildStatus = SubagentStatus;

/** What the extension needs of the server to build and bind one child session. */
export interface ChildSpec {
	id: string;
	title: string;
	task: string;
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
	/** Sources the parent chat had read when the child started; the guard starts it tainted. */
	taint: string[];
	/** The parent's `subagents_start` call, so the child's guard dialogs tie to it. */
	parentToolCallId: string;
	/** Called while the child's guard dialog waits, so the child's time limit is paused. */
	onWait(waiting: boolean): void;
}

/** The box's own agent tools, which a child gets too. */
export const CHILD_CODING_TOOLS = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'] as const;

/**
 * The tools a child may use: the coding tools and the apps' tools, plus
 * codemode when the box has it on. Shared by the server and the tests, so a
 * child's allowlist cannot drift from what production builds.
 */
export function childToolNames(appTools: readonly string[], codemode: boolean): string[] {
	const names: string[] = [...CHILD_CODING_TOOLS, ...appTools];
	if (codemode) names.push('codemode');
	return names;
}

/** What a child's guard host needs of the parent chat it routes to. */
export interface ParentChat {
	/** The parent chat's guard dialog, `WebUi.ask`. */
	ask(question: GuardQuestion, signal?: AbortSignal): Promise<'once' | 'chat' | 'no'>;
	/** Someone has the chat on screen. */
	attended(): boolean;
	/** The language the user reads the app in. */
	locale(): CheckLocale;
	/** The user's own words in the parent chat, read live from its branch. */
	userMessages(): string[];
}

/** Routes a child's guard dialogs to the parent chat, named after the child and tied to its start call. */
export function childGuardHost(parent: ParentChat | undefined, spec: ChildSpec): GuardHost {
	return {
		ask: () => (question, signal) => {
			if (!parent) return Promise.resolve('no' as const);
			return parent.ask(
				{
					...question,
					title: `${spec.id} “${spec.title}”: ${question.title}`,
					toolCallId: spec.parentToolCallId,
					subagentId: spec.id
				},
				signal
			);
		},
		attended: () => parent?.attended() ?? false,
		locale: () => parent?.locale() ?? 'en'
	};
}

/** The pieces the server has for a child's guard; the tests pass their own. */
export interface ChildGuardInput {
	cwd: string;
	agentDir?: string;
	checker?: GuardPolicy['checker'];
	skills: GuardPolicy['skills'];
	dirs: GuardPolicy['dirs'];
	tools?: GuardPolicy['tools'];
	/** The parent chat, when it is still loaded. */
	parent?: ParentChat;
	spec: ChildSpec;
}

/**
 * The guard a child runs under: the parent's dialogs, the child's own taint
 * (the parent's at start, plus what the child reads), and its time limit's
 * pause. One place for the server and the tests, so the wiring cannot diverge.
 */
export function childGuardOptions(input: ChildGuardInput): GuardPolicy {
	return {
		cwd: input.cwd,
		agentDir: input.agentDir,
		checker: input.checker,
		skills: input.skills,
		dirs: input.dirs,
		tools: input.tools,
		host: childGuardHost(input.parent, input.spec),
		// The user's own words come from the parent chat, never the child's task.
		userMessages: () => input.parent?.userMessages() ?? [],
		leadTask: () => input.spec.task,
		// The live array: `refreshTaint` on a steer pushes into it.
		tainted: input.spec.taint,
		onWait: (_ctx, waiting) => input.spec.onWait(waiting)
	};
}

export interface SubagentsExtensionOptions {
	/** The box workspace, which a child's relative paths and written set start from. */
	cwd: string;
	/** The model children run on; undefined when the box allows none. */
	model(): Promise<{ model: Model<Api>; thinkingLevel: ThinkingLevel } | undefined>;
	/** Builds and binds a child session. */
	createChild(spec: ChildSpec): Promise<AgentSession>;
	/** Whether subagents may run in this chat; the user's own chats only. */
	allowed?(ctx: ExtensionContext): boolean;
	/** Every change to the children, for the panel's live state (`SubagentInfo`). */
	onChange?(subagents: SubagentInfo[]): void;
	/** The idle result wait; tests shorten it. */
	idleDeliveryMs?: number;
}

/** One record of a child on the parent branch, so a restart and the offline copy find it. */
interface SubagentRecord extends SubagentInfo {
	parentToolCallId: string;
	/** The child's pi session id, to read its transcript from `agent/subagents/<chat>/`. */
	sessionId?: string;
}

function emptyUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
	};
}

function addUsage(total: Usage, added: Usage): void {
	total.input += added.input ?? 0;
	total.output += added.output ?? 0;
	total.cacheRead += added.cacheRead ?? 0;
	total.cacheWrite += added.cacheWrite ?? 0;
	total.totalTokens += added.totalTokens ?? 0;
	total.cost.input += added.cost?.input ?? 0;
	total.cost.output += added.cost?.output ?? 0;
	total.cost.cacheRead += added.cost?.cacheRead ?? 0;
	total.cost.cacheWrite += added.cost?.cacheWrite ?? 0;
	total.cost.total += added.cost?.total ?? 0;
}

function subtractUsage(total: Usage, subtracted: Usage): Usage {
	return {
		input: total.input - subtracted.input,
		output: total.output - subtracted.output,
		cacheRead: total.cacheRead - subtracted.cacheRead,
		cacheWrite: total.cacheWrite - subtracted.cacheWrite,
		totalTokens: total.totalTokens - subtracted.totalTokens,
		cost: {
			input: total.cost.input - subtracted.cost.input,
			output: total.cost.output - subtracted.cost.output,
			cacheRead: total.cost.cacheRead - subtracted.cost.cacheRead,
			cacheWrite: total.cost.cacheWrite - subtracted.cost.cacheWrite,
			total: total.cost.total - subtracted.cost.total
		}
	};
}

function oneLine(text: string, maxChars: number): string {
	const collapsed = text.replace(/\s+/g, ' ').trim();
	return collapsed.length > maxChars ? `${collapsed.slice(0, maxChars)}…` : collapsed;
}

function describeToolArgs(args: unknown): string {
	if (!args || typeof args !== 'object') return '';
	const record = args as Record<string, unknown>;
	const primary = record.command ?? record.path ?? record.pattern ?? record.query;
	return oneLine(typeof primary === 'string' ? primary : JSON.stringify(args), 120);
}

function assistantText(message: unknown): string {
	const content = (message as { content?: { type?: string; text?: string }[] } | undefined)
		?.content;
	return (content ?? [])
		.filter((part) => part.type === 'text')
		.map((part) => part.text ?? '')
		.join('');
}

const STATUS_ICONS: Record<ChildStatus, string> = {
	running: '⏳',
	done: '✓',
	failed: '✗',
	stopped: '■',
	interrupted: '⚠'
};

function formatDuration(milliseconds: number): string {
	const seconds = Math.round(milliseconds / 1000);
	return seconds < 60
		? `${seconds}s`
		: `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

function formatCost(usage: Usage): string {
	return usage.cost.total > 0 ? ` · $${usage.cost.total.toFixed(3)}` : '';
}

/**
 * A child's two time limits: a generous wait for its first output, then the
 * working clock. Both pause while the child waits on a guard dialog.
 */
export class ChildTimer {
	private timer: ReturnType<typeof setTimeout> | undefined;
	private spentMs = 0;
	private since = 0;
	private waiting = false;
	private stopped = true;
	/** False until the first token or tool call: the wait clock runs, not the working one. */
	private working = false;

	constructor(
		private readonly workingLimitMs: number,
		private readonly firstOutputLimitMs: number,
		/** `true` when the first-output backstop fired, `false` when the working clock did. */
		private readonly onTimeout: (waitingForOutput: boolean) => void
	) {}

	start(): void {
		this.stopped = false;
		this.working = false;
		this.spentMs = 0;
		this.waiting = false;
		this.schedule();
	}

	/** The first token or tool call arrived: the working clock starts and the wait is forgotten. */
	startWork(): void {
		if (this.stopped || this.working) return;
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
		this.working = true;
		this.spentMs = 0;
		this.waiting = false;
		this.schedule();
	}

	stop(): void {
		if (!this.stopped && !this.waiting) this.spentMs += performance.now() - this.since;
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
	}

	/** Time actually worked after the first output, excluding dialog waits; same clock as the limit. */
	workingMs(): number {
		if (!this.working) return 0;
		if (this.stopped || this.waiting) return this.spentMs;
		return this.spentMs + (performance.now() - this.since);
	}

	setWaiting(waiting: boolean): void {
		if (this.stopped || this.waiting === waiting) return;
		if (waiting) {
			if (this.timer) clearTimeout(this.timer);
			this.timer = undefined;
			this.spentMs += performance.now() - this.since;
			this.waiting = true;
			return;
		}
		this.waiting = false;
		this.schedule();
	}

	private schedule(): void {
		this.since = performance.now();
		this.timer = setTimeout(
			() => {
				// Fold the segment that just ran before stopping, so `workingMs` reports
				// the time it worked rather than 0 for a child the limit stopped.
				this.spentMs += performance.now() - this.since;
				this.stopped = true;
				this.onTimeout(!this.working);
			},
			Math.max(0, (this.working ? this.workingLimitMs : this.firstOutputLimitMs) - this.spentMs)
		);
		this.timer.unref?.();
	}
}

interface ChildInit {
	id: string;
	title: string;
	task: string;
	modelLabel: string;
	thinkingLevel: ThinkingLevel;
	parentToolCallId: string;
	taint: string[];
	/** The child's pi session id, for its transcript endpoint. */
	sessionId?: string;
	startedAt?: number;
	endedAt?: number;
	status?: ChildStatus;
	session?: AgentSession;
	timer?: ChildTimer;
}

/** One child agent session running in this pi process, plus what the parent can see of it. */
export class Child {
	readonly id: string;
	readonly title: string;
	readonly task: string;
	readonly modelLabel: string;
	readonly thinkingLevel: ThinkingLevel;
	readonly parentToolCallId: string;
	readonly startedAt: number;
	/** The child's pi session id, for its transcript endpoint. */
	readonly sessionId?: string;
	/** Sources the parent had read when this child started; the guard reads it each call. */
	readonly taint: string[];

	status: ChildStatus;
	runStartedAt: number;
	endedAt: number | undefined;
	turns = 0;
	currentTool: string | undefined;
	/** Final assistant text of the latest run; set when the run ends. */
	resultText = '';
	errorMessage: string | undefined;
	/** Whether the latest run's result has been handed to the parent agent. */
	resultDelivered = false;
	readonly activity: string[] = [];
	readonly usage = emptyUsage();
	private readonly reportedUsage = emptyUsage();
	private readonly eventListeners = new Set<(event: AgentSessionEvent) => void>();
	private stopRequested = false;
	readonly session: AgentSession | undefined;
	private readonly timer: ChildTimer | undefined;
	private readonly onChange: (child: Child) => void;

	constructor(init: ChildInit, onChange: (child: Child) => void) {
		this.id = init.id;
		this.title = init.title;
		this.task = init.task;
		this.modelLabel = init.modelLabel;
		this.thinkingLevel = init.thinkingLevel;
		this.parentToolCallId = init.parentToolCallId;
		this.taint = init.taint;
		this.startedAt = init.startedAt ?? Date.now();
		this.runStartedAt = this.startedAt;
		this.endedAt = init.endedAt;
		this.status = init.status ?? 'running';
		this.session = init.session;
		this.sessionId = init.sessionId ?? init.session?.sessionId;
		this.timer = init.timer;
		this.onChange = onChange;
		this.session?.subscribe((event) => this.handleEvent(event));
	}

	/** A child left running by a restart, rebuilt from its record so it can be reported. */
	static interrupted(record: SubagentRecord): Child {
		return new Child(
			{
				id: record.id,
				title: record.title,
				task: record.task,
				modelLabel: record.model,
				thinkingLevel: record.thinking,
				parentToolCallId: record.parentToolCallId,
				sessionId: record.sessionId,
				taint: [],
				startedAt: record.startedAt,
				endedAt: record.endedAt ?? record.startedAt,
				status: 'interrupted'
			},
			() => {}
		);
	}

	get isRunning(): boolean {
		return this.status === 'running';
	}

	get sessionFile(): string | undefined {
		return this.session?.sessionFile;
	}

	setWaiting(waiting: boolean): void {
		this.timer?.setWaiting(waiting);
	}

	/** Time this child has actually worked, excluding time on a guard dialog. */
	workingMs(): number {
		return this.timer?.workingMs() ?? 0;
	}

	/** This child as the panel and the offline copy see it (`SubagentInfo`). */
	info(): SubagentInfo {
		return {
			id: this.id,
			title: this.title,
			task: this.task,
			model: this.modelLabel,
			thinking: this.thinkingLevel,
			status: this.status,
			startedAt: this.startedAt,
			endedAt: this.endedAt,
			workingMs: this.workingMs(),
			turns: this.turns,
			currentTool: this.currentTool,
			activity: this.activity.slice(-INFO_ACTIVITY_LINES),
			result: this.resultText ? this.resultText.slice(0, MAX_RESULT_CHARS) : undefined,
			error: this.errorMessage
		};
	}

	/** Runs one prompt to completion. Does not reject; failures end up in `status`. */
	run(prompt: string): Promise<void> {
		if (!this.session) return Promise.resolve();
		this.status = 'running';
		this.runStartedAt = Date.now();
		this.endedAt = undefined;
		this.resultText = '';
		this.errorMessage = undefined;
		this.resultDelivered = false;
		this.stopRequested = false;
		this.timer?.start();
		this.onChange(this);

		return this.session
			.prompt(prompt)
			.then(() => this.session!.waitForIdle())
			.then(
				() => this.finishRun(),
				(error) => this.finishRun(error)
			);
	}

	/** Queues a message the child sees after its current tool calls finish. */
	async steer(message: string): Promise<void> {
		this.appendActivity(`⇢ steer: ${oneLine(message, ACTIVITY_TEXT_PREVIEW_CHARS)}`);
		await this.session?.steer(message);
	}

	async stop(): Promise<void> {
		this.stopRequested = true;
		await this.session?.abort().catch(() => {});
	}

	dispose(): void {
		this.timer?.stop();
		if (this.session) closeChatBrowser(this.session.sessionManager.getSessionId());
		this.session?.dispose();
	}

	/** A child's working time ran out (or it never produced output): stop it and say which. */
	timeout(waitingForOutput = false): void {
		this.stopRequested = true;
		this.errorMessage = waitingForOutput
			? `timed out after ${formatDuration(SUBAGENT_FIRST_OUTPUT_TIMEOUT_MS)} waiting for its first output`
			: `timed out after ${formatDuration(SUBAGENT_TIMEOUT_MS)}`;
		void this.session?.abort().catch(() => {});
	}

	/** Usage accumulated since the previous call, for reporting in a parent tool result. */
	takeUnreportedUsage(): Usage {
		const delta = subtractUsage(this.usage, this.reportedUsage);
		addUsage(this.reportedUsage, delta);
		return delta;
	}

	private finishRun(error?: unknown): void {
		this.timer?.stop();
		const lastAssistant = [...(this.session?.messages ?? [])]
			.reverse()
			.find((message) => message.role === 'assistant') as
			{ stopReason?: string; errorMessage?: string } | undefined;
		this.resultText = assistantText(lastAssistant);
		this.currentTool = undefined;
		this.endedAt = Date.now();
		if (this.stopRequested || lastAssistant?.stopReason === 'aborted') {
			this.status = this.errorMessage ? 'failed' : 'stopped';
		} else if (error || lastAssistant?.stopReason === 'error') {
			this.status = 'failed';
			this.errorMessage =
				this.errorMessage ??
				(error instanceof Error
					? error.message
					: error
						? String(error)
						: lastAssistant?.errorMessage);
		} else {
			this.status = 'done';
		}
		this.appendActivity(`■ ${this.status}${this.errorMessage ? `: ${this.errorMessage}` : ''}`);
		this.onChange(this);
	}

	private handleEvent(event: AgentSessionEvent): void {
		for (const listener of this.eventListeners) listener(event);
		// The working clock starts at the first token or tool call, not at the
		// prompt: queueing on the shared engine and the first prompt's prefill do
		// not count. `message_end` covers a model that does not stream.
		if (
			event.type === 'message_update' ||
			event.type === 'tool_execution_start' ||
			(event.type === 'message_end' && event.message.role === 'assistant')
		)
			this.timer?.startWork();
		switch (event.type) {
			case 'tool_execution_start':
				this.currentTool = event.toolName;
				this.appendActivity(`→ ${event.toolName} ${describeToolArgs(event.args)}`);
				break;
			case 'tool_execution_end':
				this.currentTool = undefined;
				if (event.isError) this.appendActivity(`✗ ${event.toolName} failed`);
				break;
			case 'message_end': {
				const message = event.message as { role?: string; usage?: Usage };
				if (message.role !== 'assistant') return;
				this.turns++;
				if (message.usage) addUsage(this.usage, message.usage);
				const text = assistantText(message);
				if (text.trim()) this.appendActivity(`“${oneLine(text, ACTIVITY_TEXT_PREVIEW_CHARS)}”`);
				break;
			}
			default:
				return;
		}
		this.onChange(this);
	}

	private appendActivity(line: string): void {
		this.activity.push(line);
		if (this.activity.length > MAX_ACTIVITY_LINES)
			this.activity.splice(0, this.activity.length - MAX_ACTIVITY_LINES);
	}
}

/** One parent session's children, registered so a restart and the sweeper can see them. */
interface Controller {
	hasRunning(): boolean;
	runningCount(): number;
	delete(): Promise<void>;
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & {
	__kemiriAssistantSubagentControllers?: Map<string, Controller>;
};
const controllers = (store.__kemiriAssistantSubagentControllers ??= new Map());

/** Whether the chat has a child still running, so its session is never unloaded as idle. */
export function hasRunningSubagents(sessionId: string): boolean {
	return controllers.get(sessionId)?.hasRunning() ?? false;
}

/** Stops and forgets a chat's children, for a chat being deleted. */
export async function deleteSubagents(sessionId: string): Promise<void> {
	const controller = controllers.get(sessionId);
	if (!controller) return;
	controllers.delete(sessionId);
	await controller.delete();
}

/** How many children run at once on the whole server. */
function runningEverywhere(): number {
	let running = 0;
	for (const controller of controllers.values()) running += controller.runningCount();
	return running;
}

/** Widget cards a tool result carried (`details.widgets`, set by the widgets extension). */
function widgetsOf(details: unknown): unknown[] {
	const widgets = (details as { widgets?: unknown } | null | undefined)?.widgets;
	return Array.isArray(widgets) ? widgets : [];
}

/** The untrusted sources on a child's branch, for anything it passes back. */
function childTaint(child: Child): string[] {
	const session = child.session;
	if (!session) return [];
	return taintOf((fromId) => session.sessionManager.getBranch(fromId));
}

/** What a finished child brought into the parent: its taint, its files and its cards. */
async function childEffects(
	child: Child,
	cwd: string
): Promise<{ untrusted: string[]; written: string[]; widgets: unknown[] }> {
	const session = child.session;
	if (!session) return { untrusted: [], written: [], widgets: [] };
	const branch = session.sessionManager.getBranch();
	const untrusted = childTaint(child);
	const written = await writtenOn(branch, cwd);
	const widgets: unknown[] = [];
	for (const entry of branch) {
		if (entry.type !== 'message' || entry.message.role !== 'toolResult') continue;
		for (const widget of widgetsOf(entry.message.details)) widgets.push(widget);
	}
	return { untrusted, written: [...written], widgets };
}

function summaryLine(child: Child): string {
	const elapsed = formatDuration(child.workingMs());
	const tool = child.currentTool ? ` · ${child.currentTool}` : '';
	return (
		`${STATUS_ICONS[child.status]} ${child.id} ${child.title} · ${child.modelLabel}/${child.thinkingLevel}` +
		` · ${child.status} ${elapsed} · ${child.turns} turns${formatCost(child.usage)}${tool}`
	);
}

/** Whether two widget line sets say the same thing. */
function sameWidget(a: string[] | undefined, b: string[] | undefined): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((line, i) => line === b[i]);
}

export function subagentsExtension(options: SubagentsExtensionOptions) {
	return (pi: ExtensionAPI) => {
		// State lives in this closure, not at module level: each chat loads this
		// extension again, and its instance must not see another chat's children.
		const children = new Map<string, Child>();
		const changeWaiters = new Set<() => void>();
		let nextNumber = 1;
		let ui: ExtensionUIContext | undefined;
		let lastWidget: string[] | undefined;
		let idleDeliveryTimer: ReturnType<typeof setTimeout> | undefined;
		let mainAgentRunning = false;
		// Pi skips agent_before_settle when a run is aborted, so a run that settles without
		// completing it was aborted or failed. Its results then wait for the user's next message.
		let runCompletedNormally = false;
		let holdIdleDelivery = false;
		let disposed = false;
		const idleDeliveryMs = options.idleDeliveryMs ?? IDLE_DELIVERY_MS;

		const recordChild = (child: Child, status: ChildStatus = child.status): void => {
			if (disposed) return;
			// The parent may have unloaded while the child finished; its ctx is stale then.
			try {
				pi.appendEntry<SubagentRecord>(SUBAGENTS_ENTRY, {
					...child.info(),
					status,
					parentToolCallId: child.parentToolCallId,
					sessionId: child.sessionId
				});
			} catch {
				// The session is gone: nothing to record on.
			}
		};

		const renderWidget = (): void => {
			if (!ui) return;
			const visible = [...children.values()].filter(
				(child) => child.isRunning || !child.resultDelivered
			);
			const lines = visible.length > 0 ? visible.map(summaryLine) : undefined;
			// Emit only when a line changes, not on a timer: working time is a snapshot here.
			if (sameWidget(lines, lastWidget)) return;
			lastWidget = lines;
			ui.setWidget(WIDGET_KEY, lines);
		};

		/** The widget lines (for clients without a panel) and the panel's live state together. */
		const publish = (): void => {
			renderWidget();
			options.onChange?.([...children.values()].map((child) => child.info()));
		};

		const handleChange = (child: Child): void => {
			if (!child.isRunning && child.endedAt !== undefined) {
				// The child is done for good: record it, so a restart does not report it interrupted.
				recordChild(child);
				ui?.notify(
					`Subagent ${child.id} "${child.title}" ${child.status}`,
					child.status === 'done' ? 'info' : 'warning'
				);
			}
			for (const wake of [...changeWaiters]) wake();
			publish();
			if (!child.isRunning) scheduleIdleDelivery();
		};

		/** Resolves on the next child change, after `milliseconds`, or on abort, whichever comes first. */
		const nextChange = (milliseconds: number, signal: AbortSignal | undefined): Promise<void> =>
			new Promise((resolve) => {
				const finish = (): void => {
					clearTimeout(timer);
					changeWaiters.delete(finish);
					signal?.removeEventListener('abort', finish);
					resolve();
				};
				const timer = setTimeout(finish, milliseconds);
				changeWaiters.add(finish);
				signal?.addEventListener('abort', finish, { once: true });
			});

		const getChild = (id: string): Child => {
			const child = children.get(id);
			if (!child) {
				const known = [...children.keys()].join(', ') || 'none';
				throw new Error(`No subagent "${id}". Known subagents: ${known}.`);
			}
			return child;
		};

		const formatResult = async (child: Child): Promise<string> => {
			const header = `## ${summaryLine(child)}`;
			if (child.status === 'interrupted')
				return `${header}\nIt was interrupted by a server restart; its work was lost.`;
			if (child.status === 'failed')
				return `${header}\nError: ${child.errorMessage ?? 'unknown'}\n${child.resultText}`.trimEnd();
			let body = child.resultText.trim() || '(no text output)';
			if (body.length > MAX_RESULT_CHARS) {
				const where = child.sessionFile ? ` Full result: ${child.sessionFile}` : '';
				body = `${body.slice(0, MAX_RESULT_CHARS)}\n\n[Truncated.${where}]`;
			}
			return `${header}\n${body}`;
		};

		/** Every finished child's taint, files and cards, combined. */
		const effectsOf = async (finished: Child[]) => {
			const all = await Promise.all(finished.map((child) => childEffects(child, options.cwd)));
			return {
				untrusted: [...new Set(all.flatMap((e) => e.untrusted))],
				written: [...new Set(all.flatMap((e) => e.written))],
				widgets: all.flatMap((e) => e.widgets)
			};
		};

		/** Formats every finished, uncollected result as one message and marks them collected. */
		const takeFinishedResults = async (): Promise<
			| {
					content: string;
					details: {
						summaries: string[];
						untrusted: string[];
						written: string[];
						widgets: unknown[];
					};
			  }
			| undefined
		> => {
			const finished = [...children.values()].filter(
				(child) => !child.isRunning && !child.resultDelivered
			);
			if (finished.length === 0) return undefined;
			for (const child of finished) child.resultDelivered = true;
			const sections = await Promise.all(finished.map(formatResult));
			const effects = await effectsOf(finished);
			const running = [...children.values()]
				.filter((child) => child.isRunning)
				.map((child) => child.id);
			const runningNote = running.length > 0 ? `\n\nStill running: ${running.join(', ')}.` : '';
			publish();
			// The result reaches the model as a user message: mark injected text, as a tool result does.
			const note = effects.untrusted.length ? `${untrustedNote(effects.untrusted)}\n\n` : '';
			return {
				content: `${note}Subagent results, delivered automatically:\n\n${sections.join('\n\n')}${runningNote}\n\n${REVIEW_REMINDER}`,
				details: { summaries: finished.map(summaryLine), ...effects }
			};
		};

		/**
		 * When the main agent is idle, starts a turn with the finished results. While it
		 * runs, `agent_before_settle` delivers them instead, once it is about to stop.
		 */
		const scheduleIdleDelivery = (): void => {
			if (mainAgentRunning || holdIdleDelivery) return;
			clearTimeout(idleDeliveryTimer);
			idleDeliveryTimer = setTimeout(async () => {
				idleDeliveryTimer = undefined;
				if (mainAgentRunning || holdIdleDelivery) return;
				const results = await takeFinishedResults();
				if (!results) return;
				// followUp covers a run that started (e.g. the user typed) while the results were formatted.
				try {
					pi.sendMessage(
						{ customType: SUBAGENT_RESULTS, display: true, ...results },
						{ triggerTurn: true, deliverAs: 'followUp' }
					);
				} catch {
					// The chat unloaded while the results waited; they are lost with it.
				}
			}, idleDeliveryMs);
		};

		/** Keeps a steered child as tainted as the parent is now. */
		const refreshTaint = (child: Child, ctx: ExtensionContext): void => {
			const fresh = taintOf((fromId) => ctx.sessionManager.getBranch(fromId));
			for (const source of fresh) if (!child.taint.includes(source)) child.taint.push(source);
		};

		/** A running child reads the message after its current tool calls; a finished one continues with it. */
		const sendToChild = async (
			child: Child,
			message: string,
			ctx: ExtensionContext
		): Promise<void> => {
			refreshTaint(child, ctx);
			if (child.isRunning) await child.steer(message);
			else void child.run(message);
		};

		/** Builds a child with its own timer, then wires the timer's pause into its guard. */
		const createChild = async (spec: ChildSpec): Promise<Child> => {
			const timerRef: { child?: Child } = {};
			const timer = new ChildTimer(
				SUBAGENT_TIMEOUT_MS,
				SUBAGENT_FIRST_OUTPUT_TIMEOUT_MS,
				(waitingForOutput) => timerRef.child?.timeout(waitingForOutput)
			);
			const session = await options.createChild({
				...spec,
				onWait: (waiting) => timer.setWaiting(waiting)
			});
			const child = new Child(
				{
					id: spec.id,
					title: spec.title,
					task: spec.task,
					modelLabel: `${spec.model.provider}/${spec.model.id}`,
					thinkingLevel: spec.thinkingLevel,
					parentToolCallId: spec.parentToolCallId,
					taint: spec.taint,
					session,
					timer
				},
				handleChange
			);
			timerRef.child = child;
			return child;
		};

		const controller: Controller = {
			hasRunning: () =>
				[...children.values()].some((child) => child.isRunning || !child.resultDelivered),
			runningCount: () => [...children.values()].filter((child) => child.isRunning).length,
			delete: async () => {
				if (disposed) return;
				disposed = true;
				clearTimeout(idleDeliveryTimer);
				idleDeliveryTimer = undefined;
				ui?.setWidget(WIDGET_KEY, undefined);
				lastWidget = undefined;
				ui = undefined;
				const running = [...children.values()].filter((child) => child.isRunning);
				await Promise.allSettled(running.map((child) => child.stop()));
				for (const child of children.values()) child.dispose();
				children.clear();
				publish();
				for (const wake of [...changeWaiters]) wake();
			}
		};

		pi.registerTool({
			name: 'subagents_start',
			label: 'Start subagents',
			description:
				'Start subagents that work in parallel, each in its own context, and return immediately with their ids. ' +
				'Then end your turn: the subagents keep running, the user can talk to you, and each result starts a new turn ' +
				'for you as soon as it arrives. Subagents in a batch must be independent; run dependent work as successive batches.',
			promptSnippet: 'Start parallel subagents, each with its own context',
			promptGuidelines: [
				'Subagents run on a smaller model than you, for at most five minutes: give them only simple, narrow jobs of a few steps (a search or two and a summary, named facts from one page or a few files, a command and its output). Do research that needs many searches or judgment, file edits, artifacts and work that builds on earlier findings yourself. A failed or timed-out subagent is not started again: do that piece yourself.',
				'Start independent pieces in one subagents_start call, as one batch. A batch of one is fine, and dependent work runs as successive batches.',
				'Parallel subagents share the working copy. Give subagents that edit files disjoint files.',
				'After subagents_start, do any independent work of your own, then tell the user what is running and end your turn. Ending your turn does not stop the subagents or lose their results: each result starts a new turn for you as soon as it arrives, and meanwhile the user can talk to you.',
				'Subagents are checked by the guard like you are, and ask the user the same way. Peek and steer only when a subagent seems off track.'
			],
			parameters: Type.Object(
				{
					tasks: Type.Array(
						Type.Object(
							{
								title: Type.String({ description: 'Short label (2-6 words) shown to the user.' }),
								task: Type.String({
									description:
										'A short, high-level direction: the goal, where to start, and only what it cannot ' +
										'discover itself. It sees none of this conversation but reads the box on its own.'
								}),
								thinking: Type.Optional(
									StringEnum(THINKING_LEVELS, {
										description:
											'Thinking effort for this task. Defaults to the subagents model use.'
									})
								)
							},
							{ additionalProperties: false }
						),
						{ minItems: 1, maxItems: MAX_SUBAGENTS_PER_CHAT }
					)
				},
				{ additionalProperties: false }
			),
			async execute(toolCallId, params, _signal, _onUpdate, ctx) {
				if (options.allowed && !options.allowed(ctx))
					throw new Error(
						'Subagents run only in your own chats, not in scheduled tasks or check-ins.'
					);
				const runningHere = [...children.values()].filter((child) => child.isRunning).length;
				if (runningHere + params.tasks.length > MAX_SUBAGENTS_PER_CHAT)
					throw new Error(
						`Nothing was started: at most ${MAX_SUBAGENTS_PER_CHAT} subagents can run per chat, and ${runningHere} already are.`
					);
				// The user's own waits on the shared model (a command check, a reply written for the ear) come first.
				await whenForegroundIdle();
				const runningAll = runningEverywhere();
				if (runningAll + params.tasks.length > MAX_RUNNING_SUBAGENTS)
					throw new Error(
						`Nothing was started: at most ${MAX_RUNNING_SUBAGENTS} subagents can run at once, and ${runningAll} already are.`
					);
				const picked = await options.model();
				if (!picked) throw new Error('The box allows no model to run subagents with.');

				if (ctx.hasUI) ui = ctx.ui;
				const taint = taintOf((fromId) => ctx.sessionManager.getBranch(fromId));
				const started: Child[] = [];
				for (const task of params.tasks) {
					const child = await createChild({
						id: `s${nextNumber++}`,
						title: task.title,
						task: task.task,
						model: picked.model,
						thinkingLevel: (task.thinking ?? picked.thinkingLevel) as ThinkingLevel,
						// A copy each: steering one child must not taint its batch's siblings.
						taint: [...taint],
						parentToolCallId: toolCallId,
						onWait: () => {}
					});
					started.push(child);
				}
				for (const child of started) {
					children.set(child.id, child);
					recordChild(child);
					void child.run(
						`${workerBriefing(child.session?.getActiveToolNames() ?? [])}\n\n${child.task}`
					);
				}
				publish();
				return {
					content: [
						{
							type: 'text' as const,
							text:
								`Started:\n${started.map(summaryLine).join('\n')}\n` +
								'End your turn when your own work is done; their results arrive automatically.'
						}
					],
					details: undefined
				};
			}
		});

		pi.registerTool({
			name: 'subagents_wait',
			label: 'Wait for subagents',
			description:
				'Waits for subagents to finish, up to a minute. Rarely needed: their results arrive on their own as a new turn ' +
				'after you end yours. Use it only partway through a step that cannot finish without a result, such as a script ' +
				'that combines their outputs. On timeout, check progress with subagent_peek.',
			parameters: Type.Object(
				{
					ids: Type.Optional(
						Type.Array(Type.String(), {
							description: 'Subagent ids such as s1. Defaults to all pending.'
						})
					),
					timeoutSeconds: Type.Optional(
						Type.Number({
							minimum: 1,
							maximum: DEFAULT_WAIT_SECONDS,
							description: `How long to wait before returning progress instead. Default and most ${DEFAULT_WAIT_SECONDS}.`
						})
					)
				},
				{ additionalProperties: false }
			),
			async execute(_toolCallId, params, signal) {
				const targets = params.ids
					? params.ids.map(getChild)
					: [...children.values()].filter((child) => child.isRunning || !child.resultDelivered);
				if (targets.length === 0)
					return {
						content: [
							{
								type: 'text' as const,
								text: 'No subagents are running or waiting to be collected.'
							}
						],
						details: undefined
					};

				const deadline = Date.now() + (params.timeoutSeconds ?? DEFAULT_WAIT_SECONDS) * 1000;
				while (
					targets.some((child) => child.isRunning) &&
					Date.now() < deadline &&
					!signal?.aborted
				)
					await nextChange(deadline - Date.now(), signal);

				const sections: string[] = [];
				const usage = emptyUsage();
				let collected: Child[] = [];
				for (const child of targets) {
					addUsage(usage, child.takeUnreportedUsage());
					if (child.isRunning) {
						sections.push(
							`## ${summaryLine(child)}\nStill running. Last activity: ${child.activity.at(-1) ?? 'none yet'}`
						);
					} else if (child.resultDelivered) {
						sections.push(`## ${summaryLine(child)}\n(Result already collected.)`);
					} else {
						sections.push(await formatResult(child));
						child.resultDelivered = true;
						collected = [...collected, child];
					}
				}
				if (collected.length) sections.push(REVIEW_REMINDER);
				publish();
				const effects = collected.length ? await effectsOf(collected) : undefined;
				const anyEffect =
					effects && (effects.untrusted.length || effects.written.length || effects.widgets.length);
				return {
					content: [{ type: 'text' as const, text: sections.join('\n\n') }],
					details: anyEffect ? effects : undefined,
					usage
				};
			}
		});

		pi.registerTool({
			name: 'subagent_peek',
			label: 'Peek at subagent',
			description: "Show a subagent's status, its original task, and its recent activity.",
			parameters: Type.Object(
				{
					id: Type.String({ description: 'Subagent id such as s1.' }),
					lines: Type.Optional(
						Type.Number({
							minimum: 1,
							maximum: 200,
							description: 'Activity lines to show. Default 20.'
						})
					)
				},
				{ additionalProperties: false }
			),
			async execute(_toolCallId, params) {
				const child = getChild(params.id);
				const activity =
					child.activity.slice(-(params.lines ?? 20)).join('\n') || '(no activity yet)';
				const text = `${summaryLine(child)}\n\nTask:\n${child.task}\n\nRecent activity:\n${activity}`;
				// The activity and the task carry a child's text and tool arguments: taint the parent.
				const untrusted = childTaint(child);
				return {
					content: [{ type: 'text' as const, text }],
					details: untrusted.length ? { untrusted } : undefined
				};
			}
		});

		pi.registerTool({
			name: 'subagent_steer',
			label: 'Steer subagent',
			description:
				'Send a message to a subagent. A running subagent reads it after its current tool calls finish. ' +
				'A finished subagent continues from where it stopped, with its context intact; its new result arrives like the first.',
			parameters: Type.Object(
				{
					id: Type.String({ description: 'Subagent id such as s1.' }),
					message: Type.String({ description: 'The correction or extra instruction.' })
				},
				{ additionalProperties: false }
			),
			async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
				const child = getChild(params.id);
				const wasRunning = child.isRunning;
				await sendToChild(child, params.message, ctx);
				const text = wasRunning
					? `Queued for ${child.id}.`
					: `${child.id} continues with the new message.`;
				return { content: [{ type: 'text' as const, text }], details: undefined };
			}
		});

		pi.registerTool({
			name: 'subagent_stop',
			label: 'Stop subagent',
			description: 'Abort a running subagent and return whatever it wrote last.',
			parameters: Type.Object({ id: Type.String({ description: 'Subagent id such as s1.' }) }),
			async execute(_toolCallId, params) {
				const child = getChild(params.id);
				if (!child.isRunning)
					return {
						content: [
							{ type: 'text' as const, text: `${child.id} is not running (${child.status}).` }
						],
						details: undefined
					};
				await child.stop();
				child.resultDelivered = true;
				const effects = await childEffects(child, options.cwd);
				publish();
				return {
					content: [{ type: 'text' as const, text: await formatResult(child) }],
					details:
						effects.untrusted.length || effects.written.length || effects.widgets.length
							? effects
							: undefined
				};
			}
		});

		// Results held after an abort go out with the user's next message, ahead of the model call.
		pi.on('input', async () => {
			if (!holdIdleDelivery) return undefined;
			holdIdleDelivery = false;
			const results = await takeFinishedResults();
			if (results)
				try {
					pi.sendMessage(
						{ customType: SUBAGENT_RESULTS, display: true, ...results },
						{ deliverAs: 'nextTurn' }
					);
				} catch {
					// The chat unloaded; the results go with it.
				}
			return undefined;
		});

		pi.on('session_start', (_event, ctx) => {
			if (ctx.hasUI) ui = ctx.ui;
			controllers.set(ctx.sessionManager.getSessionId(), controller);
			// A reload emits session_start again with the children still in memory:
			// only a fresh process, whose map is empty, finds records left running.
			if (children.size > 0) return;
			// Records left `running` by an earlier process mean the restart killed those children.
			const latest = new Map<string, SubagentRecord>();
			for (const entry of ctx.sessionManager.getBranch()) {
				if (entry.type !== 'custom' || entry.customType !== SUBAGENTS_ENTRY) continue;
				const record = entry.data as Partial<SubagentRecord> | undefined;
				if (record?.id) latest.set(record.id, record as SubagentRecord);
			}
			for (const record of latest.values()) {
				if (record.status !== 'running') continue;
				const child = Child.interrupted(record);
				children.set(child.id, child);
				recordChild(child, 'interrupted');
			}
			if (children.size > 0) {
				publish();
				scheduleIdleDelivery();
			}
		});

		pi.on('agent_start', () => {
			mainAgentRunning = true;
			runCompletedNormally = false;
			holdIdleDelivery = false;
			clearTimeout(idleDeliveryTimer);
			idleDeliveryTimer = undefined;
		});

		pi.on('agent_before_settle', async (event) => {
			runCompletedNormally = event.outcome === 'completed';
			if (!runCompletedNormally) return undefined;
			const results = await takeFinishedResults();
			if (!results) return undefined;
			return {
				entries: [
					{
						type: 'custom_message' as const,
						customType: SUBAGENT_RESULTS,
						display: true,
						...results
					}
				],
				continue: true
			};
		});

		pi.on('agent_settled', () => {
			mainAgentRunning = false;
			holdIdleDelivery = !runCompletedNormally;
			scheduleIdleDelivery();
		});

		pi.on('session_shutdown', () => {
			void controller.delete();
		});
	};
}
