import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPrivateAddress, proxyFetch, proxyImage, readSecrets, sniffImage } from './proxy';

const PUBLIC = ['93.184.216.34'];
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

function response(body: string, init: ResponseInit = {}): Response {
	return new Response(body, { status: 200, ...init });
}

const approved = new Set(['api.example.com']);

describe('the fetch proxy', () => {
	it('reaches only an approved host, adds the user’s secrets, and strips cookies', async () => {
		let seen: { url: string; headers: Headers; method: string } | undefined;
		const result = await proxyFetch(
			{
				url: 'https://api.example.com/data?x=1',
				method: 'POST',
				headers: { cookie: 'session=secret', 'x-page': 'yes' },
				body: '{"q":1}'
			},
			approved,
			{
				lookupImpl: async () => PUBLIC,
				secrets: () => ({
					'api.example.com': {
						headers: { authorization: 'Bearer token' },
						query: { key: 'secret' }
					}
				}),
				fetchImpl: async (input, init) => {
					seen = {
						url: input instanceof Request ? input.url : String(input),
						headers: new Headers(init?.headers),
						method: init?.method ?? 'GET'
					};
					return response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
				}
			}
		);
		expect(result.status).toBe(200);
		expect(result.body).toBe('{"ok":true}');
		expect(seen?.method).toBe('POST');
		expect(seen?.url).toContain('key=secret');
		expect(seen?.headers.get('authorization')).toBe('Bearer token');
		expect(seen?.headers.get('x-page')).toBe('yes');
		expect(seen?.headers.get('cookie')).toBeNull();
	});

	it('refuses a host the user did not approve', async () => {
		await expect(
			proxyFetch({ url: 'https://evil.example.com/x' }, approved, {
				lookupImpl: async () => PUBLIC
			})
		).rejects.toMatchObject({ code: 'not-approved', host: 'evil.example.com' });
	});

	it('refuses plain http and credentials in the URL', async () => {
		await expect(
			proxyFetch({ url: 'http://api.example.com/x' }, approved, {})
		).rejects.toMatchObject({
			code: 'insecure'
		});
		await expect(
			proxyFetch({ url: 'https://user:pass@api.example.com/x' }, approved, {})
		).rejects.toMatchObject({ code: 'bad-url' });
	});

	it('refuses a host that resolves to a private or loopback address', async () => {
		for (const address of [
			'127.0.0.1',
			'10.0.0.5',
			'169.254.1.1',
			'::1',
			'fd00::1',
			'::ffff:192.168.1.1'
		])
			expect(isPrivateAddress(address), address).toBe(true);
		expect(isPrivateAddress('93.184.216.34')).toBe(false);
		await expect(
			proxyFetch({ url: 'https://api.example.com/x' }, approved, {
				lookupImpl: async () => ['127.0.0.1']
			})
		).rejects.toMatchObject({ code: 'private-address' });
	});

	it('refuses a redirect to another host', async () => {
		await expect(
			proxyFetch({ url: 'https://api.example.com/x' }, approved, {
				lookupImpl: async () => PUBLIC,
				fetchImpl: async () =>
					new Response(null, { status: 302, headers: { location: 'https://evil.example.com/' } })
			})
		).rejects.toMatchObject({ code: 'redirect' });
	});

	it('refuses a response larger than 5 MB', async () => {
		await expect(
			proxyFetch({ url: 'https://api.example.com/x' }, approved, {
				lookupImpl: async () => PUBLIC,
				fetchImpl: async () =>
					response('', { headers: { 'content-length': String(6 * 1024 * 1024) } })
			})
		).rejects.toMatchObject({ code: 'too-large' });
	});

	it('serves the last good response when the upstream fails', async () => {
		const cacheDir = path.join(
			mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-proxy-')),
			'cache'
		);
		let fail = false;
		const deps = {
			lookupImpl: async () => PUBLIC,
			cacheDir,
			fetchImpl: async () => {
				if (fail) throw new Error('offline');
				return response('cached body');
			}
		};
		const first = await proxyFetch({ url: 'https://api.example.com/x' }, approved, deps);
		expect(first.cached).toBe(false);
		fail = true;
		const second = await proxyFetch({ url: 'https://api.example.com/x' }, approved, deps);
		expect(second.cached).toBe(true);
		expect(second.body).toBe('cached body');
	});
});

