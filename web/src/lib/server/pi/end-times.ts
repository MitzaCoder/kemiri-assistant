import { isContextOverflow } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '#lib/pi/types';

/**
 * Assistant messages only record when they started. Their session entry is
 * written when they end, so its timestamp is the end time.
 */
export function withEndTimes(messages: AgentMessage[], entries: SessionEntry[]): AgentMessage[] {
	const ends = new Map<number, number>();
	for (const entry of entries) {
		if (entry.type === 'message' && entry.message.role === 'assistant')
			ends.set(entry.message.timestamp, Date.parse(entry.timestamp));
	}
	const timed = messages.map((message) => {
		const endedAt = message.role === 'assistant' ? ends.get(message.timestamp) : undefined;
		return endedAt ? { ...message, endedAt } : message;
	});

	// Pi removes an overflow error from model context before retrying. When
	// there is nothing to compact, a fresh chat can end with that removal.
	// Show only a diagnostic, never restore deleted content or change context.
	const edit = entries.at(-1);
	const failed = entries.at(-2);
	if (
		edit?.type === 'context_edit' &&
		edit.replacement === null &&
		failed?.type === 'message' &&
		failed.id === edit.targetId &&
		failed.message.role === 'assistant' &&
		failed.message.stopReason === 'error' &&
		isContextOverflow(failed.message) &&
		timed.at(-1)?.role !== 'assistant'
	) {
		const { api, provider, model, usage, timestamp } = failed.message;
		timed.push({
			role: 'assistant',
			api,
			provider,
			model,
			usage,
			timestamp,
			endedAt: Date.parse(failed.timestamp),
			content: [],
			stopReason: 'error',
			contextOverflow: true,
			errorMessage:
				'The request exceeds the model context. Shorten it or increase the active context on the model server.'
		});
	}
	return timed;
}
