/** The entry point's wiring: each subcommand reaches the module it should. */
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { main, type MainDeps } from './kemiri-assistant';
import { createFakeRunner, createLog, tempDir, writeFileAt } from './testing';

async function setup(handlers: Parameters<typeof createFakeRunner>[0] = {}) {
	const root = await tempDir('kemiri-assistant-cli-');
	const runner = createFakeRunner({
		which: { bun: '/usr/bin/bun', node: '/usr/bin/node', git: '/usr/bin/git' },
		exists: [join(root, '.git')],
		...handlers
	});
	const log = createLog();
	const errors = createLog();
	const deps: MainDeps = {
		root,
		runner,
		env: {
			KEMIRI_ASSISTANT_PUBLIC_URLS: 'https://kemiri-assistant.example.com',
			BETTER_AUTH_SECRET: 'a'.repeat(32),
			KEMIRI_ASSISTANT_NOTES: join(root, 'Notes')
		},
		log: log.log,
		error: errors.log,
		platform: 'linux',
		homeDir: join(root, 'home'),
		serviceDir: join(root, 'units')
	};
	return { root, runner, deps, log, errors };
}

describe('kemiri-assistant', () => {
	test('--help prints the subcommands', async () => {
		const { deps, log } = await setup();
		expect(await main(['--help'], deps)).toBe(0);
		expect(log.text()).toContain('kemiri-assistant serve [--tailscale]');
		expect(log.text()).toContain('kemiri-assistant doctor');
	});

	test('pair forwards its arguments to bun run pair in the web app', async () => {
		const { root, runner, deps } = await setup();
		expect(await main(['pair', '--tailscale'], deps)).toBe(0);
		const call = runner.calls.find((entry) => entry.mode === 'passthrough');
		expect(call?.command).toEqual(['/usr/bin/bun', 'run', 'pair', '--tailscale']);
		expect(call?.options?.cwd).toBe(join(root, 'web'));
	});

	test('service install writes the unit and starts it', async () => {
		const { root, runner, deps, log } = await setup({
			run: (command) =>
				command[0] === 'loginctl' && command[1] === 'show-user'
					? { stdout: 'Linger=yes\n' }
					: {}
		});
		expect(await main(['service', 'install', '--tailscale'], deps)).toBe(0);
		expect(log.text()).toContain(join(root, 'units', 'kemiri-assistant.service'));
		expect(runner.commands()).toContain('systemctl --user enable kemiri-assistant.service');
		expect(runner.commands()).toContain('systemctl --user restart kemiri-assistant.service');
	});

	test('service uninstall removes the unit it installed', async () => {
		const { root, runner, deps, log } = await setup();
		expect(await main(['service', 'install'], deps)).toBe(0);
		expect(runner.commands()).toContain(`systemctl --user restart kemiri-assistant.service`);
		const unitPath = join(root, 'units', 'kemiri-assistant.service');
		const existing = createFakeRunner({ exists: [unitPath] });
		expect(await main(['service', 'uninstall'], { ...deps, runner: existing })).toBe(0);
		expect(log.text()).toContain(`Removed ${unitPath}`);
		expect(existing.commands()).toContain('systemctl --user disable --now kemiri-assistant.service');
	});

	test('service status of nothing installed says so', async () => {
		const { deps, log } = await setup({ exists: [] });
		expect(await main(['service', 'status'], deps)).toBe(0);
		expect(log.text()).toContain('not installed');
		expect(log.text()).toContain('kemiri-assistant service install');
	});

	test('update pulls and reports the revision', async () => {
		const { runner, deps, log } = await setup({
			run: (command) => (command.includes('rev-parse') ? { stdout: 'abc123\n' } : {})
		});
		expect(await main(['update', '--no-build'], deps)).toBe(0);
		expect(runner.commands('passthrough').some((command) => command.startsWith('/usr/bin/git'))).toBe(
			true
		);
		expect(log.text()).toContain('Already at abc123');
		expect(log.text()).not.toContain('db:push');
	});

	test('doctor reports the box and exits by its failures', async () => {
		const { root, deps, log } = await setup();
		await writeFileAt(join(root, 'agent', 'AGENTS.md'), '# Kemiri Assistant\n');
		await writeFileAt(join(root, 'agent', 'settings.json'), '{}\n');
		await writeFileAt(join(root, 'agent', 'models.json'), '{"providers":{}}\n');
		await writeFileAt(join(root, 'web', '.env'), 'KEMIRI_ASSISTANT_PUBLIC_URLS=x\n');
		expect(await main(['doctor'], deps)).toBe(0);
		expect(log.text()).toContain('Kemiri Assistant doctor');
		expect(log.text()).toContain('box');
	});

	test('an unknown command explains the help', async () => {
		const { deps, errors } = await setup();
		expect(await main(['nope'], deps)).toBe(1);
		expect(errors.text()).toContain('Unknown command `nope`');
		expect(errors.text()).toContain('kemiri-assistant --help');
	});

	test('pair without bun says where to get it', async () => {
		const { deps, errors } = await setup({ which: {} });
		expect(await main(['pair'], deps)).toBe(1);
		expect(errors.text()).toContain('bun is not on PATH');
		expect(errors.text()).toContain('bun.sh');
	});
});
