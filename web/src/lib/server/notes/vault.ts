import { grantedText } from '../granted-files';
import { lstat, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { toolRoots } from '../pi/box';
import type { Note, NoteSummary } from '#lib/notes/types';
import { linkedPaths, rewriteWikilinks, splitFrontmatter } from './markdown';

/**
 * The Obsidian vault the `personal-notes` skill writes to, read-only.
 * Hidden entries (`.obsidian`, `.trash`, `.jj`) and symlinks are skipped, so
 * nothing outside the vault's own markdown can be read.
 */
export let vault = toolRoots.notes;

/** The names chats use for the vault: its path, and the `~/` form when it is under home. */
export const vaultRoots: string[] = [];
export function useVault(folder: string) {
	vault = toolRoots.notes = folder;
	process.env.KEMIRI_ASSISTANT_NOTES = folder;
	vaultRoots.splice(0, vaultRoots.length, vault);
	if (vault.startsWith(`${os.homedir()}/`)) vaultRoots.push(`~${vault.slice(os.homedir().length)}`);
}
useVault(vault);

/** A note path as the API takes it: vault-relative, `/`-separated, without `.md`. */
export const NotePath = v.pipe(
	v.string(),
	v.maxLength(1000),
	v.check((p) =>
		p.split('/').every((segment) => segment && !segment.startsWith('.') && !segment.includes('\0'))
	)
);

function summary(notePath: string, modified: number): NoteSummary {
	const slash = notePath.lastIndexOf('/');
	return {
		path: notePath,
		title: notePath.slice(slash + 1),
		folder: slash < 0 ? '' : notePath.slice(0, slash),
		modified
	};
}

async function walk(dir: string, rel: string, out: NoteSummary[]) {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue;
		const relPath = rel ? `${rel}/${entry.name}` : entry.name;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) await walk(full, relPath, out);
		else if (entry.isFile() && entry.name.endsWith('.md'))
			out.push(summary(relPath.slice(0, -3), Math.round((await lstat(full)).mtimeMs)));
	}
}

/** Every note, most recently changed first; none if there is no vault. */
export async function listNotes(): Promise<NoteSummary[]> {
	const notes: NoteSummary[] = [];
	try {
		await walk(vault, '', notes);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
	}
	return notes.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
}

function fileOf(notePath: string): string {
	const file = path.join(vault, `${notePath}.md`);
	const rel = path.relative(vault, file);
	if (rel.startsWith('..') || path.isAbsolute(rel)) error(404, 'Note not found');
	return file;
}

async function readText(notePath: string): Promise<string | undefined> {
	const file = fileOf(notePath);
	const stats = await lstat(file).catch(() => undefined);
	return stats?.isFile() ? grantedText(file) : undefined;
}

/** Every note as `readNote` gives it, most recently changed first, reading each file once. */
export async function readAllNotes(): Promise<Note[]> {
	const notes = await listNotes();
	const paths = notes.map((n) => n.path);
	const texts = await Promise.all(notes.map((n) => readText(n.path)));
	const links = notes.map((n, i) => {
		const text = texts[i];
		return text === undefined ? new Set<string>() : linkedPaths(text, n.path, paths);
	});
	return notes.flatMap((note, i) => {
		const text = texts[i];
		if (text === undefined) return [];
		const { properties, body } = splitFrontmatter(text);
		const backlinks = notes.filter((other, j) => j !== i && links[j].has(note.path));
		return [{ ...note, properties, body: rewriteWikilinks(body, note.path, paths), backlinks }];
	});
}

/** A note with its properties, its wikilinks resolved and the notes linking to it; a 404 if missing. */
export async function readNote(notePath: string): Promise<Note> {
	const notes = await listNotes();
	const note = notes.find((n) => n.path === notePath);
	const text = note && (await readText(notePath));
	if (!note || text === undefined) error(404, 'Note not found');

	const paths = notes.map((n) => n.path);
	const { properties, body } = splitFrontmatter(text);
	const backlinks: NoteSummary[] = [];
	for (const other of notes) {
		if (other.path === notePath) continue;
		const otherText = await readText(other.path);
		if (otherText && linkedPaths(otherText, other.path, paths).has(notePath)) backlinks.push(other);
	}
	return { ...note, properties, body: rewriteWikilinks(body, notePath, paths), backlinks };
}
