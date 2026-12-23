import { describe, expect, test } from 'bun:test';
import { probeDescription, type ProbeResult } from './description';
import { CliError } from './errors';
import type { Env } from './env';
import type { RunOptions } from './run';
import { startServe, type ServeDeps, type ServeOptions, type ServerProcess } from './serve';
import { createFakeRunner, createLog } from '../testing';

interface FakeProcess extends ServerProcess {
	signals: string[];
	exit(code?: number): void;
}

function createFakeProcess(): FakeProcess {
	let finish!: (code: number) => void;
	const exited = new Promise<number>((resolve) => {
		finish = resolve;
	});
	const process_: FakeProcess = {
		pid: 4242,
		exited,
		signals: [],
		exit(code = 0) {
			finish(code);
		},
		kill(signal = 'SIGTERM') {
			process_.signals.push(signal);
			finish(0);
		}
	};
	return process_;
}

const tailnetStatus = JSON.stringify({
	Self: { DNSName: 'box.tail1234.ts.net.', CapMap: { https: {} } }
});

interface Mapping {
	host: string;
	httpsPort: number;
	target: string;
}

function tailscaleRunner(options: { status?: string; mappings?: Mapping[]; serveStatus?: string }) {
	const mappings = [...(options.mappings ?? [])];
	return createFakeRunner({
		run: (command: string[], runOptions?: RunOptions) => {
			if (command[0] !== 'tailscale') return {};
			if (command[1] === 'status') {
				return { stdout: options.status ?? tailnetStatus };
			}
			if (command[1] === 'serve' && command[2] === 'status') {
				if (options.serveStatus !== undefined) return { stdout: options.serveStatus };
				const web: Record<string, unknown> = {};
				for (const mapping of mappings) {
					web[`${mapping.host}:${mapping.httpsPort}`] = {
						Handlers: { '/': { Proxy: mapping.target } }
					};
				}
				return { stdout: JSON.stringify({ Web: web }) };
			}
			if (command[1] === 'serve' && command[2] === '--bg') {
				const port = Number(String(command[3]).replace('--https=', ''));
				mappings.push({
					host: 'box.tail1234.ts.net',
					httpsPort: port,
					target: command[4]!
				});
				return {};
			}
			if (command[1] === 'serve' && String(command[3]) === 'off') {
				const port = Number(String(command[2]).replace('--https=', ''));
				const index = mappings.findIndex((mapping) => mapping.httpsPort === port);
				if (index === -1) return { code: 1, stderr: 'handler does not exist' };
				mappings.splice(index, 1);
				return {};
			}
			return {};
		}
	});
}

function serveDeps(
	options: {
		runner?: ReturnType<typeof createFakeRunner>;
		env?: Env;
		probes?: Record<string, ProbeResult>;
		process?: FakeProcess;
		buildExists?: () => boolean;
	} = {}
): { deps: ServeDeps; process: FakeProcess; log: ReturnType<typeof createLog>; startedEnv: () => Env } {
	const process_ = options.process ?? createFakeProcess();
	const log = createLog();
	let started: Env = {};
	const provided = options.runner;
	const runner = createFakeRunner({
		which: { node: '/usr/bin/node' },
		exists: () => options.buildExists?.() ?? true,
		run: (command, runOptions) => (provided ? provided.run(command, runOptions) : {})
	});
	const probes = options.probes ?? {};
	const deps: ServeDeps = {
		runner,
		env: options.env ?? {
			KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
			BETTER_AUTH_SECRET: 'a'.repeat(32)
		},
		log: log.log,
		probe: async (baseUrl) => probes[baseUrl] ?? { ok: false, problem: `no probe for ${baseUrl}` },
		startServer: (_command, startOptions) => {
			started = startOptions.env;
			return process_;
		},
		sleep: async () => {},
		readinessTimeoutMs: 50,
		publishTimeoutMs: 50
	};
	return { deps, process: process_, log, startedEnv: () => started };
}

const options: ServeOptions = {
	root: '/checkout',
	tailscale: false,
	port: 3000,
	httpsPort: 443,
	force: false,
	build: false
};

