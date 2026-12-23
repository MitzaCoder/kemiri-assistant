import type {
	AgentMessage,
	AssistantMessage,
	ContextUsage,
	ImageContent,
	ModelRef,
	NestedCall,
	RunningTool,
	SessionSnapshot,
	SubagentInfo,
	ThinkingLevel,
	ToolCall,
	UiRequest,
	WireEvent
} from '#lib/pi/types';
import { isLocal } from '#lib/offline/changes';
import { offline } from '#lib/offline/store.svelte';
import { errorText } from '#lib/errors';
import { m } from '#lib/paraglide/messages.js';
import { reportAttention } from './attention';

export interface PendingPrompt {
	text: string;
	images: ImageContent[];
}

export interface Toast {
	id: number;
	message: string;
	level: 'info' | 'warning' | 'error';
}

let toastId = 0;

/**
 * Browser-side mirror of one pi session, fed by the SSE stream.
 *
 * Events are applied in batches once per animation frame, so a fast token
 * stream causes one re-render per frame rather than one per token.
 */
export class ChatState {
	messages = $state.raw<AgentMessage[]>([]);
	streamingMessage = $state<AssistantMessage>();
	runningTools = $state<Record<string, RunningTool>>({});
	/** Nested calls of a running codemode script, by id, until the run settles (see `NestedCall`). */
	nestedCalls = $state<Record<string, NestedCall>>({});
	/** Background children of this chat, running or finished; the panel draws them. */
	subagents = $state.raw<SubagentInfo[]>([]);
	isStreaming = $state(false);
	model = $state<ModelRef>();
	thinkingLevel = $state<ThinkingLevel>('medium');
	thinkingLevels = $state<ThinkingLevel[]>([]);
	name = $state<string>();
	cwd = $state<string>();
	notes = $state.raw<string[]>([]);
	queue = $state<{ steering: string[]; followUp: string[] }>({ steering: [], followUp: [] });
	statuses = $state<Record<string, string>>({});
	widgets = $state<Record<string, string[]>>({});
	uiRequests = $state<UiRequest[]>([]);
	contextUsage = $state<ContextUsage>();
	retry = $state<SessionSnapshot['retry']>();
	compacting = $state(false);
	connected = $state(false);
	loaded = $state(false);
	pendingPrompt = $state<PendingPrompt>();
	toasts = $state<Toast[]>([]);

	/** Called when a turn ends or a run settles (e.g. to refresh the chat list). */
	onSettled?: () => void;
	/** Called when the chat is deleted, here or elsewhere. */
	onDeleted?: () => void;

	private source: EventSource | undefined;
	private queued: WireEvent[] = [];
	private frame: number | undefined;
	private retryTimer: ReturnType<typeof setTimeout> | undefined;
	private stopAttention: (() => void) | undefined;
	private disposed = false;
	/** Questions the server closed, so a failed answer does not bring one back. */
	// Nothing renders from it, so it need not be reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private readonly closedUi = new Set<string>();

	/**
	 * `copy` gives the browser's copy of the chat (`#lib/offline`): shown
	 * until the event stream's snapshot comes, and while the server is out
	 * of reach (`connected` stays false).
	 */
	constructor(
		readonly id: string,
		private readonly copy?: () => Promise<SessionSnapshot | undefined>
	) {}

	connect() {
		this.disposed = false;
		// Started offline: the server does not have it yet, so there is nothing to listen to.
		if (isLocal(this.id)) {
			this.loaded = true;
			return;
		}
		if (!this.loaded && this.copy)
			void this.copy()
				.then((s) => {
					if (s && !this.loaded) this.applySnapshot(s);
				})
				.catch((err) => console.error('Failed to show the offline copy', err));
		this.stopAttention ??= reportAttention(this.id);
		const source = new EventSource(`/api/sessions/${this.id}/events`);
		this.source = source;

		source.addEventListener('snapshot', (e) => {
			this.queued = [];
			this.applySnapshot(JSON.parse((e as MessageEvent<string>).data));
			this.connected = true;
		});
		source.onmessage = (e) => this.enqueue(JSON.parse(e.data));
		source.onerror = () => {
			this.connected = false;
			// EventSource retries on its own unless the server refused (e.g. 404); out of reach, it
			// waits longer, shown the browser's copy meanwhile.
			const away = !offline.reachable;
			if ((source.readyState === EventSource.CLOSED || away) && !this.disposed) {
				source.close();
				this.retryTimer = setTimeout(() => this.connect(), away ? 10_000 : 2000);
			}
		};
	}

	dispose() {
		this.disposed = true;
		clearTimeout(this.retryTimer);
		this.stopAttention?.();
		this.stopAttention = undefined;
		if (this.frame !== undefined) cancelAnimationFrame(this.frame);
		this.source?.close();
		this.source = undefined;
	}

