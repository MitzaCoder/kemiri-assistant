/**
 * Wire types shared by the server (pi SDK bridge) and the browser.
 *
 * Message shapes mirror pi's `AgentMessage` union (see pi's
 * docs/message-types.md). They are redeclared here so browser code never
 * imports the SDK packages.
 */

import type { ModelUse, ModelUseInfo } from './uses';

export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface TextContent {
	type: 'text';
	text: string;
	textSignature?: string;
}

export interface ImageContent {
	type: 'image';
	data: string;
	mimeType: string;
	/**
	 * In a chat's copy for offline (`#lib/sync/types`), the image kept in the
	 * media store (`/api/media/<media>`), with `data` empty.
	 */
	media?: string;
}

export interface ThinkingContent {
	type: 'thinking';
	thinking: string;
	thinkingSignature?: string;
	redacted?: boolean;
}

export interface ToolCall {
	type: 'toolCall';
	id: string;
	name: string;
	arguments: Record<string, unknown>;
	namespace?: string;
}

export interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	reasoning?: number;
	totalTokens: number;
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
}

export type StopReason =
	'pending' | 'stop' | 'length' | 'toolUse' | 'error' | 'aborted' | 'deferred';

export interface SystemMessage {
	role: 'system';
	content: string | TextContent[];
	sections?: Record<string, string | null>;
	toolsAdded?: { name: string; description?: string }[];
	toolsRemoved?: unknown[];
	replace?: boolean;
	timestamp: number;
}

export interface UserMessage {
	role: 'user';
	content: string | (TextContent | ImageContent)[];
	timestamp: number;
}

export interface AssistantMessage {
	role: 'assistant';
	content: (TextContent | ThinkingContent | ToolCall)[];
	api: string;
	provider: string;
	model: string;
	responseModel?: string;
	usage: Usage;
	stopReason: StopReason;
	errorMessage?: string;
	contextOverflow?: boolean;
	timestamp: number;
	/** When the message finished; added by the web server (not part of pi's message). */
	endedAt?: number;
}

export interface ToolResultMessage {
	role: 'toolResult';
	toolCallId: string;
	toolName: string;
	content: (TextContent | ImageContent)[];
	details?: unknown;
	usage?: Usage;
	/**
	 * Calls the tool made while it ran, e.g. a codemode script's nested calls
	 * (`NestedCall`); the calls' results are not kept. Set by pi on the message
	 * and part of the chat's copy for offline (`#lib/sync/types`).
	 */
	nestedCalls?: NestedToolCalls;
	isError: boolean;
	timestamp: number;
}

/** One call a tool made while it ran (a codemode script's `tools.x()` call). */
export interface NestedToolCall {
	/** e.g. `<callerId>/<n>`; the parent is the id before the last segment. */
	id: string;
	name: string;
	/** Omitted when over pi's size limits; `argumentsBytes` then gives their size. */
	arguments?: Record<string, unknown>;
	argumentsBytes?: number;
	status: 'ok' | 'error' | 'unfinished';
	durationMs?: number;
	/** Error text, truncated by pi. */
	error?: string;
}

/** Bounded record of the nested calls a tool made. */
export interface NestedToolCalls {
	calls: NestedToolCall[];
	/** False when calls were dropped, arguments omitted, or calls had not finished. */
	complete: boolean;
}

export interface BashExecutionMessage {
	role: 'bashExecution';
	command: string;
	output: string;
	exitCode: number | undefined;
	cancelled: boolean;
	truncated: boolean;
	fullOutputPath?: string;
	excludeFromContext?: boolean;
	timestamp: number;
}

export interface CustomMessage {
	role: 'custom';
	customType: string;
	content: string | (TextContent | ImageContent)[];
	display: boolean;
	details?: unknown;
	timestamp: number;
}

export interface BranchSummaryMessage {
	role: 'branchSummary';
	summary: string;
	fromId: string | null;
	timestamp: number;
}

export interface CompactionSummaryMessage {
	role: 'compactionSummary';
	summary: string;
	tokensBefore: number;
	timestamp: number;
}

/** Roles added by extensions through declaration merging are passed through untouched. */
export interface UnknownMessage {
	role: string;
	timestamp?: number;
	[key: string]: unknown;
}

export type AgentMessage =
	| SystemMessage
	| UserMessage
	| AssistantMessage
	| ToolResultMessage
	| BashExecutionMessage
	| CustomMessage
	| BranchSummaryMessage
	| CompactionSummaryMessage;

export interface ToolResult {
	content: (TextContent | ImageContent)[];
	details?: unknown;
}

export interface ModelInfo {
	provider: string;
	id: string;
	name: string;
	reasoning: boolean;
	input: ('text' | 'image')[];
	contextWindow: number;
	thinkingLevels: ThinkingLevel[];
	/** Listed in pi's `enabledModels` setting. */
	favorite: boolean;
}

