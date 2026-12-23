import { existsSync, mkdtempSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { imageSize, MAX_MEDIA_BYTES, MediaStore } from './media';

function scratch() {
	const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-media-'));
	const file = (name: string, body: Buffer | string) => {
		const p = path.join(dir, name);
		writeFileSync(p, body);
		return p;
	};
	return { dir, file, store: new MediaStore(path.join(dir, 'chats')) };
}

describe('the media store', () => {
	it('keeps a file once for everyone who shows it, until nobody does', async () => {
		const { file, store } = scratch();
		const a = await store.add(file('a.pdf', '%PDF-1.7 same'), 'chat:1', { kinds: 'any' });
		const b = await store.add(file('b.pdf', '%PDF-1.7 same'), 'tickets:9', {
			kinds: 'any',
			name: 'comanda-9.pdf'
		});
		expect(b.media).toBe(a.media);
		expect(b.name).toBe('comanda-9.pdf');
		expect(existsSync(store.pathOf(a.media))).toBe(true);

		await store.release('chat:1');
		expect(store.get(a.media)).toBeDefined();
		await store.release('tickets:9');
		expect(store.get(a.media)).toBeUndefined();
		expect(existsSync(store.pathOf(a.media))).toBe(false);
	});

	it('lets an owner go of some files only', async () => {
		const { file, store } = scratch();
		const one = await store.add(file('1.pdf', '%PDF- one'), 'tickets:1', { kinds: 'any' });
		const two = await store.add(file('2.pdf', '%PDF- two'), 'tickets:1', { kinds: 'any' });
		await store.release('tickets:1', [one.media]);
		expect([store.get(one.media), store.get(two.media)?.media]).toEqual([undefined, two.media]);
	});

	it('claims a kept file for another owner, not a missing one', async () => {
		const { file, store } = scratch();
		const kept = await store.add(file('a.pdf', '%PDF-'), 'chat:1', { kinds: 'any' });
		expect(store.claim(kept.media, 'tickets:2')).toBe(true);
		expect(store.claim('0'.repeat(32), 'tickets:2')).toBe(false);
		await store.release('chat:1');
		expect(store.get(kept.media)).toBeDefined();
	});

	it('takes images and PDFs by their first bytes, not their names', async () => {
		const { file, store } = scratch();
		await expect(store.add(file('fake.png', 'not a png'), 'chat:1')).rejects.toThrow(/not a PNG/);
		await expect(store.add(file('doc.pdf', '%PDF-1.7'), 'chat:1')).rejects.toThrow(/not a PNG/);
		expect((await store.add(file('doc.bin', '%PDF-1.7'), 'chat:1', { kinds: 'any' })).mime).toBe(
			'application/pdf'
		);
		expect((await store.add(file('x.gif', 'GIF89a\x10\x00\x20\x00'), 'chat:1')).mime).toBe(
			'image/gif'
		);
	});

	it('refuses files over 10 MB and what is not a file', async () => {
		const { dir, file, store } = scratch();
		const big = file('big.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
		truncateSync(big, MAX_MEDIA_BYTES + 1);
		await expect(store.add(big, 'chat:1')).rejects.toThrow(/10 MB/);
		await expect(store.add(dir, 'chat:1')).rejects.toThrow(/not a file/);
	});

	it('keeps bytes as it keeps a file, the same bytes once', async () => {
		const { file, store } = scratch();
		const gif = Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1');
		const fromFile = await store.add(file('x.gif', gif), 'chat:1');
		const fromBytes = await store.addBytes(gif, 'chat:2');
		expect(fromBytes).toMatchObject({ media: fromFile.media, mime: 'image/gif', width: 16 });
		await expect(store.addBytes(Buffer.from('%PDF-1.7'), 'chat:1')).rejects.toThrow(/not a PNG/);
		await expect(store.addBytes(Buffer.alloc(MAX_MEDIA_BYTES + 1), 'chat:1')).rejects.toThrow(
			/10 MB/
		);
	});

	it('takes the same bytes added at once once', async () => {
		const { store } = scratch();
		const gif = Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1');
		const [a, b] = await Promise.all([
			store.addBytes(gif, 'chat:1'),
			store.addBytes(gif, 'chat:2')
		]);
		expect(a.media).toBe(b.media);
		expect(store.get(a.media)).toBeDefined();
	});

	it('names downloads safely', async () => {
		const { file, store } = scratch();
		const kept = await store.add(file('a.pdf', '%PDF-'), 'chat:1', {
			kinds: 'any',
			name: '../../etc/pass"wd\n.pdf'
		});
		expect(kept.name).toBe('pass_wd_.pdf');
	});
});

describe('image sizes', () => {
	it('come from PNG, GIF, JPEG and WebP headers', () => {
		const png = Buffer.alloc(24);
		png.writeUInt32BE(800, 16);
		png.writeUInt32BE(600, 20);
		expect(imageSize('image/png', png)).toEqual({ width: 800, height: 600 });

		expect(imageSize('image/gif', Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1'))).toEqual({
			width: 16,
			height: 32
		});

		// SOI, an APP0 segment of 4 bytes, then SOF0 with height 300 and width 400.
		const jpeg = Buffer.from([
			0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 44, 1, 144, 3
		]);
		expect(imageSize('image/jpeg', jpeg)).toEqual({ width: 400, height: 300 });

		const webp = Buffer.alloc(30);
		webp.write('RIFF', 0, 'latin1');
		webp.write('WEBPVP8X', 8, 'latin1');
		webp.writeUIntLE(1279, 24, 3);
		webp.writeUIntLE(719, 27, 3);
		expect(imageSize('image/webp', webp)).toEqual({ width: 1280, height: 720 });

		expect(imageSize('image/png', Buffer.alloc(4))).toBeUndefined();
	});
});
