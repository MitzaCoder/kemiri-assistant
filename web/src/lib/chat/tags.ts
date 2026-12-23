/**
 * Chat tags, for filtering the chat list. the assistant tags the chats it starts
 * (check-ins, scheduled runs); the user can add their own.
 */

/** A check-in's chat (`server/apps/checkins`). */
export const CHECKIN_TAG = 'check-in';
/** A scheduled task's chat (`server/tasks`). */
export const TASK_TAG = 'task';

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 32;

const TAG = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;

/**
 * A tag as stored: lowercase, spaces as dashes, no leading `#`; undefined
 * when nothing usable is left.
 */
export function normalizeTag(text: string): string | undefined {
	const tag = text
		.trim()
		.replace(/^#+/, '')
		.toLocaleLowerCase()
		.replace(/\s+/g, '-')
		.slice(0, MAX_TAG_LENGTH);
	return TAG.test(tag) ? tag : undefined;
}

/** The tags on some chats, most used first, with how many chats have each. */
export function countTags(chats: readonly { tags: readonly string[] }[]): [string, number][] {
	const counts: Record<string, number> = {};
	for (const chat of chats) for (const tag of chat.tags) counts[tag] = (counts[tag] ?? 0) + 1;
	return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Tags as the user typed them: normalized, without repeats, at most `MAX_TAGS`. */
export function normalizeTags(tags: readonly string[]): string[] {
	const out: string[] = [];
	for (const text of tags) {
		const tag = normalizeTag(text);
		if (tag && !out.includes(tag)) out.push(tag);
	}
	return out.slice(0, MAX_TAGS);
}