const loopback = 'http://127.0.0.1:3000';

describe('startServe without Tailscale', () => {
	test('runs the built server on loopback and stops it', async () => {
		const { deps, process, log, startedEnv } = serveDeps({
			probes: { [loopback]: { ok: true, description: { id: 'abc' } } }
		});
		const handle = await startServe(options, deps);
		expect(handle.loopbackUrl).toBe(loopback);
		expect(handle.publicUrl).toBeUndefined();
		expect(startedEnv()).toMatchObject({
			HOST: '127.0.0.1',
			PORT: '3000',
			NODE_ENV: 'production',
			KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com'
		});
		expect(log.text()).toContain('loopback only');

		await handle.stop();
		expect(await handle.done).toBe(0);
		expect(process.signals).toEqual(['SIGTERM']);
	});

	test('needs public routes and a secret', async () => {
		const missingRoutes = serveDeps({ env: { BETTER_AUTH_SECRET: 'a'.repeat(32) } });
		await expect(startServe(options, missingRoutes.deps)).rejects.toThrow(CliError);
		try {
			await startServe(options, missingRoutes.deps);
		} catch (error) {
			expect((error as CliError).hint).toContain('KEMIRI_ASSISTANT_PUBLIC_URLS');
		}

		const missingSecret = serveDeps({ env: { KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com' } });
		await expect(startServe(options, missingSecret.deps)).rejects.toThrow('BETTER_AUTH_SECRET');
	});

	test('builds when there is no build yet', async () => {
		let built = false;
		const runner = createFakeRunner({
			which: { node: '/usr/bin/node' },
			exists: () => built,
			run: (command) => {
				if (command.join(' ') === 'bun run build') {
					built = true;
				}
				return {};
			}
		});
		const { deps } = serveDeps({
			runner,
			buildExists: () => built,
			probes: { [loopback]: { ok: true, description: { id: 'abc' } } }
		});
		const handle = await startServe(options, deps);
		expect(runner.commands()).toContain('bun run build');
		await handle.stop();
		await handle.done;
	});

	test('a server that never answers is stopped and reported', async () => {
		const { deps, process } = serveDeps({ probes: {} });
		try {
			await startServe(options, deps);
			throw new Error('expected a failure');
		} catch (error) {
			expect((error as CliError).message).toContain('/.well-known/kemiri-assistant');
			expect((error as CliError).hint).toContain('kemiri-assistant update');
		}
		expect(process.signals).toEqual(['SIGTERM']);
	});
});

describe('startServe --tailscale', () => {
	test('publishes the loopback port, checks the route and removes it on stop', async () => {
		const runner = tailscaleRunner({});
		const publicUrl = 'https://box.tail1234.ts.net';
		const { deps, process, startedEnv } = serveDeps({
			runner,
			env: { BETTER_AUTH_SECRET: 'a'.repeat(32), KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://custom.example' },
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				[publicUrl]: { ok: true, description: { id: 'abc' } }
			}
		});
		const handle = await startServe({ ...options, tailscale: true }, deps);
		expect(handle.publicUrl).toBe(publicUrl);
		expect(startedEnv()).toMatchObject({
			KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://custom.example,https://box.tail1234.ts.net'
		});
		expect(runner.commands()).toContain('tailscale serve --bg --https=443 http://127.0.0.1:3000');

		await handle.stop();
		expect(await handle.done).toBe(0);
		expect(runner.commands()).toContain('tailscale serve --https=443 off');
		expect(process.signals).toEqual(['SIGTERM']);
	});

	test('adds the tailnet route to the routes already there', async () => {
		const runner = tailscaleRunner({});
		const { deps, startedEnv } = serveDeps({
			runner,
			env: {
				KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
				BETTER_AUTH_SECRET: 'a'.repeat(32)
			},
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				'https://box.tail1234.ts.net': { ok: true, description: { id: 'abc' } }
			}
		});
		const handle = await startServe({ ...options, tailscale: true }, deps);
		expect(startedEnv().KEMIRI_ASSISTANT_PUBLIC_URLS).toBe(
			'https://kemiri-assistant.example.com,https://box.tail1234.ts.net'
		);
		await handle.stop();
		await handle.done;
	});

	test('different HTTPS port goes in the URL and the mapping', async () => {
		const runner = tailscaleRunner({});
		const publicUrl = 'https://box.tail1234.ts.net:8443';
		const { deps } = serveDeps({
			runner,
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				[publicUrl]: { ok: true, description: { id: 'abc' } }
			}
		});
		const handle = await startServe({ ...options, tailscale: true, httpsPort: 8443 }, deps);
		expect(handle.publicUrl).toBe(publicUrl);
		expect(runner.commands()).toContain(
			'tailscale serve --bg --https=8443 http://127.0.0.1:3000'
		);
		await handle.stop();
		await handle.done;
	});

	test('a route that answers as another server is removed and refused', async () => {
		const runner = tailscaleRunner({});
		const { deps, process } = serveDeps({
			runner,
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				'https://box.tail1234.ts.net': { ok: true, description: { id: 'other' } }
			}
		});
		try {
			await startServe({ ...options, tailscale: true }, deps);
			throw new Error('expected a failure');
		} catch (error) {
			expect((error as CliError).message).toContain('another Kemiri Assistant');
		}
		expect(runner.commands()).toContain('tailscale serve --https=443 off');
		expect(process.signals).toEqual(['SIGTERM']);
	});

	test('no HTTPS certificate means no attempt to publish', async () => {
		const runner = tailscaleRunner({
			status: JSON.stringify({ Self: { DNSName: 'box.tail1234.ts.net.', CapMap: {} } })
		});
		const { deps } = serveDeps({
			runner,
			probes: { [loopback]: { ok: true, description: { id: 'abc' } } }
		});
		try {
			await startServe({ ...options, tailscale: true }, deps);
			throw new Error('expected a failure');
		} catch (error) {
			expect((error as CliError).hint).toContain('tailscale.com/admin/dns');
		}
		expect(runner.commands().some((command) => command.includes('--bg'))).toBe(false);
	});

	test('refuses to take an HTTPS port that fronts something else', async () => {
		const runner = tailscaleRunner({
			mappings: [{ host: 'box.tail1234.ts.net', httpsPort: 443, target: 'http://127.0.0.1:9999' }]
		});
		const { deps } = serveDeps({
			runner,
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				'https://box.tail1234.ts.net': { ok: true, description: { id: 'other', name: 'other' } }
			}
		});
		try {
			await startServe({ ...options, tailscale: true }, deps);
			throw new Error('expected a failure');
		} catch (error) {
			expect((error as CliError).message).toContain('already serves another Kemiri Assistant');
			expect((error as CliError).hint).toContain('--https-port');
		}
		expect(runner.commands().some((command) => command.includes('--bg'))).toBe(false);
	});

	test('--force replaces a mapping that fronts something else', async () => {
		const runner = tailscaleRunner({
			mappings: [{ host: 'box.tail1234.ts.net', httpsPort: 443, target: 'http://127.0.0.1:9999' }]
		});
		const { deps } = serveDeps({
			runner,
			probes: {
				[loopback]: { ok: true, description: { id: 'abc' } },
				'https://box.tail1234.ts.net': { ok: true, description: { id: 'abc' } }
			}
		});
		const handle = await startServe({ ...options, tailscale: true, force: true }, deps);
		expect(runner.commands()).toContain('tailscale serve --https=443 off');
		expect(runner.commands()).toContain('tailscale serve --bg --https=443 http://127.0.0.1:3000');
		await handle.stop();
		await handle.done;
	});

	test('the probe is the real description check, given a live server', async () => {
		// The unit tests above inject the probe; this one keeps the two honest.
		const server = Bun.serve({
			port: 0,
			fetch: () => Response.json({ id: 'abc' })
		});
		try {
			const result = await probeDescription(`http://127.0.0.1:${server.port}`);
			expect(result.ok).toBe(true);
		} finally {
			server.stop(true);
		}
	});
});
