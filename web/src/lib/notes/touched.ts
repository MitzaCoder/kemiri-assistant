import type { AssistantMessage, ToolResultMessage } from '#lib/pi/types';
import { notePathOf } from './paths';

/** What a turn did to a note, most first: wrote it whole, edited it, or read it. */
export type NoteAction = 'written' | 'edited' | 'read';

export interface TouchedNote {
	path: string;
	action: NoteAction;
}

const ACTIONS: Record<string, NoteAction> = { write: 'written', edit: 'edited', read: 'read' };
const RANK: Record<NoteAction, number> = { written: 2, edited: 1, read: 0 };

/**
 * The notes a turn's tool calls wrote, edited or read, from the calls
 * themselves rather than what the reply says: each note once, with the most
 * that was done to it, changes before reads. Calls that failed or have not
 * finished don't count.
 */
export function touchedNotes(
	messages: AssistantMessage[],
	results: Map<string, ToolResultMessage>,
	roots: readonly string[]
): TouchedNote[] {
	const notes = new Map<string, NoteAction>();
	for (const message of messages) {
		for (const block of message.content) {
			if (block.type !== 'toolCall') continue;
			const action = ACTIONS[block.name];
			const file = block.arguments?.path;
			const result = results.get(block.id);
			if (!action || typeof file !== 'string' || !result || result.isError) continue;
			const path = notePathOf(file, roots);
			if (!path) continue;
			const before = notes.get(path);
			if (!before || RANK[action] > RANK[before]) notes.set(path, action);
		}
	}
	return [...notes]
		.map(([path, action]) => ({ path, action }))
		.sort((a, b) => RANK[b.action] - RANK[a.action]);
}
