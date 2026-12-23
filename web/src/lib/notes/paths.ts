/** A note path for a URL: each segment encoded, parentheses too, so it survives markdown links. */
export function encodeNotePath(path: string): string {
	return path
		.split('/')
		.map((segment) =>
			encodeURIComponent(segment).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
		)
		.join('/');
}

/** The note's page, as wikilinks point at it. */
export function noteHref(path: string): string {
	return `/notes/${encodeNotePath(path)}`;
}

/**
 * The note a file path names: a markdown file under one of `roots`, the
 * vault's names (`/home/me/Notes`, `~/Notes`) as the server reports them.
 */
export function notePathOf(file: string, roots: readonly string[]): string | undefined {
	const trimmed = file.trim();
	if (!/\.md$/i.test(trimmed)) return undefined;
	for (const root of roots) {
		if (!trimmed.startsWith(`${root}/`)) continue;
		const rel = trimmed.slice(root.length + 1, -3);
		if (rel.split('/').every((segment) => segment && !segment.startsWith('.'))) return rel;
	}
	return undefined;
}
