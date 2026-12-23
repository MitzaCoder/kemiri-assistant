import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vitest';
import { withEndTimes } from './end-times';

const failed = {
	type: 'message',
	id: 'failed',
	timestamp: '2026-01-01T00:00:00Z',
	message: {
		role: 'assistant',
		stopReason: 'error',
		errorMessage: "This model's maximum context length is 8192 tokens. Private details.",
		content: [{ type: 'text', text: 'Private partial answer' }]
	}
} as SessionEntry;
const removed = { type: 'context_edit', targetId: 'failed', replacement: null } as SessionEntry;

test('an unrecovered overflow appears in the transcript without restoring removed text', () => {
	const display = withEndTimes([], [failed, removed]);
	expect(display).toMatchObject([
		{ role: 'assistant', stopReason: 'error', contextOverflow: true }
	]);
	expect(JSON.stringify(display)).not.toContain('Private');
});

test('a later retry or unrelated edit does not produce an overflow notice', () => {
	expect(withEndTimes([], [failed, removed, failed])).toEqual([]);
	expect(withEndTimes([], [failed, { ...removed, targetId: 'another' } as SessionEntry])).toEqual(
		[]
	);
});
