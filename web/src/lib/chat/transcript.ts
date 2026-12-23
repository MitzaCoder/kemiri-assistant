import type {
	AgentMessage,
	AssistantMessage,
	BashExecutionMessage,
	BranchSummaryMessage,
	CompactionSummaryMessage,
	CustomMessage,
	SystemMessage,
	ToolResultMessage,
	UnknownMessage,
	UserMessage
} from '#lib/pi/types';

export type TranscriptItem =
	| { kind: 'user'; key: string; message: UserMessage }
	/** Consecutive assistant messages (and their tool calls) between user inputs. */
	| { kind: 'turn'; key: string; messages: AssistantMessage[]; streaming: boolean }
	| { kind: 'bash'; key: string; message: BashExecutionMessage }
	| { kind: 'custom'; key: string; message: CustomMessage }
	| { kind: 'summary'; key: string; message: BranchSummaryMessage | CompactionSummaryMessage }
	| { kind: 'system'; key: string; message: SystemMessage }
	| { kind: 'toolResult'; key: string; message: ToolResultMessage }
	| { kind: 'unknown'; key: string; message: UnknownMessage };

/**
 * Group pi messages into display items. Tool results are shown inside the
 * tool call that produced them (see `toolResults`), so only orphans appear
 * on their own.
 */
export function buildTranscript(
	messages: AgentMessage[],
	streamingMessage: AssistantMessage | undefined
): TranscriptItem[] {
	const items: TranscriptItem[] = [];
	const callIds = new Set<string>();
	let turn: Extract<TranscriptItem, { kind: 'turn' }> | undefined;
	let seenSystem = false;

	const key = (message: { role: string; timestamp?: number }, i: number) =>
		`${message.role}-${message.timestamp ?? 0}-${i}`;

	messages.forEach((message, i) => {
		switch (message.role) {
			case 'assistant':
				for (const block of message.content) if (block.type === 'toolCall') callIds.add(block.id);
				if (!turn) {
					turn = { kind: 'turn', key: key(message, i), messages: [], streaming: false };
					items.push(turn);
				}
				turn.messages.push(message);
				return;
			case 'toolResult':
				// Rendered by its tool call; keeps the current turn open.
				if (!callIds.has(message.toolCallId))
					items.push({ kind: 'toolResult', key: key(message, i), message });
				return;
			case 'system':
				// The first system message is the base prompt; later ones are changes worth noting.
				if (seenSystem && (message.toolsAdded?.length || message.toolsRemoved?.length)) {
					items.push({ kind: 'system', key: key(message, i), message });
				}
				seenSystem = true;
				return;
			case 'user':
				turn = undefined;
				items.push({ kind: 'user', key: key(message, i), message });
				return;
			case 'bashExecution':
				turn = undefined;
				items.push({ kind: 'bash', key: key(message, i), message });
				return;
			case 'custom':
				if (!message.display) return;
				turn = undefined;
				items.push({ kind: 'custom', key: key(message, i), message });
				return;
			case 'branchSummary':
			case 'compactionSummary':
				turn = undefined;
				items.push({ kind: 'summary', key: key(message, i), message });
				return;
			default: {
				const unknown = message as unknown as UnknownMessage;
				turn = undefined;
				items.push({ kind: 'unknown', key: key(unknown, i), message: unknown });
			}
		}
	});

	if (streamingMessage) {
		if (!turn) {
			// Same key the finished message will get, so the turn does not remount.
			const k = key(streamingMessage, messages.length);
			turn = { kind: 'turn', key: k, messages: [], streaming: true };
			items.push(turn);
		}
		turn.messages = [...turn.messages, streamingMessage];
		turn.streaming = true;
	}
	return items;
}

/** Map of tool call id → result, across the whole session. */
export function toolResults(messages: AgentMessage[]): Map<string, ToolResultMessage> {
	const results = new Map<string, ToolResultMessage>();
	for (const message of messages) {
		if (message.role === 'toolResult') results.set(message.toolCallId, message);
	}
	return results;
}

export function userText(message: UserMessage): string {
	return typeof message.content === 'string'
		? message.content
		: message.content
				.filter((c) => c.type === 'text')
				.map((c) => c.text)
				.join('\n');
}

export function assistantText(messages: AssistantMessage[]): string {
	return messages
		.flatMap((m) => m.content)
		.filter((c) => c.type === 'text')
		.map((c) => c.text)
		.join('\n\n');
}

export interface SkillBlock {
	name: string;
	location: string;
	content: string;
	userMessage?: string;
}

/** Mirror of pi's parseSkillBlock(): a `/skill:name` invocation expanded into the prompt. */
export function parseSkillBlock(text: string): SkillBlock | undefined {
	const match =
		/^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/.exec(
			text
		);
	if (!match) return undefined;
	return {
		name: match[1],
		location: match[2],
		content: match[3],
		userMessage: match[4]?.trim() || undefined
	};
}
