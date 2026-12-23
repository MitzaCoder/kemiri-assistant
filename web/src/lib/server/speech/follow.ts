import { buildTranscript } from '#lib/chat/transcript';
import type { AgentMessage, AssistantMessage } from '#lib/pi/types';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * A reply as it is now: one turn of the chat, the assistant messages between
 * two user messages as the chat shows them (`buildTranscript`), named by
 * when its first message started.
 */
export interface ReplyState {
	/** Its text blocks, as the copy button gives them (`assistantText`). */
	text: string;
	/** How much of `text` can no longer change: the text blocks the model has moved on from. */
	final: number;
	/** Nothing more will be added to it. */
	done: boolean;
}

/** The reply that starts at `turn`, or undefined when the chat has none. */
export function replyState(
	messages: AgentMessage[],
	streamingMessage: AssistantMessage | undefined,
	isStreaming: boolean,
	turn: number
): ReplyState | undefined {
	const items = buildTranscript(messages, streamingMessage);
	const at = items.findIndex(
		(item) => item.kind === 'turn' && item.messages[0]?.timestamp === turn
	);
	const item = items[at];
	if (item?.kind !== 'turn') return undefined;
	const parts: { text: string; final: boolean }[] = [];
	for (const message of item.messages) {
		const live = item.streaming && message === streamingMessage;
		message.content.forEach((block, i) => {
			if (block.type !== 'text') return;
			// The streaming message's last block may still grow; any other is done.
			parts.push({ text: block.text, final: !live || i < message.content.length - 1 });
		});
	}
	const text = parts.map((p) => p.text).join('\n\n');
	let final = 0;
	let at0 = 0;
	parts.forEach((p, i) => {
		at0 += (i ? 2 : 0) + p.text.length;
		if (p.final) final = at0;
	});
	const done = !isStreaming || at < items.length - 1;
	return { text, final: done ? text.length : final, done };
}
