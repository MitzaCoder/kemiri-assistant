import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/** A dataset's version from what it holds: the same data, the same version. */
export function versionOf(value: unknown): string {
	return createHash('sha1').update(JSON.stringify(value)).digest('base64url').slice(0, 20);
}

/** A file's revision: its size and last change; undefined when it is not there. */
export async function fileRevision(file: string): Promise<string | undefined> {
	const info = await stat(file).catch(() => undefined);
	return info?.isFile() ? `${info.size}-${Math.round(info.mtimeMs)}` : undefined;
}

/**
 * The files under `dir` with `ext`, as their path, size and last change,
 * sorted: what changes when one is written, added or deleted, without
 * reading any. Empty when there is no such directory.
 */
export async function filesState(dir: string, ext: string): Promise<[string, number, number][]> {
	const out: [string, number, number][] = [];
	async function walk(at: string) {
		let entries;
		try {
			entries = await readdir(at, { withFileTypes: true });
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
			throw err;
		}
		for (const entry of entries) {
			const full = path.join(at, entry.name);
			if (entry.isDirectory()) await walk(full);
			else if (entry.isFile() && entry.name.endsWith(ext)) {
				const info = await stat(full).catch(() => undefined);
				if (info) out.push([path.relative(dir, full), info.size, Math.round(info.mtimeMs)]);
			}
		}
	}
	await walk(dir);
	return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
