import { closeChatBrowser } from './chat-browser';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type {
	AgentMessage,
	AssistantMessage,
	ModelRef,
	NestedCall,
	RunningTool,
	SessionSnapshot,
	SubagentInfo,
	ThinkingLevel,
	ToolResult,
	WireEvent
} from '#lib/pi/types';
import type { Locale } from '#lib/paraglide/runtime';
import { vaultRoots } from '#lib/server/notes/vault';
import { announceSettled, announceUiRequest, clearQuestionNotification } from './alerts';
import { thinkingLevelsOf, toModelRef } from './runtime';
import { WebUi } from './web-ui';
import { withEndTimes } from './end-times';

type Listener = (event: WireEvent) => void;

/** What a failed nested call says, for its card (`Error` text pi would keep anyway). */
function errorText(result: ToolResult): string | undefined {
	const text = (result.content ?? [])
		.filter((block) => block.type === 'text')
		.map((block) => block.text)
		.join('\n')
		.slice(0, 500);
	return text || undefined;
}

/** High-frequency events are coalesced per key and flushed at this interval. */
const COALESCE_MS = 80;

/**
 * A viewer counts as looking at the chat for this long after its last report.
 * Browsers report every 20 s while looking, so a page frozen or killed in the
 * background stops counting soon even if it never said it left.
 */
const ATTENTION_TTL_MS = 50_000;

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const viewers = globalThis as typeof globalThis & { __kemiriAssistantViewerLocale?: Locale };

/** The language of whoever last looked at any chat. */
export const lastViewerLocale = (): Locale | undefined => viewers.__kemiriAssistantViewerLocale;

/**
 * One loaded pi `AgentSession` plus the browsers watching it.
 *
 * Events are forwarded as deltas. Anything a browser needs after a reload
 * (partial message, running tools, open dialogs) is kept so `snapshot()` can
 * restore the full view mid-stream.
 *
 * When nobody is looking at the chat, finished runs and extension questions
 * are also sent as push notifications.
 */
export class LiveSession {
	readonly ui: WebUi;
	lastActivity = Date.now();

	private readonly listeners = new Set<Listener>();
	private readonly runningTools = new Map<string, RunningTool>();
	/** Nested calls of a running codemode script, by id, until the run settles. */
	private readonly nestedCalls = new Map<string, NestedCall>();
	/** Background children of this chat, as the subagents extension last published them. */
	private subagents: SubagentInfo[] = [];
	/** When each nested call started, for its duration. */
	private readonly nestedStarted = new Map<string, number>();
	private readonly coalesced = new Map<string, WireEvent>();
	private flushTimer: ReturnType<typeof setTimeout> | undefined;
	private retry: SessionSnapshot['retry'];
	/** Viewer id → when its report that it is looking expires. */
	private readonly attention = new Map<string, number>();
	/** Questions sent as push notifications that are still open. */
	private readonly pushedQuestions = new Set<string>();
	private readonly unsubscribe: () => void;

	constructor(readonly session: AgentSession) {
		this.ui = new WebUi((event) => {
			this.emit(event);
			if (event.type === 'ui_request' && !this.attended) {
				this.pushedQuestions.add(event.request.id);
				announceUiRequest(this.session, event.request);
			}
			// Answered, skipped or stopped: its notification, with its buttons, goes from the phones.
			if (event.type === 'ui_resolved' && this.pushedQuestions.delete(event.id))
				clearQuestionNotification(this.session, event.id);
		});
		this.unsubscribe = session.subscribe((event) => this.onEvent(event));
	}

	/**
	 * The id of the model-issued call a nested call belongs to, following its parents.
	 */
	private rootOf(id: string): string {
		let current = id;
		while (true) {
			const call = this.nestedCalls.get(current);
			if (!call) return current;
			current = call.parentToolCallId;
		}
	}

	/** Drops a finished model-issued call's nested calls: the result message carries them now. */
	private pruneNested(rootId: string) {
		const gone = [...this.nestedCalls.keys()].filter((id) => this.rootOf(id) === rootId);
		for (const id of gone) {
			this.nestedCalls.delete(id);
			this.nestedStarted.delete(id);
		}
	}

	get id(): string {
		return this.session.sessionId;
	}

	get busy(): boolean {
		return this.session.isStreaming || this.session.isCompacting || this.ui.hasPending;
	}

	get watcherCount(): number {
		return this.listeners.size;
	}

	/** Returns an unsubscribe function. */
	watch(listener: Listener): () => void {
		this.listeners.add(listener);
		this.touch();
		return () => {
			this.listeners.delete(listener);
			this.touch();
		};
	}

	touch() {
		this.lastActivity = Date.now();
	}

	/** The language of whoever last looked at the chat, for the command checker's explanations. */
	locale: Locale | undefined;

	/** A browser or the app reports whether it shows this chat on screen, focused, and in which language. */
	attend(viewer: string, attending: boolean, locale?: Locale) {
		if (locale) this.locale = viewers.__kemiriAssistantViewerLocale = locale;
		if (attending) this.attention.set(viewer, Date.now() + ATTENTION_TTL_MS);
		else this.attention.delete(viewer);
	}