	/** A model and effort a chat started offline will be made with. */
	assume(model: ModelRef, thinkingLevel: ThinkingLevel, thinkingLevels: ThinkingLevel[]) {
		this.model = model;
		this.thinkingLevel = thinkingLevel;
		this.thinkingLevels = thinkingLevels;
	}

	toast(message: string, level: Toast['level'] = 'info') {
		const toast = { id: ++toastId, message, level };
		this.toasts = [...this.toasts, toast];
		setTimeout(() => this.dismissToast(toast.id), level === 'error' ? 8000 : 4500);
	}

	dismissToast(id: number) {
		this.toasts = this.toasts.filter((t) => t.id !== id);
	}

	/**
	 * Answers an extension's question: hides it at once, shows it again if the
	 * answer did not get through, and says so if it had already closed.
	 * `send` delivers the answer and tells whether the question was still open.
	 */
	async answer(request: UiRequest, send: () => Promise<boolean>) {
		this.uiRequests = this.uiRequests.filter((r) => r.id !== request.id);
		try {
			if (!(await send())) this.toast(m.ui_request_closed());
		} catch (err) {
			const shown = this.uiRequests.some((r) => r.id === request.id);
			if (!shown && !this.closedUi.has(request.id)) this.uiRequests = [request, ...this.uiRequests];
			this.toast(errorText(err), 'error');
		}
	}

	private applySnapshot(s: SessionSnapshot) {
		this.messages = s.messages;
		this.streamingMessage = s.streamingMessage;
		this.runningTools = Object.fromEntries(s.runningTools.map((t) => [t.toolCallId, t]));
		this.nestedCalls = Object.fromEntries((s.nestedCalls ?? []).map((c) => [c.id, c]));
		this.subagents = s.subagents ?? [];
		this.isStreaming = s.isStreaming;
		this.model = s.model;
		this.thinkingLevel = s.thinkingLevel;
		this.thinkingLevels = s.thinkingLevels;
		this.name = s.name;
		this.cwd = s.cwd;
		this.notes = s.notes ?? [];
		this.queue = s.queue;
		this.statuses = s.statuses;
		this.widgets = s.widgets;
		this.uiRequests = s.uiRequests;
		this.contextUsage = s.contextUsage;
		this.retry = s.retry;
		this.compacting = s.compacting;
		if (this.pendingPrompt && s.messages.some((m) => m.role === 'user')) {
			const last = s.messages.findLast((m) => m.role === 'user');
			if (last && last.timestamp >= Date.now() - 60_000) this.pendingPrompt = undefined;
		}
		this.loaded = true;
	}

	private enqueue(event: WireEvent) {
		this.queued.push(event);
		this.frame ??= requestAnimationFrame(() => {
			this.frame = undefined;
			const events = this.queued;
			this.queued = [];
			for (const e of events) this.apply(e);
		});
	}

	private streamingBlock<T extends AssistantMessage['content'][number]['type']>(
		index: number,
		type: T,
		create: () => Extract<AssistantMessage['content'][number], { type: T }>
	) {
		const message = this.streamingMessage;
		if (!message) return undefined;
		const block = message.content[index];
		if (block?.type === type)
			return block as Extract<AssistantMessage['content'][number], { type: T }>;
		message.content[index] = create();
		return message.content[index] as Extract<AssistantMessage['content'][number], { type: T }>;
	}

