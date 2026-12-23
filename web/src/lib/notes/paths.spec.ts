import { describe, expect, it } from 'vitest';
import { notePathOf } from './paths';

const roots = ['/home/me/Notes', '~/Notes'];

describe('notePathOf', () => {
	it('maps markdown files in the vault to notes', () => {
		expect(notePathOf('/home/me/Notes/Facts/Smart ForTwo 450.md', roots)).toBe(
			'Facts/Smart ForTwo 450'
		);
		expect(notePathOf(' ~/Notes/Journal/2026-09-25.md ', roots)).toBe('Journal/2026-09-25');
	});

	it('ignores other files, hidden ones and other folders', () => {
		expect(notePathOf('~/Notes/.obsidian/app.md', roots)).toBeUndefined();
		expect(notePathOf('~/Notes/Facts/Car.txt', roots)).toBeUndefined();
		expect(notePathOf('~/NotesOld/Car.md', roots)).toBeUndefined();
		expect(notePathOf('~/Notes/Facts/../../x.md', roots)).toBeUndefined();
	});
});
