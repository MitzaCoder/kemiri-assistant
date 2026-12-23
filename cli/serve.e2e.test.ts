/**
 * `kemiri-assistant serve` end to end, without Tailscale: a real production build (a
 * tiny server standing in for one), the real readiness probe, a real signal
 * and a real exit. The Tailscale half is unit-tested with a fake tailscale.
 */
import { describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir, writeFileAt } from './testing';

const hasNode = Bun.which('node') !== null;
const serveTest = hasNode ? test : test.skip;

const buildSource = `exports.handler = (request, response) => {
	if (request.url === '/scheme') {
		response.end(JSON.stringify(request.headers));
		return;
	}
	if (request.url === '/.well-known/kemiri-assistant') {
		response.writeHead(200, { 'content-type': 'application/json' });
		response.end(JSON.stringify({ id: 'e2e-server', name: 'Kemiri Assistant', version: '0.0.1' }));
		return;
	}
	response.writeHead(404);
	response.end('not found');
};
`;

async function freePort(): Promise<number> {
	const server = Bun.serve({ port: 0, fetch: () => new Response('') });
	const port = server.port;
	server.stop(true);
	return port;
}

async function setup(): Promise<{ root: string; port: number }> {
	const root = await tempDir('kemiri-assistant-serve-');
	const port = await freePort();
	await writeFileAt(join(root, 'web', 'build', 'handler.js'), buildSource);
	for (const path of ['server.mjs', 'src/lib/server/pairing/routes.ts']) {
		await writeFileAt(join(root, 'web', path), await Bun.file(join(import.meta.dir, '../web', path)).text());
	}
	await writeFileAt(join(root, 'web', 'local.db'), '');
	await mkdir(join(root, 'web', 'node_modules'), { recursive: true });
	await writeFileAt(
		join(root, 'web', '.env'),
		`KEMIRI_ASSISTANT_PUBLIC_URLS="https://assistant.test,http://127.0.0.1:${port}"\nBETTER_AUTH_SECRET="${'a'.repeat(40)}"\n`
	);
	return { root, port };
}

describe('kemiri-assistant serve', () => {
	serveTest(
		'starts the production server on loopback, answers its description, and stops on SIGTERM',
		async () => {
			const { root, port } = await setup();
			const bun = Bun.which('bun')!;
			const child = Bun.spawn([bun, 'cli/kemiri-assistant.ts', 'serve', '--port', String(port)], {
				cwd: join(import.meta.dir, '..'),
				env: { ...process.env, KEMIRI_ASSISTANT_ROOT: root },
				stdin: 'ignore',
				stdout: 'pipe',
				stderr: 'pipe'
			});

			const reader = child.stdout.getReader();
			const decoder = new TextDecoder();
			let output = '';
			const ready = new Promise<void>(async (resolve, reject) => {
				const timeout = setTimeout(
					() => reject(new Error(`never became ready:\n${output}`)),
					20_000
				);
				try {
					for (;;) {
						const { value, done } = await reader.read();
						if (done) break;
						output += decoder.decode(value);
						if (output.includes('Kemiri Assistant is serving on')) {
							clearTimeout(timeout);
							resolve();
							return;
						}
					}
				} catch (error) {
					clearTimeout(timeout);
					reject(error);
				}
			});

			try {
				await ready;
				const response = await fetch(`http://127.0.0.1:${port}/.well-known/kemiri-assistant`, {
					headers: { 'x-forwarded-proto': 'https' }
				});
				expect(response.ok).toBe(true);
				expect((await response.json()).id).toBe('e2e-server');

				const direct = `http://127.0.0.1:${port}`;
				const proxied = 'https://assistant.test';
				for (const address of [direct, proxied]) {
					const url = new URL(address);
					const headers = {
						host: url.host,
						origin: address,
						forwarded: 'host=unknown.test',
						'x-forwarded-host': 'unknown.test',
						'x-forwarded-for': '192.0.2.1',
						'x-forwarded-proto': address === direct ? 'https' : 'http'
					};
					const accepted = await fetch(`${direct}/scheme`, { headers });
					expect(accepted.status).toBe(200);
					const seen = await accepted.json();
					expect(seen['x-forwarded-proto']).toBe(url.protocol.slice(0, -1));
					expect(seen.forwarded).toBeUndefined();
					expect(seen['x-forwarded-host']).toBeUndefined();
					expect(seen['x-forwarded-for']).toBe('127.0.0.1');
					for (const invalid of [{ host: 'unknown.test' }, { origin: address === direct ? proxied : direct }, { origin: 'null' }]) {
						const refused = await fetch(`${direct}/scheme`, { headers: { ...headers, ...invalid } });
						expect(refused.status).toBe(403);
					}
				}

				child.kill('SIGTERM');
				const code = await child.exited;
				expect(code).toBe(0);
			} finally {
				// Let the CLI stop its Node server even when an assertion fails.
				if (child.exitCode === null) child.kill('SIGTERM');
				await child.exited;
			}
		},
		25_000
	);

	serveTest('fresh and repeated starts use the same local database and secret', async () => {
		const { root, port } = await setup();
		const { prepareServer } = await import('./lib/bootstrap');
		const first: Record<string, string> = {};
		prepareServer(root, first, port);
		expect(first.BETTER_AUTH_SECRET.length).toBeGreaterThanOrEqual(32);
		expect(first.KEMIRI_ASSISTANT_PUBLIC_URLS).toBe(`http://127.0.0.1:${port}`);
		const again = {};
		prepareServer(root, again, port);
		expect(again).toEqual(first);
	});
});

// A source-only checkout still runs the transport tests above. Once built,
// exercise actual commands as well, without touching an existing box.
const built = await Bun.file(join(import.meta.dir, '../web/build/handler.js')).exists();
const canExercise = built && ['bash', 'bun', 'node', 'python3', 'bwrap'].every((name) => Bun.which(name));
test.skipIf(!canExercise)('approves tools through both public routes of a disposable install', async () => {
	const child = Bun.spawn(['bash', 'scripts/test-serve.sh'], {
		cwd: join(import.meta.dir, '..'),
		stdout: 'pipe',
		stderr: 'inherit'
	});
	const output = await new Response(child.stdout).text();
	expect(await child.exited).toBe(0);
	expect(output).toContain('Approved and verified via http://127.0.0.1:');
	expect(output).toContain('Approved and verified via https://assistant.test');
}, 120_000);
