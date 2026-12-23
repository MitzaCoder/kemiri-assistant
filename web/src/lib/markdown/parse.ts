import { Marked, Renderer, type Token, type Tokens } from 'marked';
import markedAlert from 'marked-alert';
import markedFootnote from 'marked-footnote';
import markedKatex from 'marked-katex-extension';
import remend from 'remend';
import DOMPurify from 'dompurify';

const marked = new Marked({ gfm: true });
marked.use(markedKatex({ throwOnError: false, output: 'html' }));
marked.use(markedFootnote());
marked.use(markedAlert());
marked.use({
	renderer: {
		// Wide tables scroll horizontally instead of stretching the chat column.
		table(token: Tokens.Table) {
			return `<div class="md-table">${Renderer.prototype.table.call(this, token)}</div>`;
		}
	}
});

let purifyConfigured = false;
function purify(html: string): string {
	if (!purifyConfigured) {
		DOMPurify.addHook('afterSanitizeAttributes', (node) => {
			// In-page anchors and the app's own pages (`/notes/…`) open in place.
			const href = node.getAttribute('href') ?? '';
			if (node.tagName === 'A' && !href.startsWith('#') && !/^\/(?!\/)/.test(href)) {
				node.setAttribute('target', '_blank');
				node.setAttribute('rel', 'noopener noreferrer');
			}
		});
		purifyConfigured = true;
	}
	return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
}

export type Block =
	| { kind: 'html'; key: string; html: string }
	| { kind: 'code'; key: string; lang: string; code: string; closed: boolean };

/**
 * Rewrite LaTeX-style `\( … \)` and `\[ … \]` delimiters, which many models
 * emit, to the `$` forms understood by the KaTeX extension. Code spans and
 * fences are left untouched.
 */
export function normalizeMath(source: string): string {
	if (!source.includes('\\(') && !source.includes('\\[')) return source;
	return source
		.split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g)
		.map((part, i) =>
			i % 2 === 1
				? part
				: part
						.replace(/\\\[([\s\S]+?)\\\]/g, (_, math: string) => `\n$$\n${math.trim()}\n$$\n`)
						.replace(/\\\(([\s\S]+?)\\\)/g, (_, math: string) => `$${math.trim()}$`)
		)
		.join('');
}

const TABLE_ROW = /^\s*\|.*$/;
const DELIMITER_CELL = /^\s*:?-*:?\s*$/;

function cells(row: string): string[] {
	return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
}

/**
 * While streaming, a table only parses once its `|---|` delimiter row is
 * complete. Until then, give a trailing header row (and a partial delimiter)
 * a complete delimiter so the table renders immediately instead of showing
 * raw pipes.
 */
export function completeStreamingTable(text: string): string {
	const lines = text.split('\n');
	let start = lines.length;
	while (start > 0 && TABLE_ROW.test(lines[start - 1])) start--;
	const rows = lines.slice(start);
	if (rows.length === 0 || rows.length > 2 || (start > 0 && lines[start - 1].trim() !== ''))
		return text;
	if (inFence(lines.slice(0, start))) return text;

	const header = rows[0];
	const columns = cells(header).filter((cell, i, all) => cell.trim() || i < all.length - 1).length;
	if (columns < 2) return text;
	if (rows.length === 2) {
		const delimiterCells = cells(rows[1]);
		if (!delimiterCells.every((cell) => DELIMITER_CELL.test(cell))) return text;
		// Already complete: keep its alignment markers.
		if (delimiterCells.length >= columns && delimiterCells.every((cell) => cell.includes('-')))
			return text;
	}

	const delimiter = `|${' --- |'.repeat(columns)}`;
	const closedHeader = header.trimEnd().endsWith('|') ? header : `${header} |`;
	return [...lines.slice(0, start), closedHeader, delimiter].join('\n');
}

function inFence(lines: string[]): boolean {
	let open = false;
	for (const line of lines) if (/^ {0,3}(```|~~~)/.test(line)) open = !open;
	return open;
}

function isClosedFence(token: Tokens.Code): boolean {
	const raw = token.raw.trimEnd();
	const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1];
	if (!fence) return true; // indented code block
	const lastLine = raw.slice(raw.lastIndexOf('\n') + 1).trim();
	return raw.includes('\n') && lastLine.startsWith(fence[0]) && lastLine.length >= fence.length;
}

/** Rendered HTML of top-level tokens, keyed by their raw source. */
const cache = new Map<string, string>();
const CACHE_LIMIT = 2000;

function renderToken(token: Token): string {
	const key = `${token.type}\u0000${token.raw}`;
	let html = cache.get(key);
	if (html === undefined) {
		html = purify(marked.parser([token]));
		if (cache.size >= CACHE_LIMIT) cache.clear();
		cache.set(key, html);
	}
	return html;
}

/**
 * Split markdown into independently rendered top-level blocks.
 *
 * While streaming, unterminated inline syntax is completed first (remend),
 * so partial bold, links or code spans render as they will when finished.
 * Keys are stable per position, and a block's HTML only changes when its
 * own source does, so earlier blocks are not re-rendered as text streams in.
 */
export function toBlocks(source: string, streaming: boolean): Block[] {
	const text = normalizeMath(
		streaming ? completeStreamingTable(remend(source, { linkMode: 'text-only' })) : source
	);
	const tokens = marked.lexer(text);
	// parse() runs extension token walkers (marked-alert); lexer() alone does not.
	const { walkTokens } = marked.defaults;
	if (walkTokens) marked.walkTokens(tokens, walkTokens);
	// marked-footnote always inserts its (possibly empty) list first; it belongs at the end.
	const footnotes = tokens.findIndex((token) => token.type === 'footnotes');
	if (footnotes >= 0) {
		const [list] = tokens.splice(footnotes, 1);
		if ((list as Tokens.Generic).items?.length) tokens.push(list);
	}

	const blocks: Block[] = [];

	for (const token of tokens) {
		if (token.type === 'space') continue;
		const key = String(blocks.length);
		if (token.type === 'code') {
			blocks.push({
				kind: 'code',
				key,
				lang: token.lang ?? '',
				code: token.text,
				closed: !streaming || isClosedFence(token as Tokens.Code)
			});
		} else {
			blocks.push({ kind: 'html', key, html: renderToken(token) });
		}
	}
	return blocks;
}

/** Render inline-only markdown (titles, short labels). */
export function renderInline(source: string): string {
	return purify(marked.parseInline(source) as string);
}
