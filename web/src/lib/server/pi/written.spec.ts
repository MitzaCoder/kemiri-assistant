import { describe, expect, it } from 'vitest';
import { writtenNote } from './written';

describe('the note on a message written offline', () => {
	it('says when, how late, and what its times mean', () => {
		const at = Date.UTC(2026, 9, 1, 7, 5); // 10:05 in Bucharest
		expect(writtenNote(at, at + 47 * 60_000)).toBe(
			'The user wrote this message at 2026-10-01 10:05 (Europe/Bucharest), 47 min before it reached you: ' +
				'their device was offline. Read "now", "today" and times they give as of when they wrote it.'
		);
		expect(writtenNote(at, at + 125 * 60_000)).toContain('2 h 5 min before');
		expect(writtenNote(at, at + 120 * 60_000)).toContain('2 h before');
	});
});