	/** Someone is looking at the chat, so it needs no notifications. */
	get attended(): boolean {
		const now = Date.now();
		for (const [viewer, until] of this.attention) {
			if (until > now) return true;
			this.attention.delete(viewer);
		}
		return false;
	}

	get modelRef(): ModelRef | undefined {
		const model = this.session.model;
		return model ? toModelRef(model) : undefined;
	}

	snapshot(): SessionSnapshot {
		const { session } = this;
		const streaming = session.state.streamingMessage;
		return {
			id: session.sessionId,
			name: session.sessionName,
			cwd: session.sessionManager.getCwd(),
			notes: vaultRoots,
			messages: withEndTimes(
				session.messages as unknown as AgentMessage[],
				session.sessionManager.getBranch()
			),
			streamingMessage:
				streaming?.role === 'assistant' ? (streaming as unknown as AssistantMessage) : undefined,
			isStreaming: session.isStreaming,
			runningTools: [...this.runningTools.values()],
			nestedCalls: [...this.nestedCalls.values()],
			subagents: this.subagents,
			model: this.modelRef,
			thinkingLevel: session.thinkingLevel as ThinkingLevel,
			thinkingLevels: thinkingLevelsOf(session.model),
			queue: {
				steering: [...session.getSteeringMessages()],
				followUp: [...session.getFollowUpMessages()]
			},
			statuses: Object.fromEntries(this.ui.statuses),
			widgets: Object.fromEntries(this.ui.widgets),
			uiRequests: this.ui.requests,
			contextUsage: session.getContextUsage(),
			retry: this.retry,
			compacting: session.isCompacting
		};
	}

	/** Broadcast a model/thinking change made through the web API. */
	announceModel() {
		const model = this.modelRef;
		if (!model) return;
		this.emit({
			type: 'model_changed',
			model,
			thinkingLevels: thinkingLevelsOf(this.session.model)
		});
		this.emit({
			type: 'thinking_level_changed',
			level: this.session.thinkingLevel as ThinkingLevel
		});
		this.emit({ type: 'context_usage', contextUsage: this.session.getContextUsage() });
	}

	dispose() {
		closeChatBrowser(this.id);
		this.ui.cancelAll();
		this.flush();
		this.unsubscribe();
		this.listeners.clear();
		this.session.dispose();
	}

	/**
	 * The children as the subagents extension has them, for the panel: kept for
	 * the snapshot and coalesced into one `subagents` event. Untrusted child
	 * text, so it is for the user only (the model reads the results message).
	 */
	setSubagents(subagents: SubagentInfo[]) {
		this.subagents = subagents;
		this.coalesce('subagents', { type: 'subagents', subagents });
	}

	emit(event: WireEvent) {
		// Coalesced events are superseded by their end events (deleted there), so
		// ordering only matters around message boundaries.
		if (event.type === 'message_end' || event.type === 'agent_end') this.flush();
		this.send(event);
	}

	private send(event: WireEvent) {
		for (const listener of this.listeners) listener(event);
	}

	private coalesce(key: string, event: WireEvent) {
		this.coalesced.set(key, event);
		this.flushTimer ??= setTimeout(() => this.flush(), COALESCE_MS);
	}

	private flush() {
		if (this.flushTimer) clearTimeout(this.flushTimer);
		this.flushTimer = undefined;
		const pending = [...this.coalesced.values()];
		this.coalesced.clear();
		for (const event of pending) this.send(event);
	}