export interface ModelRef {
	provider: string;
	id: string;
}

/** The model and effort of new chats, from the box's settings.json. */
export interface ChatDefaults {
	defaultModel: ModelRef;
	defaultThinkingLevel: ThinkingLevel;
}

/** What the settings page changes: the models of chats and of the other parts. */
export interface Settings extends ChatDefaults {
	assistantName?: string;
	uses: Record<ModelUse, ModelUseInfo>;
}

export interface ModelCatalog extends Settings {
	transcription?: boolean;
	speech?: boolean;
	models: ModelInfo[];
	/** The server's time zone (`KEMIRI_ASSISTANT_TIME_ZONE`), so devices read schedules the way it runs them. */
	timeZone: string;
}

export interface SessionSummary {
	id: string;
	title: string;
	created: number;
	modified: number;
	messageCount: number;
	/** The session is loaded on the server and a run is in progress. */
	streaming: boolean;
	/** For filtering the list (`#lib/chat/tags`), sorted. */
	tags: string[];
	/**
	 * Changes whenever the chat's session file does (a message, a rename):
	 * a device keeping the chat offline fetches its transcript again
	 * (`#lib/sync/types`).
	 */
	revision: string;
}

export type UiRequest =
	| { id: string; method: 'select'; title: string; options: string[] }
	| {
			id: string;
			method: 'confirm';
			title: string;
			/** The whole question as text, for apps that do not show `check`. */
			message: string;
			/** Set when the guard asks about a call. */
			check?: GuardCheck;
			/**
			 * Set when the guard asks about a call a codemode script made: the nested
			 * call's id, so the chat marks which call waits for the answer.
			 */
			toolCallId?: string;
			/**
			 * Set when a subagent's guard asks: the child's id, so the panel marks
			 * that child "Waiting for you" (`SubagentInfo.id`).
			 */
			subagentId?: string;
	  }
	| { id: string; method: 'input'; title: string; placeholder?: string }
	| { id: string; method: 'editor'; title: string; prefill?: string };

/** `forChat` answers a guard question with "Allow for this chat" (`GuardCheck.scope`). */
export type UiResponse =
	{ cancelled: true } | { value: string } | { confirmed: boolean; forChat?: boolean };

/**
 * Why the guard asks: one of its rules (`sends-data` … `serves-network`),
 * the command checker (`checker`, its words in `text`), or the checker
 * failing (`unchecked`, the error in `text`).
 */
export type GuardReasonCode =
	| 'sends-data'
	| 'deletes'
	| 'system'
	| 'assistant-files'
	| 'runs-written-file'
	| 'train-order'
	| 'serves-network'
	| 'checker'
	| 'unchecked';

/** A call the guard asks the user about, for the dialog to explain. */
export interface GuardCheck {
	tool: string;
	/** Exactly what would run, every character visible: the command, the file and its content, the arguments. */
	action: string;
	/** What it does in plain words, from the command checker; missing when it could not check. */
	explanation?: string;
	reasons: { code: GuardReasonCode; text?: string }[];
	/** Where the chat's untrusted content came from, when it has read any. */
	sources: string[];
	/** What "Allow for this chat" would cover; missing when it is not offered. */
	scope?: string[];
	/** When it is skipped if nobody answers (ms since the epoch), in a run nobody watches. */
	skipsAt?: number;
}

/** What a tool result's `details.guard` says: the command checker's explanation of the call. */
export interface GuardNote {
	explanation: string;
	/** The user was asked and allowed it. */
	asked?: boolean;
}

export interface RunningTool {
	toolCallId: string;
	toolName: string;
	args: unknown;
	partialResult?: ToolResult;
}

/**
 * A nested call shown under its codemode card while the script runs: it starts
 * from a `tool_execution_start` with `parentToolCallId`, its status changes in
 * place, and it is kept until the run settles. History reads the same calls
 * from the outer result's `nestedCalls` instead.
 */
export interface NestedCall {
	id: string;
	name: string;
	args: unknown;
	parentToolCallId: string;
	status: 'running' | 'done' | 'error';
	error?: string;
	durationMs?: number;
	partialResult?: ToolResult;
}

/** How a background child of a chat ended, when it is no longer running. */
export type SubagentStatus = 'running' | 'done' | 'failed' | 'stopped' | 'interrupted';

/**
 * One background child of a chat (`docs/SUBAGENTS.md`), as the panel shows it
 * and the offline copy keeps it. It streams on the snapshot and the
 * `subagents` event, and comes from the parent's `kemiri-assistant-subagents` records
 * in `ChatTranscript.subagents`. The task, activity and result are the
 * child's own (possibly untrusted) text: the panel and the transcript are
 * for the user only, never the model.
 */
