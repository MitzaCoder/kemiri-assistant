import { afterAll, describe, expect, test } from 'bun:test';
import { asDescription, probeDescription } from './description';
import { createFakeRunner } from '../testing';

describe('asDescription', () => {
	test('needs an id', () => {
		expect(asDescription({ id: 'abc', name: 'Kemiri Assistant', version: '1' })).toEqual({
			id: 'abc',
			name: 'Kemiri Assistant',
			version: '1'
		});
		expect(asDescription({ name: 'Kemiri Assistant' })).toBeNull();
		expect(asDescription({ id: '  ' })).toBeNull();
		expect(asDescription('nope')).toBeNull();
	});

	test('keeps well-shaped routes only', () => {
		const description = asDescription({
			id: 'abc',
			routes: [
				{ url: 'https://a.example', kind: 'tailscale' },
				{ url: 'https://b.example' },
				'bad'
			]
		});
		expect(description?.routes).toEqual([{ url: 'https://a.example', kind: 'tailscale' }]);
	});
});

describe('probeDescription', () => {
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const url = new URL(request.url);
			if (url.pathname !== '/.well-known/kemiri-assistant') {
				return new Response('not found', { status: 404 });
			}
		return Response.json({ id: 'server-1', name: 'Kemiri Assistant', version: '0.0.1' });
		}
	});
	const base = `http://127.0.0.1:${server.port}`;

	afterAll(() => {
		server.stop(true);
	});

	test('reads the description', async () => {
		const result = await probeDescription(base);
		expect(result.ok).toBe(true);
		expect(result.description?.id).toBe('server-1');
	});

	test('refuses an answer without an id', async () => {
		const withoutId = Bun.serve({ port: 0, fetch: () => Response.json({ name: 'Kemiri Assistant' }) });
		try {
			const result = await probeDescription(`http://127.0.0.1:${withoutId.port}`);
			expect(result.ok).toBe(false);
			expect(result.problem).toContain('server id');
		} finally {
			withoutId.stop(true);
		}
	});

	test('refuses a route that does not answer', async () => {
		const result = await probeDescription('http://127.0.0.1:1', { timeoutMs: 300 });
		expect(result.ok).toBe(false);
		expect(result.problem).toContain('did not answer');
	});
});

describe('createFakeRunner sanity', () => {
	test('records commands', async () => {
		const runner = createFakeRunner();
		await runner.run(['echo', 'hi']);
		expect(runner.commands()).toEqual(['echo hi']);
	});
});