	private apply(e: WireEvent) {
		switch (e.type) {
			case 'agent_start':
				this.isStreaming = true;
				break;
			case 'agent_settled':
				this.isStreaming = false;
				this.streamingMessage = undefined;
				this.runningTools = {};
				this.nestedCalls = {};
				this.retry = undefined;
				this.onSettled?.();
				break;
			case 'message_start':
				if (e.message.role === 'assistant') {
					this.streamingMessage = structuredClone(e.message);
				} else {
					if (e.message.role === 'user') this.pendingPrompt = undefined;
					this.messages = [...this.messages, e.message];
				}
				break;
			case 'message_end':
				if (e.message.role === 'assistant') {
					this.streamingMessage = undefined;
					this.messages = [...this.messages, e.message];
				} else {
					// Non-assistant messages were added on message_start; replace with the final copy.
					const i = this.messages.findLastIndex(
						(m) => m.role === e.message.role && m.timestamp === e.message.timestamp
					);
					if (i >= 0) this.messages = this.messages.with(i, e.message);
					else this.messages = [...this.messages, e.message];
				}
				break;
			case 'text_start':
				this.streamingBlock(e.contentIndex, 'text', () => ({ type: 'text', text: '' }));
				break;
			case 'text_delta': {
				const block = this.streamingBlock(e.contentIndex, 'text', () => ({
					type: 'text',
					text: ''
				}));
				if (block) block.text += e.delta;
				break;
			}
			case 'text_end': {
				const block = this.streamingBlock(e.contentIndex, 'text', () => ({
					type: 'text',
					text: ''
				}));
				if (block) block.text = e.content;
				break;
			}
			case 'thinking_start':
				this.streamingBlock(e.contentIndex, 'thinking', () => ({ type: 'thinking', thinking: '' }));
				break;
			case 'thinking_delta': {
				const block = this.streamingBlock(e.contentIndex, 'thinking', () => ({
					type: 'thinking',
					thinking: ''
				}));
				if (block) block.thinking += e.delta;
				break;
			}
			case 'thinking_end': {
				const block = this.streamingBlock(e.contentIndex, 'thinking', () => ({
					type: 'thinking',
					thinking: ''
				}));
				if (block) block.thinking = e.content;
				break;
			}
			case 'toolcall_start':
				this.streamingBlock(e.contentIndex, 'toolCall', (): ToolCall => ({
					type: 'toolCall',
					id: e.id,
					name: e.toolName,
					arguments: {}
				}));
				break;
			case 'toolcall_delta': {
				const block = this.streamingBlock(e.contentIndex, 'toolCall', (): ToolCall => ({
					type: 'toolCall',
					id: '',
					name: '',
					arguments: {}
				}));
				if (block) block.arguments = e.arguments;
				break;
			}
			case 'toolcall_end':
				if (this.streamingMessage) this.streamingMessage.content[e.contentIndex] = e.toolCall;
				break;
			case 'turn_end':
				// pi writes the session file lazily; the first turn makes the chat listable.
				this.onSettled?.();
				break;
			case 'usage':
				if (this.streamingMessage) this.streamingMessage.usage = e.usage;
				break;
			case 'tool_execution_start':
				if (e.parentToolCallId) {
					this.nestedCalls[e.toolCallId] = {
						id: e.toolCallId,
						name: e.toolName,
						args: e.args,
						parentToolCallId: e.parentToolCallId,
						status: 'running'
					};
				} else {
					this.runningTools[e.toolCallId] = {
						toolCallId: e.toolCallId,
						toolName: e.toolName,
						args: e.args
					};
				}
				break;
			case 'tool_execution_update': {
				const nested = this.nestedCalls[e.toolCallId];
				if (nested) nested.partialResult = e.partialResult;
				else {
					const tool = this.runningTools[e.toolCallId];
					if (tool) tool.partialResult = e.partialResult;
				}
				break;
			}
			case 'tool_execution_end': {
				const nested = this.nestedCalls[e.toolCallId];
				if (nested) {
					nested.status = e.isError ? 'error' : 'done';
					if (e.isError)
						nested.error = (e.result.content ?? [])
							.filter((block) => block.type === 'text')
							.map((block) => block.text)
							.join('\n')
							.slice(0, 500);
				} else delete this.runningTools[e.toolCallId];
				break;
			}
			case 'queue_update':
				this.queue = { steering: e.steering, followUp: e.followUp };
				break;
			case 'session_deleted':
				this.onDeleted?.();
				break;
			case 'session_info_changed':
				this.name = e.name;
				break;
			case 'model_changed':
				this.model = e.model;
				this.thinkingLevels = e.thinkingLevels;
				break;
			case 'thinking_level_changed':
				this.thinkingLevel = e.level;
				break;
			case 'context_usage':
				this.contextUsage = e.contextUsage;
				break;
			case 'compaction_start':
				this.compacting = true;
				break;
			case 'compaction_end':
				this.compacting = false;
				if (e.errorMessage) this.toast(e.errorMessage, 'error');
				break;
			case 'auto_retry_start':
				this.retry = {
					attempt: e.attempt,
					maxAttempts: e.maxAttempts,
					errorMessage: e.errorMessage
				};
				break;
			case 'auto_retry_end':
				this.retry = undefined;
				if (!e.success && e.finalError) this.toast(e.finalError, 'error');
				break;
			case 'ui_request':
				this.uiRequests = [...this.uiRequests, e.request];
				break;
			case 'ui_resolved':
				this.closedUi.add(e.id);
				this.uiRequests = this.uiRequests.filter((r) => r.id !== e.id);
				break;
			case 'notify':
				this.toast(e.message, e.level);
				break;
			case 'status':
				if (e.text === undefined) delete this.statuses[e.key];
				else this.statuses[e.key] = e.text;
				break;
			case 'widget':
				if (e.lines === undefined) delete this.widgets[e.key];
				else this.widgets[e.key] = e.lines;
				break;
			case 'subagents':
				this.subagents = e.subagents;
				break;
			case 'error':
				this.pendingPrompt = undefined;
				this.toast(e.message, 'error');
				break;
		}
	}
}
