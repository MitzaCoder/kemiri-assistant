/** Text cut to `max` characters with an ellipsis, as it is otherwise. */
export function truncate(text: string, max: number) {
	return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A chat title from its first message: one line, at most 80 characters. */
export function titleOf(text: string) {
	return truncate(text.replace(/\s+/g, ' ').trim(), 80);
}

/**
 * A reply as a short plain-text preview, e.g. for a notification: markdown
 * syntax and code blocks dropped, whitespace collapsed.
 */
export function excerpt(markdown: string, max = 160) {
	const text = markdown
		.replace(/```[\s\S]*?(```|$)/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ x]\]\s+)?|\d+[.)]\s+)/gm, '')
		.replace(/\*\*|__|~~|[*`]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return truncate(text, max);
}