describe('readSecrets', () => {
	it('keeps only valid hosts and string values', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-secrets-'));
		const file = path.join(dir, 'secrets.json');
		writeFileSync(
			file,
			JSON.stringify({
				'api.example.com': { headers: { a: 'b', n: 1 }, query: { q: 'v' } },
				'not a host': { headers: { a: 'b' } }
			})
		);
		expect(readSecrets(file)).toEqual({
			'api.example.com': { headers: { a: 'b' }, query: { q: 'v' } }
		});
		expect(readSecrets(path.join(dir, 'missing.json'))).toEqual({});
	});
});

describe('sniffImage', () => {
	it('tells the image kinds by their bytes', () => {
		expect(sniffImage(PNG)).toBe('image/png');
		expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
		expect(sniffImage(new Uint8Array([...Buffer.from('GIF89a')]))).toBe('image/gif');
		expect(
			sniffImage(new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')]))
		).toBe('image/webp');
		expect(
			sniffImage(new Uint8Array([0, 0, 0, 0x20, ...Buffer.from('ftypavif'), 0, 0, 0, 0]))
		).toBe('image/avif');
		expect(sniffImage(new Uint8Array([...Buffer.from('<html>')]))).toBeUndefined();
	});
});

describe('the image proxy', () => {
	const approved = new Set(['images.example.com']);

	it('serves an approved image by its bytes, not its header', async () => {
		const image = await proxyImage('https://images.example.com/photo.jpg', approved, {
			lookupImpl: async () => PUBLIC,
			fetchImpl: async () => new Response(PNG, { headers: { 'content-type': 'text/html' } })
		});
		expect(image.mime).toBe('image/png');
		expect(image.body).toEqual(PNG);
		expect(image.cached).toBe(false);
	});

	it('refuses a host the user did not approve', async () => {
		await expect(
			proxyImage('https://evil.example.com/x.png', approved, {
				lookupImpl: async () => PUBLIC
			})
		).rejects.toMatchObject({ code: 'not-approved', host: 'evil.example.com' });
	});

	it('refuses bytes that are not an image, whatever the header says', async () => {
		await expect(
			proxyImage('https://images.example.com/x', approved, {
				lookupImpl: async () => PUBLIC,
				fetchImpl: async () => new Response('<html>', { headers: { 'content-type': 'image/png' } })
			})
		).rejects.toMatchObject({ code: 'not-image' });
	});

	it('refuses a private address and a cross-host redirect', async () => {
		await expect(
			proxyImage('https://images.example.com/x.png', approved, {
				lookupImpl: async () => ['127.0.0.1']
			})
		).rejects.toMatchObject({ code: 'private-address' });
		await expect(
			proxyImage('https://images.example.com/x.png', approved, {
				lookupImpl: async () => PUBLIC,
				fetchImpl: async () =>
					new Response(null, {
						status: 302,
						headers: { location: 'https://evil.example.com/x.png' }
					})
			})
		).rejects.toMatchObject({ code: 'redirect' });
	});

	it('refuses an image over 10 MB', async () => {
		await expect(
			proxyImage('https://images.example.com/x.png', approved, {
				lookupImpl: async () => PUBLIC,
				fetchImpl: async () =>
					new Response('', { headers: { 'content-length': String(11 * 1024 * 1024) } })
			})
		).rejects.toMatchObject({ code: 'too-large' });
	});

	it('serves the cached image when the upstream fails', async () => {
		const cacheDir = path.join(
			mkdtempSync(path.join(tmpdir(), 'kemiri-assistant-image-')),
			'cache'
		);
		let fail = false;
		const deps = {
			lookupImpl: async () => PUBLIC,
			cacheDir,
			fetchImpl: async () => {
				if (fail) throw new Error('offline');
				return new Response(PNG);
			}
		};
		const first = await proxyImage('https://images.example.com/photo.png', approved, deps);
		expect(first.cached).toBe(false);
		fail = true;
		const second = await proxyImage('https://images.example.com/photo.png', approved, deps);
		expect(second.cached).toBe(true);
		expect(second.mime).toBe('image/png');
		expect(second.body).toEqual(PNG);
	});
});
