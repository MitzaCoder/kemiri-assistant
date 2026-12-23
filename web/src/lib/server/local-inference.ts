import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { Readable } from 'node:stream';

const network = new BlockList();
network.addSubnet('127.0.0.0', 8);
network.addSubnet('10.0.0.0', 8);
network.addSubnet('172.16.0.0', 12);
network.addSubnet('192.168.0.0', 16);
network.addSubnet('100.64.0.0', 10);
network.addAddress('::1', 'ipv6');
network.addSubnet('fc00::', 7, 'ipv6');

export function modelUrl(address: string) {
	const url = new URL(address);
	if (
		!['http:', 'https:'].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw Error('address');
	return url.origin + (url.pathname === '/' ? '/v1' : url.pathname.replace(/\/+$/, ''));
}

export async function localAddress(
	host: string,
	resolve = async (name: string) => (await lookup(name, { all: true })).map((x) => x.address)
) {
	const ips = isIP(host) ? [host] : await resolve(host);
	if (!ips.length || !ips.every((ip) => network.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')))
		throw Error('public');
	return ips.find((ip) => isIP(ip) === 4) ?? ips[0];
}

export type ModelRequest = (path: string, body?: object) => Promise<Response>;

// Resolve once per test. Connect to the checked IP, preserving Host and TLS
// verification. Never follow redirects, including on metadata endpoints.
export async function localRequest(baseUrl: string, key: string): Promise<ModelRequest> {
	if (/^!|[$\s]/.test(key)) throw Error('key'); // Pi interprets ! and $ in keys.
	const url = new URL(baseUrl);
	const host = url.hostname.replace(/^\[|\]$/g, '');
	const ip = await localAddress(host);
	const send = url.protocol === 'https:' ? https : http;
	return (path, body) =>
		new Promise((resolve, reject) => {
			const req = send(
				{
					hostname: ip,
					port: url.port || undefined,
					servername: isIP(host) ? undefined : host,
					agent: false,
					path,
					method: body ? 'POST' : 'GET',
					headers: {
						host: url.host,
						...(key ? { Authorization: `Bearer ${key}` } : {}),
						...(body ? { 'Content-Type': 'application/json' } : {})
					},
					signal: AbortSignal.timeout(path.endsWith('/chat/completions') ? 120000 : 8000)
				},
				(res) => {
					if (res.statusCode !== 200) {
						res.resume();
						reject(Error([401, 403].includes(res.statusCode ?? 0) ? 'key' : 'address'));
						return;
					}
					resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>));
				}
			);
			req.on('error', reject);
			req.end(body ? JSON.stringify(body) : undefined);
		});
}

interface ListedModel {
	id: string;
	context_length?: number;
	architecture?: { input_modalities?: string[] };
}
export async function listModels(request: ModelRequest, path: string) {
	const response = await request(path + '/models');
	const { data } = (await response.json()) as { data: ListedModel[] };
	const models = data.filter((m) => typeof m?.id === 'string' && /^[a-zA-Z0-9._:/+-]+$/.test(m.id));
	if (!models.length) throw Error('empty');
	return models;
}

async function checkStream(request: ModelRequest, path: string, id: string) {
	const result = await request(path + '/chat/completions', {
		model: id,
		stream: true,
		// Reasoning counts against this budget. Cancel as soon as visible text arrives.
		max_tokens: 1024,
		messages: [{ role: 'user', content: 'Reply with OK.' }]
	});
	const reader = result.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader) throw Error('stream');
	let pending = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			pending += value ?? '';
			const lines = pending.split('\n');
			pending = done ? '' : lines.pop()!;
			for (const line of lines) {
				if (!line.startsWith('data:')) continue;
				const data = line.slice(5).trim();
				if (data === '[DONE]') throw Error('stream');
				const delta = JSON.parse(data).choices?.[0]?.delta;
				if (typeof delta?.content === 'string' && delta.content.trim()) return;
			}
			if (done) throw Error('stream');
		}
	} finally {
		await reader.cancel();
	}
}

export function validContext(n: unknown): n is number {
	return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}

export async function testModel(request: ModelRequest, path: string, model: ListedModel) {
	const id = model.id;
	const prefix = path.replace(/\/v1$/, '');
	const meta = async (route: string, body?: object) =>
		request(prefix + route, body)
			.then((r) => r.json())
			.catch(() => null);
	const show = await meta('/api/show', { model: id });
	if (show?.remote_host || show?.remote_model || id.endsWith(':cloud')) throw Error('public');
	try {
		await checkStream(request, path, id);
	} catch (err) {
		throw Error(err instanceof Error && err.message === 'key' ? 'key' : 'stream', { cause: err });
	}
	// Query after inference: a configured maximum isn't the live allocation.
	const ollama = Array.isArray(show?.capabilities) || show?.model_info;
	const running = ollama
		? (await meta('/api/ps'))?.models?.find((m: { name: string; model: string }) =>
				[id, id + ':latest'].some((name) => name === m.name || name === m.model)
			)
		: null;
	const props = ollama ? null : await meta('/props?model=' + encodeURIComponent(id));
	const context = [
		running?.context_length,
		props?.default_generation_settings?.n_ctx,
		model.context_length
	].find(validContext);
	const images =
		show?.capabilities?.includes('vision') ??
		props?.modalities?.vision ??
		model.architecture?.input_modalities?.includes('image');
	return { id, context: validContext(context) ? context : undefined, images: images === true };
}
