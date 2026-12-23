import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { open, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { MediaFile } from '#lib/media';
import { current, openAppDatabase } from '#lib/server/apps/sqlite';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * Files shown in chats: images the agent shows (`show_image`), screenshots
 * and PDFs that cards bring (`file` in a widget, see "Widgets" in the
 * README). Each is copied in, named by its content's hash, and kept while a
 * chat or an app owns it: owners are `chat:<id>` and `<app>:<key>`. Only
 * images and PDFs are taken, told by their first bytes, not their names.
 * Files are served same-origin at `/api/media/<id>`, so a page shows them
 * without loading anything from elsewhere.
 */

export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

/** What a caller accepts: images only, or PDFs too. */
export type MediaKinds = 'image' | 'any';

const KINDS: readonly { mime: string; image: boolean; test: (head: Buffer) => boolean }[] = [
	{
		mime: 'image/png',
		image: true,
		test: (h) =>
			h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
	},
	{ mime: 'image/jpeg', image: true, test: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
	{ mime: 'image/gif', image: true, test: (h) => /^GIF8[79]a/.test(h.toString('latin1', 0, 6)) },
	{
		mime: 'image/webp',
		image: true,
		test: (h) => h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WEBP'
	},
	{ mime: 'application/pdf', image: false, test: (h) => h.toString('latin1', 0, 5) === '%PDF-' }
];

/** Width and height from an image's header; undefined when it cannot be told. */
export function imageSize(mime: string, h: Buffer): { width: number; height: number } | undefined {
	switch (mime) {
		case 'image/png':
			return h.length >= 24 ? { width: h.readUInt32BE(16), height: h.readUInt32BE(20) } : undefined;
		case 'image/gif':
			return h.length >= 10 ? { width: h.readUInt16LE(6), height: h.readUInt16LE(8) } : undefined;
		case 'image/webp': {
			const chunk = h.toString('latin1', 12, 16);
			if (chunk === 'VP8X' && h.length >= 30)
				return { width: 1 + h.readUIntLE(24, 3), height: 1 + h.readUIntLE(27, 3) };
			if (chunk === 'VP8 ' && h.length >= 30)
				return { width: h.readUInt16LE(26) & 0x3fff, height: h.readUInt16LE(28) & 0x3fff };
			if (chunk === 'VP8L' && h.length >= 25) {
				const bits = h.readUInt32LE(21);
				return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
			}
			return undefined;
		}
		case 'image/jpeg': {
			// The first start-of-frame marker has the size.
			for (let i = 2; i + 9 < h.length;) {
				if (h[i] !== 0xff) return undefined;
				const marker = h[i + 1];
				if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
					return { width: h.readUInt16BE(i + 7), height: h.readUInt16BE(i + 5) };
				i += 2 + h.readUInt16BE(i + 2);
			}
			return undefined;
		}
		default:
			return undefined;
	}
}

/** A file name fit for a download: its last part, with nothing odd in it. */
function cleanName(name: string, mime: string): string {
	const base = path
		.basename(name)
		.replace(/[^\p{L}\p{N}._ -]+/gu, '_')
		.slice(0, 100);
	const ext = {
		'image/png': 'png',
		'image/jpeg': 'jpg',
		'image/gif': 'gif',
		'image/webp': 'webp',
		'application/pdf': 'pdf'
	}[mime];
	return base && !base.startsWith('.') ? base : `file.${ext}`;
}

export const MIGRATIONS = [
	`CREATE TABLE media (
		id TEXT PRIMARY KEY,
		mime TEXT NOT NULL,
		size INTEGER NOT NULL,
		name TEXT NOT NULL,
		width INTEGER,
		height INTEGER,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE media_owner (
		id TEXT NOT NULL REFERENCES media (id) ON DELETE CASCADE,
		owner TEXT NOT NULL,
		PRIMARY KEY (id, owner)
	);
	CREATE INDEX media_owner_owner ON media_owner (owner);`
];

type Row = {
	id: string;
	mime: string;
	size: number;
	name: string;
	width: number | null;
	height: number | null;
};

const fileOf = (row: Row): MediaFile => ({
	media: row.id,
	mime: row.mime,
	size: row.size,
	name: row.name,
	...(row.width && row.height ? { width: row.width, height: row.height } : {})
});

export class MediaStore {
	private readonly db: Database.Database;
	private readonly files: string;

	/** `dir` holds the index (`media.db`) and the files (`media/`). */
	constructor(readonly dir: string) {
		this.db = openAppDatabase(path.join(dir, 'media.db'), MIGRATIONS);
		this.files = path.join(dir, 'media');
		mkdirSync(this.files, { recursive: true });
	}

	/** Where a stored file is on disk. */
	pathOf(id: string): string {
		return path.join(this.files, id);
	}

	/**
	 * Copies a local file in for `owner` and returns it as cards carry it.
	 * Throws on a missing or too big file, and on one that is not an image
	 * (or, with `kinds: 'any'`, a PDF).
	 */
	async add(
		file: string,
		owner: string,
		opts: { kinds?: MediaKinds; name?: string } = {}
	): Promise<MediaFile> {
		const info = await stat(file);
		if (!info.isFile()) throw new Error(`${file} is not a file.`);
		if (info.size > MAX_MEDIA_BYTES)
			throw new Error(
				`${file} is ${Math.round(info.size / 1e6)} MB, more than the 10 MB shown in a chat.`
			);
		const handle = await open(file, 'r');
		let body: Buffer;
		try {
			body = await handle.readFile();
		} finally {
			await handle.close();
		}
		return this.put(body, owner, { ...opts, name: opts.name ?? file, what: path.basename(file) });
	}

	/**
	 * Keeps bytes for `owner`, as `add` does a file: an image a message
	 * carried inline, say. Throws on too many bytes and on what is not an
	 * image (or a PDF).
	 */
	async addBytes(
		body: Buffer,
		owner: string,
		opts: { kinds?: MediaKinds; name?: string } = {}
	): Promise<MediaFile> {
		if (body.length > MAX_MEDIA_BYTES)
			throw new Error(`That is ${Math.round(body.length / 1e6)} MB, more than the 10 MB kept.`);
		return this.put(body, owner, { ...opts, what: 'That' });
	}

	private async put(
		body: Buffer,
		owner: string,
		opts: { kinds?: MediaKinds; name?: string; what: string }
	): Promise<MediaFile> {
		const head = body.subarray(0, 64 * 1024);
		const kind = KINDS.find((k) => k.test(head));
		if (!kind || (opts.kinds !== 'any' && !kind.image))
			throw new Error(
				`${opts.what} is not ${opts.kinds === 'any' ? 'an image (PNG, JPEG, WebP, GIF) or a PDF' : 'a PNG, JPEG, WebP or GIF image'}.`
			);
		const id = createHash('sha256').update(body).digest('hex').slice(0, 32);
		let row = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Row | undefined;
		if (!row) {
			await writeFile(this.pathOf(id), body);
			const size = kind.image ? imageSize(kind.mime, head) : undefined;
			// Another add of the same bytes may be between its own select and
			// insert: ignore the conflict and read whichever row won.
			this.db
				.prepare(
					'INSERT OR IGNORE INTO media (id, mime, size, name, width, height, created_at) VALUES (@id, @mime, @size, @name, @width, @height, @created)'
				)
				.run({
					id,
					mime: kind.mime,
					size: body.length,
					name: cleanName(opts.name ?? '', kind.mime),
					width: size?.width ?? null,
					height: size?.height ?? null,
					created: Date.now()
				});
			row = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Row;
		}
		this.claim(id, owner);
		return fileOf(opts.name ? { ...row, name: cleanName(opts.name, row.mime) } : row);
	}

	/** Makes `owner` keep a stored file too; false when there is no such file. */
	claim(id: string, owner: string): boolean {
		if (!this.get(id)) return false;
		this.db.prepare('INSERT OR IGNORE INTO media_owner (id, owner) VALUES (?, ?)').run(id, owner);
		return true;
	}

	get(id: string): MediaFile | undefined {
		const row = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Row | undefined;
		return row && fileOf(row);
	}

	/** `owner` lets go of its files; those nobody keeps any more are deleted. */
	async release(owner: string, ids?: readonly string[]): Promise<void> {
		const orphans = this.db.transaction(() => {
			if (ids) {
				const drop = this.db.prepare('DELETE FROM media_owner WHERE owner = ? AND id = ?');
				for (const id of ids) drop.run(owner, id);
			} else this.db.prepare('DELETE FROM media_owner WHERE owner = ?').run(owner);
			const gone = this.db
				.prepare('SELECT id FROM media WHERE id NOT IN (SELECT id FROM media_owner)')
				.all() as { id: string }[];
			this.db.prepare('DELETE FROM media WHERE id NOT IN (SELECT id FROM media_owner)').run();
			return gone.map((g) => g.id);
		})();
		await Promise.all(orphans.map((id) => rm(this.pathOf(id), { force: true })));
	}

	close() {
		this.db.close();
	}
}

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const kept = globalThis as typeof globalThis & { __kemiriAssistantMedia?: MediaStore };

/** The box's media store, in `dir` (the chats' directory). */
export function mediaStore(dir: string): MediaStore {
	const store = current(kept.__kemiriAssistantMedia, MediaStore, dir);
	kept.__kemiriAssistantMedia = store;
	return store;
}