	private onEvent(event: AgentSessionEvent) {
		this.touch();
		switch (event.type) {
			case 'message_update': {
				const e = event.assistantMessageEvent;
				if ('partial' in e && e.partial.usage) {
					this.coalesce('usage', { type: 'usage', usage: e.partial.usage });
				}
				switch (e.type) {
					case 'text_start':
					case 'thinking_start':
						this.emit({ type: e.type, contentIndex: e.contentIndex });
						break;
					case 'text_delta':
					case 'thinking_delta':
						this.emit({ type: e.type, contentIndex: e.contentIndex, delta: e.delta });
						break;
					case 'text_end':
					case 'thinking_end':
						this.emit({ type: e.type, contentIndex: e.contentIndex, content: e.content });
						break;
					case 'toolcall_start': {
						const block = e.partial.content[e.contentIndex];
						const call = block?.type === 'toolCall' ? block : undefined;
						this.emit({
							type: 'toolcall_start',
							contentIndex: e.contentIndex,
							id: call?.id ?? '',
							toolName: call?.name ?? ''
						});
						break;
					}
					case 'toolcall_delta': {
						// Send parsed partial arguments rather than raw JSON deltas, coalesced so
						// large arguments (e.g. `write` content) do not flood the stream.
						const block = e.partial.content[e.contentIndex];
						if (block?.type === 'toolCall') {
							this.coalesce(`toolcall:${e.contentIndex}`, {
								type: 'toolcall_delta',
								contentIndex: e.contentIndex,
								arguments: { ...block.arguments }
							});
						}
						break;
					}
					case 'toolcall_end':
						this.coalesced.delete(`toolcall:${e.contentIndex}`);
						this.emit({ type: 'toolcall_end', contentIndex: e.contentIndex, toolCall: e.toolCall });
						break;
				}
				break;
			}
			case 'message_start':
				this.emit({ type: event.type, message: event.message as unknown as AgentMessage });
				break;
			case 'message_end': {
				const message = event.message as unknown as AgentMessage;
				this.emit({
					type: event.type,
					message: message.role === 'assistant' ? { ...message, endedAt: Date.now() } : message
				});
				break;
			}
			case 'tool_execution_start':
				if (event.parentToolCallId) {
					this.nestedCalls.set(event.toolCallId, {
						id: event.toolCallId,
						name: event.toolName,
						args: event.args,
						parentToolCallId: event.parentToolCallId,
						status: 'running'
					});
					this.nestedStarted.set(event.toolCallId, Date.now());
				} else {
					this.runningTools.set(event.toolCallId, {
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						args: event.args
					});
				}
				this.emit({
					type: 'tool_execution_start',
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					args: event.args,
					...(event.parentToolCallId ? { parentToolCallId: event.parentToolCallId } : {})
				});
				break;
			case 'tool_execution_update': {
				const nested = this.nestedCalls.get(event.toolCallId);
				if (nested) nested.partialResult = event.partialResult as ToolResult;
				else {
					const tool = this.runningTools.get(event.toolCallId);
					if (tool) tool.partialResult = event.partialResult as ToolResult;
				}
				this.coalesce(`tool:${event.toolCallId}`, {
					type: 'tool_execution_update',
					toolCallId: event.toolCallId,
					partialResult: event.partialResult as ToolResult,
					...(event.parentToolCallId ? { parentToolCallId: event.parentToolCallId } : {})
				});
				break;
			}
			case 'tool_execution_end':
				this.coalesced.delete(`tool:${event.toolCallId}`);
				if (this.nestedCalls.has(event.toolCallId)) {
					const call = this.nestedCalls.get(event.toolCallId)!;
					call.status = event.isError ? 'error' : 'done';
					call.durationMs = Date.now() - (this.nestedStarted.get(event.toolCallId) ?? Date.now());
					if (event.isError) call.error = errorText(event.result as ToolResult);
					this.nestedStarted.delete(event.toolCallId);
				} else {
					this.runningTools.delete(event.toolCallId);
					// The model-issued call ended: its whole nested tree is history now (the result message carries it).
					this.pruneNested(event.toolCallId);
				}
				this.emit({
					type: 'tool_execution_end',
					toolCallId: event.toolCallId,
					isError: event.isError,
					result: event.result as ToolResult,
					...(event.parentToolCallId ? { parentToolCallId: event.parentToolCallId } : {})
				});
				break;
			case 'agent_start':
			case 'turn_start':
			case 'agent_settled':
				if (event.type === 'agent_settled') {
					this.runningTools.clear();
					this.nestedCalls.clear();
					this.nestedStarted.clear();
				}
				this.emit({ type: event.type });
				if (event.type === 'agent_settled' && !this.attended) announceSettled(this.session);
				break;
			case 'turn_end':
				this.emit({ type: 'turn_end' });
				this.emit({ type: 'context_usage', contextUsage: this.session.getContextUsage() });
				break;
			case 'agent_end':
				this.emit({ type: 'agent_end', willRetry: event.willRetry });
				break;
			case 'queue_update':
				this.emit({
					type: 'queue_update',
					steering: [...event.steering],
					followUp: [...event.followUp]
				});
				break;
			case 'session_info_changed':
				this.emit({ type: 'session_info_changed', name: event.name });
				break;
			case 'thinking_level_changed':
				this.emit({ type: 'thinking_level_changed', level: event.level as ThinkingLevel });
				break;
			case 'compaction_start':
				this.emit({ type: 'compaction_start', reason: event.reason });
				break;
			case 'compaction_end':
				this.emit({
					type: 'compaction_end',
					aborted: event.aborted,
					errorMessage: event.errorMessage
				});
				this.emit({ type: 'context_usage', contextUsage: this.session.getContextUsage() });
				break;
			case 'auto_retry_start':
				this.retry = {
					attempt: event.attempt,
					maxAttempts: event.maxAttempts,
					errorMessage: event.errorMessage
				};
				this.emit({
					type: 'auto_retry_start',
					attempt: event.attempt,
					maxAttempts: event.maxAttempts,
					delayMs: event.delayMs,
					errorMessage: event.errorMessage
				});
				break;
			case 'auto_retry_end':
				this.retry = undefined;
				this.emit({ type: 'auto_retry_end', success: event.success, finalError: event.finalError });
				break;
		}
	}
}
