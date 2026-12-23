import { noteHref } from '#lib/notes/paths';
import type { NoteProperty } from '#lib/notes/types';

/**
 * Obsidian's additions to markdown, turned into what the chat's renderer
 * already draws: frontmatter becomes properties, `[[wikilinks]]` plain links.
 */

const FRONTMATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

function unquote(value: string): string {
	const trimmed = value.trim();
	return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
}

/**
 * Splits off a YAML frontmatter block. Only what notes use is understood:
 * `key: value`, `key: [a, b]` and `key:` followed by `- item` lines.
 */
export function splitFrontmatter(text: string): { properties: NoteProperty[]; body: string } {
	const match = FRONTMATTER.exec(text);
	if (!match) return { properties: [], body: text };
	const properties: NoteProperty[] = [];
	for (const line of (match[1] ?? '').split(/\r?\n/)) {
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item && properties.length) {
			properties[properties.length - 1].values.push(unquote(item[1]));
			continue;
		}
		const field = /^([^\s:#-][^:]*):(?:\s+(.*))?$/.exec(line);
		if (!field) continue;
		const value = (field[2] ?? '').trim();
		const values =
			value.startsWith('[') && value.endsWith(']')
				? value.slice(1, -1).split(',').map(unquote).filter(Boolean)
				: value
					? [unquote(value)]
					: [];
		properties.push({ key: field[1].trim(), values });
	}
	return { properties, body: text.slice(match[0].length) };
}

/** `[[target#heading|label]]`, optionally an embed (`![[…]]`). */
const WIKILINK = /!?\[\[([^\]|\n]*?)(?:\|([^\]\n]*))?\]\]/g;

/** Code spans and fences, whose text must stay as written. */
const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g;

/** Applies `fn` to the markdown outside code. */
function outsideCode(source: string, fn: (text: string) => string): string {
	return source
		.split(CODE)
		.map((part, i) => (i % 2 === 1 ? part : fn(part)))
		.join('');
}

/** The note a wikilink target names, as Obsidian picks it; `undefined` if there is none. */
export function resolveLink(target: string, from: string, paths: string[]): string | undefined {
	const wanted = target.trim().replace(/\.md$/i, '').toLowerCase();
	if (!wanted) return undefined;
	const matches = paths.filter((p) => {
		const lower = p.toLowerCase();
		return lower === wanted || lower.endsWith(`/${wanted}`);
	});
	if (matches.length <= 1) return matches[0];
	const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
	return matches.sort(
		(a, b) =>
			Number(folderOf(b) === folder) - Number(folderOf(a) === folder) ||
			a.length - b.length ||
			a.localeCompare(b)
	)[0];
}

function folderOf(p: string): string {
	return p.slice(0, p.lastIndexOf('/') + 1);
}

function escapeLabel(label: string): string {
	return label.replace(/[[\]\\]/g, '\\$&');
}

/**
 * Rewrites wikilinks in note `from` to markdown links to the notes they name.
 * `[[Note#Heading]]` reads "Note > Heading"; links to notes that do not exist
 * (and embeds, which are not shown) are left as their text.
 */
export function rewriteWikilinks(body: string, from: string, paths: string[]): string {
	return outsideCode(body, (text) =>
		text.replace(WIKILINK, (_, target: string, alias: string | undefined) => {
			const [name, ...anchor] = target.split('#');
			const heading = anchor
				.join(' > ')
				.replace(/\^[\w-]+$/, '')
				.trim();
			const label = alias?.trim() || [name.trim(), heading].filter(Boolean).join(' > ');
			const path = resolveLink(name, from, paths);
			return path && path !== from ? `[${escapeLabel(label)}](${noteHref(path)})` : label;
		})
	);
}

/** The notes a body links to, by path. */
export function linkedPaths(body: string, from: string, paths: string[]): Set<string> {
	const linked = new Set<string>();
	outsideCode(body, (text) => {
		for (const match of text.matchAll(WIKILINK)) {
			const path = resolveLink(match[1].split('#')[0], from, paths);
			if (path) linked.add(path);
		}
		return text;
	});
	return linked;
}
