/** First non-empty line, trimmed: a version string or a one-line diagnostic. */
export function firstLine(text: string): string {
	return (
		text
			.split(/\r?\n/)
			.map((line) => line.trim())
			.find((line) => line.length > 0) ?? ''
	);
}

/** The last `count` lines, for showing the end of a failed command. */
export function tailLines(text: string, count: number): string {
	const lines = text.trimEnd().split(/\r?\n/);
	return lines.slice(-count).join('\n').trim();
}
