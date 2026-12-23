import { expect, test, vi } from 'vitest';
import { createServer } from 'node:http';
import { localAddress, modelUrl, localRequest, listModels, testModel } from './local-inference';

test('private addresses, service names, Tailscale, local IPv6 and mapped addresses', async () => {
	for (const [name, ip] of Object.entries({
		'gpu-box': '10.0.0.1',
		'server.local': '192.168.0.2',
		ollama: '172.31.0.1',
		'gpu.tail.ts.net': '100.100.1.1',
		localhost: '::1',
		private: 'fd12::3',
		mapped: '::ffff:127.0.0.1'
	}))
		expect(await localAddress(name, async () => [ip])).toBe(ip);
	expect(modelUrl('http://[fd00::1]:8080')).toBe('http://[fd00::1]:8080/v1');
});
test('rejects invalid addresses, public answers and DNS changes', async () => {
	expect(() => modelUrl('not a url')).toThrow();
	const lookup = vi.fn().mockResolvedValueOnce(['10.0.0.1']).mockResolvedValueOnce(['8.8.8.8']);
	expect(await localAddress('gpu', lookup)).toBe('10.0.0.1');
	await expect(localAddress('gpu', lookup)).rejects.toThrow('public');
	for (const ip of ['100.128.0.1', '::ffff:8.8.8.8', '2001:4860::1', '169.254.169.254'])
		await expect(localAddress('gpu', async () => ['127.0.0.1', ip])).rejects.toThrow('public');
});
test('a protected server gets a bearer key and redirects are not followed', async () => {
	const server = createServer((req, res) => {
		if (req.url !== '/v1/models') return res.writeHead(302, { Location: '/v1/models' }).end();
		if (req.headers.authorization !== 'Bearer private') return res.writeHead(401).end();
		res.end(JSON.stringify({ data: [{ id: 'chat:7b' }] }));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw Error();
		const base = `http://localhost:${addr.port}/v1`;
		await expect(localRequest(base, '!command')).rejects.toThrow('key');
		await expect(listModels(await localRequest(base, ''), '/v1')).rejects.toThrow('key');
		const request = await localRequest(base, 'private');
		expect(await listModels(request, '/v1')).toEqual([{ id: 'chat:7b' }]);
		await expect(request('/redirect')).rejects.toThrow();
	} finally {
		server.close();
	}
});
const stream = () =>
	new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
test('Ollama uses allocated context and vision, not the training limit', async () => {
	const request = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json({ capabilities: ['vision'], model_info: { 'llama.context_length': 131072 } })
		)
		.mockResolvedValueOnce(stream())
		.mockResolvedValueOnce(Response.json({ models: [{ name: 'a:latest', context_length: 4096 }] }));
	expect(await testModel(request, '/v1', { id: 'a' })).toEqual({
		id: 'a',
		context: 4096,
		images: true
	});
	expect(request).toHaveBeenCalledWith(
		'/v1/chat/completions',
		expect.objectContaining({ stream: true, model: 'a' })
	);
});
test('llama.cpp prefers loaded slot context, then the model list', async () => {
	for (const props of [
		{ default_generation_settings: { n_ctx: 8192 }, modalities: { vision: false } },
		null
	]) {
		const request = vi
			.fn()
			.mockResolvedValueOnce(Response.json(null))
			.mockResolvedValueOnce(stream())
			.mockResolvedValueOnce(Response.json(props));
		expect(
			await testModel(request, '/v1', {
				id: 'a',
				context_length: 32768,
				architecture: { input_modalities: ['image'] }
			})
		).toEqual({ id: 'a', context: props ? 8192 : 32768, images: !props });
	}
});
test('setup leaves room for reasoning but still requires a visible answer', async () => {
	const reasoning = 'data: {"choices":[{"delta":{"reasoning_content":"..."}}]}\n\n';
	const request = async (path: string, body?: { max_tokens?: number }) => {
		if (path !== '/v1/chat/completions') return Response.json(null);
		const answer = (body?.max_tokens ?? 0) > 200 ? await stream().text() : 'data: [DONE]\n\n';
		return new Response(reasoning.repeat(200) + answer);
	};
	await expect(testModel(request, '/v1', { id: 'a' })).resolves.toMatchObject({ id: 'a' });
	await expect(
		testModel((path) => request(path, { max_tokens: 32 }), '/v1', { id: 'a' })
	).rejects.toThrow('stream');
});
test('a listing without a streamed answer cannot connect', async () => {
	const request = vi
		.fn()
		.mockResolvedValueOnce(Response.json(null))
		.mockResolvedValueOnce(Response.json({ choices: [] }));
	await expect(testModel(request, '/v1', { id: 'a' })).rejects.toThrow('stream');
});
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveLocalModel } from './local-model';

test('add, correct, select and remove local models without losing other providers', () => {
	const dir = mkdtempSync(join(tmpdir(), 'kemiri-model-'));
	try {
		const file = join(dir, 'models.json');
		const settings = join(dir, 'settings.json');
		writeFileSync(file, JSON.stringify({ providers: { other: {} } }));
		writeFileSync(
			settings,
			JSON.stringify({ enabledModels: ['other/*'], compaction: { reserveTokens: 32768 } })
		);
		const first = { id: 'a', images: true, context: 32768 },
			second = { id: 'b', images: false, context: 8192 };
		const connection = { baseUrl: 'http://localhost/v1', key: 'private', replace: false };
		saveLocalModel(dir, 'connect', first, connection);
		const result = saveLocalModel(dir, 'connect', second, connection);
		expect(result.allowed).toEqual([first, second]);
		expect(result.selected).toBe('a');
		expect(JSON.stringify(result)).not.toContain('private');
		expect(saveLocalModel(dir, 'default', second).selected).toBe('b');
		const corrected = { ...first, images: false, context: 131072 };
		expect(saveLocalModel(dir, 'edit', corrected).allowed).toEqual([corrected, second]);
		expect(JSON.parse(readFileSync(settings, 'utf8'))).toMatchObject({
			enabledModels: ['other/*', 'kemiri-local/a', 'kemiri-local/b'],
			defaultModel: 'b',
			compaction: { reserveTokens: 2048 }
		});
		expect(JSON.parse(readFileSync(file, 'utf8')).providers.other).toEqual({});
		expect(saveLocalModel(dir, 'remove', second).selected).toBe('a');
		expect(() => saveLocalModel(dir, 'remove', first)).toThrow();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
