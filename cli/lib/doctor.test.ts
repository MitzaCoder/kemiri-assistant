import { describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
	doctorChecks,
	formatChecks,
	providerProbes,
	runDoctor,
	type Check,
	type DoctorOptions
} from './doctor';
import { createFakeRunner, createLog, tempDir, writeExecutable, writeFileAt } from '../testing';

async function setup(options: { tailscale?: boolean; operator?: string | null; modelsReachable?: boolean } = {}) {
	const dir = await tempDir();
	const root = dir;
	const home = join(dir, 'home');
	const vault = join(home, 'Notes');
	await writeFileAt(join(root, 'agent', 'AGENTS.md'), '# Kemiri Assistant\n');
	await writeExecutable(join(root, 'scripts', 'kemiri-assistant'), '#!/usr/bin/env bash\nexit 0\n');
	await writeFileAt(join(root, 'agent', 'settings.json'), '{}\n');
	await writeFileAt(
		join(root, 'agent', 'models.json'),
		JSON.stringify({ providers: { 'llama-swap': { baseUrl: 'http://127.0.0.1:12434/v1' } } })
	);
	await writeFileAt(
		join(root, 'web', '.env'),
		'KEMIRI_ASSISTANT_PUBLIC_URLS=https://kemiri-assistant.example.com\n'
	);
	await writeFileAt(join(root, 'web', 'local.db'), '');
	await mkdir(vault, { recursive: true });

	const runner = createFakeRunner({
		which: {
			bun: '/usr/bin/bun',
			node: '/usr/bin/node',
			go: '/usr/bin/go',
			ffmpeg: '/usr/bin/ffmpeg',
			chromium: '/usr/bin/chromium',
			...(options.tailscale === false ? {} : { tailscale: '/usr/bin/tailscale' })
		},
		run: (command) => {
			if (command[0] === 'bun') return { stdout: '1.4.2\n' };
			if (command[0] === 'node') return { stdout: 'v24.20.0\n' };
			if (command[0] === 'go') return { stdout: 'go version go1.26.7 linux/amd64\n' };
			if (command[0] === 'ffmpeg') return { stdout: 'ffmpeg version 9.0.1\n' };
			if (command[0] === 'tailscale' && command[1] === 'status') {
				if (options.tailscale === false) return { code: 1, stderr: 'Logged out.' };
				return {
					stdout: JSON.stringify({
						Self: { DNSName: 'box.tail1234.ts.net.', CapMap: { https: {} } }
					})
				};
			}
			if (command[0] === 'tailscale' && command[1] === 'debug') {
				return {
					stdout: JSON.stringify({
						OperatorUser: options.operator === undefined ? 'me' : options.operator,
						WantRunning: true
					})
				};
			}
			if (command[0] === 'loginctl') return { stdout: 'Linger=yes\n' };
			return {};
		}
	});
	const env = {
		BETTER_AUTH_SECRET: 'a'.repeat(40),
		KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://box.tail1234.ts.net',
		KEMIRI_ASSISTANT_NOTES: vault
	};
	const fetchImpl = (async (input: string | URL | Request) => {
		const url = String(input);
		if (options.modelsReachable === false) throw new Error('connection refused');
		return new Response(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
	}) as unknown as typeof fetch;
	const base: DoctorOptions = {
		root,
		env,
		runner,
		fetchImpl,
		homeDir: home,
		platform: 'linux',
		user: 'me',
		uid: 501,
		port: 3000,
		checkPort: false
	};
	return { root, env, runner, base, fetchImpl };
}

function byName(checks: Check[], name: string): Check | undefined {
	return checks.find((check) => check.name === name);
}

describe('doctorChecks', () => {
	test('everything ready is all ok and exits 0', async () => {
		const { base } = await setup();
		const checks = await doctorChecks(base);
		expect(checks.filter((check) => check.status === 'fail')).toEqual([]);
		expect(byName(checks, 'box')?.status).toBe('ok');
		expect(byName(checks, 'command')?.status).toBe('ok');
		expect(byName(checks, 'bun')?.detail).toContain('1.4.2');
		expect(byName(checks, 'tailscale')?.detail).toContain('box.tail1234.ts.net');
		expect(byName(checks, 'tailscale https')?.status).toBe('ok');
		expect(byName(checks, 'tailscale serve')?.status).toBe('ok');
		expect(byName(checks, 'public routes')?.status).toBe('ok');
		expect(byName(checks, 'public routes')?.detail).toBe('https://box.tail1234.ts.net');
		expect(byName(checks, 'model llama-swap')?.detail).toContain('2 models');
		expect(byName(checks, 'vault')?.status).toBe('ok');
		expect(byName(checks, 'database')?.status).toBe('ok');

		const log = createLog();
		expect(await runDoctor(base, log.log)).toBe(0);
		expect(log.text()).toContain('Kemiri Assistant doctor');
		expect(log.text()).toContain('0 failures');
	});

	test('a missing bun is a failure, and doctor exits 1', async () => {
		const { base } = await setup();
		const noBun = createFakeRunner({ which: { node: '/usr/bin/node' } });
		const checks = await doctorChecks({ ...base, runner: noBun });
		expect(byName(checks, 'bun')?.status).toBe('fail');
		expect(byName(checks, 'bun')?.hint).toContain('bun.sh');
		expect(await runDoctor({ ...base, runner: noBun }, () => {})).toBe(1);
	});

	test('Tailscale missing or logged out is a warning, not a failure', async () => {
		const missing = await setup({ tailscale: false });
		const noTailscale = await doctorChecks({
			...missing.base,
			runner: createFakeRunner({
				which: { bun: '/usr/bin/bun', node: '/usr/bin/node' }
			})
		});
		expect(byName(noTailscale, 'tailscale')?.status).toBe('warn');
		expect(byName(noTailscale, 'tailscale')?.hint).toContain('tailscale.com/download');

		const loggedOut = createFakeRunner({
			which: { bun: '/usr/bin/bun', node: '/usr/bin/node', tailscale: '/usr/bin/tailscale' },
			run: (command) =>
				command[0] === 'tailscale' && command[1] === 'status'
					? { code: 1, stderr: 'Logged out.' }
					: {}
		});
		const checks = await doctorChecks({ ...missing.base, runner: loggedOut });
		expect(byName(checks, 'tailscale')?.status).toBe('warn');
		expect(byName(checks, 'tailscale')?.hint).toContain('tailscale up');
		expect(await runDoctor({ ...missing.base, runner: loggedOut }, () => {})).toBe(0);
	});

	test('says how to let the user run serve', async () => {
		const { base } = await setup({ operator: null });
		const checks = await doctorChecks(base);
		expect(byName(checks, 'tailscale serve')?.status).toBe('warn');
		expect(byName(checks, 'tailscale serve')?.hint).toContain('sudo tailscale set --operator=me');
	});

	test('an unreachable model server is a warning with the URL', async () => {
		const { base } = await setup({ modelsReachable: false });
		const checks = await doctorChecks(base);
		expect(byName(checks, 'model llama-swap')?.status).toBe('warn');
		expect(byName(checks, 'model llama-swap')?.detail).toContain('http://127.0.0.1:12434/v1/models');
	});

	test('warns about a public route that is not HTTPS', async () => {
		const { base } = await setup();
		const checks = await doctorChecks({
			...base,
			env: {
				...base.env,
				KEMIRI_ASSISTANT_PUBLIC_URLS: 'http://kemiri-assistant.example.com,http://127.0.0.1:3000'
			}
		});
		const routes = byName(checks, 'public routes');
		expect(routes?.status).toBe('warn');
		expect(routes?.hint).toContain('http://kemiri-assistant.example.com');
	});

	test('reports a missing vault and auth secret but accepts default loopback', async () => {
		const { base } = await setup();
		const checks = await doctorChecks({
			...base,
			env: { ...base.env, KEMIRI_ASSISTANT_NOTES: '/does/not/exist', BETTER_AUTH_SECRET: '', KEMIRI_ASSISTANT_PUBLIC_URLS: '' }
		});
		expect(byName(checks, 'vault')?.status).toBe('warn');
		expect(byName(checks, 'auth secret')?.status).toBe('warn');
		expect(byName(checks, 'public routes')?.status).toBe('ok');
	});
});

describe('providerProbes', () => {
	test('lists only providers with a baseUrl', () => {
		expect(
			providerProbes({
				providers: {
					'local swapp': { baseUrl: 'http://127.0.0.1:12434/v1/' },
					cloud: { api: 'openai' },
					bad: 'nope'
				}
			})
		).toEqual([{ name: 'local swapp', url: 'http://127.0.0.1:12434/v1/models' }]);
		expect(providerProbes(null)).toEqual([]);
	});
});

describe('formatChecks', () => {
	test('aligns names, prints hints and a summary', () => {
		const lines = formatChecks([
			{ name: 'bun', status: 'ok', detail: '1.4.2' },
			{ name: 'chromium', status: 'warn', detail: 'not on PATH', hint: 'Install Chromium.' },
			{ name: 'box', status: 'fail', detail: 'missing' }
		]);
		expect(lines[0]).toBe('Kemiri Assistant doctor');
		expect(lines[1]).toContain('ok');
		expect(lines[1]).toContain('bun');
		expect(lines.join('\n')).toContain('Install Chromium.');
		expect(lines.at(-1)).toBe('1 ok · 1 warning · 1 failure');
	});
});