export interface SubagentInfo {
	id: string;
	title: string;
	/** The direction the lead gave it. */
	task: string;
	/** `provider/model` it runs on. */
	model: string;
	thinking: ThinkingLevel;
	status: SubagentStatus;
	startedAt: number;
	endedAt?: number;
	/** Time actually worked, excluding guard dialog waits. */
	workingMs: number;
	turns: number;
	/** The tool it is running now, if any. */
	currentTool?: string;
	/** Recent activity lines, oldest first, bounded by the server. */
	activity: string[];
	result?: string;
	error?: string;
}

/**
 * A subagent's transcript, drawn read-only in the panel from
 * `GET /api/sessions/<id>/subagents/<childId>/transcript`. Online only, and
 * never shown to the model; the child's own session file is read as it is.
 */
export interface SubagentTranscript {
	id: string;
	title: string;
	model?: ModelRef;
	thinkingLevel: ThinkingLevel;
	messages: AgentMessage[];
}

export interface ContextUsage {
	tokens: number | null;
	contextWindow: number;
	percent: number | null;
}

export interface SessionSnapshot {
	id: string;
	name?: string;
	cwd: string;
	/** The notes vault's names (`/home/me/Notes`, `~/Notes`), to link the notes a chat mentions. */
	notes: string[];
	messages: AgentMessage[];
	streamingMessage?: AssistantMessage;
	isStreaming: boolean;
	runningTools: RunningTool[];
	/** Nested calls of a codemode script, kept while its run goes. */
	nestedCalls: NestedCall[];
	model?: ModelRef;
	thinkingLevel: ThinkingLevel;
	thinkingLevels: ThinkingLevel[];
	queue: { steering: string[]; followUp: string[] };
	statuses: Record<string, string>;
	widgets: Record<string, string[]>;
	/** Background children of this chat, running or finished; the panel draws them. */
	subagents: SubagentInfo[];
	uiRequests: UiRequest[];
	contextUsage?: ContextUsage;
	retry?: { attempt: number; maxAttempts: number; errorMessage: string };
	compacting: boolean;
}

/**
 * Events streamed to the browser. Mostly pi's session events, with
 * `message_update` reduced to deltas (as in pi's JSON mode) and a few
 * web-specific additions.
 */
export type WireEvent =
	| { type: 'agent_start' }
	| { type: 'agent_end'; willRetry: boolean }
	| { type: 'agent_settled' }
	| { type: 'turn_start' }
	| { type: 'turn_end' }
	| { type: 'message_start'; message: AgentMessage }
	| { type: 'message_end'; message: AgentMessage }
	| { type: 'text_start' | 'thinking_start'; contentIndex: number }
	| { type: 'text_delta' | 'thinking_delta'; contentIndex: number; delta: string }
	| { type: 'text_end'; contentIndex: number; content: string }
	| { type: 'thinking_end'; contentIndex: number; content: string }
	| { type: 'toolcall_start'; contentIndex: number; id: string; toolName: string }
	| { type: 'toolcall_delta'; contentIndex: number; arguments: Record<string, unknown> }
	| { type: 'toolcall_end'; contentIndex: number; toolCall: ToolCall }
	| { type: 'usage'; usage: Usage }
	| {
			type: 'tool_execution_start';
			toolCallId: string;
			toolName: string;
			args: unknown;
			parentToolCallId?: string;
	  }
	| {
			type: 'tool_execution_update';
			toolCallId: string;
			partialResult: ToolResult;
			parentToolCallId?: string;
	  }
	| {
			type: 'tool_execution_end';
			toolCallId: string;
			isError: boolean;
			result: ToolResult;
			parentToolCallId?: string;
	  }
	| { type: 'queue_update'; steering: string[]; followUp: string[] }
	| { type: 'session_info_changed'; name?: string }
	| { type: 'session_deleted' }
	| { type: 'model_changed'; model: ModelRef; thinkingLevels: ThinkingLevel[] }
	| { type: 'thinking_level_changed'; level: ThinkingLevel }
	| { type: 'compaction_start'; reason: string }
	| { type: 'compaction_end'; aborted: boolean; errorMessage?: string }
	| {
			type: 'auto_retry_start';
			attempt: number;
			maxAttempts: number;
			delayMs: number;
			errorMessage: string;
	  }
	| { type: 'auto_retry_end'; success: boolean; finalError?: string }
	| { type: 'context_usage'; contextUsage?: ContextUsage }
	| { type: 'ui_request'; request: UiRequest }
	| { type: 'ui_resolved'; id: string }
	| { type: 'notify'; message: string; level: 'info' | 'warning' | 'error' }
	| { type: 'status'; key: string; text?: string }
	| { type: 'widget'; key: string; lines?: string[] }
	| { type: 'subagents'; subagents: SubagentInfo[] }
	| { type: 'error'; message: string };
