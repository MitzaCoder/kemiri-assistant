import {
	CalendarClock,
	FilePenLine,
	FilePlus,
	FileText,
	FolderSearch,
	FolderTree,
	Search,
	Terminal,
	Wrench
} from '@lucide/svelte';
import type { ImageContent, TextContent } from '#lib/pi/types';

type Args = Record<string, unknown>;

const str = (value: unknown) => (typeof value === 'string' ? value : undefined);

export const toolIcons: Record<string, typeof Terminal> = {
	bash: Terminal,
	read: FileText,
	edit: FilePenLine,
	write: FilePlus,
	grep: Search,
	find: FolderSearch,
	ls: FolderTree,
	schedule_task: CalendarClock,
	list_tasks: CalendarClock,
	update_task: CalendarClock,
	delete_task: CalendarClock,
	run_task: CalendarClock
};

/** Tools whose `prompt` argument is a task prompt, shown rendered rather than as JSON. */
export const TASK_EDIT_TOOLS = new Set(['schedule_task', 'update_task']);

export function toolIcon(name: string) {
	return toolIcons[name] ?? Wrench;
}

/** Shorten absolute paths inside the workspace or home directory. */
export function shortPath(path: string, cwd?: string): string {
	if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
	return path.replace(/^\/home\/[^/]+\//, '~/');
}

/** One-line description of a tool call for its collapsed header. */
export function toolSummary(name: string, args: Args, cwd?: string): string {
	switch (name) {
		case 'bash':
			return str(args.command)?.split('\n')[0] ?? '';
		case 'read': {
			const path = shortPath(str(args.path) ?? '', cwd);
			const offset = typeof args.offset === 'number' ? args.offset : undefined;
			const limit = typeof args.limit === 'number' ? args.limit : undefined;
			if (offset === undefined && limit === undefined) return path;
			const from = offset ?? 1;
			return `${path}:${from}${limit ? `–${from + limit - 1}` : ''}`;
		}
		case 'edit':
		case 'write':
		case 'ls':
			return shortPath(str(args.path) ?? '', cwd);
		case 'grep':
		case 'find': {
			const pattern = str(args.pattern) ?? '';
			const path = str(args.path);
			return path ? `${pattern}  in ${shortPath(path, cwd)}` : pattern;
		}
		case 'update_task':
			return str(args.title) ?? str(args.id) ?? '';
		default: {
			const first = Object.values(args).find((v) => typeof v === 'string');
			return typeof first === 'string' ? first.split('\n')[0] : '';
		}
	}
}

const EXT_LANG: Record<string, string> = {
	ts: 'typescript',
	tsx: 'tsx',
	js: 'javascript',
	mjs: 'javascript',
	cjs: 'javascript',
	jsx: 'jsx',
	svelte: 'svelte',
	py: 'python',
	rs: 'rust',
	go: 'go',
	nix: 'nix',
	sh: 'bash',
	bash: 'bash',
	fish: 'fish',
	zsh: 'bash',
	md: 'markdown',
	json: 'json',
	jsonl: 'json',
	yaml: 'yaml',
	yml: 'yaml',
	toml: 'toml',
	html: 'html',
	css: 'css',
	scss: 'scss',
	sql: 'sql',
	java: 'java',
	kt: 'kotlin',
	swift: 'swift',
	c: 'c',
	h: 'c',
	cpp: 'cpp',
	lua: 'lua',
	dart: 'dart',
	typ: 'typst',
	xml: 'xml',
	dockerfile: 'dockerfile'
};

export function langFromPath(path: string | undefined): string {
	if (!path) return 'plaintext';
	const base = path.split('/').pop()?.toLowerCase() ?? '';
	if (base === 'dockerfile') return 'dockerfile';
	if (base === 'makefile') return 'makefile';
	return EXT_LANG[base.split('.').pop() ?? ''] ?? 'plaintext';
}

export function resultText(content: (TextContent | ImageContent)[] | undefined): string {
	return (content ?? [])
		.filter((c) => c.type === 'text')
		.map((c) => c.text)
		.join('\n');
}

export function resultImages(content: (TextContent | ImageContent)[] | undefined): ImageContent[] {
	return (content ?? []).filter((c) => c.type === 'image');
}

/**
 * Split off the bracketed truncation notice pi's read and bash tools append
 * (e.g. `[Showing lines 1-200 of 900. Use offset=201 to continue.]`).
 */
export function splitNotice(text: string): { body: string; notice?: string } {
	const match = /\n\n\[([^\]\n]+)\]\s*$/.exec(text);
	if (!match) return { body: text };
	return { body: text.slice(0, match.index), notice: match[1] };
}
