import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { CliError } from './errors';
import { runUpdate, type UpdateOptions } from './update';
import { createFakeRunner, createLog, tempDir } from '../testing';

async function setup(handlers: {
	exists?: string[];
	pullCode?: number;
	restartCode?: number;
	revisions?: string[];
}) {
	const dir = await tempDir();
	const root = join(dir, 'checkout');
	const env = {
		KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
		BETTER_AUTH_SECRET: 'a'.repeat(32),
		PATH: '/usr/bin'
	};
	const revisions = [...(handlers.revisions ?? ['abc123', 'abc123'])];
	const runner = createFakeRunner({
		which: { git: '/usr/bin/git', bun: '/usr/bin/bun' },
		exists: handlers.exists ?? [join(root, '.git')],
		run: (command) => {
			if (command.includes('status')) return { stdout: '' };
			if (command.includes('rev-parse')) return { stdout: `${revisions.shift()}\n` };
			if (command[0] === 'systemctl') return { code: handlers.restartCode ?? 0 };
			return {};
		},
		passthrough: (command) => {
			if (command.includes('pull')) return handlers.pullCode ?? 0;
			return 0;
		}
	});
	const base: UpdateOptions = {
		root,
		runner,
		env,
		log: createLog().log,
		build: true,
		restart: true,
		platform: 'linux',
		homeDir: join(dir, 'home')
	};
	return { dir, root, runner, base };
}

describe('runUpdate', () => {
	test('pulls, installs and builds in that order', async () => {
		const { runner, base } = await setup({});
		const result = await runUpdate(base);
		expect(result.revision).toBe('abc123');
		expect(result.changed).toBe(false);
		expect(result.restarted).toBe(false);
		expect(runner.commands('passthrough')).toEqual([
			`/usr/bin/git -C ${base.root} pull --ff-only`,
			'/usr/bin/bun install',
			'/usr/bin/bun run build'
		]);
		expect(runner.calls.find((call) => call.mode === 'passthrough')?.options?.cwd).toBeUndefined();
		// bun install and build run in the web app
		const install = runner.calls.filter((call) => call.mode === 'passthrough')[1];
		expect(install?.options?.cwd).toBe(join(base.root, 'web'));
	});

	test('reports a move to a new revision', async () => {
		const { base } = await setup({ revisions: ['abc123', 'def456'] });
		const result = await runUpdate(base);
		expect(result.changed).toBe(true);
		expect(result.revision).toBe('def456');
	});

	test('refuses outside a git checkout', async () => {
		const { base } = await setup({ exists: [] });
		try {
			await runUpdate(base);
			throw new Error('expected a failure');
		} catch (error) {
			expect(error).toBeInstanceOf(CliError);
			expect(String(error)).toContain('not a git checkout');
		}
	});

	test('stops when the pull fails', async () => {
		const { runner, base } = await setup({ pullCode: 1 });
		await expect(runUpdate(base)).rejects.toThrow('git pull');
		expect(runner.commands('passthrough')).toHaveLength(1);
	});

	test('skips the build when asked', async () => {
		const { runner, base } = await setup({});
		await runUpdate({ ...base, build: false });
		expect(runner.commands('passthrough')).not.toContain('/usr/bin/bun run build');
	});

	test('restarts an installed systemd unit', async () => {
		const dir = await tempDir();
		const root = join(dir, 'checkout');
		const unitPath = join(dir, 'units', 'kemiri-assistant.service');
		const runner = createFakeRunner({
			which: { git: '/usr/bin/git', bun: '/usr/bin/bun' },
			exists: [join(root, '.git'), unitPath],
			run: (command) => {
				if (command.includes('rev-parse')) return { stdout: 'abc123\n' };
				return {};
			}
		});
		{
			const result = await runUpdate({
				root,
				runner,
				env: {
					KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
					BETTER_AUTH_SECRET: 'a'.repeat(32)
				},
				log: createLog().log,
				build: false,
				restart: true,
				platform: 'linux',
				homeDir: join(dir, 'home'),
				serviceDir: join(dir, 'units')
			});
			expect(result.restarted).toBe(true);
			expect(runner.commands()).toContain('systemctl --user restart kemiri-assistant.service');
		}
	});
});
